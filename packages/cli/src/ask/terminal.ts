/**
 * Asks a batch of questions in the terminal: arrow keys (or option numbers,
 * or the first letters) for choices, typing for text and numbers.
 */
import { checkbox, confirm, input, password, select } from '@inquirer/prompts';
import type { AnswerValue, Answers, Question } from '@lamproom/core';
import { parseDecimal } from '../../../core/src/hitl/question.ts';
import type { Answerer } from './broker.ts';

export interface Prompts {
  select: typeof select;
  checkbox: typeof checkbox;
  input: typeof input;
  confirm: typeof confirm;
  /** For a secret: ask with `mask: true`, so the typed text shows as `*`. */
  password: typeof password;
}
/** The real prompts; tests pass stand-ins. */
export const defaultPrompts: Prompts = { select, checkbox, input, confirm, password };

/**
 * `text` as a terminal may show it. Agents, checks and boxes choose some of what Lamproom prints, so their control
 * characters (escapes, a carriage return) would drive the terminal: each becomes `?`. Tabs and newlines stay. Unicode's
 * bidi controls (the marks U+200E, U+200F and U+061C, the embeddings, overrides and isolates U+202A–U+202E and
 * U+2066–U+2069) go, as they make a line read in another order.
 */
export const printable = (text: string): string => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '?').replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
/** `printable`, on one line: a newline (or Unicode's line and paragraph separators) in an agent's text would start a line that looks like one of Lamproom's own. */
export const printableLine = (text: string): string => printable(text).replace(/[\n\u2028\u2029]/g, ' ');

/** For a run with no terminal: the agent is told, and carries on. */
export const noTerminal: Answerer = async () => {
  throw new Error('No one can answer questions in this run.');
};

/** text/number input rules: the value, or a message to show and ask again. */
export function parseTyped(q: Question, raw: string): { ok: true; value: AnswerValue } | { ok: false; message: string } {
  const t = raw.trim();
  if (!t) return q.required === false ? { ok: true, value: null } : { ok: false, message: 'answer required' };
  if (q.kind !== 'number') return { ok: true, value: t };
  const n = parseDecimal(t);
  return n !== undefined ? { ok: true, value: n } : { ok: false, message: 'enter a number' };
}

async function askOne(p: Prompts, q: Question, signal: AbortSignal): Promise<AnswerValue> {
  const message = printable(q.help ? `${q.prompt}\n  ${q.help}\n` : q.prompt);
  const required = q.required !== false;
  const skip = required ? [] : [{ name: 'Skip', value: null }];
  const ctx = { signal };
  const theme = { indexMode: 'number' as const };
  switch (q.kind) {
    case 'yes_no':
      return p.select<boolean | null>(
        { message, theme, choices: [{ name: 'Yes', value: true }, { name: 'No', value: false }, ...skip] },
        ctx,
      );
    case 'single_select':
      return p.select<string | null>(
        { message, theme, choices: [...(q.options ?? []).map((o) => ({ name: printable(o.label), value: o.value })), ...skip] },
        ctx,
      );
    case 'multi_select': {
      const picked = await p.checkbox<string>(
        { message, required, choices: (q.options ?? []).map((o) => ({ name: printable(o.label), value: o.value })) },
        ctx,
      );
      return picked.length ? picked : null;
    }
    default: {
      const validate = (raw: string) => {
        const r = parseTyped(q, raw);
        return r.ok ? true : r.message;
      };
      const raw = await p.input({ message, validate }, ctx);
      const r = parseTyped(q, raw);
      return r.ok ? r.value : null;
    }
  }
}

export function terminalAnswerer(prompts: Prompts = defaultPrompts, print: (line: string) => void = console.log): Answerer {
  return async (questions, signal) => {
    const answers: Answers = {};
    for (const [i, q] of questions.entries()) {
      if (questions.length > 1) print(`question ${i + 1} of ${questions.length}`);
      answers[q.id] = await askOne(prompts, q, signal);
    }
    return answers;
  };
}
