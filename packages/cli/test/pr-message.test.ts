import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BODY_MAX, prMessage } from '../src/land-message.ts';

const r = { row: { id: 't1' }, commits: [{ subject: 'second' }, { subject: 'first' }] } as Parameters<typeof prMessage>[0];

test('prMessage: the first commit is the title, then the commits, the review as it is, the trailer', () => {
  assert.equal(prMessage(r), 'first\n\n- first\n- second\n\nLamproom-Task: t1');
  assert.equal(prMessage(r, { text: '  Looks fine <b>x</b>\n', cut: false }), 'first\n\n- first\n- second\n\nLooks fine <b>x</b>\n\nLamproom-Task: t1');
  assert.equal(prMessage(r, { text: '  ', cut: false }), prMessage(r), 'an empty review is left out');
});

test('prMessage: a branch of many commits lists the first 200, oldest first, then how many more', () => {
  const many = { row: { id: 't1' }, commits: Array.from({ length: 450 }, (_, i) => ({ subject: `c${450 - i}` })) } as Parameters<typeof prMessage>[0];
  const lines = prMessage(many).split('\n').filter((l) => l.startsWith('- '));
  assert.equal(lines.length, 201);
  assert.deepEqual([lines[0], lines[199], lines[200]], ['- c1', '- c200', '- and 250 more']);
  assert.ok(prMessage(many, { text: 'x'.repeat(70_000), cut: false }).length < 60_000, 'with a long review, still under the limit');
});

test('prMessage: a long review is cut so the whole stays under the route limit', () => {
  const m = prMessage(r, { text: 'x'.repeat(70_000), cut: false });
  assert.ok(m.length < 60_000 && m.includes('(the review is cut here)'));
  assert.ok(prMessage(r, { text: 'short', cut: true }).includes('(the review is cut here)'));
});

test('prMessage: long commit subjects and a long review are cut to the route limit, with a note, and the trailer kept', () => {
  const long = { row: { id: 't1' }, commits: Array.from({ length: 200 }, (_, i) => ({ subject: `${i} ${'s'.repeat(300)}` })) } as Parameters<typeof prMessage>[0];
  const m = prMessage(long, { text: 'x'.repeat(50_000), cut: false });
  const body = m.split('\n').slice(1).join('\n').trim(); // as the page splits it
  assert.ok(body.length <= BODY_MAX, `${body.length}`);
  assert.ok(m.endsWith('\n(the description is cut here)\n\nLamproom-Task: t1'));
  assert.ok(!prMessage(r, { text: 'short', cut: false }).includes('description is cut'));
});
