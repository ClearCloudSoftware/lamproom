/**
 * Scheduled Jira syncs: every minute, each task source set to sync automatically whose interval has passed starts an
 * import through `startJiraIntake`, the same path the import route and the clone use. Started from `instrumentation-node.ts`.
 */

import { join } from 'node:path';
import { openDb, type LamproomDb } from '../../../packages/cli/src/db.ts';
import { dueJiraSyncs, markSynced } from '../../../packages/cli/src/task-sources.ts';
import { startJiraIntake } from './intake.ts';

/**
 * One pass. A source is marked synced before its import starts, so one that cannot start (no credentials, Jira down)
 * waits its interval instead of failing again every minute. Never rejects: a start that throws is said like a refusal.
 */
export async function jiraSyncPass(
  db: LamproomDb,
  now: Date,
  start: typeof startJiraIntake,
  log: (line: string) => void = console.log,
): Promise<void> {
  for (const { projectId, jql } of dueJiraSyncs(db, now)) {
    try {
      markSynced(db, projectId, now);
      const r = await start(projectId, jql);
      log(`-- jira sync: ${projectId}: ${r.ok ? `import ${r.importId}` : `not started: ${r.error}`}`);
    } catch (e) {
      log(`-- jira sync: ${projectId}: not started: ${(e as Error).message}`);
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
      await jiraSyncPass(openDb(join(dataDir, 'lamproom.db')), new Date(), startJiraIntake);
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
