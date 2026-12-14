/**
 * Start a Jira import for a project: the one place the import route, the
 * clone hook and the scheduled sync all go through. Takes no Request.
 *
 * Concurrency: a second call for the same (project, source) pair while the
 * first is still running (here or in a terminal) returns the first's importId
 * with `reused: true`. No doubled work, no doubled rows; the guard is the
 * running row in the database (`claimImport`).
 */

import { join } from 'node:path';
import { redactJiraTokens } from '../../../packages/adapters/src/index.ts';
import { findLiveImport, importEnded, openDb } from '../../../packages/cli/src/storage.ts';
import { startIntake } from '../../../packages/cli/src/intake.ts';
import { readProjects } from '../../../packages/cli/src/projects.ts';
import { collectJiraTokens, ensureFreshCredential, jiraImportSource, readJiraSettings } from '../../../packages/cli/src/jira-import.ts';
import { dataDir } from '../flows/local.ts';

export type JiraIntakeResult =
  | { ok: true; importId: string; reused: boolean }
  | { ok: false; status: 400 | 401 | 404; error: string };

export async function startJiraIntake(projectId: string, jql: string): Promise<JiraIntakeResult> {
  const projects = readProjects(dataDir());
  if (projects.find((p) => p.id === projectId) === undefined) {
    return { ok: false, status: 404, error: `project not found: ${projectId}` };
  }

  const settings = readJiraSettings(dataDir());
  if (settings.credential === undefined) {
    return { ok: false, status: 400, error: 'no Jira credentials configured' };
  }

  const defaultJql = jql.trim();
  if (defaultJql === '') {
    return { ok: false, status: 400, error: 'no JQL provided and no default saved' };
  }

  // A running import of this project (here or in a terminal) is answered before any token refresh: it holds a valid
  // token, and a refresh that fails now must not hide it. startIntake's claim below stays the atomic guard.
  const db = openDb(join(dataDir(), 'lamproom.db'));
  const running = findLiveImport(db, projectId, 'jira');
  if (running !== undefined) {
    // Watched, as a second Markdown start does, so it is failed within seconds if its process dies without failing it.
    importEnded(db, running.id).catch(() => {});
    return { ok: true, importId: running.id, reused: true };
  }

  // Refresh OAuth BEFORE building the transport — the REST transport bakes
  // the bearer at construction, so a stale access token would 401 even
  // though the source itself has a working refresh function.
  let fresh: { cred: typeof settings.credential; settings: typeof settings };
  try {
    const r = await ensureFreshCredential(dataDir(), settings);
    fresh = { cred: r.cred, settings: r.settings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 401, error: `Jira token refresh failed: ${redactJiraTokens(message, ...collectJiraTokens(settings.credential))}` };
  }
  let built: ReturnType<typeof jiraImportSource>;
  try {
    built = jiraImportSource(dataDir(), { cred: fresh.cred!, settings: fresh.settings }, defaultJql);
  } catch (err) {
    return { ok: false, status: 400, error: err instanceof Error ? err.message : String(err) };
  }
  const { source, redact } = built;

  const { importId, finished, reused } = startIntake(db, {
    projectId,
    sourceId: 'jira',
    source,
    input: {},
    redactFn: redact,
  });

  // We hold a .catch so an unexpected error doesn't surface as an unhandled rejection in dev.
  finished.catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[import/jira] intake loop threw unexpectedly:', redact(message));
  });

  return { ok: true, importId, reused };
}
