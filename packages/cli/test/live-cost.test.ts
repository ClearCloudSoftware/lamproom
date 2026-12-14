import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceOf, usdOf } from '@lamproom/adapters';
import { CLAUDE_PRICES, estimateUsd, liveCostUsd, totalsOf } from '../src/live-cost.ts';

const at = (s: number) => new Date(Date.UTC(2026, 11, 6, 12, 0, s)).toISOString();
const use = (s: number, usage: object) => ({ kind: 'event', at: at(s), event: { type: 'usage', usage } });

test('liveCostUsd: the reported cost, else a family estimate, 0 before any tokens, undefined when nothing prices it', () => {
  const lines = [{ kind: 'start', at: at(0) }, use(10, { input: 100_000, output: 0 }), use(20, { input: 200_000, output: 20_000 })];
  assert.equal(liveCostUsd(lines, 'sonnet')?.toFixed(2), '0.60');
  assert.equal(liveCostUsd(lines, 'sonnet', Date.parse(at(15)))?.toFixed(2), '0.20');
  assert.equal(liveCostUsd(lines, 'sonnet', Date.parse(at(5))), 0);
  assert.equal(liveCostUsd([...lines, use(30, { input: 1, output: 1, costUsd: 0.05 })], 'openrouter/x'), 0.05);
  assert.equal(liveCostUsd(lines, 'claude-mystery'), undefined);
  assert.equal(liveCostUsd([{ kind: 'start', at: at(0) }], 'claude-mystery'), 0);
});

test('totalsOf counts only numbers', () => {
  const bad = totalsOf([use(1, { input: '5', output: 'x', cacheRead: null, numTurns: '2', cacheWrite: Infinity, costUsd: '0.5' })]);
  assert.deepEqual([bad.input, bad.output, bad.cacheRead, bad.cacheWrite, bad.turns, bad.costUsd], [0, 0, 0, 0, 0, undefined]);
  assert.equal(totalsOf([use(1, { input: 5, costUsd: 0.5 })]).costUsd, 0.5);
});

test("CLAUDE_PRICES: Anthropic's list price for each Claude model, by its id and by the CLI's alias", () => {
  // USD per million tokens of input, output and cache reads (Anthropic's price list, models of November 2026). A
  // family's word alone is the CLI's alias, which runs the newest model, and a model newer than the list (here
  // made-up ids such as claude-opus-5-6) gets that newest price too, not an older generation's.
  const list: Record<string, [number, number, number]> = {
    'claude-fable-5-2': [8, 40, 0.2], 'claude-mythos-5-2': [8, 40, 0.2], fable: [8, 40, 0.2], mythos: [8, 40, 0.2],
    'claude-fable-5-3': [8, 40, 0.2], 'claude-mythos-6': [8, 40, 0.2],
    'claude-fable-5-1': [10, 50, 0.25], 'claude-mythos-5-1': [10, 50, 0.25],
    'claude-fable-5': [10, 50, 1], 'claude-mythos-5': [10, 50, 1],
    'claude-opus-5-5': [4, 20, 0.2], opus: [4, 20, 0.2], 'opus[1m]': [4, 20, 0.2], 'claude-opus-5-6': [4, 20, 0.2], 'claude-opus-6': [4, 20, 0.2],
    'claude-opus-5': [5, 25, 0.5], 'claude-opus-4-8': [5, 25, 0.5], 'claude-opus-4-7': [5, 25, 0.5], 'claude-opus-4-6': [5, 25, 0.5],
    'claude-opus-4-5': [5, 25, 0.5], 'claude-opus-4-5-20251101': [5, 25, 0.5],
    'claude-sonnet-5-5': [2, 10, 0.1], sonnet: [2, 10, 0.1], 'claude-sonnet-5-6': [2, 10, 0.1],
    'claude-sonnet-5': [2, 10, 0.2], 'claude-sonnet-4-6': [3, 15, 0.3],
    'claude-haiku-5-5': [0.1, 0.5, 0.01], haiku: [0.1, 0.5, 0.01], 'claude-haiku-5-6': [0.1, 0.5, 0.01],
    'claude-haiku-4-5': [1, 5, 0.1], 'claude-haiku-4-5-20251001': [1, 5, 0.1],
  };
  const M = 1_000_000;
  const call = { input: 1_000, output: 1_000, cacheRead: 1_000, cacheWrite: 1_000 };
  for (const [model, [inp, out, read]] of Object.entries(list)) {
    // a cache write costs a quarter more than input
    assert.equal(estimateUsd(model, { input: M, output: M, cacheRead: M, cacheWrite: M })?.toFixed(4), (inp + out + read + inp * 1.25).toFixed(4), model);
    // the Docker proxy prices a short call from the same table, to the same dollars
    assert.equal(usdOf(call, priceOf(CLAUDE_PRICES, model)!), estimateUsd(model, call), model);
  }
  assert.equal(estimateUsd('gpt-9', call), undefined);
  assert.equal(priceOf(CLAUDE_PRICES, 'gpt-9'), undefined);
});
