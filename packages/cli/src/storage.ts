/**
 * The task + import storage module.
 *
 * Only this module calls `.insert()` / `.select()` / `.update()` / `.delete()`
 * against the tasks and imports tables. API routes and the intake service
 * call these functions; no SQL leaks past this seam.
 *
 * Every mutation respects the trust-boundary rule from the TaskSource spec:
 * ParsedTask content is data, never instructions. Errors passed to
 * `finishImport({ error })` are expected to be already redacted — callers
 * run tokens through `redactJiraTokens` before passing the message in.
 */

import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { canMove, columnOf } from '@lamproom/core';
import type { ParsedTask, StatusId } from '@lamproom/core';
import type { LamproomDb } from './db.ts';
import type { RunStatus } from './flow-logs.ts';
import { alive } from './lock.ts';
import {
  importsTable,
  projectNoticesTable,
  taskTypeFlowsTable,
  readyStartsTable,
  taskSourcesTable,
  tasksTable,
  type ImportRow,
  type ImportState,
  type TaskRow,
} from './schema.ts';

export { openDb, type LamproomDb } from './db.ts';

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export function upsertTask(
  db: LamproomDb,
  projectId: string,
  sourceId: string,
  task: ParsedTask,
  now: Date,
): 'created' | 'updated' {
  assertImportKey(task.importKey);
  const nowIso = now.toISOString();
  const existing = getTask(db, projectId, sourceId, task.importKey);
  if (existing === undefined) {
    db.insert(tasksTable)
      .values({
        projectId,
        sourceId,
        importKey: task.importKey,
        title: task.title,
        body: task.body ?? null,
        labels: task.labels ?? [],
        assignees: task.assignees ?? [],
        extras: task.extras ?? {},
        acceptance: task.acceptanceCriteria ?? [],
        nonGoals: task.nonGoals ?? [],
        hint: task._hint,
        type: task.type ?? 'task',
        parentKey: task.parentKey ?? null,
        status: task.extras?.statusCategory === 'done' ? 'done' : 'backlog',
        importedAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    return 'created';
  }
  db.update(tasksTable)
    .set({
      title: task.title,
      body: task.body ?? null,
      labels: task.labels ?? [],
      assignees: task.assignees ?? [],
      extras: task.extras ?? {},
      acceptance: task.acceptanceCriteria ?? [],
      nonGoals: task.nonGoals ?? [],
      hint: task._hint,
      type: task.type ?? 'task',
      parentKey: task.parentKey ?? null,
      updatedAt: nowIso,
    })
    .where(
      and(
        eq(tasksTable.projectId, projectId),
        eq(tasksTable.sourceId, sourceId),
        eq(tasksTable.importKey, task.importKey),
      ),
    )
    .run();
  return 'updated';
}

export function upsertTasks(
  db: LamproomDb,
  projectId: string,
  sourceId: string,
  tasks: ParsedTask[],
  now: Date,
): { created: number; updated: number } {
  let created = 0;
  let updated = 0;
  db.transaction((tx) => {
    for (const task of tasks) {
      const result = upsertTask(tx, projectId, sourceId, task, now);
      if (result === 'created') created++;
      else updated++;
    }
  });
  return { created, updated };
}

export interface ListTasksOptions {
  sourceId?: string;
  limit?: number;
  offset?: number;
}

export function listTasks(db: LamproomDb, projectId: string, opts: ListTasksOptions): TaskRow[] {
  const q = db
    .select()
    .from(tasksTable)
    .where(
      opts.sourceId !== undefined
        ? and(eq(tasksTable.projectId, projectId), eq(tasksTable.sourceId, opts.sourceId))
        : eq(tasksTable.projectId, projectId),
    )
    // The key breaks ties: one import's tasks share updatedAt, and offset paging must not show one twice or skip one.
    .orderBy(desc(tasksTable.updatedAt), asc(tasksTable.sourceId), asc(tasksTable.importKey))
    .$dynamic();
  if (opts.limit !== undefined) q.limit(opts.limit);
  if (opts.offset !== undefined) q.offset(opts.offset);
  return q.all();
}

export function getTask(
  db: LamproomDb,
  projectId: string,
  sourceId: string,
  importKey: string,
): TaskRow | undefined {
  return db
    .select()
    .from(tasksTable)
    .where(
      and(
        eq(tasksTable.projectId, projectId),
        eq(tasksTable.sourceId, sourceId),
        eq(tasksTable.importKey, importKey),
      ),
    )
    .get();
}

function childrenOf(db: LamproomDb, projectId: string, sourceId: string, key: string): TaskRow[] {
  return db
    .select()
    .from(tasksTable)
    .where(
      and(
        eq(tasksTable.projectId, projectId),
        eq(tasksTable.sourceId, sourceId),
        eq(tasksTable.parentKey, key),
      ),
    )
    .all();
}

/**
 * Where a card sits. A container follows the children that fit its level: an epic its
 * stories (each by its own tasks and bugs) and its direct tasks and bugs, a story its
 * tasks and bugs. Nothing recurses past two levels, so a cyclic parentKey cannot loop.
 */
function columnFor(db: LamproomDb, t: TaskRow): StatusId {
  if (t.type === 'task' || t.type === 'bug') return t.status;
  const kids = childrenOf(db, t.projectId, t.sourceId, t.importKey);
  const childColumns = kids.flatMap((k): StatusId[] => {
    if (k.type === 'task' || k.type === 'bug') return [k.status];
    if (t.type === 'epic' && k.type === 'story') return [columnFor(db, k)];
    return [];
  });
  return columnOf(t.type, t.status, childColumns);
}

const taskIs = (projectId: string, sourceId: string, importKey: string) =>
  and(eq(tasksTable.projectId, projectId), eq(tasksTable.sourceId, sourceId), eq(tasksTable.importKey, importKey));

/** A run started from the card: the task remembers its workspace and run, and is in progress. Returns how many rows changed (0: no such task). */
export function linkTaskRun(
  db: LamproomDb,
  projectId: string,
  sourceId: string,
  importKey: string,
  link: { workspace: string; run: string },
): number {
  return db
    .update(tasksTable)
    .set({ workspace: link.workspace, run: link.run, status: 'in progress', held: null, updatedAt: new Date().toISOString() })
    .where(taskIs(projectId, sourceId, importKey))
    .run().changes;
}

/**
 * Takes the card `t` for a start: one guarded UPDATE to `in progress` with no run, which is how a starting card looks.
 * Of two starts at once (a press of Start and the dispatcher) only one gets it. False when the card has left `t`'s status.
 */
export function claimTask(db: LamproomDb, t: TaskRow): boolean {
  return db.update(tasksTable)
    .set({ status: 'in progress', run: null, held: null, updatedAt: new Date().toISOString() })
    .where(and(taskIs(t.projectId, t.sourceId, t.importKey), eq(tasksTable.status, t.status)))
    .run().changes > 0;
}

/** Puts a card `claimTask` took back as `t` was, when its start was refused, saying why in `held`. */
export function releaseTask(db: LamproomDb, t: TaskRow, held: string | null): void {
  db.update(tasksTable)
    .set({ status: t.status, run: t.run, held, updatedAt: new Date().toISOString() })
    .where(and(taskIs(t.projectId, t.sourceId, t.importKey), eq(tasksTable.status, 'in progress'), isNull(tasksTable.run)))
    .run();
}

/**
 * At server start: a card left starting (claimed, never linked) by a restart goes to backlog, so nothing starts it
 * again by itself. Its run may have started anyway, so `held` says to look at Runs first. Returns how many.
 */
export function releaseStarting(db: LamproomDb): number {
  return db.update(tasksTable)
    .set({ status: 'backlog', held: 'Lamproom restarted while starting it: check Runs before you start it again', updatedAt: new Date().toISOString() })
    .where(and(eq(tasksTable.status, 'in progress'), isNull(tasksTable.run)))
    .run().changes;
}

/** A project's cards in `status`, the longest there first (`updatedAt` changes on every move). */
export function tasksIn(db: LamproomDb, projectId: string, status: StatusId): TaskRow[] {
  return db.select().from(tasksTable).where(and(eq(tasksTable.projectId, projectId), eq(tasksTable.status, status))).orderBy(asc(tasksTable.updatedAt)).all();
}

/**
 * Moves each `in progress` task whose run ended (done, failed, dismissed, or its folder gone) to `ready-for-human`,
 * or to `needs-context` when the run failed at its first step: the flow's triage turned the task away (`turnedAway`
 * names that step). Each move is its own guarded UPDATE, so a card someone moved, or linked to a newer run, while the status was read is left alone.
 * `runStatus` is `flow-logs.ts`'s, over the runs folder the run was started in. Returns the cards it moved, as they are now.
 */
export function settleTaskRuns(
  db: LamproomDb,
  projectId: string,
  runStatus: (run: string) => RunStatus | 'dismissed' | undefined,
  turnedAway: (run: string) => string | undefined = () => undefined,
): TaskRow[] {
  const rows = db
    .select()
    .from(tasksTable)
    .where(and(eq(tasksTable.projectId, projectId), eq(tasksTable.status, 'in progress'), isNotNull(tasksTable.run)))
    .all();
  const settled: TaskRow[] = [];
  for (const t of rows) {
    const status = runStatus(t.run!);
    if (status !== undefined && status !== 'done' && status !== 'failed' && status !== 'dismissed') continue;
    const step = status === 'failed' ? turnedAway(t.run!) : undefined;
    const set = step === undefined
      ? { status: 'ready-for-human' as const, updatedAt: new Date().toISOString() }
      : { status: 'needs-context' as const, held: `${step} turned it away: its run says why`, updatedAt: new Date().toISOString() };
    const changed = db.update(tasksTable)
      .set(set)
      .where(and(taskIs(projectId, t.sourceId, t.importKey), eq(tasksTable.status, 'in progress'), eq(tasksTable.run, t.run!)))
      .run().changes;
    if (changed > 0) settled.push({ ...t, ...set });
  }
  return settled;
}

/** The cards linked to a task workspace, whatever their status or source. */
export function tasksOfWorkspace(db: LamproomDb, projectId: string, workspace: string): TaskRow[] {
  return db.select().from(tasksTable).where(and(eq(tasksTable.projectId, projectId), eq(tasksTable.workspace, workspace))).all();
}

/** A workspace landed or got its pull request: its task or tasks are done, with the pull request's address when given. Returns how many rows changed. It finishes every card linked to that workspace, whatever its status. */
export function finishWorkspaceTask(db: LamproomDb, projectId: string, workspace: string, pr?: string): number {
  return db
    .update(tasksTable)
    .set({ status: 'done', updatedAt: new Date().toISOString(), ...(pr !== undefined && { pr }) })
    .where(and(eq(tasksTable.projectId, projectId), eq(tasksTable.workspace, workspace)))
    .run().changes;
}

export type MoveResult =
  | { ok: true; task: TaskRow; moved: boolean }
  | { ok: false; code: 404 | 409; error: string };

/** Move a card to a board status, if the rules allow it. */
export function moveTask(
  db: LamproomDb,
  projectId: string,
  sourceId: string,
  importKey: string,
  to: StatusId,
): MoveResult {
  const t = getTask(db, projectId, sourceId, importKey);
  if (t === undefined) return { ok: false, code: 404, error: `task not found: ${importKey}` };
  const why = canMove(t.type, columnFor(db, t), to);
  if (why === 'same') return { ok: true, task: t, moved: false };
  if (why !== '') return { ok: false, code: 409, error: why };
  db.update(tasksTable)
    .set({ status: to, held: null, updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(tasksTable.projectId, projectId),
        eq(tasksTable.sourceId, sourceId),
        eq(tasksTable.importKey, importKey),
      ),
    )
    .run();
  return { ok: true, task: getTask(db, projectId, sourceId, importKey)!, moved: true };
}

export function deleteTasks(db: LamproomDb, projectId: string, sourceId: string): number {
  const rows = db
    .delete(tasksTable)
    .where(and(eq(tasksTable.projectId, projectId), eq(tasksTable.sourceId, sourceId)))
    .run();
  return rows.changes;
}

/** Every row a project owns (tasks, imports, its task source, notices, type flows), for when the project is removed. */
export function forgetProjectRows(db: LamproomDb, projectId: string): void {
  db.delete(tasksTable).where(eq(tasksTable.projectId, projectId)).run();
  db.delete(importsTable).where(eq(importsTable.projectId, projectId)).run();
  db.delete(taskSourcesTable).where(eq(taskSourcesTable.projectId, projectId)).run();
  db.delete(projectNoticesTable).where(eq(projectNoticesTable.projectId, projectId)).run();
  db.delete(taskTypeFlowsTable).where(eq(taskTypeFlowsTable.projectId, projectId)).run();
  db.delete(readyStartsTable).where(eq(readyStartsTable.projectId, projectId)).run();
}

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

export function recordImport(
  db: LamproomDb,
  projectId: string,
  sourceId: string,
  startedAt: Date,
  pid: number | null,
): ImportRow {
  const id = randomUUID();
  db.insert(importsTable)
    .values({
      id,
      projectId,
      sourceId,
      startedAt: startedAt.toISOString(),
      endedAt: null,
      state: 'running',
      created: 0,
      updated: 0,
      skipped: 0,
      pages: 0,
      error: null,
      note: null,
      pid,
    })
    .run();
  const row = getImport(db, id);
  if (row === undefined) throw new Error('recordImport: failed to read back the row just written');
  return row;
}

/** A `running` import older than this is gone, whatever its pid says: a loop gives up in 5 minutes (Jira) or 10 (markdown). */
export const IMPORT_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Whether the import's owner is gone: no pid (a row from before the column), a pid no process has, or a row older than
 * `IMPORT_MAX_AGE_MS`. The one test the claim, the start-up sweep and a waiting start all use.
 *
 * ponytail: a pid that another process took after a crash looks alive, so a dead import can hold its project's source
 * for up to `IMPORT_MAX_AGE_MS`; store the process start time next to the pid if an hour is too long.
 */
const ownerGone = (row: ImportRow, now = Date.now()): boolean =>
  row.pid === null || !alive(row.pid) || now - Date.parse(row.startedAt) > IMPORT_MAX_AGE_MS;

/** Ends the running imports `ids` as failed. Only a row still `running` changes: an owner that finished a moment ago keeps its `done`. */
export function failRunning(db: LamproomDb, ids: string[], error: string): number {
  if (ids.length === 0) return 0;
  return db
    .update(importsTable)
    .set({ state: 'failed', endedAt: new Date().toISOString(), error })
    .where(and(eq(importsTable.state, 'running'), inArray(importsTable.id, ids)))
    .run().changes;
}

/**
 * Starts an import of `sourceId` into `projectId`, or says one is already running. One immediate transaction, so the
 * app and a terminal command (two processes on one database file) cannot both see no running row: a running row whose
 * owner is alive is returned as it is (`reused`); running rows whose owner is gone are failed (`its process is gone`),
 * and unless one was reused a new row owned by `pid` is inserted.
 */
export function claimImport(
  db: LamproomDb,
  projectId: string,
  sourceId: string,
  startedAt: Date,
  pid: number = process.pid,
): { row: ImportRow; reused: boolean } {
  return db.transaction(
    (tx) => {
      const running = findRunningImports(tx, projectId, sourceId);
      failRunning(tx, running.filter((r) => ownerGone(r)).map((r) => r.id), 'its process is gone');
      const live = running.find((r) => !ownerGone(r));
      return live !== undefined ? { row: live, reused: true } : { row: recordImport(tx, projectId, sourceId, startedAt, pid), reused: false };
    },
    { behavior: 'immediate' },
  );
}

/**
 * Resolves with the import's row once it is no longer running (`undefined` if the row is gone). A running import whose
 * owner has died is failed on the way (`its process is gone`), so a start that reused it does not wait for ever.
 */
export async function importEnded(db: LamproomDb, id: string, pollMs = 500): Promise<ImportRow | undefined> {
  for (;;) {
    let row = getImport(db, id);
    if (row?.state === 'running' && ownerGone(row)) {
      failRunning(db, [id], 'its process is gone');
      row = getImport(db, id);
    }
    if (row?.state !== 'running') return row;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

export interface ImportDelta {
  created?: number;
  updated?: number;
  skipped?: number;
  pages?: number;
}

export function updateImportProgress(db: LamproomDb, id: string, delta: ImportDelta): void {
  db.update(importsTable)
    .set({
      created: sql`${importsTable.created} + ${delta.created ?? 0}`,
      updated: sql`${importsTable.updated} + ${delta.updated ?? 0}`,
      skipped: sql`${importsTable.skipped} + ${delta.skipped ?? 0}`,
      pages: sql`${importsTable.pages} + ${delta.pages ?? 0}`,
    })
    .where(eq(importsTable.id, id))
    .run();
}

export function finishImport(
  db: LamproomDb,
  id: string,
  state: Exclude<ImportState, 'running'>,
  opts: { error?: string; note?: string } = {},
): void {
  db.update(importsTable)
    .set({
      state,
      endedAt: new Date().toISOString(),
      error: opts.error ?? null,
      note: opts.note ?? null,
    })
    // A running import only: one failed for its owner meanwhile (a restart, or its process looked gone) stays failed.
    .where(and(eq(importsTable.id, id), eq(importsTable.state, 'running')))
    .run();
}

/**
 * At server start: a `running` row whose owner is gone (see `ownerGone`) ends as failed. A live owner's import, such as a
 * terminal command's, keeps running.
 */
export function failRunningImports(db: LamproomDb, why: string): number {
  const rows = db.select().from(importsTable).where(eq(importsTable.state, 'running')).all();
  return failRunning(db, rows.filter((r) => ownerGone(r)).map((r) => r.id), why);
}

export function getImport(db: LamproomDb, id: string): ImportRow | undefined {
  return db.select().from(importsTable).where(eq(importsTable.id, id)).get();
}

function findRunningImports(db: LamproomDb, projectId: string, sourceId: string): ImportRow[] {
  return db
    .select()
    .from(importsTable)
    .where(
      and(
        eq(importsTable.projectId, projectId),
        eq(importsTable.sourceId, sourceId),
        eq(importsTable.state, 'running'),
      ),
    )
    .orderBy(asc(importsTable.startedAt))
    .all();
}

/** The running import of `sourceId` in `projectId` whose owner is alive, if any: what a second start would reuse. */
export function findLiveImport(db: LamproomDb, projectId: string, sourceId: string): ImportRow | undefined {
  return findRunningImports(db, projectId, sourceId).find((r) => !ownerGone(r));
}

export function listImports(
  db: LamproomDb,
  projectId: string,
  opts: { limit?: number } = {},
): ImportRow[] {
  const q = db
    .select()
    .from(importsTable)
    .where(eq(importsTable.projectId, projectId))
    .orderBy(desc(importsTable.startedAt))
    .$dynamic();
  if (opts.limit !== undefined) q.limit(opts.limit);
  return q.all();
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function assertImportKey(key: string): void {
  if (typeof key !== 'string' || key.trim() === '') {
    throw new Error('upsert: importKey must be a non-empty, non-whitespace string');
  }
  if (/\s/.test(key)) {
    throw new Error(`upsert: importKey must not contain whitespace (got '${key}')`);
  }
}
