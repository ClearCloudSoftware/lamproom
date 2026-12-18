/** A step log's JSONL lines as the drawer shows them: a time, a type, one line of text, and a tone. `title`: a Claude step's list price, shown as a tooltip instead of in the text. */
export interface Line { at: string; type: string; text: string; tone?: 'tool' | 'ok' | 'bad' | 'quiet' | 'cost'; title?: string }

/** A log line's time, as this machine's clock shows it, like the rest of the page. */
const time = (at: unknown) => {
  const d = typeof at === 'string' ? new Date(at) : undefined;
  if (!d || Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const short = (v: unknown, n = 160) => {
  const s = (typeof v === 'string' ? v : JSON.stringify(v) ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
};
import { usd } from '../../packages/cli/src/budget.ts';
import { totalsOf } from '../../packages/cli/src/live-cost.ts';
import type { LogEvent, LogResult } from '../../packages/cli/src/live-cost.ts';
export { usd };
const money = (u: number | undefined) => (typeof u === 'number' ? ` · ${usd(u)}` : '');
/** The adapter whose steps run on the subscription: their dollars are the API's list price, not money spent. */
export const PLAN_ADAPTER = 'claude-code';
/** A Claude step's list-price figure, which the subscription does not bill: a tooltip, not a dollar in the line. */
export const LIST_PRICE = 'list price, not billed';
const listTitle = (u: number | undefined) => (typeof u === 'number' && u > 0 ? { title: `${usd(u)} ${LIST_PRICE}` } : {});

/** How a plan line names the two windows every plan has; any other id shows as the provider names it. */
const WINDOW_NAMES: Record<string, string> = { five_hour: '5-hour', seven_day: 'week' };

/** One log line, or null for the bookkeeping the drawer leaves out (pids). `plan`: the step is Claude's, so its cost is a tooltip. */
export function lineOf(l: Record<string, unknown>, plan = false): Line | null {
  const at = time(l.at);
  const e = (l.event ?? {}) as LogEvent;
  switch (l.kind) {
    case 'start':
      return { at, type: 'start', text: [l.adapter ?? (l.command ? 'shell' : ''), l.attempt && `attempt ${l.attempt}`, typeof l.command === 'string' && l.command].filter(Boolean).join(' · '), tone: 'quiet' };
    case 'pid':
      return null;
    case 'output': // a shell step's output, a chunk as it arrived
      return { at, type: 'output', text: short(l.text, 400) };
    case 'result': {
      const r = (l.result ?? {}) as LogResult;
      const outcome = r.outcome ?? l.outcome; // a manual or shell step writes its end at the top level
      const failed = l.error || r.error || (typeof l.exitCode === 'number' && l.exitCode !== 0) || outcome === 'fail';
      const why = l.error ?? r.error ?? (outcome === 'fail' && typeof l.reason === 'string' && short(l.reason)); // Not done's note
      const what = [outcome, typeof l.exitCode === 'number' ? `exit ${l.exitCode}` : typeof r.exitCode === 'number' && `exit ${r.exitCode}`, why].filter(Boolean).join(' · ');
      return { at, type: failed ? '✗ end' : '✓ end', text: (what || 'done') + (plan ? '' : money(r.usage?.costUsd)), tone: failed ? 'bad' : 'ok', ...(plan && listTitle(r.usage?.costUsd)) };
    }
    case 'event':
      switch (e.type) {
        case 'assistant_text':
          return { at, type: 'text', text: short(e.text, 400) };
        case 'thinking':
          return { at, type: 'thinking', text: short(e.text), tone: 'quiet' };
        case 'tool_use':
          return { at, type: 'tool', text: e.summary || `${e.name} ${short(e.input, 100)}`, tone: 'tool' };
        case 'tool_result':
          return { at, type: e.ok ? '✓ result' : '✗ result', text: short(e.output), tone: e.ok ? 'ok' : 'bad' };
        case 'system':
          return { at, type: 'system', text: e.sessionId ? `session ${e.sessionId}` : 'started', tone: 'quiet' };
        case 'usage':
        case 'result': {
          const u = e.usage ?? {};
          const text = `${Math.round((u.input ?? 0) / 1000)}k in · ${((u.output ?? 0) / 1000).toFixed(1)}k out · ${u.numTurns ?? 0} turns${plan ? '' : money(u.costUsd)}`;
          return { at, type: e.type, text: e.outcome ? `${e.outcome} · ${text}` : text, tone: 'cost', ...(plan && listTitle(u.costUsd)) };
        }
        case 'plan': {
          // the log is a file an agent can write: a window needs a string id, and a number to show
          const shown = (Array.isArray(e.windows) ? e.windows : []).flatMap((w) =>
            typeof w?.id === 'string' && typeof w.usedPct === 'number' && Number.isFinite(w.usedPct) ? [`${WINDOW_NAMES[w.id] ?? w.id} ${Math.round(w.usedPct)} %`] : [],
          );
          return { at, type: 'plan', text: ['plan', ...shown].join(' · '), tone: 'quiet' };
        }
        case 'warning':
          return { at, type: 'warning', text: short(e.message, 400) };
        case 'error':
          return { at, type: 'error', text: short(e.message, 400), tone: 'bad' };
      }
  }
  return { at, type: String(l.kind ?? '?'), text: short(l), tone: 'quiet' };
}

/** A tool call with its result, when it has come. */
export interface ToolEntry { kind: 'tool'; at: string; name: string; summary: string; input: unknown; ok?: boolean; output?: unknown }
/** What the log shows, in order: a line, a tool call, or a fold of tool calls in a row. */
export type Entry = { kind: 'line'; line: Line; filter: Filter; raw: Record<string, unknown> } | ToolEntry | { kind: 'fold'; tools: ToolEntry[] };
export type Filter = 'said' | 'thinking' | 'errors' | 'other';

/** Tool calls in a row, past this many, fold into one line. */
export const FOLD_AT = 3;

/** A step log as entries: each tool call paired with its result, and a run of tool calls folded. */
export function entriesOf(lines: Record<string, unknown>[]): Entry[] {
  const plan = lines.find((l) => l.kind === 'start')?.adapter === PLAN_ADAPTER;
  const out: Entry[] = [];
  let row: ToolEntry[] = [];
  const flush = () => {
    if (row.length > FOLD_AT) out.push({ kind: 'fold', tools: row });
    else out.push(...row);
    row = [];
  };
  for (const raw of lines) {
    const e = (raw.event ?? {}) as LogEvent;
    if (raw.kind === 'event' && e.type === 'tool_use') {
      row.push({ kind: 'tool', at: time(raw.at), name: String(e.name ?? 'tool'), summary: e.summary || `${e.name} ${short(e.input, 100)}`, input: e.input });
      continue;
    }
    if (raw.kind === 'event' && e.type === 'tool_result') {
      const open = row.findLast((t) => t.ok === undefined) ?? [...out].reverse().find((t): t is ToolEntry => t.kind === 'tool' && t.ok === undefined);
      if (open) Object.assign(open, { ok: !!e.ok, output: e.output });
      continue;
    }
    const line = lineOf(raw, plan);
    if (!line) continue;
    // usage lines are running totals: the footer shows them, the log need not
    if (raw.kind === 'event' && e.type === 'usage') continue;
    flush();
    const filter: Filter = line.tone === 'bad' ? 'errors' : line.type === 'text' ? 'said' : line.type === 'thinking' ? 'thinking' : 'other';
    out.push({ kind: 'line', line, filter, raw });
  }
  flush();
  return out;
}

export { estimateUsd, totalsOf } from '../../packages/cli/src/live-cost.ts';

/** A step's tokens, in and out, over all its step runs' logs: what a Claude step shows where a money step shows dollars. */
export const tokensOf = (logs: { step: string; lines: Record<string, unknown>[] }[], step: string) =>
  logs.filter((l) => l.step === step).reduce((n, l) => {
    const t = totalsOf(l.lines);
    return n + t.input + t.output;
  }, 0);

/**
 * A run's step-run costs split into money and Claude's list price (`PLAN_ADAPTER` steps), from the run page's own data.
 * `wasted`: only the work that was redone. The cost counts as the server counts it: a positive number.
 */
export function splitSpend(run: { steps: { name: string; adapter?: string }[]; runs: { step: string; wasted: boolean; costUsd: number | null }[] }, wasted = false) {
  const plan = new Set(run.steps.filter((s) => s.adapter === PLAN_ADAPTER).map((s) => s.name));
  let moneyUsd = 0;
  let listUsd = 0;
  for (const r of run.runs) {
    if (wasted && !r.wasted) continue;
    const cost = typeof r.costUsd === 'number' && Number.isFinite(r.costUsd) && r.costUsd > 0 ? r.costUsd : 0;
    if (plan.has(r.step)) listUsd += cost;
    else moneyUsd += cost;
  }
  return { moneyUsd, listUsd };
}
