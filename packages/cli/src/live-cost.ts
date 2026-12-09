/**
 * What a step run costs from its log: the cost the agent reports, else an estimate from its tokens. No Node imports:
 * the run viewer and the Cost page's server code share it.
 */

/** A step log's token and cost counts, as an agent reported them; any may be missing. */
export interface LogUsage { input?: number; output?: number; numTurns?: number; cacheRead?: number; cacheWrite?: number; costUsd?: number }
/** A log line's `event`, as far as the viewer reads it. The log is a file an agent can write: nothing here is checked. */
export interface LogEvent { type?: string; text?: string; summary?: string; name?: string; input?: unknown; ok?: boolean; output?: unknown; sessionId?: string; usage?: LogUsage; outcome?: string; message?: string }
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

/**
 * USD per million tokens, input and output, by model family: Claude reports cost only on its result, so the
 * footer estimates it from tokens until then. The egress proxy prices Claude calls from this same table.
 * Cache reads cost a tenth of input, cache writes a quarter more.
 * ponytail: list prices by family name; a model outside these gets no estimate.
 */
export const CLAUDE_PRICES: [string, number, number][] = [
  ['haiku', 1, 5],
  ['sonnet', 3, 15],
  ['opus', 5, 25],
];

export function estimateUsd(model: string | undefined, u: { input: number; output: number; cacheRead?: number; cacheWrite?: number }): number | undefined {
  const price = CLAUDE_PRICES.find(([family]) => (model ?? '').includes(family));
  if (!price) return undefined;
  const [, inp, out] = price;
  return ((u.input + (u.cacheRead ?? 0) * 0.1 + (u.cacheWrite ?? 0) * 1.25) * inp + u.output * out) / 1e6;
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
