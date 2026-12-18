/**
 * Lamproom's SQLite schema.
 *
 * Ten tables: `tasks` (imported tickets), `imports` (history of import
 * runs, counters, state), `memories` (project memory, memory.ts), `run_queue` (run-queue.ts), `flow_versions` (flow-versions.ts)
 * `plugins` (the skills library, library.ts), `task_sources` (a project's one task source, task-sources.ts)
 * `project_notices` (things to tell the user about a project, notices.ts), `task_type_flows` (the flow each task
 * type runs in a project, type-flows.ts) and `ready_starts` (whether its ready-for-agent cards start by themselves, ready-starts.ts). Everything else in Lamproom still lives in
 * JSON (projects.json, settings.json, flow YAMLs, runs/ folders).
 *
 * Primary key on tasks is `(project_id, source_id, import_key)` — matches
 * the port's acceptance test: re-importing is an upsert on that triple,
 * and so a GitHub `github-42` and a Jira `kan-42` coexist on the same
 * project without colliding.
 *
 * JSON columns (`labels`, `assignees`, `extras`, `acceptance`, `non_goals`,
 * `hint`) use Drizzle's `text({ mode: 'json' })` which serialises/deserialises
 * for us on write/read.
 */

import { TASK_TYPES, type StatusId } from '@lamproom/core';
import type { Source } from './memory.ts';
import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const tasksTable = sqliteTable(
  'tasks',
  {
    projectId: text('project_id').notNull(),
    sourceId: text('source_id').notNull(),
    importKey: text('import_key').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    labels: text('labels', { mode: 'json' }).$type<string[]>().notNull().default([]),
    assignees: text('assignees', { mode: 'json' }).$type<string[]>().notNull().default([]),
    extras: text('extras', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    acceptance: text('acceptance', { mode: 'json' }).$type<string[]>().notNull().default([]),
    nonGoals: text('non_goals', { mode: 'json' }).$type<string[]>().notNull().default([]),
    hint: text('hint', { mode: 'json' }).$type<{ upstream?: string; titleSlug: string }>().notNull(),
    type: text('type', { enum: TASK_TYPES }).notNull().default('task'),
    parentKey: text('parent_key'),
    /** The Lamproom board status; never overwritten by a re-import. */
    status: text('status').$type<StatusId>().notNull().default('backlog'),
    /** The task workspace the card's run works in, the run's folder name, and the pull request's address; all null until a run starts or a PR opens. A re-import keeps them. */
    workspace: text('workspace'),
    run: text('run'),
    pr: text('pr'),
    /** Why the card isn't running: a start that was refused or a run that triage turned away. Cleared when the card starts or moves. */
    held: text('held'),
    importedAt: text('imported_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.sourceId, t.importKey] }),
    index('tasks_by_project_updated').on(t.projectId, t.updatedAt),
    index('tasks_by_source').on(t.projectId, t.sourceId),
    index('tasks_by_parent').on(t.projectId, t.sourceId, t.parentKey),
  ],
);

export const importsTable = sqliteTable(
  'imports',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    sourceId: text('source_id').notNull(),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    state: text('state', { enum: ['running', 'done', 'failed', 'cancelled'] }).notNull(),
    created: integer('created').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    pages: integer('pages').notNull().default(0),
    error: text('error'),
    /** How the import read its source when that is worth saying, e.g. the markdown parser standing in for the importer agent. */
    note: text('note'),
    /** The process running the import (the app server or a terminal command). Null on rows from before this column: its owner counts as dead. */
    pid: integer('pid'),
  },
  (t) => [index('imports_by_project').on(t.projectId, t.startedAt)],
);

/** A project's memory notes (memory.ts): one column per field of `Memory`, `source` as JSON. */
export const memoriesTable = sqliteTable(
  'memories',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    text: text('text').notNull(),
    source: text('source', { mode: 'json' }).$type<Source>().notNull(),
    at: text('at').notNull(),
  },
  (t) => [index('memories_by_project').on(t.projectId)],
);

/** The runs on this machine, in line for a slot or holding one (run-queue.ts). */
export const runQueueTable = sqliteTable(
  'run_queue',
  {
    id: text('id').primaryKey(), // `${runDir}#${run}`
    host: text('host').notNull(), // one lr-run-flow host: a random id per openRunQueue
    pid: integer('pid').notNull(), // that host's process, so its rows go once it has gone
    state: text('state', { enum: ['queued', 'running'] }).notNull(),
    queuedAt: integer('queued_at').notNull(), // ms; the line's order, then id
  },
  (t) => [index('run_queue_by_state').on(t.state, t.queuedAt)],
);

/** Every saved text of a recipe, numbered per file (flow-versions.ts). */
export const flowVersionsTable = sqliteTable(
  'flow_versions',
  {
    path: text('path').notNull(), // the recipe's absolute path
    version: integer('version').notNull(), // 1, 2, 3… per path
    hash: text('hash').notNull(), // versionOf(text)
    text: text('text').notNull(),
    savedAt: text('saved_at').notNull(), // ISO
    by: text('by', { enum: ['designer', 'disk'] }).notNull(), // saved in the designer, or found changed on disk
  },
  (t) => [primaryKey({ columns: [t.path, t.version] })],
);

/** The skills library's installed plugins (library.ts): one row per plugin, its files in <data>/skills/<name>/<commit>/. */
export const pluginsTable = sqliteTable('plugins', {
  name: text('name').primaryKey(), // the folder under <data>/skills/ and the prefix of /<name>:<skill>
  url: text('url').notNull(), // what it was installed from
  commit: text('commit').notNull(), // the installed commit: <data>/skills/<name>/<commit>/
  installedAt: text('installed_at').notNull(),
  latest: text('latest'), // the remote's HEAD at the last Check for updates; null until then
  checkedAt: text('checked_at'),
});

/** The flow a project runs for a task type (type-flows.ts); a type with no row runs the project's default flow. */
export const taskTypeFlowsTable = sqliteTable(
  'task_type_flows',
  {
    projectId: text('project_id').notNull(),
    type: text('type', { enum: ['task', 'bug'] }).notNull(),
    flow: text('flow').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.type] })],
);

/** Whether a project's ready-for-agent cards start by themselves, and how many of its cards may be in progress at once (ready-starts.ts). No row: they wait for Start. */
export const readyStartsTable = sqliteTable('ready_starts', {
  projectId: text('project_id').primaryKey(),
  auto: integer('auto', { mode: 'boolean' }).notNull(),
  cap: integer('cap').notNull(),
});

/** A project's one task source (task-sources.ts): where its tasks come from; no row means it has none yet. */
export const taskSourcesTable = sqliteTable('task_sources', {
  projectId: text('project_id').primaryKey(),
  kind: text('kind', { enum: ['markdown', 'jira', 'github'] }).notNull(),
  label: text('label').notNull(), // what the project shows: a path, a file name, a Jira key, a GitHub owner/repo
  jql: text('jql'), // Jira only
  fromMachine: integer('from_machine', { mode: 'boolean' }), // Markdown only: true when the file came from this machine, not the repo
  sync: text('sync', { enum: ['auto', 'manual'] }), // Jira and GitHub
  everyMin: integer('every_min'), // Jira and GitHub: minutes between automatic syncs
  lastSyncAt: text('last_sync_at'),
  setAt: text('set_at').notNull(),
});

/** Notes a project shows until dismissed (notices.ts), e.g. the backlog file it can now delete. */
export const projectNoticesTable = sqliteTable(
  'project_notices',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    kind: text('kind', { enum: ['delete-backlog'] }).notNull(),
    file: text('file').notNull(),
    location: text('location', { enum: ['repo', 'machine'] }).notNull(),
    tasks: integer('tasks').notNull(),
    at: text('at').notNull(),
  },
  (t) => [index('notices_by_project').on(t.projectId)],
);

export type TaskRow = typeof tasksTable.$inferSelect;
export type NewTaskRow = typeof tasksTable.$inferInsert;
export type ImportRow = typeof importsTable.$inferSelect;
export type NewImportRow = typeof importsTable.$inferInsert;
export type ImportState = ImportRow['state'];
export type PluginRow = typeof pluginsTable.$inferSelect;

/** The latest state of each subscription window per agent CLI (plan-usage-store.ts): written by runs and by the on-demand probe. */
export const planUsageTable = sqliteTable(
  'plan_usage',
  {
    agent: text('agent').notNull(), // 'claude-code' now; 'codex' once its adapter exists
    window: text('window').notNull(), // 'five_hour', 'seven_day', … or 'model:<display_name>'
    usedPct: real('used_pct'), // null: not reported
    resetsAt: text('resets_at'),
    label: text('label'), // the server's display name, for model-scoped windows
    source: text('source', { enum: ['run', 'probe'] }).notNull(),
    seenAt: text('seen_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.agent, t.window] })],
);
