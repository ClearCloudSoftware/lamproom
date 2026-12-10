/** The inbox's rules, with no Node or DOM in them: what counts as an answer, what keys mean, which card opens. */
import { parseDecimal, type AnswerValue, type Question } from '../../packages/core/src/hitl/question.ts';
import type { PageAsk } from '../../packages/cli/src/ask/page.ts';

const asNumber = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? (parseDecimal(v) ?? NaN) : NaN);
const values = (q: Question) => q.options?.map((o) => o.value) ?? [];

/** `v` answers `q` as asked, required or not. */
function fits(q: Question, v: unknown): boolean {
  switch (q.kind) {
    case 'text':
      return typeof v === 'string' && v.trim() !== '';
    case 'number':
      return Number.isFinite(asNumber(v));
    case 'multi_select':
      return Array.isArray(v) && v.length > 0 && v.every((x) => values(q).includes(x));
    case 'single_select':
      return typeof v === 'string' && values(q).includes(v);
    case 'yes_no':
      return typeof v === 'boolean';
  }
}

/** Nothing given: unset, blank text, or no options picked. */
const blank = (v: unknown) => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);

/** True when `v` answers `q`. An optional question counts when left blank, never with text that isn't an answer (`12abc` in a number). Text needs non-blank text; a number, text that parses as a finite number (or a number); a pick-many, at least one of its options; a pick-one, one of its options; a yes/no, a boolean. */
export const isAnswered = (q: Question, v: unknown): boolean => fits(q, v) || (q.required === false && blank(v));

/** Every question is answered: this lights up Send and Submit all. */
export const ready = (questions: Question[], values: Record<string, unknown>): boolean => questions.every((q) => isAnswered(q, values[q.id]));

/** The answers the run gets: numbers parsed, text trimmed, and anything unanswered (an optional question left alone) as null. */
export function toAnswers(questions: Question[], values: Record<string, unknown>): Record<string, AnswerValue> {
  return Object.fromEntries(
    questions.map((q) => {
      const v = values[q.id];
      if (!fits(q, v)) return [q.id, null];
      return [q.id, q.kind === 'number' ? asNumber(v) : q.kind === 'text' ? (v as string).trim() : (v as AnswerValue)];
    }),
  );
}

/** What number key `n` (1–9) makes of `q`'s value `current`. Yes/no: 1 → true, 2 → false. Pick-one: option n. Pick-many: option n toggled. Undefined when the key means nothing for `q`. */
export function pick(q: Question, current: unknown, n: number): unknown {
  if (q.kind === 'yes_no') return n === 1 ? true : n === 2 ? false : undefined;
  const option = q.options?.[n - 1]?.value;
  if (option === undefined) return undefined;
  if (q.kind === 'single_select') return option;
  if (q.kind !== 'multi_select') return undefined;
  const now = Array.isArray(current) ? (current as string[]) : [];
  return now.includes(option) ? now.filter((x) => x !== option) : [...now, option];
}

/** A gate ask's answers (flow-run.ts `askGate`): the decision; the note, null when blank, if the ask has one; the host to allow, on a retry only, if the ask has one. */
export function gateAnswers(ask: PageAsk, decision: string, note: string, host: string): Record<string, unknown> {
  const has = (id: string) => ask.questions.some((q) => q.id === id);
  return {
    decision,
    ...(has('note') && { note: note.trim() || null }),
    ...(has('allow_host') && { allow_host: decision === 'retry' && host.trim() ? host.trim() : null }),
  };
}

/** `on`: where focus is. A field is an input, textarea, select or contenteditable; a control is a button or a link in the open card; away is a button or link anywhere else; anything else is the page. */
export interface Key { key: string; meta?: boolean; ctrl?: boolean; alt?: boolean; prevented?: boolean; on: 'field' | 'control' | 'away' | 'page' }
export type Action = 'next' | 'prev' | 'right' | 'left' | 'submit' | 'approve' | 'sendBack' | 'leave' | { pick: number };

const MOVES: Record<string, Action> = { j: 'next', ArrowDown: 'next', k: 'prev', ArrowUp: 'prev', ArrowRight: 'right', ArrowLeft: 'left', a: 'approve', r: 'sendBack' };

/** What a key press means on the inbox; undefined leaves it to the browser. A key typed into a field stays in the field. */
export function keyAction(k: Key): Action | undefined {
  if (k.prevented) return undefined;
  if (k.key === 'Escape') return 'leave';
  if (k.on === 'away') return undefined; // a key on another card's header or the rail must not decide the open card
  if (k.on === 'field') return k.key === 'Enter' && (k.meta || k.ctrl) ? 'submit' : undefined;
  if (k.meta || k.ctrl || k.alt) return undefined;
  if (k.key === 'Enter') return k.on === 'page' ? 'submit' : undefined; // on a control, the browser clicks it
  if (k.key === ' ' && k.on === 'control') return undefined;
  if (MOVES[k.key]) return MOVES[k.key];
  return /^[1-9]$/.test(k.key) ? { pick: Number(k.key) } : undefined;
}

/** The card to open after the queue changed: the open one while it's there; else the first card that followed it and still is; else the last card. With none open, the first; with no cards, none. */
export function nextOpen(before: string[], after: string[], open: string | undefined): string | undefined {
  if (open === undefined) return after[0];
  if (after.includes(open)) return open;
  return before.slice(before.indexOf(open) + 1).find((k) => after.includes(k)) ?? after.at(-1);
}

/** An open gate or failure card prints its summary as the first line of its body, so its header drops the line (a closed card keeps it). */
export const bodyShowsSummary = (kind: string): boolean => kind === 'gate' || kind === 'failure';

type Card = { key: string; run: string; step: string };
/**
 * The keys of cards that left the queue without this page sending them. Not one whose run and step still has a card:
 * that step still waits on you (its host died and its gate came back as a paused card, or its run parked and asked again).
 */
export const vanished = (before: Card[], after: Card[], sent: ReadonlySet<string>): string[] =>
  before.filter((c) => !sent.has(c.key) && !after.some((a) => a.key === c.key || (a.run === c.run && a.step === c.step))).map((c) => c.key);

/** `41s`, `9m 41s`, `1h 35m`: seconds under 90 s, minutes under 90 min. '' when `since` isn't a time. */
export function waited(since: string, now: number): string {
  const t = Date.parse(since);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 90) return `${s}s`;
  if (s < 90 * 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
