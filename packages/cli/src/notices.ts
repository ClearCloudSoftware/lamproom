/** Notes a project shows until the user dismisses them, in the `project_notices` table. */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { LamproomDb } from './db.ts';
import { projectNoticesTable as N } from './schema.ts';

/** `delete-backlog`: a backlog file was imported and can now be deleted, in the repo or elsewhere on the machine. */
export interface Notice { id: string; projectId: string; kind: 'delete-backlog'; file: string; location: 'repo' | 'machine'; tasks: number; at: string }

/** Replaces the project's notice of the same kind, file and location, so importing a file again leaves one note with the new count. */
export function addNotice(db: LamproomDb, n: Omit<Notice, 'id' | 'at'>, now: Date = new Date()): Notice {
  const notice: Notice = { ...n, id: randomUUID(), at: now.toISOString() };
  db.transaction((tx) => {
    tx.delete(N).where(and(eq(N.projectId, n.projectId), eq(N.kind, n.kind), eq(N.file, n.file), eq(N.location, n.location))).run();
    tx.insert(N).values(notice).run();
  });
  return notice;
}

/** Oldest first; every project's when `projectId` is omitted. */
export function listNotices(db: LamproomDb, projectId?: string): Notice[] {
  return db.select().from(N).where(projectId === undefined ? undefined : eq(N.projectId, projectId)).orderBy(asc(N.at), asc(N.id)).all();
}

/** False when the project has no such notice. */
export function dismissNotice(db: LamproomDb, projectId: string, id: string): boolean {
  return db.delete(N).where(and(eq(N.projectId, projectId), eq(N.id, id))).returning({ id: N.id }).all().length > 0;
}
