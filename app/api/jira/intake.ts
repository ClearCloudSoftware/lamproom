/**
 * Start a Jira import for a project: the one place the import route, the
 * clone hook and the scheduled sync all go through. Takes no Request.
 *
 * Concurrency: a second call for the same (project, source) pair while the
 * first is still running returns the first's importId. No doubled work, no
 * doubled rows.
 */

import { join } from 'node:path';
import { JiraTaskSource, McpClient, redactJiraTokens } from '../../../packages/adapters/src/index.ts';
import { openDb } from '../../../packages/cli/src/storage.ts';
import { startIntake } from '../../../packages/cli/src/intake.ts';
import { readProjects } from '../../../packages/cli/src/projects.ts';
import {
  buildJiraTransport,
  collectJiraTokens,
  ensureFreshCredential,
  makeRefreshOAuthFn,
  readJiraSettings,
  staticResolver,
} from './_lib.ts';
import { runningImports, runningKey } from './local.ts';
import { dataDir } from '../flows/local.ts';

export type JiraIntakeResult =
  | { ok: true; importId: string; reused: boolean }
  | { ok: false; status: 400 | 401 | 404; error: string };

export async function startJiraIntake(projectId: string, jql: string): Promise<JiraIntakeResult> {
  const projects = readProjects(dataDir());
  if (projects.find((p) => p.id === projectId) === undefined) {
    return { ok: false, status: 404, error: `project not found: ${projectId}` };
  }

  const settings = readJiraSettings();
  if (settings.credential === undefined) {
    return { ok: false, status: 400, error: 'no Jira credentials configured' };
  }

  const defaultJql = jql.trim();
  if (defaultJql === '') {
    return { ok: false, status: 400, error: 'no JQL provided and no default saved' };
  }

  const key = runningKey(projectId, 'jira');
  const existing = runningImports.get(key);
  if (existing !== undefined) {
    return { ok: true, importId: existing.importId, reused: true };
  }

  // Refresh OAuth BEFORE building the transport — the REST transport bakes
  // the bearer at construction, so a stale access token would 401 even
  // though the source itself has a working refresh function.
  let fresh: { cred: typeof settings.credential; settings: typeof settings };
  try {
    const r = await ensureFreshCredential(settings);
    fresh = { cred: r.cred, settings: r.settings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 401, error: `Jira token refresh failed: ${redactJiraTokens(message, ...collectJiraTokens(settings.credential))}` };
  }
  const cred = fresh.cred!;
  const db = openDb(join(dataDir(), 'lamproom.db'));
  const mcpClient = new McpClient(buildJiraTransport(cred));

  const source = new JiraTaskSource({
    resolver: staticResolver(cred),
    defaultJql,
    mcpClient,
    refreshOAuthFn: makeRefreshOAuthFn(fresh.settings),
  });

  const tokens = collectJiraTokens(cred);
  const redact = (msg: string) => redactJiraTokens(msg, ...tokens);

  const { importId, finished } = startIntake(db, {
    projectId,
    sourceId: 'jira',
    source,
    input: {},
    redactFn: redact,
  });

  // Register in the running map; drop when the loop ends. We hold a .catch
  // so an unexpected error doesn't surface as an unhandled rejection in dev.
  const guarded = finished
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[import/jira] intake loop threw unexpectedly:', redact(message));
    })
    .finally(() => {
      runningImports.delete(key);
    });

  runningImports.set(key, { importId, promise: guarded });

  return { ok: true, importId, reused: false };
}
