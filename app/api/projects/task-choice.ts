/** What a new project does with the task choice the wizard sent: save it as the project's source, start its first import. */
import { join } from 'node:path';
import { type BacklogImportStarted, type ImportInput, startBacklogImport } from '../../../packages/cli/src/backlog-import.ts';
import { type LamproomDb, openDb } from '../../../packages/cli/src/db.ts';
import type { Project } from '../../../packages/cli/src/projects.ts';
import { clearTaskSource, markSynced, setTaskSource, type TaskChoice } from '../../../packages/cli/src/task-sources.ts';
import { dataDir, runsDir } from '../flows/local.ts';
import { startJiraIntake } from '../jira/intake.ts';

export interface TaskChoiceDeps {
  db: LamproomDb;
  markdown: (p: Project, input: ImportInput) => Promise<BacklogImportStarted>;
  jira: (projectId: string, jql: string) => ReturnType<typeof startJiraIntake>;
}

/** The real imports, in the data folder: what the clone and the Task source page apply a choice with. */
export function taskChoiceDeps(): TaskChoiceDeps {
  const db = openDb(join(dataDir(), 'lamproom.db'));
  return { db, markdown: (p, i) => startBacklogImport(db, dataDir(), runsDir(), p, i), jira: startJiraIntake };
}

/**
 * Saves `c` as the project's task source and starts the import it calls for, saying what happened; only the start is
 * awaited, not the import's end. Never throws: a save or start that fails is said, so the analysis that follows still runs.
 */
export async function applyTaskChoice(p: Project, c: TaskChoice, say: (line: string) => void, deps: TaskChoiceDeps, now = new Date()): Promise<{ importId?: string }> {
  try {
    return await apply(p, c, say, deps, now);
  } catch (e) {
    say(`-- import not started: ${e instanceof Error ? e.message : String(e)}`);
    return {};
  }
}

async function apply(p: Project, c: TaskChoice, say: (line: string) => void, deps: TaskChoiceDeps, now: Date): Promise<{ importId?: string }> {
  const { db } = deps;
  if (c.kind === 'later') {
    clearTaskSource(db, p.id);
    return {};
  }
  let what: string;
  let start: () => Promise<{ ok: true; importId: string } | { ok: false; error: string }>;
  if (c.kind === 'markdown') {
    const path = 'path' in c;
    what = path ? c.path : c.fileName;
    setTaskSource(db, p.id, { kind: 'markdown', label: what }, now);
    start = () => deps.markdown(p, path ? { path: c.path } : { content: c.content, fileName: c.fileName });
  } else {
    what = `Jira ${c.jiraProject}`;
    setTaskSource(db, p.id, { kind: 'jira', label: c.jiraProject, jql: c.jql, sync: c.sync, everyMin: c.everyMin }, now);
    if (c.sync !== 'auto' && !c.importNow) return {};
    markSynced(db, p.id, now);
    start = () => deps.jira(p.id, c.jql);
  }
  const r = await start();
  say(r.ok ? `-- import started: ${what} (import ${r.importId})` : `-- import not started: ${r.error}`);
  return r.ok ? { importId: r.importId } : {};
}
