import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveCostUsd, totalsOf } from '../src/live-cost.ts';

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
