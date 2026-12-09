/**
 * POST /api/import/jira?project=<id>
 *
 * Kicks off a Jira import for the named project. Resolves the stored Jira
 * credential, builds a JiraTaskSource, calls startIntake() (synchronous ID
 * allocation) and returns `{ importId }` immediately. The UI then polls
 * GET /api/imports/<id> until `state !== 'running'`.
 *
 * Concurrency: a second POST for the same (project, source) pair while the
 * first is still running (here or in a terminal) returns the first's importId
 * with `reused: true`. No doubled work, no doubled rows; the guard is the
 * running row in the database (`claimImport`).
 */

import { join } from 'node:path';
import { z } from 'zod';
import {
  JiraTaskSource,
  McpClient,
  redactJiraTokens,
} from '../../../../packages/adapters/src/index.ts';
import { findLiveImport, openDb } from '../../../../packages/cli/src/storage.ts';
import { startIntake } from '../../../../packages/cli/src/intake.ts';
import { readProjects } from '../../../../packages/cli/src/projects.ts';
import {
  buildJiraTransport,
  collectJiraTokens,
  ensureFreshCredential,
  makeRefreshOAuthFn,
  readJiraSettings,
  staticResolver,
} from '../../jira/_lib.ts';
import { dataDir, refused } from '../../flows/local.ts';

const Query = z.object({ project: z.string().min(1), jql: z.string().optional() });

export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;

  const url = new URL(request.url);
  const parsed = Query.safeParse({
    project: url.searchParams.get('project'),
    jql: url.searchParams.get('jql') ?? undefined,
  });
  if (!parsed.success) {
    return Response.json({ error: 'missing ?project=<id>' }, { status: 400 });
  }
  const projectId = parsed.data.project;

  const projects = readProjects(dataDir());
  if (projects.find((p) => p.id === projectId) === undefined) {
    return Response.json({ error: `project not found: ${projectId}` }, { status: 404 });
  }

  const settings = readJiraSettings();
  if (settings.credential === undefined) {
    return Response.json({ error: 'no Jira credentials configured' }, { status: 400 });
  }

  const defaultJql = parsed.data.jql?.trim() || settings.defaultJql || '';
  if (defaultJql === '') {
    return Response.json({ error: 'no JQL provided and no default saved' }, { status: 400 });
  }

  // A running import of this project (here or in a terminal) is answered before any token refresh: it holds a valid
  // token, and a refresh that fails now must not hide it. startIntake's claim below stays the atomic guard.
  const db = openDb(join(dataDir(), 'lamproom.db'));
  const running = findLiveImport(db, projectId, 'jira');
  if (running !== undefined) return Response.json({ importId: running.id, reused: true });

  // Refresh OAuth BEFORE building the transport — the REST transport bakes
  // the bearer at construction, so a stale access token would 401 even
  // though the source itself has a working refresh function.
  let fresh: { cred: typeof settings.credential; settings: typeof settings };
  try {
    const r = await ensureFreshCredential(settings);
    fresh = { cred: r.cred, settings: r.settings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: `Jira token refresh failed: ${message}` }, { status: 401 });
  }
  const cred = fresh.cred!;
  const mcpClient = new McpClient(buildJiraTransport(cred));

  const source = new JiraTaskSource({
    resolver: staticResolver(cred),
    defaultJql,
    mcpClient,
    refreshOAuthFn: makeRefreshOAuthFn(fresh.settings),
  });

  const tokens = collectJiraTokens(cred);
  const redact = (msg: string) => redactJiraTokens(msg, ...tokens);

  const { importId, finished, reused } = startIntake(db, {
    projectId,
    sourceId: 'jira',
    source,
    input: {},
    redactFn: redact,
  });

  // The claim in the database (startIntake) is the guard: a second start, from here or a terminal, gets the running
  // import back with reused: true. We hold a .catch so an unexpected error doesn't surface as an unhandled rejection in dev.
  finished.catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[import/jira] intake loop threw unexpectedly:', redact(message));
  });

  return Response.json({ importId, reused });
}
