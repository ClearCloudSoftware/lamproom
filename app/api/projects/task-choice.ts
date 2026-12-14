/** What a new project does with the task choice the wizard sent: save it as the project's source, start its first import. */
import { join } from 'node:path';
import { type BacklogImportStarted, type ImportInput, startBacklogImport } from '../../../packages/cli/src/backlog-import.ts';
import { type LamproomDb, openDb } from '../../../packages/cli/src/db.ts';
import { buildThenAnalyse } from '../../../packages/cli/src/knowledge-run.ts';
import type { Project } from '../../../packages/cli/src/projects.ts';
import { clearTaskSource, markSynced, setTaskSource, type TaskChoice } from '../../../packages/cli/src/task-sources.ts';
import { dataDir, runsDir } from '../flows/local.ts';
import { startGithubIntake } from '../github/intake.ts';
import { startJiraIntake } from '../jira/intake.ts';

export interface TaskChoiceDeps {
  db: LamproomDb;
  markdown: (p: Project, input: ImportInput) => Promise<BacklogImportStarted>;
  jira: (projectId: string, jql: string) => ReturnType<typeof startJiraIntake>;
  github: (projectId: string, repo: string) => ReturnType<typeof startGithubIntake>;
}

/** The real imports, in the data folder: what the clone and the Task source page apply a choice with. */
export function taskChoiceDeps(): TaskChoiceDeps {
  const db = openDb(join(dataDir(), 'lamproom.db'));
  return { db, markdown: (p, i) => startBacklogImport(db, dataDir(), runsDir(), p, i), jira: startJiraIntake, github: (id, repo) => startGithubIntake(id, repo) };
}

/**
 * What a choice started: the import's id, and for a Markdown import, `finished`, which settles (never rejects) once it
 * ended. `reused`: an import of the project was already running (here or in a terminal), so that one's id came back and
 * none was started.
 */
export type TaskChoiceApplied = { importId?: string; reused?: boolean; finished?: Promise<void> };

/**
 * Saves `c` as the project's task source and starts the import it calls for, saying what happened; only the start is
 * awaited, not the import's end. Never throws: a save or start that fails is said, so the analysis that follows still runs.
 */
export async function applyTaskChoice(p: Project, c: TaskChoice, say: (line: string) => void, deps: TaskChoiceDeps, now = new Date()): Promise<TaskChoiceApplied> {
  try {
    return await apply(p, c, say, deps, now);
  } catch (e) {
    say(`-- import not started: ${e instanceof Error ? e.message : String(e)}`);
    return {};
  }
}

async function apply(p: Project, c: TaskChoice, say: (line: string) => void, deps: TaskChoiceDeps, now: Date): Promise<TaskChoiceApplied> {
  const { db } = deps;
  if (c.kind === 'later') {
    clearTaskSource(db, p.id);
    return {};
  }
  let what: string;
  let start: () => Promise<{ ok: true; importId: string; reused: boolean; finished?: Promise<void> } | { ok: false; error: string }>;
  if (c.kind === 'markdown') {
    const path = 'path' in c;
    what = path ? c.path : c.fileName;
    setTaskSource(db, p.id, { kind: 'markdown', label: what, ...(!path && { fromMachine: true as const }) }, now);
    start = () => deps.markdown(p, path ? { path: c.path } : { content: c.content, fileName: c.fileName });
  } else if (c.kind === 'github') {
    // The project's own repo; one cloned from GitHub knows it, a local one does not.
    if (p.source.kind !== 'github') throw new Error("this project's repo is not on GitHub, so it has no GitHub issues to import");
    const repo = p.source.repo;
    what = `GitHub issues of ${repo}`;
    setTaskSource(db, p.id, { kind: 'github', label: repo, sync: c.sync, everyMin: c.everyMin }, now);
    if (c.sync !== 'auto' && !c.importNow) return {};
    markSynced(db, p.id, now);
    start = () => deps.github(p.id, repo);
  } else {
    what = `Jira ${c.jiraProject}`;
    setTaskSource(db, p.id, { kind: 'jira', label: c.jiraProject, jql: c.jql, sync: c.sync, everyMin: c.everyMin }, now);
    if (c.sync !== 'auto' && !c.importNow) return {};
    markSynced(db, p.id, now);
    start = () => deps.jira(p.id, c.jql);
  }
  const r = await start();
  if (!r.ok) {
    say(`-- import not started: ${r.error}`);
    return {};
  }
  say(r.reused ? `-- import not started: an import of this project was already running (import ${r.importId}); import again when it ends` : `-- import started: ${what} (import ${r.importId})`);
  return { importId: r.importId, reused: r.reused, ...(r.finished && { finished: r.finished.catch((e: unknown) => say(`-- import failed: ${e instanceof Error ? e.message : String(e)}`)) }) };
}

/**
 * The clone's hook: the choice, then the maps and the analyst. A Markdown import's run takes the repo's folder lock,
 * which refuses any other run there, so they wait for it to end, done or failed (at most its own 10 minutes). Jira's
 * import runs in this server and takes no lock, so nothing waits for it.
 */
export async function applyThenAnalyse(
  p: Project,
  c: TaskChoice,
  say: (line: string) => void,
  deps: TaskChoiceDeps,
  analyse = (p: Project, say: (line: string) => void) => buildThenAnalyse(dataDir(), runsDir(), p, say),
): ReturnType<typeof buildThenAnalyse> {
  await (await applyTaskChoice(p, c, say, deps)).finished;
  return analyse(p, say);
}

/** What a clone starts once its project is registered. `analyse`: the wizard's box; unticked, the maps are still built but the analyst is not started. */
export const cloneFollowUp =
  (c: TaskChoice, analyse: boolean, deps: TaskChoiceDeps, then = buildThenAnalyse) =>
  (p: Project, say: (line: string) => void) =>
    applyThenAnalyse(p, c, say, deps, (p, say) => then(dataDir(), runsDir(), p, say, { skipAnalysis: !analyse }));
