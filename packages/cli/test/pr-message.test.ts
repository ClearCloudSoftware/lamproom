import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prMessage } from '../src/land-message.ts';

const r = { row: { id: 't1' }, commits: [{ subject: 'second' }, { subject: 'first' }] } as Parameters<typeof prMessage>[0];

test('prMessage: the first commit is the title, then the commits, the review as it is, the trailer', () => {
  assert.equal(prMessage(r), 'first\n\n- first\n- second\n\nLamproom-Task: t1');
  assert.equal(prMessage(r, { text: '  Looks fine <b>x</b>\n', cut: false }), 'first\n\n- first\n- second\n\nLooks fine <b>x</b>\n\nLamproom-Task: t1');
  assert.equal(prMessage(r, { text: '  ', cut: false }), prMessage(r), 'an empty review is left out');
});

test('prMessage: a long review is cut so the whole stays under the route limit', () => {
  const m = prMessage(r, { text: 'x'.repeat(70_000), cut: false });
  assert.ok(m.length < 60_000 && m.includes('(the review is cut here)'));
  assert.ok(prMessage(r, { text: 'short', cut: true }).includes('(the review is cut here)'));
});
