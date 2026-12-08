/**
 * What a step run costs from its log: the cost the agent reports, else an estimate from its tokens. No Node imports:
 * the run viewer and the Cost page's server code share it.
 */

/** A step log's totals for the footer: when it ran, its turns and tokens, and its cost once reported. */
export function totalsOf(lines: Record<string, unknown>[]) {
  const usages = lines.flatMap((l) => {
    const e = (l.event ?? {}) as Record<string, any>;
    return l.kind === 'event' && (e.type === 'usage' || e.type === 'result') && e.usage ? [e.usage] : [];
  });
  const end = lines.findLast((l) => l.kind === 'result');
  const u = (end?.result as Record<string, any> | undefined)?.usage ?? usages.at(-1) ?? {};
  return {
    startedAt: lines[0]?.at as string | undefined,
    endedAt: end?.at as string | undefined,
    turns: (u.numTurns as number) ?? 0,
    input: (u.input as number) ?? 0,
    output: (u.output as number) ?? 0,
    cacheRead: (u.cacheRead as number) ?? 0,
    cacheWrite: (u.cacheWrite as number) ?? 0,
    costUsd: u.costUsd as number | undefined,
  };
}

/**
 * USD per million tokens, input and output, by model family: Claude reports cost only on its result, so the
 * footer estimates it from tokens until then. Cache reads cost a tenth of input, cache writes a quarter more.
 * ponytail: list prices by family name; a model outside these gets no estimate.
 */
const PRICES: [RegExp, number, number][] = [
  [/haiku/, 1, 5],
  [/sonnet/, 3, 15],
  [/opus/, 5, 25],
];

export function estimateUsd(model: string | undefined, u: { input: number; output: number; cacheRead?: number; cacheWrite?: number }): number | undefined {
  const price = PRICES.find(([re]) => re.test(model ?? ''));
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
