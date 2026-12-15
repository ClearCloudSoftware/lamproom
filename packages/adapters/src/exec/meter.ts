/**
 * Reads a model call's token usage off its response and prices it. The egress proxy runs it on bytes a model
 * provider sent, so it trusts nothing: it never throws, it holds at most MAX_LINE characters, and it says
 * `undefined` when it saw no usage.
 *
 * It imports nothing and uses only globals (`TextDecoder`), because the proxy container loads it from the
 * read-only `packages` folder with Node's own type stripping, next to egress-proxy.ts. Keep it that way:
 * plain `.ts` syntax (no enums, no parameter properties), no `node:` imports.
 */

/**
 * USD per million tokens. `cacheRead`: a cache read's share of `in`, 0.1 when absent; a cache write costs 1.25x `in`.
 * `over`: the rates of a call whose prompt (its input, cache reads and cache writes) is longer than `over.prompt`
 * tokens, for every token of that call.
 */
export type Price = { in: number; out: number; cacheRead?: number; over?: { prompt: number; in: number; out: number } };
/** `ids`: whole model ids. `families`: for an id not listed, a part of it and its price; the first part it includes wins. */
export type Prices = { ids?: Record<string, Price>; families?: [string, Price][] };
/** `cost`: what OpenRouter says it billed, in USD, when its answer said (`usage.cost`, plus a BYOK call's upstream charge). */
export type Usage = { model?: string; input: number; output: number; cacheRead: number; cacheWrite: number; cost?: number };

/**
 * The longest line (or JSON body) kept in memory, in characters. A longer one is skipped whole.
 * ponytail: 2 Mi characters covers a non-streaming reply of about 128k output tokens with its JSON escaping; an
 * SSE line is a few KB. A JSON body keeps every character (a non-Latin-1 one takes two bytes) and JSON.parse
 * copies it, so a bigger cap costs real memory per call. A larger body fails open: it books 0 for that call
 * and the CLI's own report stays the floor. The cap is per call: the proxy bounds how many calls it meters at once.
 */
const MAX_LINE = 2 << 20;
/** A model name kept: short, and only characters model ids use, so no escape sequence reaches egress.jsonl or a terminal. */
const MODEL = /^[\w.:/@+-]{1,200}$/;

/** An id matches exactly; else the first family the model id includes. An inherited name (`constructor`) is no id. */
export function priceOf(prices: Prices, model: string): Price | undefined {
  const { ids, families } = prices;
  if (ids && Object.hasOwn(ids, model)) return ids[model];
  for (const [family, price] of families ?? []) if (family && model.includes(family)) return price;
  return undefined;
}

/** One call's cost. `estimateUsd` in packages/cli/src/live-cost.ts prices a step's running totals with it. */
export function usdOf(u: Usage, p: Price): number {
  const { in: inp, out } = p.over && u.input + u.cacheRead + u.cacheWrite > p.over.prompt ? p.over : p;
  return ((u.input + u.cacheRead * (p.cacheRead ?? 0.1) + u.cacheWrite * 1.25) * inp + u.output * out) / 1e6;
}

const asObject = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
const dollars = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

export function usageOf(): { push(chunk: Buffer | string): void; result(): Usage | undefined } {
  const decoder = new TextDecoder(); // replaces bad bytes; `stream` keeps a character split across chunks whole
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let model: string | undefined;
  let cost: number | undefined;
  let seen = false;
  let mode: 'sse' | 'json' | undefined; // decided by the first character that is not whitespace
  let buf = ''; // SSE: the unfinished line. JSON: the body so far.
  let skipping = false; // SSE: inside a line that was too long, until its newline

  // Anthropic: `message_start` holds `message.{model,usage}`, `message_delta` holds `usage`. OpenAI: `{model, usage}`.
  // A field is kept at its maximum, because Anthropic's output_tokens is cumulative.
  const take = (value: unknown) => {
    const o = asObject(value);
    if (!o) return;
    const message = asObject(o.message);
    const m = typeof o.model === 'string' ? o.model : message?.model;
    if (typeof m === 'string' && MODEL.test(m)) model = m;
    const u = asObject(o.usage) ?? asObject(message?.usage);
    if (!u) return;
    // OpenRouter's own charge (its usage accounting docs). With BYOK, `cost` is only OpenRouter's fee: the provider bills the rest to the person's own key.
    const charged = dollars(u.cost);
    if (charged !== undefined) {
      seen = true;
      const upstream = u.is_byok === true ? (dollars(asObject(u.cost_details)?.upstream_inference_cost) ?? 0) : 0;
      cost = Math.max(cost ?? 0, charged + upstream);
    }
    for (const [key, field] of [
      ['input', u.input_tokens ?? u.prompt_tokens],
      ['output', u.output_tokens ?? u.completion_tokens],
      ['cacheRead', u.cache_read_input_tokens],
      ['cacheWrite', u.cache_creation_input_tokens],
    ] as const) {
      const n = count(field);
      if (n === undefined) continue;
      seen = true;
      if (n > total[key]) total[key] = n;
    }
  };
  const parse = (text: string) => {
    try {
      take(JSON.parse(text));
    } catch {
      // not JSON, or cut off: nothing to read
    }
  };
  const line = (l: string) => {
    if (!l.startsWith('data:')) return;
    const data = l.slice(5).trim();
    if (data.startsWith('{') && data.includes('"usage"')) parse(data); // most lines are content deltas: skip their parse
  };

  const feed = (text: string) => {
    if (!mode) {
      const first = text.trimStart()[0];
      if (!first) return;
      mode = first === '{' ? 'json' : 'sse';
    }
    if (mode === 'json') {
      if (buf.length + text.length > MAX_LINE) skipping = true;
      buf = skipping ? '' : buf + text;
      return;
    }
    let from = 0;
    for (let nl = text.indexOf('\n', from); nl >= 0; nl = text.indexOf('\n', from)) {
      if (!skipping && buf.length + (nl - from) <= MAX_LINE) line((buf + text.slice(from, nl)).replace(/\r$/, ''));
      buf = '';
      skipping = false;
      from = nl + 1;
    }
    if (skipping) return;
    if (buf.length + (text.length - from) > MAX_LINE) [buf, skipping] = ['', true];
    else buf += text.slice(from);
  };

  return {
    push(chunk) {
      try {
        feed(typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true }));
      } catch {
        // never let a response's bytes throw into the proxy
      }
    },
    result() {
      try {
        // Not destructive: more bytes may follow. Reading a line twice is harmless, as each field keeps its maximum.
        if (buf && !skipping) {
          if (mode === 'json') parse(buf);
          else line(buf.replace(/\r$/, ''));
        }
      } catch {
        // as above
      }
      return seen ? { ...(model && { model }), ...total, ...(cost !== undefined && { cost }) } : undefined;
    },
  };
}
