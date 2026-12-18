/**
 * The Cost page's numbers, added up from the run folders.
 * A step run's cost counts on the local day it was spent (`costTime`), as the budget counts it in its month; a record
 * with no time counts on its run's start day. Every cost goes through
 * `countedCost`: an agent on a Trusted project can write `state.json`.
 * Claude step runs run on the subscription: their list-price dollars are no money spent, so they stay out of every
 * total here and are added up apart (`claudeUsd`). The monthly cap still counts them (`budget.ts`).
 */
import { join } from 'node:path';
import { z } from 'zod';
import { costTime, dayOf, startOf, windowDays } from './budget.ts';
import { countedCost, json, jsonl, listRuns, planSteps, type RunSummary } from './flow-logs.ts';
import { liveCostUsd } from './live-cost.ts';
import { type Project, runOwner } from './projects.ts';

export { windowDays };
export const COST_WINDOWS = [7, 30, 90] as const;
export type CostWindow = (typeof COST_WINDOWS)[number];
export type CostProject = Pick<Project, 'id' | 'slug' | 'repoPath'>;
export interface CostDay { day: string; keptUsd: number; wastedUsd: number }
/** `failed`: an infra or setup failure; `interrupted`: stopped or cut off; `redone`: a rework, escalation or Retry discarded it. */
export type WasteKind = 'failed' | 'interrupted' | 'redone';
/** `id`: its step run's number in the run; `project`: its owner's slug, null when no project holds its folder; `error` only when `failed`; `retry`: which infra retry of its attempt it was, absent on a first try. */
export interface WastedRun { run: string; id: number; flow: string; startedAt: number; project: string | null; step: string; attempt: number; retry?: number; costUsd: number; kind: WasteKind; error?: string }
/** `unpriced`: step runs whose `costUsd` is null (stopped before their result), counted as $0. `claudeUsd`: what the window's Claude step runs would cost at list price, which the subscription does not bill. */
export interface Spend { days: CostDay[]; unpriced: number; wasted: WastedRun[]; claudeUsd: number }

// A `retry` that isn't a number reads as none: the record and its cost still count.
const Entry = z.object({ id: z.number(), step: z.string(), attempt: z.number(), retry: z.number().optional().catch(undefined), wasted: z.boolean().default(false), error: z.string().optional(), costUsd: z.unknown(), costAt: z.unknown().optional() });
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
  let claudeUsd = 0;
  for (const run of runs) {
    const startedAt = startOf(run.name);
    const plan = planSteps(json(join(runsDir, run.name, 'flow.json')));
    for (const e of entriesOf(join(runsDir, run.name))) {
      const day = byDay.get(dayOf(costTime(e.costAt, startedAt))); // a run that started before the window can spend inside it
      if (!day) continue;
      const cost = countedCost(e.costUsd);
      if (plan.has(e.step)) {
        claudeUsd += cost;
        continue;
      }
      if (e.costUsd === null) unpriced++;
      if (!e.wasted) {
        day.keptUsd += cost;
        continue;
      }
      day.wastedUsd += cost;
      if (cost <= 0) continue;
      const kind = kindOf(e.error);
      wasted.push({ run: run.name, id: e.id, flow: run.flow, startedAt, project: runOwner(projects, run.folder)?.slug ?? null, step: e.step, attempt: e.attempt, ...(e.retry && { retry: e.retry }), costUsd: cost, kind, ...(kind === 'failed' && { error: e.error }) });
    }
  }
  return { days: [...byDay.values()], unpriced, wasted: wasted.sort((a, b) => b.costUsd - a.costUsd), claudeUsd };
}

/** How far back the burn rate looks. */
export const BURN_WINDOW_MS = 10 * 60_000;
/** `running`: live agent step runs; `unpriced`: those of them with tokens but no live price. */
export interface Burn { usdPerHour: number; running: number; unpriced: number }

const STEP = /^[a-z0-9][a-z0-9_-]*$/; // the log name pattern: no other step name ever becomes a path
const Live = z.object({ id: z.number().int().nonnegative(), step: z.string().regex(STEP), live: z.literal(true), queued: z.literal(false).optional() }); // the engine writes `queued: true` or leaves it out
type Pin = { config?: { steps?: Record<string, { kind?: string; run?: { adapter?: string; spec?: { model?: string } } }> } };

/** What the agents running now spent in the last BURN_WINDOW_MS, per hour: each live agent step run's cost now less its cost then. A Claude step run is on the subscription: no money burns. */
export function burnOf(runsDir: string, runs: RunSummary[], now: number): Burn {
  const burn: Burn = { usdPerHour: 0, running: 0, unpriced: 0 };
  for (const run of runs) {
    if (run.status !== 'running' && run.status !== 'waiting') continue;
    const dir = join(runsDir, run.name);
    const steps = (json(join(dir, 'flow.json')) as Pin | undefined)?.config?.steps ?? {};
    const state = (json(join(dir, 'state.json')) as { runs?: unknown } | undefined)?.runs;
    for (const r of Array.isArray(state) ? state : []) {
      const e = Live.safeParse(r);
      const step = e.success ? steps[e.data.step] : undefined;
      if (!e.success || step?.kind !== 'ai' || step.run?.adapter === 'claude-code') continue;
      const lines = jsonl(join(dir, `${String(e.data.id).padStart(3, '0')}-${e.data.step}.jsonl`));
      const model = step.run?.spec?.model;
      const nowCost = liveCostUsd(lines, model);
      burn.running++;
      if (nowCost === undefined) burn.unpriced++;
      else burn.usdPerHour += (Math.max(0, countedCost(nowCost) - countedCost(liveCostUsd(lines, model, now - BURN_WINDOW_MS))) * 3_600_000) / BURN_WINDOW_MS;
    }
  }
  return burn;
}

/** What `/api/costs` serves. `projects`: every project's slug, for the page's select. */
export type CostView = Spend & { burn: Burn; projects: string[]; wastedMore: number };

/** How many wasted rows `/api/costs` sends: the costliest; `wastedMore` counts the rest. */
const WASTED_ROWS = 50;

/** The Cost page's view over `days`, of every run or only those `project` (a slug) owns. */
export function costView(runsDir: string, projects: CostProject[], opts: { days: CostWindow; project?: string }, now = Date.now()): CostView {
  const all = listRuns(runsDir);
  const runs = opts.project === undefined ? all : all.filter((r) => runOwner(projects, r.folder)?.slug === opts.project);
  const spend = spendOf(runsDir, runs, projects, opts.days, now);
  return { ...spend, wasted: spend.wasted.slice(0, WASTED_ROWS), wastedMore: Math.max(0, spend.wasted.length - WASTED_ROWS), burn: burnOf(runsDir, runs, now), projects: projects.map((p) => p.slug) };
}
