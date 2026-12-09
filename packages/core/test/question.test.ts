import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askStep, checkQuestions, isGateAsk, parseDecimal } from '../src/hitl/question.ts';
import type { Question } from '../src/hitl/question.ts';

const q = (id: string): Question => ({ id, prompt: `${id}?`, kind: 'text' });

test('a valid batch passes', () => assert.equal(checkQuestions([{ id: 'a', prompt: 'A?', kind: 'text' }]), undefined));
test('an empty batch is refused', () => assert.equal(checkQuestions([]), 'no questions'));
test('duplicate ids are refused', () => assert.equal(checkQuestions([q('a'), q('a')]), 'duplicate question id "a"'));
test('a select kind needs options', () =>
  assert.equal(checkQuestions([{ id: 's', prompt: 'S?', kind: 'single_select' }]), 'question "s" needs options'));
test('an empty prompt is refused', () =>
  assert.equal(checkQuestions([{ id: 'a', prompt: ' ', kind: 'text' }]), 'question "a" has no prompt'));

const decision = { id: 'decision', kind: 'single_select' as const, prompt: 'review: approval needed', options: [{ value: 'approve', label: 'Approve' }] };
test('an ask names its step: the agent heading, else the gate prompt', () => {
  assert.equal(askStep({ heading: '-- plan asks:', questions: [{ id: 'q', kind: 'text', prompt: 'Why?' }] }), 'plan');
  assert.equal(askStep({ heading: '', questions: [decision] }), 'review');
  assert.equal(askStep({ heading: '', questions: [] }), undefined);
  assert.equal(isGateAsk({ questions: [decision] }), true);
  assert.equal(isGateAsk({ questions: [{ ...decision, id: 'approve', prompt: 'Run pnpm test?' }] }), false); // a Trusted run's approval is a question
});

test('parseDecimal takes plain decimals only', () => {
  assert.deepEqual(['0', '-2.5', '+3', '.5', ' 7 ', '2.'].map(parseDecimal), [0, -2.5, 3, 0.5, 7, 2]);
  for (const bad of ['0x10', '1e3', '0b1', 'Infinity', '', '  ', '12abc', '9'.repeat(400)]) assert.equal(parseDecimal(bad), undefined, bad);
});
