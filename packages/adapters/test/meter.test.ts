import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceOf, usageOf, usdOf } from '../src/exec/meter.ts';
import { estimateUsd } from '../../cli/src/live-cost.ts';

const sse = (...events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
const anthropic = sse(
  ['message_start', { type: 'message_start', message: { model: 'claude-sonnet-4-5', usage: { input_tokens: 1000, cache_read_input_tokens: 2000, cache_creation_input_tokens: 400, output_tokens: 1 } } }],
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
  const want = { model: 'claude-sonnet-4-5', input: 1000, output: 300, cacheRead: 2000, cacheWrite: 400 };
  for (const n of [1, 7, 50, anthropic.length]) assert.deepEqual(readAll(split(anthropic, n).map((c) => Buffer.from(c))), want, `chunks of ${n}`);
  const usd = usdOf(want, { in: 3, out: 15 });
  assert.equal(usd, ((1000 + 2000 * 0.1 + 400 * 1.25) * 3 + 300 * 15) / 1e6);
  // the run page's own estimate agrees on the same call
  assert.equal(usd, estimateUsd(want.model, want));
});

test('a multibyte character split across chunks does not break the line', () => {
  const body = Buffer.from(`data: ${JSON.stringify({ model: 'é-€', usage: { prompt_tokens: 5, completion_tokens: 6 } })}\n\n`);
  const at = body.indexOf(0xe2) + 1; // inside the euro sign
  assert.deepEqual(readAll([body.subarray(0, at), body.subarray(at)]), { model: 'é-€', input: 5, output: 6, cacheRead: 0, cacheWrite: 0 });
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
  const prices = { ids: { 'deepseek/x': { in: 1, out: 2 }, free: { in: 0, out: 0 } }, families: [['sonnet', 3, 15], ['opus', 5, 25]] as [string, number, number][] };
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
  assert.equal(priceOf({ families: [['', 1, 1]] }, 'x'), undefined);
});
