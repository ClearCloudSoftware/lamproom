import { test } from 'node:test';
import assert from 'node:assert/strict';
import { singleFlight } from './single-flight.ts';

test('a second start while one is in flight is ignored, and goes through once the first was refused', () => {
  const s = singleFlight();
  assert.deepEqual([s.enter(), s.enter(), s.enter()], [true, false, false]);
  s.leave();
  assert.equal(s.enter(), true);
});
