/** A project's one task source, in the `task_sources` table: set replaces it, clear leaves the project with none. */
import { eq } from 'drizzle-orm';
import type { LamproomDb } from './db.ts';
import { taskSourcesTable as T } from './schema.ts';
import type { Every, TaskSource } from './task-source-rules.ts';

export { describeChoice, EVERY, type Every, type TaskChoice, TaskChoiceSchema, type TaskSource } from './task-source-rules.ts';

export function setTaskSource(db: LamproomDb, projectId: string, s: TaskSource, now: Date): void {
  const row = {
    projectId,
    kind: s.kind,
    label: s.label,
    jql: s.kind === 'jira' ? s.jql : null,
    sync: s.kind === 'jira' ? s.sync : null,
    everyMin: s.kind === 'jira' ? s.everyMin : null,
    lastSyncAt: null,
    setAt: now.toISOString(),
  };
  db.insert(T).values(row).onConflictDoUpdate({ target: T.projectId, set: row }).run();
}

export function readTaskSource(db: LamproomDb, projectId: string): (TaskSource & { lastSyncAt: string | null }) | undefined {
  const r = db.select().from(T).where(eq(T.projectId, projectId)).get();
  if (!r) return undefined;
  if (r.kind === 'markdown') return { kind: 'markdown', label: r.label, lastSyncAt: r.lastSyncAt };
  return { kind: 'jira', label: r.label, jql: r.jql!, sync: r.sync!, everyMin: r.everyMin as Every, lastSyncAt: r.lastSyncAt };
}

/** Automatic Jira sources never synced, or last synced at least their interval before `now`. */
export function dueJiraSyncs(db: LamproomDb, now: Date): { projectId: string; jql: string }[] {
  return db.select().from(T).all()
    .filter((r) => r.kind === 'jira' && r.sync === 'auto'
      && (!r.lastSyncAt || now.getTime() - Date.parse(r.lastSyncAt) >= r.everyMin! * 60_000))
    .map((r) => ({ projectId: r.projectId, jql: r.jql! }));
}

export function markSynced(db: LamproomDb, projectId: string, at: Date): void {
  db.update(T).set({ lastSyncAt: at.toISOString() }).where(eq(T.projectId, projectId)).run();
}

export function clearTaskSource(db: LamproomDb, projectId: string): void {
  db.delete(T).where(eq(T.projectId, projectId)).run();
}
