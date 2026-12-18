/** The latest state of each subscription window, per agent CLI (`plan_usage`): runs write it, the plan meter reads it. */
import { sql } from 'drizzle-orm';
import type { PlanWindow } from '@lamproom/core';
import type { LamproomDb } from './db.ts';
import { planUsageTable as T } from './schema.ts';

export interface PlanRow { agent: string; id: string; usedPct: number | null; resetsAt: string | null; label: string | null; source: 'run' | 'probe'; seenAt: string }

/**
 * Upserts `windows` for `agent`, one row each. A row replaces the stored one only when its `seenAt` (ISO time, default now)
 * is the same or newer, so an out-of-order older write never overwrites a newer one.
 */
export function savePlanWindows(db: LamproomDb, agent: string, windows: PlanWindow[], source: 'run' | 'probe', seenAt = new Date().toISOString()): void {
  for (const w of windows) {
    const row = { usedPct: w.usedPct, resetsAt: w.resetsAt, label: w.label ?? null, source, seenAt };
    db.insert(T)
      .values({ agent, window: w.id, ...row })
      .onConflictDoUpdate({ target: [T.agent, T.window], set: row, setWhere: sql`${T.seenAt} <= excluded.seen_at` })
      .run();
  }
}

export const readPlanWindows = (db: LamproomDb): PlanRow[] =>
  db.select().from(T).all().map(({ window, ...r }) => ({ id: window, ...r }));
