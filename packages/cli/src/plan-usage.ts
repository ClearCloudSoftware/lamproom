/**
 * What `GET /api/plan-usage` answers: each installed agent CLI that reports a subscription plan (`plan_usage`), with the
 * windows the table holds (`plan-usage-store.ts`: runs write them as they see them). A page asking is the only thing that
 * starts a probe, and only when that agent's last probe is old; the answer is upserted with source `probe`.
 */
import { join } from 'node:path';
import type { AgentProvider, PlanUsage } from '@lamproom/core';
import { ClaudeCodeProvider, OpencodeProvider } from '@lamproom/adapters';
import { readAppSettings } from './app-settings.ts';
import { openDb } from './db.ts';
import { harnessStatus } from './harnesses.ts';
import { readPlanWindows, savePlanWindows } from './plan-usage-store.ts';
import { HARNESSES, type Harness } from './settings.ts';

/** Asks one CLI for its plan, run from `path` (null for its name on PATH). A PlanFn MUST honour `signal`: on abort it stops the CLI and rejects. `null`: the CLI has no plan usage to give. */
export type PlanFn = (cli: Harness, path: string | null, signal: AbortSignal) => Promise<PlanUsage | null>;

const PROBE_TIMEOUT_MS = 20_000;
const PROBE_MAX_AGE_MS = 5 * 60_000;
const REFRESH_MAX_AGE_MS = 60_000;
/** The plan's product name, where it differs from the CLI's ("Claude Code" is the CLI; the plan is Claude's). */
const PRODUCT: Partial<Record<Harness, string>> = { 'claude-code': 'Claude' };
const LEVELS = { warning: 75, critical: 90 };

/** The provider as `defaultList` in agent-models.ts builds it. Building starts nothing; only a call does. */
const providerOf = (cli: Harness, path: string | null): AgentProvider =>
  cli === 'claude-code' ? new ClaudeCodeProvider({ ...(path && { claudePath: path }) }) : new OpencodeProvider({ models: {}, ...(path && { opencodePath: path }) });

/** Whether the harness's provider reports plan usage; `planUsageView` takes another for tests, as only Claude does so far. */
const hasPlanUsage = (cli: Harness, path: string | null) => providerOf(cli, path).capabilities.has('plan_usage');

const defaultPlan: PlanFn = async (cli, path, signal) => {
  const p = providerOf(cli, path);
  return p.capabilities.has('plan_usage') && p.planUsage ? p.planUsage(signal) : null;
};

/** The last probe's answer per data folder and CLI, held in memory: the plan name and levels are not in the table. */
interface Probe { at: string; error?: string; unavailable?: true; plan?: string | null; levels?: { warning: number; critical: number } }
const probes = new Map<string, Probe>();
const inFlight = new Map<string, Promise<PlanUsage | null>>();

export interface AgentPlan {
  id: Harness;
  name: string;
  plan: string | null;
  levels: { warning: number; critical: number };
  windows: { id: string; usedPct: number | null; resetsAt: string | null; label?: string; source: 'run' | 'probe'; seenAt: string }[];
  probe?: { at: string; error?: string; unavailable?: true };
}

/**
 * One entry per installed CLI with the `plan_usage` capability, Claude first. An agent whose last probe is over 5 minutes
 * old (1 on `refresh`) is asked again, callers meanwhile sharing one call of at most 20 s. A failed probe keeps the rows
 * and waits the same time. `probe.unavailable`: the login answered that it can't read plan usage.
 */
export async function planUsageView(dataDir: string, { refresh = false, plan = defaultPlan, capable = hasPlanUsage, now = new Date(), timeoutMs = PROBE_TIMEOUT_MS }: { refresh?: boolean; plan?: PlanFn; capable?: (cli: Harness, path: string | null) => boolean; now?: Date; timeoutMs?: number } = {}): Promise<{ agents: AgentPlan[] }> {
  const { agents: settings } = readAppSettings(dataDir);
  const db = openDb(join(dataDir, 'lamproom.db'));
  const agents: AgentPlan[] = [];
  for (const cli of (Object.keys(HARNESSES) as Harness[]).sort((a, b) => (a === 'claude-code' ? -1 : b === 'claude-code' ? 1 : a.localeCompare(b)))) {
    const path = settings[cli].path;
    if (!capable(cli, path)) continue;
    const key = `${dataDir}\0${cli}`;
    // ponytail: "installed" is checked only when a probe is due, so a poll never starts the CLI; a probe memory means it was installed
    const due = () => {
      const last = probes.get(key);
      return !last || now.getTime() - Date.parse(last.at) >= (refresh ? REFRESH_MAX_AGE_MS : PROBE_MAX_AGE_MS);
    };
    if (due()) {
      if (!(await harnessStatus(cli, path)).installed) continue;
      if (due()) await probe(db, cli, path, key, plan, now, timeoutMs); // again: a caller that got here first may have probed meanwhile
    }
    const p = probes.get(key);
    agents.push({
      id: cli,
      name: PRODUCT[cli] ?? HARNESSES[cli].name,
      plan: p?.plan ?? null,
      levels: p?.levels ?? LEVELS,
      windows: readPlanWindows(db).filter((r) => r.agent === cli).map(({ agent: _a, label, ...r }) => ({ ...r, ...(label && { label }) })),
      ...(p && { probe: { at: p.at, ...(p.error && { error: p.error }), ...(p.unavailable && { unavailable: p.unavailable }) } }),
    });
  }
  return { agents };
}

async function probe(db: ReturnType<typeof openDb>, cli: Harness, path: string | null, key: string, plan: PlanFn, now: Date, timeoutMs: number): Promise<void> {
  const { plan: kPlan, levels: kLevels } = probes.get(key) ?? {}; // a failure keeps the last answer's plan and levels
  const kept = { plan: kPlan, levels: kLevels };
  const at = now.toISOString();
  try {
    let pending = inFlight.get(key);
    if (!pending) {
      const signal = AbortSignal.timeout(timeoutMs);
      pending = plan(cli, path, signal).catch((e) => { throw signal.aborted ? new Error(`no answer in ${timeoutMs / 1000} s`) : e; });
      inFlight.set(key, pending);
      pending.finally(() => inFlight.delete(key)).catch(() => {}); // the callers see the error
    }
    const answer = await pending;
    if (!answer) return void probes.set(key, { ...kept, at, unavailable: true });
    savePlanWindows(db, cli, answer.windows, 'probe', at);
    probes.set(key, { at, plan: answer.plan, levels: answer.levels ?? LEVELS });
  } catch (e) {
    probes.set(key, { ...kept, at, error: (e as Error).message });
  }
}
