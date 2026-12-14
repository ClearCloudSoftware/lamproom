/** A project's one task source, in the `task_sources` table: set replaces it, clear leaves the project with none. */
import { eq } from 'drizzle-orm';
import type { LamproomDb } from './db.ts';
import { taskSourcesTable as T } from './schema.ts';
import type { Every, TaskSource } from './task-source-rules.ts';

export { describeChoice, EVERY, type Every, type Synced, syncText, type TaskChoice, TaskChoiceSchema, type TaskSource } from './task-source-rules.ts';

export function setTaskSource(db: LamproomDb, projectId: string, s: TaskSource, now: Date): void {
  const row = {
    projectId,
    kind: s.kind,
    label: s.label,
    jql: s.kind === 'jira' ? s.jql : null,
    fromMachine: s.kind === 'markdown' && s.fromMachine ? true : null,
    sync: s.kind === 'markdown' ? null : s.sync,
    everyMin: s.kind === 'markdown' ? null : s.everyMin,
    lastSyncAt: null,
    setAt: now.toISOString(),
  };
  db.insert(T).values(row).onConflictDoUpdate({ target: T.projectId, set: row }).run();
}

export function readTaskSource(db: LamproomDb, projectId: string): (TaskSource & { lastSyncAt: string | null }) | undefined {
  const r = db.select().from(T).where(eq(T.projectId, projectId)).get();
  if (!r) return undefined;
  if (r.kind === 'markdown') return { kind: 'markdown', label: r.label, ...(r.fromMachine && { fromMachine: true as const }), lastSyncAt: r.lastSyncAt };
  if (r.kind === 'github') return { kind: 'github', label: r.label, sync: r.sync!, everyMin: r.everyMin as Every, lastSyncAt: r.lastSyncAt };
  return { kind: 'jira', label: r.label, jql: r.jql!, sync: r.sync!, everyMin: r.everyMin as Every, lastSyncAt: r.lastSyncAt };
}

/** What a due sync imports: a Jira query, or a GitHub repo's open issues. */
export type DueSync = { projectId: string; kind: 'jira'; jql: string } | { projectId: string; kind: 'github'; repo: string };

/** Automatic Jira and GitHub sources never synced, or last synced at least their interval before `now`. */
export function dueSyncs(db: LamproomDb, now: Date): DueSync[] {
  return db.select().from(T).all()
    .filter((r) => r.kind !== 'markdown' && r.sync === 'auto'
      && (!r.lastSyncAt || now.getTime() - Date.parse(r.lastSyncAt) >= r.everyMin! * 60_000))
    .map((r) => (r.kind === 'jira' ? { projectId: r.projectId, kind: 'jira', jql: r.jql! } : { projectId: r.projectId, kind: 'github', repo: r.label }));
}

export function markSynced(db: LamproomDb, projectId: string, at: Date): void {
  db.update(T).set({ lastSyncAt: at.toISOString() }).where(eq(T.projectId, projectId)).run();
}

export function clearTaskSource(db: LamproomDb, projectId: string): void {
  db.delete(T).where(eq(T.projectId, projectId)).run();
}
