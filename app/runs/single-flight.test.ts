import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latched, singleFlight } from './single-flight.ts';

test('a second start while one is in flight is ignored, and goes through once the first was refused', () => {
  const s = singleFlight();
  assert.deepEqual([s.enter(), s.enter(), s.enter()], [true, false, false]);
  s.leave();
  assert.equal(s.enter(), true);
});

test("the Start button's wiring: a double click sends one start; a refused one lets the next through, a started one never does", async () => {
  const sent: string[] = [];
  let settle!: { ok: () => void; no: () => void };
  const go = latched(singleFlight(), (arg: string) => (sent.push(arg), new Promise<void>((ok, no) => (settle = { ok, no: () => no(new Error('refused')) }))));
  go('a');
  go('b'); // the double click
  assert.deepEqual(sent, ['a']);
  settle.no();
  await new Promise((r) => setImmediate(r));
  go('c');
  assert.deepEqual(sent, ['a', 'c']);
  settle.ok();
  await new Promise((r) => setImmediate(r));
  go('d');
  assert.deepEqual(sent, ['a', 'c']);
});
