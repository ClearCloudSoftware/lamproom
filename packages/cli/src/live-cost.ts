/**
 * What a step run costs from its log: the cost the agent reports, else an estimate from its tokens. No Node imports:
 * the run viewer and the Cost page's server code share it.
 */
import { priceOf, usdOf, type Prices } from '../../adapters/src/exec/meter.ts';

/** A step log's token and cost counts, as an agent reported them; any may be missing. */
export interface LogUsage { input?: number; output?: number; numTurns?: number; cacheRead?: number; cacheWrite?: number; costUsd?: number }
/** A log line's `event`, as far as the viewer reads it. The log is a file an agent can write: nothing here is checked. */
export interface LogEvent { type?: string; text?: string; summary?: string; name?: string; input?: unknown; ok?: boolean; output?: unknown; sessionId?: string; usage?: LogUsage; outcome?: string; message?: string; windows?: { id?: string; usedPct?: number | null }[] }
/** A log line's `result`, likewise. */
export interface LogResult { outcome?: string; exitCode?: number; error?: unknown; usage?: LogUsage }

/** A step log's totals for the footer: when it ran, its turns and tokens, and its cost once reported. */
export function totalsOf(lines: Record<string, unknown>[]) {
  const usages = lines.flatMap((l) => {
    const e = (l.event ?? {}) as LogEvent;
    return l.kind === 'event' && (e.type === 'usage' || e.type === 'result') && e.usage ? [e.usage] : [];
  });
  const end = lines.findLast((l) => l.kind === 'result');
  const u = (end?.result as LogResult | undefined)?.usage ?? usages.at(-1) ?? {};
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0); // the log is a file an agent can write: only numbers count
  return {
    startedAt: lines[0]?.at as string | undefined,
    endedAt: end?.at as string | undefined,
    turns: n(u.numTurns),
    input: n(u.input),
    output: n(u.output),
    cacheRead: n(u.cacheRead),
    cacheWrite: n(u.cacheWrite),
    costUsd: typeof u.costUsd === 'number' && Number.isFinite(u.costUsd) ? u.costUsd : undefined,
  };
}

const FABLE_5_2 = { in: 8, out: 40, cacheRead: 0.025 }; // and Mythos 5.2, the same model
const FABLE_5_1 = { in: 10, out: 50, cacheRead: 0.025 };
const FABLE_5 = { in: 10, out: 50 };
const OPUS_5_5 = { in: 4, out: 20, cacheRead: 0.05 };
const OPUS_5 = { in: 5, out: 25 }; // and Opus 4.5 to 4.8
const SONNET_5_5 = { in: 2, out: 10, cacheRead: 0.05 };
const HAIKU_5_5 = { in: 0.1, out: 0.5, over: { prompt: 100_000, in: 0.5, out: 2.5 } };
const HAIKU_4_5 = { in: 1, out: 5 };

/**
 * Anthropic's list prices of November 2026, in USD per million tokens, for each model it serves, by its whole id.
 * Any other id that names a family gets the family's newest price: the CLI's alias (`opus`) runs the newest model,
 * and a model newer than this list more likely costs what the newest does than what an older generation did.
 * Claude reports cost only on its result, so the run page and the Cost page's burn rate estimate it from tokens
 * until then, and the Docker proxy prices every Claude call from this same table (`flow-run.ts`).
 * ponytail: a hand-kept list; a new model or a price change needs an entry here. The Pricing Service is the upgrade.
 */
export const CLAUDE_PRICES: Prices = {
  ids: {
    'claude-fable-5-2': FABLE_5_2,
    'claude-mythos-5-2': FABLE_5_2,
    'claude-fable-5-1': FABLE_5_1,
    'claude-mythos-5-1': FABLE_5_1,
    'claude-fable-5': FABLE_5,
    'claude-mythos-5': FABLE_5,
    'claude-opus-5-5': OPUS_5_5,
    'claude-opus-5': OPUS_5,
    'claude-opus-4-8': OPUS_5,
    'claude-opus-4-7': OPUS_5,
    'claude-opus-4-6': OPUS_5,
    'claude-opus-4-5': OPUS_5,
    'claude-opus-4-5-20251101': OPUS_5,
    'claude-sonnet-5-5': SONNET_5_5,
    'claude-sonnet-5': { in: 2, out: 10 },
    'claude-sonnet-4-6': { in: 3, out: 15 },
    'claude-haiku-5-5': HAIKU_5_5,
    'claude-haiku-4-5': HAIKU_4_5,
    'claude-haiku-4-5-20251001': HAIKU_4_5,
  },
  families: [
    ['fable', FABLE_5_2],
    ['mythos', FABLE_5_2],
    ['opus', OPUS_5_5],
    ['sonnet', SONNET_5_5],
    ['haiku', HAIKU_5_5],
  ],
};

/**
 * A step's running totals at its model's list price. A long prompt's dearer rate (`over`) is a single call's, and
 * these are the sums of many calls, so it is left out here: such a call counts low until the CLI reports its cost.
 */
export function estimateUsd(model: string | undefined, u: { input: number; output: number; cacheRead?: number; cacheWrite?: number }): number | undefined {
  const price = priceOf(CLAUDE_PRICES, model ?? '');
  return price && usdOf({ input: u.input, output: u.output, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0 }, { ...price, over: undefined });
}

/**
 * A step run's cost from its log up to `until` (ms; all of it when absent): its last reported cost, else the
 * estimate; 0 before any tokens; undefined when neither prices it.
 */
export function liveCostUsd(lines: Record<string, unknown>[], model: string | undefined, until?: number): number | undefined {
  const t = totalsOf(until === undefined ? lines : lines.filter((l) => Date.parse(l.at as string) <= until));
  if (t.costUsd === undefined && t.input + t.output + t.cacheRead + t.cacheWrite === 0) return 0;
  return t.costUsd ?? estimateUsd(model, t);
}
