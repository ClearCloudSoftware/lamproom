import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceOf, usageOf, usdOf, type Price, type Prices } from '../src/exec/meter.ts';
import { estimateUsd } from '../../cli/src/live-cost.ts';

const sse = (...events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
const anthropic = sse(
  ['message_start', { type: 'message_start', message: { model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, cache_read_input_tokens: 2000, cache_creation_input_tokens: 400, output_tokens: 1 } } }],
  ['content_block_delta', { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } }],
  ['message_delta', { type: 'message_delta', usage: { output_tokens: 150 } }],
  ['message_delta', { type: 'message_delta', usage: { output_tokens: 300 } }],
  ['message_stop', { type: 'message_stop' }],
);
const readAll = (chunks: (Buffer | string)[]) => {
  const m = usageOf();
  for (const c of chunks) m.push(c);
  return m.result();
};
const split = (s: string, n: number) => Array.from({ length: Math.ceil(s.length / n) }, (_, i) => s.slice(i * n, (i + 1) * n));

test('an Anthropic stream split mid-line gives the right tokens and dollars', () => {
  const want = { model: 'claude-sonnet-4-6', input: 1000, output: 300, cacheRead: 2000, cacheWrite: 400 };
  for (const n of [1, 7, 50, anthropic.length]) assert.deepEqual(readAll(split(anthropic, n).map((c) => Buffer.from(c))), want, `chunks of ${n}`);
  const usd = usdOf(want, { in: 3, out: 15 });
  assert.equal(usd, ((1000 + 2000 * 0.1 + 400 * 1.25) * 3 + 300 * 15) / 1e6);
  // the run page's own estimate agrees on the same call
  assert.equal(usd, estimateUsd(want.model, want));
});

test('a multibyte character split across chunks does not break the line', () => {
  const body = Buffer.from(`data: ${JSON.stringify({ model: 'm-1', id: 'é-€', usage: { prompt_tokens: 5, completion_tokens: 6 } })}\n\n`);
  const at = body.indexOf(0xe2) + 1; // inside the euro sign
  assert.deepEqual(readAll([body.subarray(0, at), body.subarray(at)]), { model: 'm-1', input: 5, output: 6, cacheRead: 0, cacheWrite: 0 });
});

test('an OpenAI style final usage chunk is read', () => {
  const body =
    `data: ${JSON.stringify({ model: 'deepseek/x', choices: [{ delta: { content: 'a' } }], usage: null })}\r\n\r\n` +
    `data: ${JSON.stringify({ model: 'deepseek/x', choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } })}\r\n\r\n` +
    'data: [DONE]\r\n\r\n';
  assert.deepEqual(readAll(split(body, 13)), { model: 'deepseek/x', input: 120, output: 30, cacheRead: 0, cacheWrite: 0 });
});

test('a JSON body is read, pretty printed or not', () => {
  const body = { id: 'x', model: 'claude-haiku-4-5', content: [{ text: 'hi' }], usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 3 } };
  const want = { model: 'claude-haiku-4-5', input: 10, output: 20, cacheRead: 3, cacheWrite: 0 };
  assert.deepEqual(readAll(split(JSON.stringify(body), 9)), want);
  assert.deepEqual(readAll(['  \n', JSON.stringify(body, null, 2)]), want);
  assert.deepEqual(readAll([JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 } })]), { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 });
});

test('a last line with no newline is still read', () => {
  assert.deepEqual(readAll([`data: ${JSON.stringify({ usage: { prompt_tokens: 4, completion_tokens: 5 } })}`]), { input: 4, output: 5, cacheRead: 0, cacheWrite: 0 });
});

test('a response with no usage gives undefined', () => {
  assert.equal(readAll([]), undefined);
  assert.equal(readAll(['']), undefined);
  assert.equal(readAll([sse(['message_stop', { type: 'message_stop' }])]), undefined);
  assert.equal(readAll([JSON.stringify({ error: 'nope' })]), undefined);
  assert.equal(readAll(['data: {"usage":null}\n\ndata: [DONE]\n\n']), undefined);
  assert.equal(readAll([JSON.stringify({ usage: { input_tokens: 'many' } })]), undefined);
});

test('malformed, truncated, hostile and binary input never throws and gives no tokens', () => {
  const cases: (Buffer | string)[][] = [
    ['data: {"usage":{"input_tokens":1,'], // truncated JSON in a line
    ['data: {"usage":'], // cut off
    ['{"usage":{"input_tokens":5'], // truncated JSON body
    ['data: not json "usage"\n\ndata: [1,2]\n\ndata: "usage"\n\ndata: null\n\n'],
    ['data: {"usage":[1,2],"message":null}\n\n'],
    ['{"usage":{"input_tokens":-5,"output_tokens":1e999,"cache_read_input_tokens":1.5}}'],
    ['data: {"usage":{"input_tokens":-1,"output_tokens":9007199254740993}}\n\n'],
    [Buffer.from([0xff, 0xfe, 0x00, 0x1f, 0x8b, 0x08, 0x00, 0x80, 0x81, 0xc0, 0xc1, 0x0a, 0xf5]), Buffer.alloc(4096, 0xff)],
    [Buffer.from([0x1f, 0x8b, 0x08]), Buffer.from('}}1:"snekot_tupni"{:"egasu"{ :atad')],
    ['{"usage":{"input_tokens":' + 'x'.repeat(100), 'z'.repeat(10)],
    [`data: ${'x'.repeat(10_000_000)}\n\n`], // longer than any line is allowed to be
  ];
  for (const c of cases) assert.equal(readAll(c), undefined, JSON.stringify(c).slice(0, 80));
});

test('a model name that is not a plain short string is ignored; the tokens still count', () => {
  const body = JSON.stringify({ model: 'm'.repeat(5000), usage: { prompt_tokens: 1, completion_tokens: 1 } });
  assert.deepEqual(readAll([body]), { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 });
  assert.deepEqual(readAll([JSON.stringify({ model: { a: 1 }, usage: { prompt_tokens: 1, completion_tokens: 1 } })]), { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 });
  // only [\w.:/@+-]: an escape sequence, a space or a non-ASCII letter never reaches egress.jsonl
  for (const model of ['m\u001b[31m', 'a b', 'é', 'x\ny', ''])
    assert.deepEqual(readAll([JSON.stringify({ model, usage: { prompt_tokens: 1, completion_tokens: 1 } })]), { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, JSON.stringify(model));
  const plain = 'openrouter/x-ai/grok-4.1:free@v2+b_c';
  assert.equal(readAll([JSON.stringify({ model: plain, usage: { prompt_tokens: 1, completion_tokens: 1 } })])?.model, plain);
});

test("OpenRouter's own usage.cost is read, and a BYOK call adds the upstream's charge to OpenRouter's fee", () => {
  // the shape of OpenRouter's usage accounting docs (chat completions)
  const usage = { prompt_tokens: 194, completion_tokens: 2, total_tokens: 196, cost: 0.95, cost_details: { upstream_inference_cost: 19 }, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 100 } };
  const want = { model: 'x/y', input: 194, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0.95 };
  assert.deepEqual(readAll([`data: ${JSON.stringify({ object: 'chat.completion.chunk', model: 'x/y', choices: [], usage })}\n\ndata: [DONE]\n\n`]), want);
  assert.deepEqual(readAll([JSON.stringify({ model: 'x/y', usage })]), want, 'a JSON body too');
  assert.equal(readAll([JSON.stringify({ usage: { ...usage, is_byok: true } })])?.cost, 0.95 + 19);
  assert.equal(readAll([JSON.stringify({ usage: { ...usage, is_byok: true, cost_details: {} } })])?.cost, 0.95);
  // a cost of 0 is a cost (a free model); one that is not a finite number of dollars, none
  assert.equal(readAll([JSON.stringify({ usage: { prompt_tokens: 1, cost: 0 } })])?.cost, 0);
  for (const cost of [-1, '0.5', null, 1e400, Infinity])
    assert.equal(readAll([`{"usage":{"prompt_tokens":1,"cost":${typeof cost === 'string' ? JSON.stringify(cost) : String(cost)}}}`])?.cost, undefined, String(cost));
});

test('a line with no newline does not grow without limit, and the stream recovers after it', () => {
  const m = usageOf();
  const chunk = 'x'.repeat(1 << 20);
  for (let i = 0; i < 64; i++) m.push(chunk); // 64 MiB, no newline
  assert.equal(m.result(), undefined);
  m.push(`\ndata: ${JSON.stringify({ usage: { prompt_tokens: 2, completion_tokens: 3 } })}\n\n`);
  assert.deepEqual(m.result(), { input: 2, output: 3, cacheRead: 0, cacheWrite: 0 });
  // the same for a JSON body
  const j = usageOf();
  j.push('{"a":"');
  for (let i = 0; i < 64; i++) j.push(chunk);
  j.push('"}');
  assert.equal(j.result(), undefined);
});

// Oversized input that is VALID usage: without the cap it would be read, so these fail when the cap is gone.
const CAP = 2 * 1024 * 1024;
const USAGE = { prompt_tokens: 11, completion_tokens: 22 };
const read = { input: 11, output: 22, cacheRead: 0, cacheWrite: 0 };
/** `{"usage":…,"pad":"xxx"}` of exactly `n` characters. */
const padded = (n: number) => {
  const head = `{"usage":${JSON.stringify(USAGE)},"pad":"`;
  return head + 'x'.repeat(n - head.length - 2) + '"}';
};

test('the cap: an SSE line past it is dropped even when it holds usage, and the stream goes on', () => {
  const line = (n: number) => `data: ${padded(n - 6)}`;
  assert.equal(line(CAP + 1).length, CAP + 1);
  for (const chunks of [(s: string) => [s + '\n'], (s: string) => split(s + '\n', 1 << 16), (s: string) => [s, '\n']]) {
    assert.equal(readAll(chunks(line(CAP + 1))), undefined);
    // the line at the cap is read, and one character more is not
    assert.deepEqual(readAll(chunks(line(CAP))), read);
    // a good line after the oversized one is still read
    const m = usageOf();
    for (const c of chunks(line(CAP + 1))) m.push(c);
    assert.equal(m.result(), undefined);
    m.push(`data: ${JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 2 } })}\n`);
    assert.deepEqual(m.result(), { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 });
  }
});

test('the cap: a JSON body past it is dropped even with usage at the end; one at the cap is read', () => {
  // `{"pad":"xxx","usage":…}` of exactly `n` characters, the usage last as in a real reply
  const body = (n: number) => {
    const [head, tail] = ['{"pad":"', `","usage":${JSON.stringify(USAGE)}}`];
    return head + 'x'.repeat(n - head.length - tail.length) + tail;
  };
  assert.equal(body(CAP).length, CAP);
  assert.deepEqual(readAll(split(body(CAP), 1 << 16)), read);
  assert.deepEqual(readAll([body(CAP)]), read);
  assert.equal(readAll(split(body(CAP + 1), 1 << 16)), undefined);
  assert.equal(readAll([body(CAP + 1)]), undefined);
  assert.equal(readAll([body(CAP * 4)]), undefined);
});

test('a huge stream of many lines is read in constant space and keeps the maximum', () => {
  const m = usageOf();
  const line = `data: ${JSON.stringify({ usage: { output_tokens: 7 } })}\n\n`;
  for (let i = 0; i < 100_000; i++) m.push(line);
  m.push(`data: ${JSON.stringify({ usage: { output_tokens: 9, input_tokens: 4 } })}\n\n`);
  m.push(`data: ${JSON.stringify({ usage: { output_tokens: 2 } })}\n\n`);
  assert.deepEqual(m.result(), { input: 4, output: 9, cacheRead: 0, cacheWrite: 0 });
});

test('result can be read before the end and again after', () => {
  const m = usageOf();
  m.push(`data: ${JSON.stringify({ usage: { output_tokens: 3 } })}\n`);
  assert.equal(m.result()?.output, 3);
  m.push(`data: ${JSON.stringify({ usage: { output_tokens: 8 } })}\n`);
  assert.equal(m.result()?.output, 8);
});

test('priceOf matches an id exactly and a family by substring', () => {
  const prices: Prices = { ids: { 'deepseek/x': { in: 1, out: 2 }, free: { in: 0, out: 0 } }, families: [['sonnet', { in: 3, out: 15 }], ['opus', { in: 5, out: 25 }]] };
  assert.deepEqual(priceOf(prices, 'deepseek/x'), { in: 1, out: 2 });
  assert.deepEqual(priceOf(prices, 'free'), { in: 0, out: 0 });
  assert.equal(priceOf(prices, 'deepseek/x:extended'), undefined);
  assert.equal(priceOf(prices, 'deepseek'), undefined);
  assert.deepEqual(priceOf(prices, 'claude-sonnet-4-5-20250929'), { in: 3, out: 15 });
  assert.deepEqual(priceOf(prices, 'claude-opus-4-1'), { in: 5, out: 25 });
  assert.equal(priceOf(prices, 'claude-haiku-4-5'), undefined);
  assert.equal(priceOf({}, 'anything'), undefined);
  // inherited names are not ids
  for (const m of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) assert.equal(priceOf(prices, m), undefined, m);
  // an empty family would match every model; it matches none
  assert.equal(priceOf({ families: [['', { in: 1, out: 1 }]] }, 'x'), undefined);
  // the first that matches wins, so a generation goes before its family
  const generations: Prices = { families: [['opus-5-5', { in: 4, out: 20, cacheRead: 0.05 }], ['opus', { in: 5, out: 25 }]] };
  assert.deepEqual(priceOf(generations, 'claude-opus-5-5'), { in: 4, out: 20, cacheRead: 0.05 });
  assert.deepEqual(priceOf(generations, 'claude-opus-5'), { in: 5, out: 25 });
  // an id keeps its whole price
  const haiku: Price = { in: 0.1, out: 0.5, cacheRead: 0.1, over: { prompt: 100_000, in: 0.5, out: 2.5 } };
  assert.deepEqual(priceOf({ ids: { 'claude-haiku-5-5': haiku } }, 'claude-haiku-5-5'), haiku);
});

test("usdOf: a model's own cache-read share, and a long prompt's dearer rate for the whole call", () => {
  assert.equal(usdOf({ input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0 }, { in: 4, out: 20, cacheRead: 0.05 }), 0.2);
  const haiku: Price = { in: 0.1, out: 0.5, over: { prompt: 100_000, in: 0.5, out: 2.5 } };
  // a prompt of 100K tokens, counting cache reads and writes, is still the low rate
  const at = { input: 60_000, output: 1_000, cacheRead: 30_000, cacheWrite: 10_000 };
  assert.equal(usdOf(at, haiku), ((60_000 + 30_000 * 0.1 + 10_000 * 1.25) * 0.1 + 1_000 * 0.5) / 1e6);
  // one token more prices every token of the call at the high rate
  const over = { ...at, input: 60_001 };
  assert.equal(usdOf(over, haiku), ((60_001 + 30_000 * 0.1 + 10_000 * 1.25) * 0.5 + 1_000 * 2.5) / 1e6);
});

test('a data line with no space after the colon is read, and a CRLF stream fed one character at a time is read whole', () => {
  assert.deepEqual(readAll([`data:${JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: 4 } })}\n\n`]), { input: 3, output: 4, cacheRead: 0, cacheWrite: 0 });
  const crlf = anthropic.replaceAll('\n', '\r\n');
  assert.deepEqual(readAll(split(crlf, 1)), { model: 'claude-sonnet-4-6', input: 1000, output: 300, cacheRead: 2000, cacheWrite: 400 });
});

test("a message_delta that repeats the input and cache counts does not add them twice: each field keeps its largest value", () => {
  const body = sse(
    ['message_start', { type: 'message_start', message: { model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, cache_read_input_tokens: 2000, cache_creation_input_tokens: 400, output_tokens: 1 } } }],
    ['message_delta', { type: 'message_delta', usage: { input_tokens: 1000, cache_read_input_tokens: 2000, cache_creation_input_tokens: 400, output_tokens: 300 } }],
  );
  assert.deepEqual(readAll([body]), { model: 'claude-sonnet-4-6', input: 1000, output: 300, cacheRead: 2000, cacheWrite: 400 });
});
