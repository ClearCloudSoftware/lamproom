/**
 * Importing a markdown backlog into a project. The `backlog-importer` internal step reads it first and maps each
 * piece of work to a task (title, body, acceptance criteria, non-goals): a run of the project like the repo analyst,
 * with the backlog's text as its task (the step has no tool to read a path). When the run cannot start, fails,
 * pauses, takes too long or writes nothing readable, the parser (`parseMarkdown`) reads the same text instead, and
 * the import's `note` says so (backlog 7.3).
 *
 * The import is one `imports` row with source `markdown`, so the page polls `GET /api/imports/<id>` as it does for
 * Jira, and the tasks go through the same upsert on (project, source, import key).
 */
import { readFileSync, realpathSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { TASK_TYPES, type ParsedTask, type TaskType } from '@lamproom/core';
import { keyMarkdownTasks, parseMarkdown, tickedKeys } from '@lamproom/adapters';
import { readAppSettings } from './app-settings.ts';
import { isFile } from './config.ts';
import type { LamproomDb } from './db.ts';
import { readArtifact, readRun, type RunStatus, stopRun } from './flow-logs.ts';
import { startRun } from './flow-start.ts';
import { internalFlowText } from './internal-steps.ts';
import { addNotice } from './notices.ts';
import { owns, type Project } from './projects.ts';
import { MAX_BACKLOG_BYTES } from './task-source-rules.ts';
import { claimImport, finishImport, importEnded, updateImportProgress, upsertTasks } from './storage.ts';

export { MAX_BACKLOG_BYTES };
const SOURCE = 'markdown';

/**
 * Pasted or uploaded text, or a file in the project's repo: exactly one. `from`: the file the text was read from, when a
 * terminal sent it as `content`; it only tells ticking where the backlog lives. `fileName` names the file on this
 * machine that `content` came from, so a finished import can ask the user to delete it; it goes with `content` only.
 */
export interface ImportInput { content?: string; path?: string; from?: string; fileName?: string }

/** What `startBacklogImport` needs of a run: its status, and once done, its `tasks` output. */
export type RunLook = (run: string) => { status: RunStatus; output?: string } | undefined;
const lookRun = (runsDir: string): RunLook => (run) => {
  const r = readRun(runsDir, run);
  return r && { status: r.status, ...(r.status === 'done' && { output: readArtifact(runsDir, run, 'tasks')?.text }) };
};

export interface ImportDeps {
  start?: typeof startRun;
  look?: RunLook;
  /** Asks the importer's run to stop, so it lets go of the repo's folder lock. */
  stop?: (run: string) => void;
  /** How often the run is checked, and how long it may take before the parser reads the backlog instead. */
  pollMs?: number;
  maxMs?: number;
}

export type BacklogImportStarted =
  | { ok: true; importId: string; finished: Promise<void>; reused: boolean }
  | { ok: false; status: 400; error: string };

const bad = (error: string) => ({ ok: false as const, status: 400 as const, error });

/** Where a backlog file sits, as a task stores it in `extras.path`: relative to the repo when it is inside, else its absolute real path (ticking skips that). Nothing for a file that is not there. */
function storedPath(project: Project, file: string): string | undefined {
  try {
    const real = realpathSync.native(file);
    const root = realpathSync.native(project.repoPath);
    return real.startsWith(root + sep) ? relative(root, real) : real;
  } catch {
    return undefined;
  }
}

/** The backlog's text: `content`, or the file at `path`, which must be in the project's repo (the API has no login). `path`: where the text lives, for ticking. */
export function textOf(project: Project, input: ImportInput): { ok: true; text: string; path?: string } | ReturnType<typeof bad> {
  if (input.path !== undefined && input.fileName !== undefined) return bad('send fileName only with content');
  if ((input.content === undefined) === (input.path === undefined)) return bad('send the backlog as content or as a path in the repo, one of them');
  if (input.content !== undefined) {
    if (Buffer.byteLength(input.content) > MAX_BACKLOG_BYTES) return bad(`the backlog is larger than ${MAX_BACKLOG_BYTES / 1024} KB`);
    const path = input.from === undefined ? undefined : storedPath(project, input.from);
    return { ok: true, text: input.content, ...(path && { path }) };
  }
  const path = isAbsolute(input.path!) ? input.path! : join(project.repoPath, input.path!);
  if (!isFile(path)) return bad(`${input.path}: no such file`);
  // The real path, so a symlink in the repo cannot reach a file outside it.
  if (!owns(project, realpathSync.native(path))) return bad(`${input.path}: not a file in ${project.repoPath}`);
  if (statSync(path).size > MAX_BACKLOG_BYTES) return bad(`${input.path} is larger than ${MAX_BACKLOG_BYTES / 1024} KB`);
  return { ok: true, text: readFileSync(path, 'utf8'), path: storedPath(project, path)! };
}

const AgentTasks = z.array(
  z.object({
    title: z.string(),
    body: z.string().optional(),
    acceptance_criteria: z.array(z.string()).optional(),
    non_goals: z.array(z.string()).optional(),
    import_key: z.string().optional(),
    type: z.string().optional(),
    parent: z.string().optional(),
  }),
);

/**
 * The agent's output as tasks: the first `[` to the last `]` of its file, as JSON. Its `import_key` is kept only as
 * an explicit id found word for word in the backlog (the skill copies one from the file); one it made up is dropped
 * and the key derived from the title like the parser's. Its `parent` is kept on the same rule, and a `type` that is
 * not one of the four is dropped. An empty list is not read as "no tasks": a backlog the
 * agent found nothing in goes to the parser.
 */
export function agentTasks(output: string, text: string): { ok: true; tasks: ParsedTask[] } | { ok: false; error: string } {
  const from = output.indexOf('[');
  const to = output.lastIndexOf(']');
  let json: unknown;
  try {
    json = from < 0 || to < from ? undefined : JSON.parse(output.slice(from, to + 1));
  } catch {
    json = undefined;
  }
  const r = AgentTasks.safeParse(json);
  if (!r.success) return { ok: false, error: 'the importer agent wrote no task list Lamproom can read' };
  const raw = r.data
    .filter((t) => t.title.trim())
    .map((t) => ({
      title: t.title.trim(),
      ...(t.import_key && /^[\w.-]+$/.test(t.import_key) && text.includes(t.import_key) && { id: t.import_key }),
      ...((TASK_TYPES as readonly string[]).includes(t.type!) && { type: t.type as TaskType }),
      ...(t.parent && /^[\w.-]+$/.test(t.parent) && text.includes(t.parent) && { parentId: t.parent }),
      ...(t.body?.trim() && { body: t.body.trim() }),
      ...(t.acceptance_criteria && { acceptanceCriteria: t.acceptance_criteria }),
      ...(t.non_goals && { nonGoals: t.non_goals }),
    }));
  if (!raw.length) return { ok: false, error: 'the importer agent found no task' };
  try {
    const ticked = tickedKeys(text); // the agent sees no boxes; a task the parser reads as ticked is done
    const tasks = keyMarkdownTasks(raw, SOURCE).map((t) => (ticked.has(t.importKey) ? { ...t, extras: { ...t.extras, statusCategory: 'done' } } : t));
    return { ok: true, tasks };
  } catch (e) {
    return { ok: false, error: `the importer agent's tasks: ${(e as Error).message}` };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts importing a backlog into `project`; the import row's id comes back at once, and `finished` settles when its
 * tasks are saved (or the import failed). The importer's run takes the repo's folder lock like any run, so while
 * another run works there the parser reads the backlog.
 */
export async function startBacklogImport(
  db: LamproomDb,
  dataDir: string,
  runsDir: string,
  project: Project,
  input: ImportInput,
  { start = startRun, look = lookRun(runsDir), stop = (run) => void stopRun(runsDir, run), pollMs = 2000, maxMs = 10 * 60 * 1000 }: ImportDeps = {},
): Promise<BacklogImportStarted> {
  const read = textOf(project, input);
  if (!read.ok) return read;
  const text = read.text;
  const at = read.path;
  if (!text.trim()) return bad('the backlog is empty');

  const claim = claimImport(db, project.id, SOURCE, new Date());
  const importId = claim.row.id;
  // Another process (the app or a terminal) is importing this project's backlog: this is that import.
  if (claim.reused) return { ok: true, importId, finished: importEnded(db, importId, pollMs).then(() => undefined), reused: true };

  const save = (parsed: ParsedTask[], note?: string) => {
    // Where the backlog lives, so landing a task knows which file to tick; a re-import says it afresh.
    const tasks = at === undefined ? parsed : parsed.map((t) => ({ ...t, extras: { ...t.extras, path: at } }));
    const { created, updated } = upsertTasks(db, project.id, SOURCE, tasks, new Date());
    updateImportProgress(db, importId, { created, updated, pages: 1 });
    finishImport(db, importId, 'done', note === undefined ? {} : { note });
    // A pasted backlog names no file; one read from a file (in the repo, or on this machine) is now safe to delete.
    const file = input.path ?? input.fileName;
    if (file !== undefined) addNotice(db, { projectId: project.id, kind: 'delete-backlog', file, location: input.path !== undefined ? 'repo' : 'machine', tasks: created + updated });
  };
  const byParser = (why: string) => {
    const tasks = parseMarkdown(text, SOURCE);
    if (!tasks.length) return finishImport(db, importId, 'failed', { error: `${why}, and the parser found no task in the backlog either` });
    save(tasks, `read by the parser: ${why}`);
  };

  // ponytail: the run is watched from this server's memory, so a restart mid-run drops it; the next server start
  // marks the row failed (`failRunningImports`) if this process is gone, and the user imports again.
  const finished = (async () => {
    try {
      const dir = join(dataDir, 'internal');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'backlog-importer.yaml'), internalFlowText('backlog-importer', readAppSettings(dataDir).internal['backlog-importer']));
      const r = await start(runsDir, dir, { flow: 'backlog-importer', folder: project.repoPath, task: text, allowDirty: true }, dataDir);
      if (!r.ok) return byParser(`the importer agent did not start: ${r.error}`);

      const until = Date.now() + maxMs;
      for (;;) {
        const run = look(r.name);
        if (!run) return byParser('the importer’s run is gone');
        if (run.status === 'paused') return byParser('the importer’s run paused');
        if (run.status === 'failed') return byParser('the importer agent failed');
        if (run.status === 'done') {
          const out = agentTasks(run.output ?? '', text);
          return out.ok ? save(out.tasks) : byParser(out.error);
        }
        // Given up on: stopped, so it doesn't hold the folder that a knowledge build or an analysis waits for.
        const giveUp = run.status === 'waiting' ? 'asked a question' : Date.now() >= until ? `took longer than ${maxMs / 60000} minutes` : undefined;
        if (giveUp) {
          stop(r.name);
          return byParser(`the importer agent ${giveUp}; its run was stopped`);
        }
        await sleep(pollMs);
      }
    } catch (e) {
      // The upsert is one transaction: nothing was saved.
      finishImport(db, importId, 'failed', { error: (e as Error).message });
    }
  })();
  return { ok: true, importId, finished, reused: false };
}

/** What the parser reads in `text`: how many tasks, and the first three titles (the wizard's preview of a backlog). */
export function previewBacklog(text: string): { tasks: number; titles: string[] } {
  const tasks = parseMarkdown(text, SOURCE);
  return { tasks: tasks.length, titles: tasks.slice(0, 3).map((t) => t.title) };
}
