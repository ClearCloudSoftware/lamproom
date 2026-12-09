/**
 * The inbox: every question and gate waiting on a person, across runs, by the rule the rail's count uses too
 * (`inboxOf`). Nothing is stored here: it reads the asks `lr-run-flow --page` writes in each run folder, and the page
 * answers them through the run's answer route.
 */
import type { Gate } from '../../core/src/flow/engine.ts';
import { askStep, isGateAsk } from '../../core/src/hitl/question.ts';
import type { PageAsk } from './ask/page.ts';
import { readEscalations } from './escalation.ts';
import { inboxOf, listRuns } from './flow-logs.ts';
import { findProject } from './isolation.ts';

export type CardKind = 'question' | 'batch' | 'gate' | 'failure' | 'paused';
export interface InboxCard {
  /** `<run>/<ask id>`; `<run>/<step>` on a paused card (a step name has a letter, and an ask id never does). */
  key: string;
  kind: CardKind;
  run: string;
  flow: string;
  /** The name of the project the run's folder belongs to. */
  project?: string;
  step: string;
  /** When it began waiting: the ask's `at`, or '' on a paused card. */
  since: string;
  summary: string;
  /** What to answer; none on a paused card. */
  ask?: PageAsk;
  /** The step's gate, on gate and failure cards and on a paused card for a gate. */
  gate?: Gate;
  /** A paused card for a question the step's agent parked on, not a gate: `summary` is its first question. */
  parked?: true;
  /** Slack has it (escalations.json holds its `ts`), and it isn't closed there. */
  escalated: boolean;
}
/** `model`: the AI step's model, or `shell`. */
export interface RunningStep { run: string; flow: string; project?: string; step: string; model: string }
export interface Inbox { cards: InboxCard[]; running: RunningStep[] }

const LIVE = new Set(['starting', 'running', 'queued', 'waiting']);
/** A run folder is writable by an agent in a Trusted run, so every field the page renders is checked to be text. */
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const clean = (g: Gate | undefined): Gate | undefined =>
  g && { ...g, reason: text(g.reason), evidence: Array.isArray(g.evidence) && g.evidence.every((e) => typeof e === 'string') ? g.evidence : [] };

export function readInbox(runsDir: string, dataDir: string): Inbox {
  const escalations = readEscalations(dataDir).asks;
  const cards: InboxCard[] = [];
  const running: RunningStep[] = [];
  for (const summary of listRuns(runsDir)) {
    if (summary.inbox === 0 && !LIVE.has(summary.status)) continue;
    try {
      cardsOf(summary.name);
    } catch {
      // a run folder of an odd shape (pinned by an older Lamproom, or written by an agent) hides only its own cards
    }
  }
  function cardsOf(name: string) {
    const waiting = inboxOf(runsDir, name);
    if (!waiting) return;
    const { run } = waiting;
    let project: string | undefined;
    try {
      project = text(findProject(dataDir, run.folder)?.name) || undefined;
    } catch {
      // a projects.json that does not parse: the card goes without its project
    }
    const base = { run: run.name, flow: text(run.flow), ...(project && { project }) };
    const found: InboxCard[] = [];
    const live: RunningStep[] = [];
    if (LIVE.has(run.status))
      for (const s of run.steps) if (s.state === 'running') live.push({ ...base, step: s.name, model: s.kind === 'ai' ? text(s.model) : 'shell' });
    // A paused run's steps: a gate, or a question its agent parked on (resuming asks either again).
    for (const s of waiting.steps) {
      const gate = s.state === 'awaiting_approval' ? clean(s.gate) : undefined;
      const paused = { ...base, key: `${run.name}/${s.name}`, kind: 'paused' as const, step: s.name, since: '', escalated: false };
      found.push(gate ? { ...paused, summary: gate.reason, gate } : { ...paused, summary: s.parkedAsks?.[0]?.prompt ?? '', parked: true });
    }
    for (const ask of waiting.asks) {
      const step = askStep(ask) ?? '';
      const key = `${run.name}/${ask.id}`;
      const escalated = !!escalations[key]?.ts && !escalations[key]?.closed;
      const common = { ...base, key, step, since: ask.at, ask, escalated };
      if (isGateAsk(ask)) {
        const gate = clean(run.steps.find((s) => s.name === step)?.gate);
        const kind = gate?.kind === 'escalation' || gate?.kind === 'run_failed' ? 'failure' : 'gate';
        found.push({ ...common, kind, summary: gate?.reason || ask.questions[0].prompt.slice(step.length + 2), ...(gate && { gate }) });
      } else if (ask.questions.length === 1) found.push({ ...common, kind: 'question', summary: ask.questions[0].prompt });
      else found.push({ ...common, kind: 'batch', summary: `${ask.questions.length} questions from one step — answer them together` });
    }
    // Pushed only once the whole run read cleanly: a throw part-way leaves none of its cards.
    cards.push(...found);
    running.push(...live);
  }
  // Timed cards oldest first, then live ones without a time, then paused ones; ties by key.
  const rank = (c: InboxCard) => (c.kind === 'paused' ? 2 : Number.isNaN(Date.parse(c.since)) ? 1 : 0);
  cards.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? Date.parse(a.since) - Date.parse(b.since) : 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { cards, running };
}

/** Whether a change to `file` (relative to the runs folder, as fs.watch reports it; null when it can't say) can change the inbox. */
export function touchesInbox(file: string | null): boolean {
  if (file === null) return true;
  const parts = file.split(/[\\/]/);
  return parts.includes('asks') || parts.includes('answers') || ['state.json', 'host.json', 'dismissed'].includes(parts.at(-1)!);
}
