/**
 * Scheduled syncs: every minute, each Jira or GitHub task source set to sync automatically whose interval has passed
 * starts an import through `startJiraIntake` or `startGithubIntake`, the same paths the Task source page and the clone
 * use. Started from `instrumentation-node.ts`.
 */

import { join } from 'node:path';
import { openDb, type LamproomDb } from '../../../packages/cli/src/db.ts';
import { dueSyncs, markSynced } from '../../../packages/cli/src/task-sources.ts';
import { startGithubIntake } from '../github/intake.ts';
import { startJiraIntake } from './intake.ts';

/** What a pass starts imports with: the real ones, or a test's. */
export interface SyncStarts {
  jira: typeof startJiraIntake;
  github: typeof startGithubIntake;
}

/**
 * One pass. A source is marked synced before its import starts, so one that cannot start (no credentials, Jira down)
 * waits its interval instead of failing again every minute. Never rejects: a start that throws is said like a refusal.
 */
export async function jiraSyncPass(
  db: LamproomDb,
  now: Date,
  start: SyncStarts,
  log: (line: string) => void = console.log,
): Promise<void> {
  for (const due of dueSyncs(db, now)) {
    const { projectId, kind } = due;
    try {
      markSynced(db, projectId, now);
      const r = due.kind === 'jira' ? await start.jira(projectId, due.jql) : await start.github(projectId, due.repo);
      log(`-- ${kind} sync: ${projectId}: ${r.ok ? `import ${r.importId}` : `not started: ${r.error}`}`);
    } catch (e) {
      log(`-- ${kind} sync: ${projectId}: not started: ${(e as Error).message}`);
    }
  }
}

/** Once per process: a second call (a dev reload) gets the first timer. A pass still going skips the next. */
export function startJiraSync(dataDir: string, everyMs = 60_000): NodeJS.Timeout {
  const g = globalThis as { __lrJiraSync?: NodeJS.Timeout };
  if (g.__lrJiraSync) return g.__lrJiraSync;
  let busy = false;
  const pass = async () => {
    if (busy) return;
    busy = true;
    try {
      await jiraSyncPass(openDb(join(dataDir, 'lamproom.db')), new Date(), { jira: startJiraIntake, github: (id, repo) => startGithubIntake(id, repo) });
    } catch (e) {
      console.error(`-- jira sync: the pass failed: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  };
  g.__lrJiraSync = setInterval(pass, everyMs);
  g.__lrJiraSync.unref();
  return g.__lrJiraSync;
}
