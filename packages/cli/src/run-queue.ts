/**
 * One line for every `lr-run-flow` on this machine: a `run_queue` table in the data folder's `lamproom.db`, so that
 * "Runs at once" (the app setting `maxRuns`) holds across flows. No worker: each host enqueues its due runs, and
 * claims a slot for the first of them each time it looks. First come, first served by `queuedAt`.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { and, asc, eq, inArray, max, ne, sql } from 'drizzle-orm';
import { openDb } from './db.ts';
import { runQueueTable as Q } from './schema.ts';

export interface QueueEntry { runDir: string; run: number }
export interface RunQueue {
  /** Joins the line; joining again does nothing. */
  enqueue(e: QueueEntry): void;
  /** True when `e` may run now: it holds a slot, or it is first in line and one is free. `cap` 0: no limit. */
  claim(e: QueueEntry, cap: number): boolean;
  /** Leaves the line, or frees the slot. */
  release(e: QueueEntry): void;
  /** Every row of this host. */
  releaseAll(): void;
}

const idOf = (e: QueueEntry) => `${e.runDir}#${e.run}`;

/** Whether a process exists; EPERM means it does, and is somebody else's (as flow-logs.ts's `alive`). */
function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function openRunQueue(dataDir: string, self: { pid: number; alive(pid: number): boolean } = { pid: process.pid, alive: exists }): RunQueue {
  const db = openDb(join(dataDir, 'lamproom.db'));
  const host = randomUUID();
  // Both of these run inside an immediate transaction, so two hosts never read the same line and each act on it.
  const joinLine = (e: QueueEntry) => {
    // Strictly after every row there is, even within one millisecond: first come, first served must not fall back to ids.
    const last = db.select({ at: max(Q.queuedAt) }).from(Q).get()?.at ?? 0;
    db.insert(Q).values({ id: idOf(e), host, pid: self.pid, state: 'queued', queuedAt: Math.max(Date.now(), last + 1) }).onConflictDoNothing().run();
  };
  const sweep = () => {
    // ponytail: a reused pid keeps a dead host's rows; compare its start time (processStart) if that bites
    const pids = db.selectDistinct({ pid: Q.pid }).from(Q).where(ne(Q.pid, self.pid)).all().map((r) => r.pid);
    const gone = pids.filter((p) => !self.alive(p));
    if (gone.length) db.delete(Q).where(inArray(Q.pid, gone)).run();
  };
  return {
    enqueue: (e) => db.transaction(() => joinLine(e), { behavior: 'immediate' }),
    claim: (e, cap) =>
      db.transaction(
        () => {
          sweep();
          joinLine(e); // a row swept with a dead host's (the same run, resumed) joins the line again
          const id = idOf(e);
          if (db.select({ s: Q.state }).from(Q).where(eq(Q.id, id)).get()?.s === 'running') return true;
          if (cap > 0 && db.select({ n: sql<number>`count(*)` }).from(Q).where(eq(Q.state, 'running')).get()!.n >= cap) return false;
          const first = db.select({ id: Q.id }).from(Q).where(eq(Q.state, 'queued')).orderBy(asc(Q.queuedAt), asc(Q.id)).limit(1).get();
          if (first?.id !== id) return false;
          db.update(Q).set({ state: 'running' }).where(eq(Q.id, id)).run();
          return true;
        },
        { behavior: 'immediate' },
      ),
    release: (e) => void db.delete(Q).where(and(eq(Q.id, idOf(e)), eq(Q.host, host))).run(),
    releaseAll: () => void db.delete(Q).where(eq(Q.host, host)).run(),
  };
}
