import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Question } from '@lamproom/core';
import { noTerminal, parseTyped, printable, printableLine, terminalAnswerer } from '../src/ask/terminal.ts';
import type { Prompts } from '../src/ask/terminal.ts';

type Config = { message: string; choices: { name: string; value: unknown }[]; required?: boolean; validate: (v: string) => unknown };
type Call = { kind: 'select' | 'checkbox' | 'input'; config: Config };

/** Fake prompts: each call is recorded and answered by `reply(call)`. */
function fakePrompts(reply: (call: Call) => unknown) {
  const calls: Call[] = [];
  const make = (kind: Call['kind']) => (async (config: Config) => {
    calls.push({ kind, config });
    return reply({ kind, config });
  }) as never; // each of the three prompts has its own type; the fake answers all of them alike
  const prompts: Prompts = { select: make('select'), checkbox: make('checkbox'), input: make('input'), confirm: (async () => true) as never, password: (async () => '') as never };
  return { calls, prompts };
}

const signal = new AbortController().signal;
const yn = (required?: boolean): Question => ({ id: 'ok', prompt: 'OK?', kind: 'yes_no', ...(required === false && { required }) });
const pick = (kind: 'single_select' | 'multi_select', required?: boolean): Question => ({
  id: 'p',
  prompt: 'Pick',
  kind,
  options: [
    { value: 'a', label: 'Alpha' },
    { value: 'b', label: 'Beta' },
  ],
  ...(required === false && { required }),
});

test('parseTyped: numbers, empties and text', () => {
  const num: Question = { id: 'n', prompt: 'N?', kind: 'number' };
  const text: Question = { id: 't', prompt: 'T?', kind: 'text' };
  assert.deepEqual(parseTyped(num, '42'), { ok: true, value: 42 });
  assert.deepEqual(parseTyped(num, 'abc'), { ok: false, message: 'enter a number' });
  assert.deepEqual(parseTyped(num, '0x10'), { ok: false, message: 'enter a number' });
  assert.deepEqual(parseTyped(num, '2.5'), { ok: true, value: 2.5 });
  assert.deepEqual(parseTyped(text, ''), { ok: false, message: 'answer required' });
  assert.deepEqual(parseTyped({ ...text, required: false }, ' '), { ok: true, value: null });
  assert.deepEqual(parseTyped(text, ' hi '), { ok: true, value: 'hi' });
});

test('a batch shows "question i of n" and the help text', async () => {
  const printed: string[] = [];
  const { calls, prompts } = fakePrompts(() => 'x');
  const qs: Question[] = [
    { id: 'a', prompt: 'A?', help: 'Some context.', kind: 'text' },
    { id: 'b', prompt: 'B?', kind: 'text' },
  ];
  assert.deepEqual(await terminalAnswerer(prompts, (l) => printed.push(l))(qs, signal), { a: 'x', b: 'x' });
  assert.deepEqual(printed, ['question 1 of 2', 'question 2 of 2']);
  assert.match(calls[0].config.message, /A\?[\s\S]*Some context\./);
});

test("a question's text reaches the prompt without control characters", async () => {
  const { calls, prompts } = fakePrompts(() => 'a');
  const q: Question = { id: 'p', prompt: 'Pick\x1b[2J', help: 'ctx\x07', kind: 'single_select', options: [{ value: 'a', label: 'Al\x1b]0;x\x07pha' }] };
  await terminalAnswerer(prompts, () => {})([q], signal);
  assert.equal(calls[0].config.message, 'Pick?[2J\n  ctx?\n');
  assert.equal(calls[0].config.choices[0].name, 'Al?]0;x?pha');
});

test('a single question has no "question i of n" line', async () => {
  const printed: string[] = [];
  await terminalAnswerer(fakePrompts(() => 'x').prompts, (l) => printed.push(l))([{ id: 'a', prompt: 'A?', kind: 'text' }], signal);
  assert.deepEqual(printed, []);
});

test('text and number use input with the parseTyped rules', async () => {
  const { calls, prompts } = fakePrompts(() => '7');
  const answers = await terminalAnswerer(prompts, () => {})([{ id: 'n', prompt: 'N?', kind: 'number' }], signal);
  assert.deepEqual(answers, { n: 7 });
  assert.equal(calls[0].kind, 'input');
  assert.equal(calls[0].config.validate('abc'), 'enter a number');
  assert.equal(calls[0].config.validate('3'), true);
});

test('yes_no maps to Yes/No and returns a boolean; optional adds Skip → null', async () => {
  const { calls, prompts } = fakePrompts(() => true);
  assert.deepEqual(await terminalAnswerer(prompts, () => {})([yn()], signal), { ok: true });
  assert.deepEqual(
    calls[0].config.choices.map((c) => c.name),
    ['Yes', 'No'],
  );
  const optional = fakePrompts((c) => c.config.choices.at(-1)!.value);
  assert.deepEqual(await terminalAnswerer(optional.prompts, () => {})([yn(false)], signal), { ok: null });
  assert.deepEqual(
    optional.calls[0].config.choices.map((c) => c.name),
    ['Yes', 'No', 'Skip'],
  );
});

test('single_select returns the option value; optional adds Skip → null', async () => {
  const { calls, prompts } = fakePrompts((c) => c.config.choices[1].value);
  assert.deepEqual(await terminalAnswerer(prompts, () => {})([pick('single_select')], signal), { p: 'b' });
  assert.deepEqual(
    calls[0].config.choices.map((c) => c.name),
    ['Alpha', 'Beta'],
  );
  const optional = fakePrompts((c) => c.config.choices.at(-1)!.value);
  assert.deepEqual(await terminalAnswerer(optional.prompts, () => {})([pick('single_select', false)], signal), { p: null });
});

test('multi_select: required needs a tick; optional with none ticked → null', async () => {
  const req = fakePrompts(() => ['a', 'b']);
  assert.deepEqual(await terminalAnswerer(req.prompts, () => {})([pick('multi_select')], signal), { p: ['a', 'b'] });
  assert.equal(req.calls[0].kind, 'checkbox');
  assert.equal(req.calls[0].config.required, true);
  const opt = fakePrompts(() => []);
  assert.deepEqual(await terminalAnswerer(opt.prompts, () => {})([pick('multi_select', false)], signal), { p: null });
  assert.equal(opt.calls[0].config.required, false);
});

test('the prompts get the abort signal', async () => {
  const seen: unknown[] = [];
  const prompts: Prompts = {
    select: (async (_c: unknown, ctx?: { signal?: AbortSignal }) => (seen.push(ctx?.signal), true)) as never,
    checkbox: (async () => []) as never,
    input: (async () => '') as never,
    confirm: (async () => true) as never,
    password: (async () => '') as never,
  };
  await terminalAnswerer(prompts, () => {})([yn()], signal);
  assert.equal(seen[0], signal);
});

test('noTerminal refuses with the fixed message', async () => {
  await assert.rejects(noTerminal([yn()], signal), { message: 'No one can answer questions in this run.' });
});

test("printable turns control characters into ? and drops Unicode's bidi controls, which can make a line read in another order", () => {
  assert.equal(printable('a\x1b[31mb\u202Ec\u2066d\u2069e\u202Af\nok'), 'a?[31mbcdef\nok');
  assert.equal(printableLine('x\u2067y\u202Dz\nw'), 'xyz w');
  assert.equal(printable('a\u200Eb\u200Fc\u061Cd'), 'abcd'); // the marks: left-to-right, right-to-left, Arabic letter
  assert.equal(printableLine('x\u2028y\u2029z'), 'x y z'); // Unicode's line and paragraph separators break a line too
  assert.equal(printable('\u200D\u2065\u206A'), '\u200D\u2065\u206A'); // next to them, but not bidi controls: left as they are
});
