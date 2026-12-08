/**
 * The Cost page's numbers, added up from the run folders (`docs/superpowers/specs/2026-12-06-costs-page-design.md`).
 * A run's whole cost counts on the local day it started, as the budget counts it in its month. Every cost goes through
 * `countedCost`: an agent on a Trusted project can write `state.json`.
 */
import { join } from 'node:path';
import { z } from 'zod';
import { dayOf } from './budget.ts';
import { countedCost, json, type RunSummary } from './flow-logs.ts';
import { type Project, runOwner, startOf } from './projects.ts';

export const COST_WINDOWS = [7, 30, 90] as const;
export type CostWindow = (typeof COST_WINDOWS)[number];
export type CostProject = Pick<Project, 'id' | 'slug' | 'repoPath'>;
export interface CostDay { day: string; keptUsd: number; wastedUsd: number }
/** `failed`: an infra or setup failure; `interrupted`: stopped or cut off; `redone`: a rework, escalation or Retry discarded it. */
export type WasteKind = 'failed' | 'interrupted' | 'redone';
/** `project`: its owner's slug, null when no project holds its folder; `error` only when `failed`. */
export interface WastedRun { run: string; flow: string; startedAt: number; project: string | null; step: string; attempt: number; costUsd: number; kind: WasteKind; error?: string }
/** `unpriced`: step runs whose `costUsd` is null (stopped before their result), counted as $0. */
export interface Spend { days: CostDay[]; unpriced: number; wasted: WastedRun[] }

/** The last `days` local days, oldest first, ending on the day of `now`. Built by date, not by 24 h steps: a DST day has 23 or 25 hours. */
export function windowDays(days: number, now: number): string[] {
  const t = new Date(now);
  return Array.from({ length: days }, (_, i) => dayOf(new Date(t.getFullYear(), t.getMonth(), t.getDate() - (days - 1 - i)).getTime()));
}

const Entry = z.object({ step: z.string(), attempt: z.number(), wasted: z.boolean().default(false), error: z.string().optional(), costUsd: z.unknown() });
/** A run's step-run records from its `state.json`; a malformed one is skipped, a `runs` that isn't a list is empty. */
const entriesOf = (dir: string) => {
  const runs = (json(join(dir, 'state.json')) as { runs?: unknown } | undefined)?.runs;
  return (Array.isArray(runs) ? runs : []).flatMap((r) => {
    const e = Entry.safeParse(r);
    return e.success ? [e.data] : [];
  });
};

const kindOf = (error: string | undefined): WasteKind => (error === 'interrupted' ? 'interrupted' : !error || error === 'superseded' ? 'redone' : 'failed');

/** Spend per day over the last `days` days, kept and wasted apart, and the wasted step runs, costliest first. */
export function spendOf(runsDir: string, runs: RunSummary[], projects: CostProject[], days: CostWindow, now: number): Spend {
  const byDay = new Map(windowDays(days, now).map((day) => [day, { day, keptUsd: 0, wastedUsd: 0 }]));
  const wasted: WastedRun[] = [];
  let unpriced = 0;
  for (const run of runs) {
    const startedAt = startOf(run.name);
    const day = byDay.get(dayOf(startedAt));
    if (!day) continue;
    for (const e of entriesOf(join(runsDir, run.name))) {
      const cost = countedCost(e.costUsd);
      if (e.costUsd === null) unpriced++;
      if (!e.wasted) {
        day.keptUsd += cost;
        continue;
      }
      day.wastedUsd += cost;
      if (cost <= 0) continue;
      const kind = kindOf(e.error);
      wasted.push({ run: run.name, flow: run.flow, startedAt, project: runOwner(projects, run.folder)?.slug ?? null, step: e.step, attempt: e.attempt, costUsd: cost, kind, ...(kind === 'failed' && { error: e.error }) });
    }
  }
  return { days: [...byDay.values()], unpriced, wasted: wasted.sort((a, b) => b.costUsd - a.costUsd) };
}
