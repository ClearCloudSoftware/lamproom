import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Question } from '../../core/src/hitl/question.ts';
import { listRuns } from '../src/flow-logs.ts';
import { readInbox, touchesInbox } from '../src/inbox.ts';

const base = mkdtempSync(join(tmpdir(), 'lr-inbox-'));
const runs = join(base, 'runs');
const data = join(base, 'data');
const repo = join(base, 'shop');
mkdirSync(runs);
mkdirSync(data);
mkdirSync(repo);
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'shop', repoPath: realpathSync(repo) }]));

const at = (min: number) => new Date(Date.parse('2026-12-06T10:00:00Z') + min * 60_000).toISOString();
type Ask = { id: string; heading: string; at: string; questions: Question[] };
const make = (name: string, o: { pid: number; folder?: string; steps: Record<string, object>; asks: Ask[]; kinds?: Record<string, 'ai' | 'shell'>; state?: string; page?: boolean; runs?: object[] }) => {
  const dir = join(runs, name);
  mkdirSync(join(dir, 'asks'), { recursive: true });
  const ids = Object.keys(o.steps);
  const config = {
    name: `flow-${name}`, folder: o.folder ?? '/w', budgetUsd: 0, warnings: [],
    flow: { steps: ids.map((id) => ({ id, requires: [], produces: [], approval: true, maxAttempts: 3 })), edges: [] },
    steps: Object.fromEntries(ids.map((id) => [id, o.kinds?.[id] === 'shell' ? { kind: 'shell', command: 'true', timeoutMinutes: 30 } : { kind: 'ai', verdict: false, run: { adapter: 'claude-code', spec: { model: 'opus' } } }])),
  };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(dir, 'none') }));
  writeFileSync(join(dir, 'state.json'), o.state ?? JSON.stringify({ status: 'running', steps: o.steps, runs: o.runs ?? [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: o.pid, page: o.page ?? true }));
  for (const a of o.asks) writeFileSync(join(dir, 'asks', `${a.id}.json`), JSON.stringify(a));
};
const gate = (kind: string, reason: string, decisions: string[]) => ({ state: 'awaiting_approval', attempts: 1, inputs: [], gate: { kind, reason, evidence: [], decisions } });
/** A gate's ask, as flow-run.ts `askGate` writes it. */
const gateAsk = (id: string, when: string, step: string, reason: string, decisions: string[]): Ask => ({
  id, heading: '', at: when,
  questions: [
    { id: 'decision', kind: 'single_select', prompt: `${step}: ${reason}`, options: decisions.map((value) => ({ value, label: value })) },
    { id: 'note', kind: 'text', prompt: 'Note for the next run (optional)', required: false },
  ],
});
const running = { state: 'running', attempts: 1, inputs: [] };
/** A step's run that parked on `questions`, unanswered (flow-exec.ts `execAi`). */
const parkedRun = (step: string, questions: unknown) => ({ id: 1, step, attempt: 1, live: false, costUsd: 0.1, wasted: false, parked: { questions, notes: '/n.md' } });

make('A', {
  pid: process.pid, folder: repo, steps: { plan: running, research: running },
  asks: [
    { id: '1-0', heading: '-- research asks:', at: at(1), questions: [{ id: 'q', kind: 'single_select', prompt: 'Estimate spend from tokens, or record it as unknown?', options: [{ value: 'est', label: 'Estimate' }, { value: 'unk', label: 'Unknown' }] }] },
    { id: '2-0', heading: '-- plan asks:', at: at(2), questions: [{ id: 'a', kind: 'text', prompt: 'Why?' }, { id: 'b', kind: 'yes_no', prompt: 'Sure?' }] },
  ],
});
make('B', { pid: process.pid, steps: { review: gate('verdict', 'approval needed', ['approve', 'reject']) }, kinds: { review: 'shell' }, asks: [gateAsk('1-0', at(0), 'review', 'approval needed', ['approve', 'reject'])] });
make('C', { pid: process.pid, steps: { build: gate('run_failed', 'run failed: exit 127', ['retry', 'fail']) }, kinds: { build: 'shell' }, asks: [gateAsk('1-0', at(3), 'build', 'run failed: exit 127', ['retry', 'fail'])] });
make('D', { pid: 999999, steps: { plan: gate('verdict', 'no outcome reported', ['approve', 'reject']) }, asks: [gateAsk('1-0', at(4), 'plan', 'no outcome reported', ['approve', 'reject'])] });

test('every open ask of a waiting run is a card, oldest first, its kind from its shape', () => {
  const { cards } = readInbox(runs, data);
  assert.deepEqual(cards.map((c) => [c.run, c.kind, c.step]), [['B', 'gate', 'review'], ['A', 'question', 'research'], ['A', 'batch', 'plan'], ['C', 'failure', 'build'], ['D', 'paused', 'plan']]);
  assert.deepEqual(cards.map((c) => c.summary), ['approval needed', 'Estimate spend from tokens, or record it as unknown?', '2 questions from one step — answer them together', 'run failed: exit 127', 'no outcome reported']);
  assert.deepEqual([cards[0].key, cards[1].key, cards[1].project, cards[0].project], ['B/1-0', 'A/1-0', 'shop', undefined]);
  assert.equal(cards[3].gate?.kind, 'run_failed');
});

test("a paused run's open gate is a paused card; its leftover asks are not", () => {
  const d = readInbox(runs, data).cards.filter((c) => c.run === 'D');
  assert.deepEqual(d.map((c) => [c.key, c.kind, c.since, c.ask]), [['D/plan', 'paused', '', undefined]]);
});

test('running now lists the running steps of live runs, with their model', () => {
  assert.deepEqual(readInbox(runs, data).running.map((r) => [r.run, r.step, r.model]), [['A', 'plan', 'opus'], ['A', 'research', 'opus']]);
});

test('an ask Slack has, and has not closed, is escalated', () => {
  writeFileSync(join(data, 'escalations.json'), JSON.stringify({ asks: { 'A/2-0': { ts: '1.2' }, 'B/1-0': { ts: '1.3', closed: { by: 'Slack', at: at(6), painted: true } } }, budget: {}, problems: {} }));
  const by = Object.fromEntries(readInbox(runs, data).cards.map((c) => [c.key, c.escalated]));
  assert.deepEqual([by['A/2-0'], by['B/1-0'], by['C/1-0']], [true, false, false]);
});

test('a broken run folder, an ask that fails its schema, or a projects.json that does not parse hides no other card', () => {
  make('E', { pid: process.pid, steps: { plan: running }, asks: [], state: 'not json' });
  make('F', { pid: process.pid, steps: { plan: running }, asks: [{ id: '1-0', heading: '-- plan asks:', at: at(0), questions: [{ id: 'q', kind: 'single_select', prompt: 'Which?' }] }] });
  writeFileSync(join(data, 'projects.json'), '{');
  const { cards } = readInbox(runs, data);
  assert.deepEqual(cards.filter((c) => c.run === 'E' || c.run === 'F'), []);
  assert.deepEqual(cards.map((c) => c.key), ['B/1-0', 'A/1-0', 'A/2-0', 'C/1-0', 'D/plan']);
  assert.ok(cards.every((c) => c.project === undefined));
});

test('touchesInbox: asks, answers, state and host files only', () => {
  for (const f of ['A/asks/1-0.json', 'A\\answers\\1-0.json', 'A/state.json', 'A/host.json', 'A/dismissed', 'A/asks', null]) assert.equal(touchesInbox(f), true, String(f));
  for (const f of ['A/001-plan.jsonl', 'A/flow.jsonl', 'A/state.json.123.tmp', '.started/1.log', 'A']) assert.equal(touchesInbox(f), false, String(f));
});

test('a run folder of an odd shape hides no other card, and odd fields render as text (a mangled state.json still shows its open ask)', () => {
  const ask = { id: '1-0', heading: '-- plan asks:', at: at(0), questions: [{ id: 'q', kind: 'text', prompt: 'Why?' }] } as Ask;
  make('G', { pid: process.pid, steps: { plan: running }, asks: [ask] });
  writeFileSync(join(runs, 'G', 'flow.json'), JSON.stringify({ version: 1, config: { name: 'g', folder: '/w' } })); // no flow
  make('H', { pid: process.pid, steps: { plan: running }, asks: [ask], state: JSON.stringify({ status: 'running', steps: null, runs: 5 }) });
  make('I', { pid: 999999, steps: {}, asks: [], state: JSON.stringify({ status: 'running', steps: { plan: { state: 'awaiting_approval' } }, runs: [null] }) });
  make('J', { pid: process.pid, steps: { plan: running }, asks: [{ id: '1-0', heading: '-- plan asks:', at: at(0), questions: [] }] });
  make('K', { pid: 999999, steps: { plan: { state: 'awaiting_approval', attempts: 1, inputs: [], gate: { kind: 'verdict', reason: { x: 1 }, evidence: 'x', decisions: [] } } }, asks: [] });
  const { cards } = readInbox(runs, data);
  assert.deepEqual(cards.filter((c) => 'GIJ'.includes(c.run)), []);
  assert.deepEqual(cards.filter((c) => c.run !== 'K').map((c) => c.key), ['B/1-0', 'H/1-0', 'A/1-0', 'A/2-0', 'C/1-0', 'D/plan']);
  const k = cards.find((c) => c.run === 'K')!;
  assert.deepEqual([k.summary, k.gate?.evidence], ['', []]);
});

test("a paused run dismissed from the inbox has no card; a live run's asks can't be dismissed", () => {
  make('L', { pid: 999999, steps: { plan: gate('verdict', 'stale', ['approve', 'reject']) }, asks: [] });
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(runs, 'L', 'state.json'), old, old);
  assert.ok(readInbox(runs, data).cards.some((c) => c.key === 'L/plan'));
  writeFileSync(join(runs, 'L', 'dismissed'), '');
  writeFileSync(join(runs, 'A', 'dismissed'), '');
  const keys = readInbox(runs, data).cards.map((c) => c.key);
  assert.ok(!keys.includes('L/plan'));
  assert.ok(keys.includes('A/1-0'));
});

test('the rail counts what the inbox shows', () => {
  const ask: Ask = { id: '1-0', heading: '-- plan asks:', at: at(0), questions: [{ id: 'q', kind: 'text', prompt: 'Why?' }] };
  const approval = gate('verdict', 'approval needed', ['approve', 'reject']);
  make('M', { pid: process.pid, steps: { plan: running }, asks: [ask] }); // waiting; its host takes the page's answers
  make('N', { pid: process.pid, steps: { plan: running }, asks: [ask], page: false }); // waiting; its host doesn't
  make('O', { pid: process.pid, steps: { plan: running }, asks: [ask] });
  writeFileSync(join(runs, 'O', 'flow.json'), JSON.stringify({ version: 1, config: { name: 'o', folder: '/w' } })); // not a pin the inbox can read
  make('P', { pid: 999999, steps: { review: approval }, asks: [] }); // paused at a gate
  make('Q', { pid: 999999, steps: { plan: running }, asks: [], runs: [parkedRun('plan', ask.questions)] }); // paused while its question waited
  make('R', { pid: 999999, steps: { review: approval }, asks: [] }); // paused at a gate, then dismissed
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(runs, 'R', 'state.json'), old, old);
  writeFileSync(join(runs, 'R', 'dismissed'), '');
  make('S', { pid: process.pid, steps: { plan: running }, asks: [ask] });
  writeFileSync(join(runs, 'S', 'flow.json'), JSON.stringify({ version: 1, config: { name: 's', folder: '/w', flow: { steps: [{ id: 'plan' }] }, steps: {} }, artifactsDir: '/x' })); // a step with no settings: reading it throws
  const { cards } = readInbox(runs, data);
  const shown = (run: string) => cards.filter((c) => c.run === run).length;
  const counted = Object.fromEntries(listRuns(runs).map((r) => [r.name, r.inbox]));
  assert.deepEqual([...'MNOPQRS'].map((r) => [r, counted[r], shown(r)]), [['M', 1, 1], ['N', 0, 0], ['O', 0, 0], ['P', 1, 1], ['Q', 1, 1], ['R', 0, 0], ['S', 0, 0]]);
  for (const r of listRuns(runs)) assert.equal(r.inbox, shown(r.name), r.name); // and every run the tests before made
});

test("a paused run's parked question is a paused card", () => {
  const q: Question = { id: 'db', kind: 'single_select', prompt: 'Which database?', options: [{ value: 'pg', label: 'Postgres' }] };
  const mangled = { ...parkedRun('build', [{ id: 'x', kind: 'text', prompt: { not: 'text' } }]), id: 2 }; // a box can write state.json: no card
  make('T', { pid: 999999, steps: { plan: running, build: running }, asks: [], runs: [parkedRun('plan', [q, { ...q, id: 'db2', prompt: 'And the cache?' }]), mangled] });
  const t = readInbox(runs, data).cards.filter((c) => c.run === 'T');
  assert.deepEqual(t.map((c) => [c.key, c.kind, c.parked, c.summary, c.since, c.ask, c.gate]), [['T/plan', 'paused', true, 'Which database?', '', undefined, undefined]]);
  assert.equal(listRuns(runs).find((r) => r.name === 'T')?.inbox, 1);
});
