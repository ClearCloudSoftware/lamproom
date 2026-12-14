import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, GATE_DECISIONS, newFlowState, STOPPED_BY_YOU } from '../src/flow/engine.ts';
import type { FlowCommand, FlowEvent, Parked } from '../src/flow/engine.ts';
import type { EdgeCondition, FlowDef, FlowEdge, Outcome, StepDef } from '../src/flow/flow.ts';

const step = (id: string, o: Partial<StepDef> = {}): StepDef => ({ id, requires: [], produces: [], approval: false, maxAttempts: 3, ...o });
const e = (from: string, to: string, condition: EdgeCondition = 'always'): FlowEdge => ({ from, to, condition });
const flow = (steps: (string | StepDef)[], edges: FlowEdge[]): FlowDef => ({ steps: steps.map((s) => (typeof s === 'string' ? step(s) : s)), edges });

type End = { end: string; outcome?: Outcome; reason?: string; error?: string; transient?: true; missing?: string[]; fp?: string; cost?: number | null; interrupted?: boolean; parked?: Parked };
type Ev = End | Exclude<FlowEvent, { type: 'start' | 'run_ended' }>;
const text = (c: FlowCommand) =>
  c.type === 'run' ? `run:${c.step}:${c.attempt}` : c.type === 'gate' ? `gate:${c.step}:${c.gate.kind}` : c.type === 'stop' ? `stop:${c.runs.join(',')}` : c.type === 'park' ? `park:${c.step}:${c.run}` : `end:${c.status}`;

/**
 * Starts the flow, then feeds `events`; `{ end: s }` ends s's live run. `log` has one entry per event (start first):
 * its commands as text, space-separated. Each run is reported launched as the host would, unless `queue` holds.
 */
function play(f: FlowDef, events: Ev[], queue = false) {
  let state = newFlowState();
  const commands: FlowCommand[] = [];
  const log: string[] = [];
  const all: (Ev | FlowEvent)[] = [{ type: 'start' }, ...events];
  for (const ev of all) {
    let event: FlowEvent;
    if ('end' in ev) {
      const run = state.runs.findLast((r) => r.step === ev.end && r.live);
      assert.ok(run, `no live run of ${ev.end}`);
      event = { type: 'run_ended', run: run.id, costUsd: ev.cost === undefined ? 0 : ev.cost, outcome: ev.outcome, reason: ev.reason, error: ev.error, transient: ev.transient, missing: ev.missing, fingerprint: ev.fp, interrupted: ev.interrupted, parked: ev.parked };
    } else event = ev;
    const r = advance(f, state, event);
    state = r.state;
    commands.push(...r.commands);
    log.push(r.commands.map(text).join(' '));
    for (const c of queue ? [] : r.commands) {
      if (c.type === 'run') state = advance(f, state, { type: 'launched', run: c.run }).state;
    }
  }
  return { state, commands, log };
}

test('a linear flow runs each step once, then ends done', () => {
  assert.deepEqual(play(flow(['a', 'b'], [e('a', 'b')]), [{ end: 'a' }, { end: 'b' }]).log, ['run:a:1', 'run:b:1', 'end:done']);
});

test('fan-out starts both branches; the join waits for both', () => {
  const f = flow(['a', 'b', 'c', 'd'], [e('a', 'b'), e('a', 'c'), e('b', 'd'), e('c', 'd')]);
  assert.deepEqual(play(f, [{ end: 'a' }, { end: 'b' }, { end: 'c' }, { end: 'd' }]).log, ['run:a:1', 'run:b:1 run:c:1', '', 'run:d:1', 'end:done']);
});

test('a join waits for a branch that has not reached it yet', () => {
  const f = flow(['a', 'b', 'c', 'x', 'd'], [e('a', 'b'), e('a', 'c'), e('b', 'd'), e('c', 'x'), e('x', 'd')]);
  assert.deepEqual(play(f, [{ end: 'a' }, { end: 'b' }, { end: 'c' }, { end: 'x' }, { end: 'd' }]).log,
    ['run:a:1', 'run:b:1 run:c:1', '', 'run:x:1', 'run:d:1', 'end:done']);
});

test('the outcome picks the route', () => {
  const f = flow(['a', 'p', 'q'], [e('a', 'p', 'on_pass'), e('a', 'q', 'on_fail')]);
  assert.equal(play(f, [{ end: 'a', outcome: 'pass' }]).log[1], 'run:p:1');
  assert.equal(play(f, [{ end: 'a', outcome: 'fail' }]).log[1], 'run:q:1');
});

test('no outcome on a conditional step waits for a verdict; approve takes the pass route', () => {
  const f = flow(['a', 'p', 'q'], [e('a', 'p', 'on_pass'), e('a', 'q', 'on_fail')]);
  const { log, state } = play(f, [{ end: 'a' }, { type: 'decide', step: 'a', decision: 'approve' }]);
  assert.deepEqual(log.slice(1), ['gate:a:verdict', 'run:p:1']);
  assert.equal(play(f, [{ end: 'a' }]).state.steps.a.gate?.reason, 'no outcome reported');
  assert.equal(state.steps.a.outcome, 'pass');
});

test("an approval step waits even with an outcome, and approve wins over the agent's fail", () => {
  const f = flow([step('a', { approval: true, produces: ['plan'] }), 'p'], [e('a', 'p', 'on_pass')]);
  const first = play(f, [{ end: 'a', outcome: 'fail', reason: 'unsure' }]);
  assert.deepEqual(first.state.steps.a.gate, { kind: 'verdict', reason: 'approval needed; it reported fail: unsure', evidence: ['plan'], decisions: ['approve', 'retry', 'fail'] });
  assert.equal(play(f, [{ end: 'a', outcome: 'fail' }, { type: 'decide', step: 'a', decision: 'approve' }]).log.at(-1), 'run:p:1');
});

test('reject is offered only with an on_fail route; fail stops every live run', () => {
  const f = flow(['a', step('b', { approval: true }), 'c'], [e('a', 'b'), e('a', 'c')]);
  const gated = play(f, [{ end: 'a' }, { end: 'b' }]).state;
  assert.deepEqual(gated.steps.b.gate?.decisions, ['approve', 'retry', 'fail']);
  assert.deepEqual(advance(f, gated, { type: 'decide', step: 'b', decision: 'reject' }), { state: gated, commands: [] });
  const { log, state } = play(f, [{ end: 'a' }, { end: 'b' }, { type: 'decide', step: 'b', decision: 'fail' }]);
  assert.deepEqual(log.slice(1), ['run:b:1 run:c:1', 'gate:b:verdict', 'stop:3 end:failed']);
  assert.deepEqual([state.status, state.steps.c.state, state.runs[2].live], ['failed', 'failed', false]);
});

test('a fail that fires no route waits at a gate; a pass that fires none ends its branch', () => {
  const f = flow([step('a', { produces: ['out'] }), 'p'], [e('a', 'p', 'on_pass')]);
  const failed: Ev[] = [{ end: 'a', outcome: 'fail', reason: 'two tests fail' }];
  assert.deepEqual(play(f, failed).state.steps.a.gate,
    { kind: 'verdict', reason: 'failed (two tests fail), and no edge handles a failure', evidence: ['out'], decisions: ['approve', 'retry', 'fail'] });
  assert.equal(play(f, [...failed, { type: 'decide', step: 'a', decision: 'approve' }]).log.at(-1), 'run:p:1');
  assert.equal(play(flow(['a', 'q'], [e('a', 'q', 'on_fail')]), [{ end: 'a', outcome: 'pass' }]).log[1], 'end:done');
});

test('a run that did not write its outputs waits for a verdict', () => {
  const f = flow([step('a', { produces: ['plan', 'notes'] }), 'b'], [e('a', 'b')]);
  assert.equal(play(f, [{ end: 'a', missing: ['plan', 'notes'] }]).state.steps.a.gate?.reason, 'did not write: plan, notes');
});

test('an infra failure waits at a run_failed gate; retry reruns the same attempt', () => {
  const f = flow(['a'], []);
  const { log, state } = play(f, [{ end: 'a', error: 'boom', cost: 0.2 }, { type: 'decide', step: 'a', decision: 'retry' }]);
  assert.deepEqual(log.slice(1), ['gate:a:run_failed', 'run:a:1']);
  assert.deepEqual([state.runs[0].wasted, state.runs[0].costUsd], [true, 0.2]);
  assert.equal(play(f, [{ end: 'a', error: 'boom' }]).state.steps.a.gate?.reason, 'run failed: boom');
});

test('retry at a verdict gate starts the next attempt with the note and wastes the run it replaces', () => {
  const { commands, state } = play(flow([step('a', { approval: true })], []), [{ end: 'a' }, { type: 'decide', step: 'a', decision: 'retry', note: 'shorter' }]);
  assert.deepEqual(commands.at(-1), { type: 'run', run: 2, step: 'a', attempt: 2, inputs: [], note: 'shorter' });
  assert.equal(state.runs[0].wasted, true);
});

test('a decision the gate does not offer, or for a step not at a gate, changes nothing', () => {
  const f = flow(['a', 'b'], [e('a', 'b')]);
  const before = play(f, [{ end: 'a', error: 'boom' }]).state;
  for (const ev of [{ type: 'decide', step: 'a', decision: 'approve' }, { type: 'decide', step: 'b', decision: 'retry' }] as FlowEvent[]) {
    assert.deepEqual(advance(f, before, ev), { state: before, commands: [] });
  }
  assert.deepEqual(GATE_DECISIONS, { verdict: ['approve', 'reject', 'retry', 'fail'], escalation: ['retry', 'fail'], run_failed: ['retry', 'fail'] });
});

test('a join whose conditional route did not fire runs once nothing can still feed it', () => {
  const f = flow(['a', 'b', 'c', 'x', 'd'], [e('a', 'b'), e('a', 'c'), e('b', 'd', 'on_pass'), e('b', 'x', 'on_fail'), e('c', 'd')]);
  assert.deepEqual(play(f, [{ end: 'a' }, { end: 'b', outcome: 'fail' }, { end: 'c' }, { end: 'x' }, { end: 'd' }]).log,
    ['run:a:1', 'run:b:1 run:c:1', 'run:x:1', 'run:d:1', '', 'end:done']);
});

test('advance does not change the state it is given', () => {
  const f = flow(['a', 'b'], [e('a', 'b')]);
  const s = play(f, []).state;
  const copy = structuredClone(s);
  advance(f, s, { type: 'run_ended', run: 1, costUsd: 0 });
  assert.deepEqual(s, copy);
});

// plan → impl → check; check on_pass → review; check and review on_fail → impl
const loop = (max = 3) => flow(
  ['plan', step('impl', { requires: ['plan'], produces: ['notes'], maxAttempts: max }), step('check', { produces: ['check_output'] }), step('review', { produces: ['review'] })],
  [e('plan', 'impl'), e('impl', 'check'), e('check', 'review', 'on_pass'), e('check', 'impl', 'on_fail'), e('review', 'impl', 'on_fail')],
);
const SPENT: Ev[] = [
  { end: 'plan' }, { end: 'impl' }, { end: 'check', outcome: 'fail', fp: 'A' },
  { end: 'impl' }, { end: 'check', outcome: 'pass' }, { end: 'review', outcome: 'fail' },
  { end: 'impl' }, { end: 'check', outcome: 'pass' }, { end: 'review', outcome: 'fail' },
];

test('a failed check reworks its target with the raw failing output and wastes the superseded runs', () => {
  const { log, commands, state } = play(loop(), SPENT.slice(0, 3));
  assert.equal(log.at(-1), 'run:impl:2');
  assert.deepEqual(commands.at(-1), { type: 'run', run: 4, step: 'impl', attempt: 2, inputs: ['plan', 'check_output'] });
  assert.deepEqual(state.runs.map((r) => r.wasted), [false, true, true, false]);
  assert.equal(state.steps.check, undefined);
});

test('check and review share the target\'s attempts; a spent loop escalates and starts nothing', () => {
  const { log, state } = play(loop(), SPENT);
  assert.deepEqual(log.slice(3), ['run:impl:2', 'run:check:1', 'run:review:1', 'run:impl:3', 'run:check:1', 'run:review:1', 'gate:impl:escalation']);
  assert.deepEqual(state.steps.impl.gate, { kind: 'escalation', reason: 'impl has used 3 of 3 attempts', evidence: ['review'], decisions: ['retry', 'fail'], from: 'review' });
});

test('a check failing like its previous failure escalates with attempts left, even across a pass', () => {
  const twice = play(loop(5), [...SPENT.slice(0, 3), { end: 'impl' }, { end: 'check', outcome: 'fail', fp: 'A' }]);
  assert.equal(twice.log.at(-1), 'gate:impl:escalation');
  assert.equal(twice.state.steps.impl.gate?.reason, 'check failed the same way twice');
  assert.equal(play(loop(5), [...SPENT.slice(0, 3), { end: 'impl' }, { end: 'check', outcome: 'fail', fp: 'B' }]).log.at(-1), 'run:impl:3');
  assert.equal(play(loop(5), [...SPENT.slice(0, 7), { end: 'check', outcome: 'fail', fp: 'A' }]).log.at(-1), 'gate:impl:escalation');
});

test('retry at an escalation grants one more attempt with the note; the next failure escalates at once', () => {
  const { commands, log } = play(loop(), [...SPENT, { type: 'decide', step: 'impl', decision: 'retry', note: 'use the cache' }, { end: 'impl' }, { end: 'check', outcome: 'pass' }, { end: 'review', outcome: 'fail' }]);
  assert.deepEqual(commands.find((c) => c.type === 'run' && c.attempt === 4), { type: 'run', run: 10, step: 'impl', attempt: 4, inputs: ['plan', 'review'], note: 'use the cache' });
  assert.equal(log.at(-1), 'gate:impl:escalation');
  assert.equal(play(loop(), [...SPENT, { type: 'decide', step: 'impl', decision: 'fail' }]).log.at(-1), 'end:failed');
});

test('a rework into a step Retries took past its budget escalates at once, and says so', () => {
  const f = { ...flow([step('impl', { maxAttempts: 1, approval: true }), step('check', { produces: ['out'] })], [e('impl', 'check'), e('check', 'impl', 'on_fail')]), entry: 'impl' };
  const { state } = play(f, [{ end: 'impl' }, { type: 'decide', step: 'impl', decision: 'retry' }, { end: 'impl' }, { type: 'decide', step: 'impl', decision: 'approve' }, { end: 'check', outcome: 'fail' }]);
  assert.equal(state.steps.impl.gate?.reason, 'impl has used 2 attempts, past its max_attempts of 1');
});

test("a reject's note goes to the rework target", () => {
  const f = { ...flow(['impl', step('review', { approval: true, produces: ['review'] })], [e('impl', 'review'), e('review', 'impl', 'on_fail')]), entry: 'impl' };
  const { commands } = play(f, [{ end: 'impl' }, { end: 'review' }, { type: 'decide', step: 'review', decision: 'reject', note: 'add tests' }]);
  assert.deepEqual(commands.at(-1), { type: 'run', run: 3, step: 'impl', attempt: 2, inputs: ['review'], note: 'add tests' });
});

test('a rework stops a downstream run that is still going and wastes it', () => {
  const f = { ...flow(['impl', step('check', { produces: ['out'] }), 'lint'], [e('impl', 'check'), e('impl', 'lint'), e('check', 'impl', 'on_fail')]), entry: 'impl' };
  const { log, state } = play(f, [{ end: 'impl' }, { end: 'check', outcome: 'fail' }]);
  assert.deepEqual(log.slice(1), ['run:check:1 run:lint:1', 'stop:3 run:impl:2']);
  assert.deepEqual([state.runs[2].live, state.runs[2].wasted], [false, true]);
  assert.equal(state.steps.lint, undefined);
});

test('a step may rework itself; a repair step reached only by rework starts at attempt 1', () => {
  const self = flow(['s', step('a', { maxAttempts: 2 })], [e('s', 'a'), e('a', 'a', 'on_fail')]);
  assert.deepEqual(play(self, [{ end: 's' }, { end: 'a', outcome: 'fail' }, { end: 'a', outcome: 'fail' }]).log, ['run:s:1', 'run:a:1', 'run:a:2', 'gate:a:escalation']);
  const repair = flow(['impl', step('check', { produces: ['out'] }), 'fix'], [e('impl', 'check'), e('check', 'fix', 'on_fail'), e('fix', 'check')]);
  assert.deepEqual(play(repair, [{ end: 'impl' }, { end: 'check', outcome: 'fail' }, { end: 'fix' }]).log, ['run:impl:1', 'run:check:1', 'run:fix:1', 'run:check:1']);
});

test('an interrupted run keeps its step running; resume restarts it at the same attempt and re-asks open gates', () => {
  const f = flow(['a', 'b', step('c', { approval: true })], [e('a', 'b'), e('a', 'c')]);
  const { state } = play(f, [{ end: 'a' }, { end: 'c' }, { end: 'b', interrupted: true, cost: 0.3 }]);
  assert.equal(state.steps.b.state, 'running');
  assert.deepEqual([state.runs[1].live, state.runs[1].wasted, state.runs[1].costUsd], [false, true, 0.3]);
  assert.deepEqual(advance(f, state, { type: 'resume' }).commands.map(text), ['run:b:1', 'gate:c:verdict']);
});

test('resume after a crash wastes runs that never ended', () => {
  const f = flow(['a'], []);
  const r = advance(f, play(f, []).state, { type: 'resume' });
  assert.deepEqual(r.commands.map(text), ['run:a:1']);
  assert.deepEqual([r.state.runs[0].live, r.state.runs[0].wasted, r.state.runs[0].error], [false, true, 'interrupted']);
});

test('a stopped run reporting late only updates its cost', () => {
  const f = flow(['a', step('b', { approval: true }), 'c'], [e('a', 'b'), e('a', 'c')]);
  const { state } = play(f, [{ end: 'a' }, { end: 'b' }, { type: 'decide', step: 'b', decision: 'fail' }]);
  const r = advance(f, state, { type: 'run_ended', run: 3, costUsd: 0.7, outcome: 'pass' });
  assert.deepEqual([r.commands, r.state.runs[2].costUsd, r.state.runs[2].outcome], [[], 0.7, undefined]);
});

test('run_ended with a time records when the cost was set, a late cost updates it, and with none the record has no costAt', () => {
  const f = flow(['a', step('b', { approval: true }), 'c'], [e('a', 'b'), e('a', 'c')]);
  const { state } = play(f, [{ end: 'a' }, { end: 'b' }, { type: 'decide', step: 'b', decision: 'fail' }]);
  assert.equal(state.runs[0].costAt, undefined);
  const late = advance(f, state, { type: 'run_ended', run: 3, costUsd: 0.7, at: '2026-11-02T10:00:00.000Z' });
  assert.deepEqual([late.state.runs[2].costUsd, late.state.runs[2].costAt], [0.7, '2026-11-02T10:00:00.000Z']);
  const g = flow(['a'], []);
  const ended = advance(g, play(g, []).state, { type: 'run_ended', run: 1, costUsd: 0.1, at: '2026-10-31T09:00:00.000Z' }).state;
  assert.deepEqual([ended.runs[0].costUsd, ended.runs[0].costAt], [0.1, '2026-10-31T09:00:00.000Z']);
});

test("cost adds a late amount to an ended run's cost and moves its costAt, after the flow's end too; a live or unknown run is left alone", () => {
  const f = flow(['a', 'b'], [e('a', 'b')]);
  const mid = play(f, [{ end: 'a', cost: 0.1 }]).state; // a ended, b live
  const late = advance(f, mid, { type: 'cost', run: 1, usd: 0.25, at: '2026-11-02T10:00:00.000Z' });
  assert.deepEqual([late.commands, late.state.runs[0].costUsd, late.state.runs[0].costAt], [[], 0.35, '2026-11-02T10:00:00.000Z']);
  assert.equal(advance(f, mid, { type: 'cost', run: 2, usd: 1 }).state.runs[1].costUsd, 0, 'a live run counts its own cost when it ends');
  assert.deepEqual(advance(f, mid, { type: 'cost', run: 9, usd: 1 }).state, mid);
  const done = play(f, [{ end: 'a' }, { end: 'b', cost: null }]).state;
  assert.equal(done.status, 'done');
  assert.equal(advance(f, done, { type: 'cost', run: 2, usd: 0.5 }).state.runs[1].costUsd, 0.5, 'an unknown cost becomes the late amount');
});

test('a step named like an object property (constructor) runs like any other', () => {
  assert.deepEqual(play(flow(['a', 'constructor'], [e('a', 'constructor')]), [{ end: 'a' }, { end: 'constructor' }]).log, ['run:a:1', 'run:constructor:1', 'end:done']);
});

test('a gate note goes to the runs the decision starts: Approve and a forward Reject pass it on', () => {
  const f = flow([step('plan', { approval: true }), 'build', 'fix'], [e('plan', 'build', 'on_pass'), e('plan', 'fix', 'on_fail')]);
  const approved = play(f, [{ end: 'plan' }, { type: 'decide', step: 'plan', decision: 'approve', note: 'keep it small' }]);
  assert.deepEqual(approved.commands.at(-1), { type: 'run', run: 2, step: 'build', attempt: 1, inputs: [], note: 'keep it small' });
  const rejected = play(f, [{ end: 'plan' }, { type: 'decide', step: 'plan', decision: 'reject', note: 'too big' }]);
  assert.deepEqual(rejected.commands.at(-1), { type: 'run', run: 2, step: 'fix', attempt: 1, inputs: [], note: 'too big' });
});

test("retry at a verdict gate keeps the attempt's note when none is typed", () => {
  const f = { ...flow(['impl', step('review', { approval: true, produces: ['review'] })], [e('impl', 'review'), e('review', 'impl', 'on_fail')]), entry: 'impl' };
  const { commands } = play(f, [
    { end: 'impl' }, { end: 'review' }, { type: 'decide', step: 'review', decision: 'reject', note: 'add tests' },
    { end: 'impl', missing: ['notes'] }, { type: 'decide', step: 'impl', decision: 'retry' },
  ]);
  assert.deepEqual(commands.at(-1), { type: 'run', run: 4, step: 'impl', attempt: 3, inputs: ['review'], note: 'add tests' });
});

test("retry at a run_failed gate keeps the attempt's note when none is typed", () => {
  const f = { ...flow(['impl', step('review', { approval: true, produces: ['review'] })], [e('impl', 'review'), e('review', 'impl', 'on_fail')]), entry: 'impl' };
  const { commands } = play(f, [
    { end: 'impl' }, { end: 'review' }, { type: 'decide', step: 'review', decision: 'reject', note: 'add tests' },
    { end: 'impl', error: 'rate limited' }, { type: 'decide', step: 'impl', decision: 'retry' },
  ]);
  assert.deepEqual(commands.at(-1), { type: 'run', run: 4, step: 'impl', attempt: 2, inputs: ['review'], note: 'add tests' });
});

test("a reject whose rework escalates keeps its note for the retry", () => {
  const f = { ...flow([step('impl', { maxAttempts: 1 }), step('review', { approval: true, produces: ['review'] })], [e('impl', 'review'), e('review', 'impl', 'on_fail')]), entry: 'impl' };
  const rejected: Ev[] = [{ end: 'impl' }, { end: 'review' }, { type: 'decide', step: 'review', decision: 'reject', note: 'add tests' }];
  const { state } = play(f, rejected);
  assert.deepEqual(state.steps.impl.gate, { kind: 'escalation', reason: 'impl has used 1 of 1 attempts', evidence: ['review'], decisions: ['retry', 'fail'], from: 'review', note: 'add tests' });
  const retried = play(f, [...rejected, { type: 'decide', step: 'impl', decision: 'retry' }]);
  assert.deepEqual(retried.commands.at(-1), { type: 'run', run: 3, step: 'impl', attempt: 2, inputs: ['review'], note: 'add tests' });
  const typed = play(f, [...rejected, { type: 'decide', step: 'impl', decision: 'retry', note: 'smaller' }]);
  const last = typed.commands.at(-1);
  assert.equal(last?.type === 'run' ? last.note : undefined, 'smaller');
});

test('an escalation stops the runs below its target, since Retry and Fail would both discard them', () => {
  // p fans out to a and b; both rework p. a's failure spends p's budget while b is still running.
  const f = { ...flow([step('p', { maxAttempts: 1 }), step('a', { produces: ['a_out'] }), step('b', { produces: ['b_out'] })], [e('p', 'a'), e('p', 'b'), e('a', 'p', 'on_fail'), e('b', 'p', 'on_fail')]), entry: 'p' };
  const { log, state } = play(f, [{ end: 'p' }, { end: 'a', outcome: 'fail' }]);
  assert.deepEqual(log.slice(1), ['run:a:1 run:b:1', 'stop:3 gate:p:escalation']);
  assert.deepEqual([state.runs[2].live, state.runs[2].wasted, state.runs[2].error], [false, true, 'superseded']);
  assert.deepEqual(Object.keys(state.steps), ['p']);
  // b's late end changes nothing but its cost; the gate stays as it was.
  const late = advance(f, state, { type: 'run_ended', run: 3, costUsd: 0.4, outcome: 'fail' });
  assert.deepEqual([late.commands, late.state.steps.p.gate, late.state.runs[2].costUsd], [[], state.steps.p.gate, 0.4]);
});

test("a join reset by a rework keeps the route a step outside the reset already fired", () => {
  // b feeds d; c feeds d on a pass, or y on a fail; d's failure reworks c.
  const f = flow(['s', 'b', step('c', { produces: ['c_out'] }), step('d', { produces: ['d_out'] }), 'y'], [
    e('s', 'b'), e('s', 'c'), e('b', 'd'), e('c', 'd', 'on_pass'), e('c', 'y', 'on_fail'), e('d', 'c', 'on_fail'),
  ]);
  const { log, state } = play(f, [{ end: 's' }, { end: 'b' }, { end: 'c', outcome: 'pass' }, { end: 'd', outcome: 'fail' }, { end: 'c', outcome: 'fail' }, { end: 'y' }, { end: 'd', outcome: 'pass' }]);
  assert.deepEqual(log.slice(3), ['run:d:1', 'run:c:2', 'run:d:1 run:y:1', '', 'end:done']);
  assert.equal(state.status, 'done');
});

test("a rework does not hand on an output the failing run did not write", () => {
  const f = { ...flow(['impl', step('review', { produces: ['review'] })], [e('impl', 'review'), e('review', 'impl', 'on_fail')]), entry: 'impl' };
  const { commands } = play(f, [{ end: 'impl' }, { end: 'review', missing: ['review'] }, { type: 'decide', step: 'review', decision: 'reject' }]);
  assert.deepEqual(commands.at(-1), { type: 'run', run: 3, step: 'impl', attempt: 2, inputs: [] });
});

test('a run is queued until the host launches it; one cut off before that is not wasted, and resume starts it', () => {
  const f = flow(['a'], []);
  const queued = play(f, [], true).state;
  assert.equal(queued.runs[0].queued, true);
  assert.equal(advance(f, queued, { type: 'launched', run: 1 }).state.runs[0].queued, undefined);
  const cut = advance(f, queued, { type: 'run_ended', run: 1, costUsd: 0, interrupted: true }).state;
  assert.deepEqual([cut.runs[0].live, cut.runs[0].wasted, cut.runs[0].error, cut.runs[0].queued, cut.steps.a.state], [false, false, 'not launched', undefined, 'running']);
  assert.deepEqual(advance(f, cut, { type: 'resume' }).commands.map(text), ['run:a:1']);
  const crashed = advance(f, queued, { type: 'resume' }).state;
  assert.deepEqual([crashed.runs[0].wasted, crashed.runs[0].error], [false, 'not launched']);
});

test('a run stopped before the host launched it was not launched: not wasted, whatever stopped it', () => {
  const f = { ...flow(['impl', step('check', { produces: ['out'] }), 'lint'], [e('impl', 'check'), e('impl', 'lint'), e('check', 'impl', 'on_fail')]), entry: 'impl' };
  let { state } = play(f, [{ end: 'impl' }], true); // check and lint queued
  state = advance(f, state, { type: 'launched', run: 2 }).state; // only check launched
  const reworked = advance(f, state, { type: 'run_ended', run: 2, costUsd: 0.1, outcome: 'fail' });
  assert.deepEqual(reworked.commands.map(text), ['stop:3', 'run:impl:2']);
  assert.deepEqual([reworked.state.runs[2].error, reworked.state.runs[2].wasted], ['not launched', false]);
  // Fail the flow while y still waits for a slot
  const g = flow(['p', step('x', { approval: true }), 'y'], [e('p', 'x'), e('p', 'y')]);
  let gs = play(g, [{ end: 'p' }], true).state;
  gs = advance(g, gs, { type: 'launched', run: 2 }).state;
  gs = advance(g, gs, { type: 'run_ended', run: 2, costUsd: 0.1 }).state;
  const failed = advance(g, gs, { type: 'decide', step: 'x', decision: 'fail' });
  assert.deepEqual(failed.commands.map(text), ['stop:3', 'end:failed']);
  assert.deepEqual([failed.state.runs[2].error, failed.state.runs[2].wasted], ['not launched', false]);
});

test('a run whose provider reported no cost keeps a null cost', () => {
  const { state } = play(flow(['a'], []), [{ end: 'a', error: 'stopped', cost: null }]);
  assert.equal(state.runs[0].costUsd, null);
});

test('the order edges are written in changes nothing: a rework goes after the routes fired with it', () => {
  const steps = ['impl', step('review', { approval: true, produces: ['review'] }), 'ship'];
  const edges = [e('impl', 'review'), e('review', 'ship'), e('review', 'impl', 'on_fail')];
  const events: Ev[] = [{ end: 'impl' }, { end: 'review' }, { type: 'decide', step: 'review', decision: 'reject', note: 'add tests' }, { end: 'impl' }, { end: 'review' }, { type: 'decide', step: 'review', decision: 'approve' }];
  const runs = (order: typeof edges) => play({ ...flow(steps, order), entry: 'impl' }, events).commands.filter((c) => c.type === 'run');
  assert.deepEqual(runs([...edges].reverse()), runs(edges));
  // ship runs once, after the approval, without the Reject's note meant for impl
  assert.deepEqual(runs(edges).at(-1), { type: 'run', run: 5, step: 'ship', attempt: 1, inputs: [] });
});

const busy = { end: 'a', error: 'API Error: 529 Overloaded', transient: true } as const;

test('a transient failure reruns the same attempt as retry 1: wasted, no gate', () => {
  const { state, log } = play(flow(['a', 'b'], [e('a', 'b')]), [busy]);
  assert.deepEqual(log, ['run:a:1', 'run:a:1']);
  assert.deepEqual(state.runs.map((r) => [r.attempt, r.retry, r.wasted]), [[1, undefined, true], [1, 1, false]]);
  assert.equal(state.steps.a.state, 'running');
});

test('the fourth transient failure in a row opens a run_failed gate that says so', () => {
  const { state, log, commands } = play(flow(['a'], []), [busy, busy, busy, busy]);
  assert.equal(log.at(-1), 'gate:a:run_failed');
  assert.equal(state.steps.a.gate?.reason, 'run failed: API Error: 529 Overloaded; retried 3 times');
  // each rerun's command says which retry it is, all of the same attempt
  assert.deepEqual(commands.flatMap((c) => (c.type === 'run' ? [[c.attempt, c.retry]] : [])), [[1, undefined], [1, 1], [1, 2], [1, 3]]);
});

test('a resume restarts the retry count: the run it starts is a first try, with all its retries ahead', () => {
  const { state, log, commands } = play(flow(['a'], []), [busy, busy, { type: 'resume' }, busy, busy, busy, busy]);
  // retry 2 was cut off by the stop; the resume's run has no retry number, and three more retries follow it
  assert.deepEqual(commands.flatMap((c) => (c.type === 'run' ? [c.retry ?? 0] : [])), [0, 1, 2, 0, 1, 2, 3]);
  assert.equal(log.at(-1), 'gate:a:run_failed');
  assert.equal(state.steps.a.gate?.reason, 'run failed: API Error: 529 Overloaded; retried 3 times');
});

test('a failure that is not transient opens the run_failed gate at once', () => {
  const { state } = play(flow(['a'], []), [{ end: 'a', error: 'timed out after 5 minutes' }]);
  assert.equal(state.steps.a.gate?.reason, 'run failed: timed out after 5 minutes');
});

test("a person's Retry starts afresh, so the next blip is retried again", () => {
  const { state } = play(flow(['a'], []), [busy, busy, busy, busy, { type: 'decide', step: 'a', decision: 'retry' }, busy]);
  assert.equal(state.runs.at(-1)?.retry, 1);
  assert.equal(state.steps.a.state, 'running');
});

test('a run stopped by you opens a gate that says only that, with Retry and Fail', () => {
  const { state } = play(flow(['a', 'b'], [e('a', 'b')]), [{ end: 'a', error: STOPPED_BY_YOU }]);
  assert.equal(state.steps.a.gate?.reason, 'stopped by you');
  assert.deepEqual(state.steps.a.gate?.decisions, ['retry', 'fail']);
});

const parked: Parked = { questions: [{ id: 'colour', prompt: 'Colour?', kind: 'text' }], notes: '/x/.parked/001-a.md', sessionId: 's-1' };
const ab = flow(['a', 'b'], [e('a', 'b')]);

test('a parked run is spent, not wasted; its step stays running and nothing below it starts', () => {
  const { state, log } = play(ab, [{ end: 'a', parked, cost: 0.2 }]);
  assert.deepEqual(log, ['run:a:1', 'park:a:1']);
  assert.deepEqual([state.runs[0].wasted, state.runs[0].costUsd, state.steps.a.state, state.steps.b], [false, 0.2, 'running', undefined]);
});

test('answering a parked run resumes the same attempt', () => {
  const { state, log } = play(ab, [{ end: 'a', parked }, { type: 'answered', run: 1, answers: { colour: 'red' } }]);
  assert.equal(log.at(-1), 'run:a:1');
  assert.deepEqual([state.runs[0].answers, state.runs[1].resumes], [{ colour: 'red' }, 1]);
});

test('resume asks a parked run again and starts nothing', () => {
  assert.equal(play(ab, [{ end: 'a', parked }, { type: 'resume' }]).log.at(-1), 'park:a:1');
});

test('resume restarts a cut-off resume as a resume of the same parked run', () => {
  const { state } = play(ab, [{ end: 'a', parked }, { type: 'answered', run: 1, answers: { colour: 'red' } }, { type: 'resume' }]);
  assert.equal(state.runs.at(-1)?.resumes, 1);
});

test('an answer for a run that is not waiting is ignored', () => {
  const { log } = play(ab, [{ end: 'a', parked }, { type: 'answered', run: 1, answers: {} }, { type: 'answered', run: 1, answers: {} }]);
  assert.equal(log.at(-1), '');
});

test('a rework above a parked step discards its parked run', () => {
  const f = { ...flow(['build', 'check', 'lint'], [e('build', 'check'), e('build', 'lint'), e('check', 'build', 'on_fail')]), entry: 'build' };
  const { state, log } = play(f, [{ end: 'build' }, { end: 'lint', parked }, { end: 'check', outcome: 'fail' }]);
  assert.deepEqual(log.slice(1), ['run:check:1 run:lint:1', 'park:lint:3', 'run:build:2']);
  const lint = state.runs.find((r) => r.step === 'lint');
  assert.deepEqual([lint?.wasted, !!lint?.parked, state.steps.lint], [true, true, undefined]);
});

test('Retry at the run failed gate of a resumed run keeps the answers; a run that resumed nothing starts fresh', () => {
  const { state } = play(ab, [{ end: 'a', parked }, { type: 'answered', run: 1, answers: { colour: 'red' } }, { end: 'a', error: 'boom' }, { type: 'decide', step: 'a', decision: 'retry' }]);
  assert.equal(state.runs.at(-1)?.resumes, 1);
  const plain = play(ab, [{ end: 'a', error: 'boom' }, { type: 'decide', step: 'a', decision: 'retry' }]);
  assert.equal(plain.state.runs.at(-1)?.resumes, undefined);
});

test('a transient failure of a resumed run retries it as a resume of the same parked run', () => {
  const { state } = play(ab, [{ end: 'a', parked }, { type: 'answered', run: 1, answers: { colour: 'red' } }, busy]);
  assert.deepEqual([state.runs.at(-1)?.retry, state.runs.at(-1)?.resumes], [1, 1]);
});
