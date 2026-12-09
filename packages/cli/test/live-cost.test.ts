import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceOf, usdOf } from '@lamproom/adapters';
import { CLAUDE_PRICES, estimateUsd, liveCostUsd, totalsOf } from '../src/live-cost.ts';

const at = (s: number) => new Date(Date.UTC(2026, 11, 6, 12, 0, s)).toISOString();
const use = (s: number, usage: object) => ({ kind: 'event', at: at(s), event: { type: 'usage', usage } });

test('liveCostUsd: the reported cost, else a family estimate, 0 before any tokens, undefined when nothing prices it', () => {
  const lines = [{ kind: 'start', at: at(0) }, use(10, { input: 100_000, output: 0 }), use(20, { input: 200_000, output: 20_000 })];
  assert.equal(liveCostUsd(lines, 'sonnet')?.toFixed(2), '0.90');
  assert.equal(liveCostUsd(lines, 'sonnet', Date.parse(at(15)))?.toFixed(2), '0.30');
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

test('the run page and the proxy meter price Claude from one table: the same family gives the same dollars', () => {
  const usage = { input: 123_456, output: 7_890, cacheRead: 40_000, cacheWrite: 5_000 };
  for (const [family] of CLAUDE_PRICES) {
    const model = `claude-${family}-4-5-20260101`;
    assert.equal(usdOf(usage, priceOf({ families: CLAUDE_PRICES }, model)!), estimateUsd(model, usage), family);
  }
  assert.equal(estimateUsd('gpt-9', usage), undefined);
  assert.equal(priceOf({ families: CLAUDE_PRICES }, 'gpt-9'), undefined);
});
