/** Whether a project's ready-for-agent cards start by themselves, and how many of its cards may be in progress at once (`ready_starts`). */
import { eq } from 'drizzle-orm';
import type { LamproomDb } from './db.ts';
import { readyStartsTable as T } from './schema.ts';

export interface ReadyStart { auto: boolean; cap: number }
export const MAX_CAP = 10;
/** A project with no row: its cards wait for Start, as they did before the dispatcher. A new project gets `NEW_PROJECT`. */
export const WAIT: ReadyStart = { auto: false, cap: 2 };
export const NEW_PROJECT: ReadyStart = { auto: true, cap: 2 };

export function readReadyStart(db: LamproomDb, projectId: string): ReadyStart {
  const r = db.select().from(T).where(eq(T.projectId, projectId)).get();
  return r ? { auto: r.auto, cap: r.cap } : WAIT;
}

/** Saves the fields given over what the project has now. */
export function writeReadyStart(db: LamproomDb, projectId: string, edit: Partial<ReadyStart>): void {
  const next = { ...readReadyStart(db, projectId), ...edit };
  db.insert(T).values({ projectId, ...next }).onConflictDoUpdate({ target: T.projectId, set: next }).run();
}

/** What's wrong with `edit`, or undefined. */
export const readyStartError = (edit: Partial<ReadyStart>): string | undefined =>
  edit.cap !== undefined && !(Number.isInteger(edit.cap) && edit.cap >= 1 && edit.cap <= MAX_CAP) ? `runs at once: a whole number from 1 to ${MAX_CAP}` : undefined;

/** How a project's ready-for-agent cards start, in words: for `lr-project set` and the board. */
export const readyStartLine = (r: ReadyStart): string => (r.auto ? `cards start by themselves, ${r.cap} at a time` : 'each card waits for Start');
