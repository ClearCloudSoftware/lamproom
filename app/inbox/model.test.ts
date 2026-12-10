import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Question } from '../../packages/core/src/hitl/question.ts';
import type { PageAsk } from '../../packages/cli/src/ask/page.ts';
import { bodyShowsSummary, gateAnswers, isAnswered, keyAction, nextOpen, pick, ready, toAnswers, vanished, waited } from './model.ts';

const yn: Question = { id: 'yn', kind: 'yes_no', prompt: 'Retry?' };
const one: Question = { id: 'one', kind: 'single_select', prompt: 'Where?', options: [{ value: 'pg', label: 'Postgres' }, { value: 's3', label: 'Object storage' }] };
const many: Question = { id: 'many', kind: 'multi_select', prompt: 'Formats?', options: [{ value: 'csv', label: 'CSV' }, { value: 'tsv', label: 'TSV' }] };
const num: Question = { id: 'num', kind: 'number', prompt: 'Rows per chunk?' };
const text: Question = { id: 'text', kind: 'text', prompt: 'Anything else?', required: false };
const must: Question = { id: 'must', kind: 'text', prompt: 'Why?' };

test('what counts as an answer', () => {
  assert.deepEqual([isAnswered(yn, false), isAnswered(yn, 'no'), isAnswered(one, 's3'), isAnswered(one, 'gcs'), isAnswered(many, []), isAnswered(many, ['tsv'])], [true, false, true, false, false, true]);
  assert.deepEqual([isAnswered(num, '1e3'), isAnswered(num, '0x10'), isAnswered(num, '12abc'), isAnswered(num, ''), isAnswered(num, 7), isAnswered(num, '2.5'), isAnswered(num, 0)], [false, false, false, false, true, true, true]);
  assert.deepEqual([isAnswered(must, '  '), isAnswered(must, 'because'), isAnswered(text, undefined)], [false, true, true]);
  assert.equal(ready([yn, text], { yn: true }), true);
  assert.equal(ready([yn, must], { yn: true }), false);
});

test('the answers sent: numbers parsed, text trimmed, an optional question left alone as null', () => {
  assert.deepEqual(toAnswers([yn, num, many, text, must], { yn: false, num: ' 50000 ', many: ['csv'], must: ' ok ' }), { yn: false, num: 50000, many: ['csv'], text: null, must: 'ok' });
});

test('number keys pick, and toggle only in a pick-many', () => {
  assert.deepEqual([pick(yn, undefined, 1), pick(yn, true, 2), pick(yn, true, 3)], [true, false, undefined]);
  assert.deepEqual([pick(one, 'pg', 2), pick(one, 'pg', 3)], ['s3', undefined]);
  assert.deepEqual([pick(many, ['csv'], 2), pick(many, ['csv', 'tsv'], 1)], [['csv', 'tsv'], ['tsv']]);
  assert.equal(pick(num, '', 1), undefined);
});

test("a gate's answers carry the note and the host only where its ask asks for them", () => {
  const optional = (id: string): Question => ({ id, kind: 'text', prompt: id, required: false });
  const ask: PageAsk = { id: '1-0', heading: '', at: '', questions: [{ id: 'decision', kind: 'single_select', prompt: 'build: run failed', options: [{ value: 'retry', label: 'Retry' }, { value: 'fail', label: 'Fail' }] }, optional('note'), optional('allow_host')] };
  assert.deepEqual(gateAnswers(ask, 'retry', ' flaky ', ' registry.npmjs.org '), { decision: 'retry', note: 'flaky', allow_host: 'registry.npmjs.org' });
  assert.deepEqual(gateAnswers(ask, 'fail', '', 'registry.npmjs.org'), { decision: 'fail', note: null, allow_host: null });
  assert.deepEqual(gateAnswers({ ...ask, questions: ask.questions.slice(0, 1) }, 'retry', 'x', 'y'), { decision: 'retry' });
});

test('keys typed into a field stay in the field', () => {
  for (const key of ['a', 'r', 'j', '3', 'Enter', 'ArrowRight']) assert.equal(keyAction({ key, on: 'field' }), undefined, key);
  assert.equal(keyAction({ key: 'Enter', meta: true, on: 'field' }), 'submit');
  assert.equal(keyAction({ key: 'Enter', ctrl: true, on: 'field' }), 'submit');
  assert.equal(keyAction({ key: 'Escape', on: 'field' }), 'leave');
});

test('on the page the keys work the open card', () => {
  assert.deepEqual(
    ['j', 'ArrowDown', 'k', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter', 'a', 'r', '3'].map((key) => keyAction({ key, on: 'page' })),
    ['next', 'next', 'prev', 'prev', 'right', 'left', 'submit', 'approve', 'sendBack', { pick: 3 }],
  );
  assert.equal(keyAction({ key: '0', on: 'page' }), undefined);
  assert.equal(keyAction({ key: 'a', meta: true, on: 'page' }), undefined); // ⌘A selects all
  assert.equal(keyAction({ key: 'j', prevented: true, on: 'page' }), undefined);
  assert.equal(keyAction({ key: 'Enter', on: 'control' }), undefined); // the focused button's own click
  assert.equal(keyAction({ key: 'j', on: 'control' }), 'next');
});

test("on a button or link outside the open card, only esc is the inbox's: a, r or a digit never decide a card you aren't on", () => {
  for (const key of ['a', 'r', '3', 'j', 'k', 'Enter', 'ArrowRight']) assert.equal(keyAction({ key, on: 'away' }), undefined, key);
  assert.equal(keyAction({ key: 'Escape', on: 'away' }), 'leave');
});

test('the card that opens when the queue changes', () => {
  assert.equal(nextOpen(['a', 'b', 'c'], ['a', 'b', 'c', 'd'], 'b'), 'b'); // a new card never moves you
  assert.equal(nextOpen(['a', 'b', 'c'], ['a', 'c'], 'b'), 'c'); // yours closed: the next one takes its place
  assert.equal(nextOpen(['a', 'b', 'c'], ['c'], 'b'), 'c');
  assert.equal(nextOpen(['a', 'b'], ['a'], 'b'), 'a'); // the last one closed: the one before it
  assert.equal(nextOpen([], ['x', 'y'], undefined), 'x');
  assert.equal(nextOpen(['a'], [], 'a'), undefined);
  const card = (key: string) => ({ key, run: key, step: 'plan' });
  assert.deepEqual(vanished([card('a'), card('b'), card('c')], [card('c')], new Set(['a'])), ['b']); // a was sent here; b closed elsewhere
});

test("vanished doesn't name a card whose run and step came back as a paused card", () => {
  const onGate = { key: 'r1/1-0', run: 'r1', step: 'review' };
  const paused = { key: 'r1/review', run: 'r1', step: 'review' }; // its host died: the same gate, now waiting for a resume
  assert.deepEqual(vanished([onGate], [paused], new Set()), []);
  assert.deepEqual(vanished([onGate], [{ ...paused, run: 'r2', key: 'r2/review' }], new Set()), ['r1/1-0']); // another run's step
  assert.deepEqual(vanished([onGate], [{ ...paused, step: 'plan', key: 'r1/plan' }], new Set()), ['r1/1-0']); // another step
  assert.deepEqual(vanished([onGate], [{ key: 'r1/2-0', run: 'r1', step: 'review' }], new Set()), []); // asked again under a new id when its run parked
});

test('how long a card has waited', () => {
  const now = Date.parse('2026-12-06T10:00:00Z');
  const ago = (s: number) => new Date(now - s * 1000).toISOString();
  assert.deepEqual([waited(ago(41), now), waited(ago(9 * 60 + 41), now), waited(ago(95 * 60), now), waited('', now)], ['41s', '9m 41s', '1h 35m', '']);
});

test('an optional question counts when left blank or answered, never with text that is not an answer', () => {
  const opt: Question = { ...num, required: false };
  assert.deepEqual([isAnswered(opt, undefined), isAnswered(opt, ''), isAnswered(opt, ' 12 '), isAnswered(opt, '12abc'), isAnswered(opt, '50,000')], [true, true, true, false, false]);
  assert.deepEqual([isAnswered(text, '  '), isAnswered({ ...many, required: false }, [])], [true, true]);
});

test('an open gate or failure card shows its summary once: its body has it; questions, batches and paused cards do not', () => {
  assert.deepEqual(['gate', 'failure', 'question', 'batch', 'paused'].map(bodyShowsSummary), [true, true, false, false, false]);
});
