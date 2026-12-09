import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PageAsk } from '../src/ask/page.ts';
import type { ModalValues, View } from '../src/slack-blocks.ts';
import { answerAsk } from '../src/flow-logs.ts';
import { answerInLamproom, escalationHost, escalationTick, forgetTokenRefusal, noteAnswered, onInteraction, readEscalations, slackProblems, startEscalation } from '../src/escalation.ts';
import { removeSlack, saveSlackTokens } from '../src/slack.ts';
import { fakeSlack, type FakeSlack, until } from './fake-slack.ts';

const BOT = 'xoxb-1-2-abcdefghijkl';
const RUN = '2026-11-15T10-00-00-delivery';
const AT = Date.parse('2026-11-15T10:00:00.000Z');
const MIN = 60_000;
const GATE: PageAsk = {
  id: '1700-0',
  heading: '',
  at: new Date(AT).toISOString(),
  questions: [
    { id: 'decision', kind: 'single_select', prompt: 'review: changes are needed', options: [{ value: 'approve', label: 'Approve' }, { value: 'retry', label: 'Retry' }] },
    { id: 'note', kind: 'text', prompt: 'Note for the next run (optional)', required: false },
  ],
};

/** A data folder with one project over `repo`, and a run of it asking the page. */
function setup(o: { overrides?: object; status?: string; pid?: number; asks?: PageAsk[]; budget?: object } = {}) {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-esc-')));
  const runs = join(data, 'runs');
  const repo = join(data, 'repo');
  mkdirSync(repo);
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'Scratch', slug: 'scratch', repoPath: repo, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: o.overrides ?? {} }]));
  makeRun(runs, RUN, repo, o);
  return { data, runs, repo };
}
function makeRun(runs: string, name: string, folder: string, o: { status?: string; pid?: number; asks?: PageAsk[]; costUsd?: number } = {}) {
  const dir = join(runs, name);
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(join(dir, 'answers'), { recursive: true });
  const config = { name: 'delivery', folder, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: o.status ?? 'running', steps: {}, runs: [{ id: 1, step: 'x', costUsd: o.costUsd ?? 0 }] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: o.pid ?? process.pid, page: true }));
  for (const a of o.asks ?? [GATE]) writeFileSync(join(dir, 'asks', `${a.id}.json`), JSON.stringify(a));
  return dir;
}
const lines: string[] = [];
const log = (l: string) => lines.push(l);
const posts = (s: FakeSlack) => s.of('chat.postMessage');
const texts = (blocks: unknown) => JSON.stringify(blocks);

async function withSlack(fn: (s: FakeSlack) => Promise<void>) {
  const s = await fakeSlack();
  try {
    await fn(s);
  } finally {
    await s.close();
  }
}

test('an ask is posted once it has waited nudgeMin, once', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 4 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 0);
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 1);
    const p = posts(slack)[0];
    assert.equal(p.token, BOT);
    assert.equal(p.body.channel, '#lamproom');
    assert.equal(p.body.unfurl_links, false);
    assert.equal(p.body.unfurl_media, false);
    assert.match(texts(p.body.blocks), /Scratch · run 2026-11-15T10-00-00-delivery · review/);
    assert.match(texts(p.body.blocks), /http:\/\/127\.0\.0\.1:5267\/runs\?run=/);
    await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 1);
    const e = readEscalations(data).asks[`${RUN}/1700-0`];
    assert.equal(e.slackChannel, 'C1');
    assert.ok(e.ts);
    assert.ok(!existsSync(join(runs, RUN, 'escalations.json'))); // never in the run folder
  }));

test("a project's nudgeMin, changed while waiting, applies", () =>
  withSlack(async (slack) => {
    const { data, runs } = setup({ overrides: { escalation: { channel: '#builds', nudgeMin: 10 } } });
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 0);
    await escalationTick(data, runs, { now: AT + 10 * MIN, base: slack.base, log });
    assert.equal(posts(slack)[0].body.channel, '#builds');
  }));

test('without a token the ask is logged once, and posted once a token is saved', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    lines.length = 0;
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
    assert.deepEqual(lines, ['-- escalation: Scratch: 2026-11-15T10-00-00-delivery asks "review: changes are needed"; Slack is not connected, so it waits in Lamproom']);
    assert.equal(slack.calls.length, 0);
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 7 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 1);
  }));

test('a paused or ended run does not escalate', () =>
  withSlack(async (slack) => {
    const { data, runs, repo } = setup({ pid: 999999 });
    makeRun(runs, '2026-11-15T09-00-00-delivery', repo, { status: 'done' });
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 60 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 0);
  }));

test("a refused bot token is the connection's problem, tried once a minute", () =>
  withSlack(async (slack) => {
    const { data, runs, repo } = setup();
    makeRun(runs, '2026-11-15T10-30-00-delivery', repo, { asks: [{ ...GATE, id: '1800-0' }] });
    saveSlackTokens(data, { bot: BOT });
    slack.reply['chat.postMessage'] = () => ({ ok: false, error: 'invalid_auth' });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 1); // the second ask does not try a token Slack just refused
    assert.deepEqual(slackProblems(data, '#lamproom'), ['Slack: the bot token: Slack refused it (invalid_auth)']);
    assert.deepEqual(Object.keys(readEscalations(data).problems), ['the bot token']);
    await escalationTick(data, runs, { now: AT + 5 * MIN + 30_000, base: slack.base, log });
    assert.equal(posts(slack).length, 1);
    await escalationTick(data, runs, { now: AT + 6 * MIN + 1000, base: slack.base, log });
    assert.equal(posts(slack).length, 2); // a minute on, one try
    slack.reply['chat.postMessage'] = () => ({ ok: true, channel: 'C1', ts: '1.1' });
    await escalationTick(data, runs, { now: AT + 7 * MIN + 2000, base: slack.base, log });
    assert.deepEqual(slackProblems(data, '#lamproom'), []);
  }));

test('a new or removed bot token forgets the refusal of the old one and its hold', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    slack.reply['chat.postMessage'] = () => ({ ok: false, error: 'invalid_auth' });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.equal(readEscalations(data).problems['the bot token'], 'Slack refused it (invalid_auth)');
    forgetTokenRefusal(data); // as PUT and DELETE /api/slack do
    assert.deepEqual(slackProblems(data, '#lamproom'), []);
    assert.equal(readEscalations(data).tokenRefusedAt, undefined); // the minute's hold is lifted
  }));

test('Slack down or not_in_channel: a problem recorded, retried a minute later, never thrown', async () => {
  const slack = await fakeSlack();
  const { data, runs } = setup();
  saveSlackTokens(data, { bot: BOT });
  slack.reply['chat.postMessage'] = () => ({ ok: false, error: 'not_in_channel' });
  await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
  assert.deepEqual(slackProblems(data, '#lamproom'), ['Slack: #lamproom: the bot is not in the channel; invite it with /invite @Lamproom']);
  await escalationTick(data, runs, { now: AT + 5 * MIN + 30_000, base: slack.base, log });
  assert.equal(posts(slack).length, 1);
  slack.reply['chat.postMessage'] = () => ({ ok: true, channel: 'C1', ts: '1.1' });
  await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
  assert.equal(posts(slack).length, 2);
  assert.deepEqual(slackProblems(data, '#lamproom'), []);
  await slack.close();
  // Slack gone: a new ask is tried and the tick still returns
  makeRun(runs, '2026-11-15T10-30-00-delivery', join(data, 'repo'), { asks: [{ ...GATE, id: '1800-0' }] });
  await escalationTick(data, runs, { now: AT + 60 * MIN, base: slack.base, log });
  assert.match(readEscalations(data).asks['2026-11-15T10-30-00-delivery/1800-0'].error!, /^Slack did not answer/);
});

const action = (run: string, id: string) => ({ type: 'block_actions', trigger_id: 'trig-1', user: { id: 'U1', username: 'alex' }, actions: [{ action_id: 'lr_answer', value: `${run}/${id}` }] });
const submission = (run: string, id: string, values: ModalValues) => ({ type: 'view_submission', user: { id: 'U1', username: 'alex' }, view: { callback_id: 'lr_answer', private_metadata: JSON.stringify({ run, id }), state: { values } } });
const APPROVE = { q0: { v: { type: 'radio_buttons', selected_option: { value: '0' } } }, q1: { v: { type: 'plain_text_input', value: null } } };

test('a typed answer given on the page stays out of escalations.json and the repaint; a secret-looking ask gets no modal', () =>
  withSlack(async (slack) => {
    const ask: PageAsk = { id: '1700-1', heading: '', at: new Date(AT).toISOString(), questions: [{ id: 'db', kind: 'text', prompt: 'Which database?' }] };
    const secret: PageAsk = { id: '1700-2', heading: '', at: new Date(AT).toISOString(), questions: [{ id: 'k', kind: 'text', prompt: 'Is sk-or-v1-0123456789abcdefghij the key?' }] };
    const { data, runs } = setup({ asks: [ask, secret] });
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.ok(!JSON.stringify(posts(slack).map((p) => p.body)).includes('sk-or-v1'));
    await noteAnswered(data, runs, RUN, '1700-1', { db: 'hunter2' }, 'Lamproom', { base: slack.base });
    assert.ok(!readFileSync(join(data, 'escalations.json'), 'utf8').includes('hunter2'));
    assert.ok(!JSON.stringify(slack.of('chat.update').map((u) => u.body)).includes('hunter2'));
    await onInteraction(data, runs, action(RUN, '1700-2'), slack.base);
    const v = await until(() => slack.of('views.open')[0]);
    assert.match(texts(v.body.view.blocks), /may hold a secret/);
    assert.equal(v.body.view.submit, undefined);
  }));

test('Answer opens the modal; a submission writes the answer and repaints; a second is told already answered', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.equal(await onInteraction(data, runs, action(RUN, '1700-0'), slack.base), undefined);
    const open = await until(() => slack.of('views.open')[0]);
    assert.equal(open.body.trigger_id, 'trig-1');
    assert.equal(open.body.view.callback_id, 'lr_answer');
    assert.equal(await onInteraction(data, runs, submission(RUN, '1700-0', APPROVE), slack.base), undefined);
    assert.deepEqual(JSON.parse(readFileSync(join(runs, RUN, 'answers', '1700-0.json'), 'utf8')), { decision: 'approve', note: null });
    const upd = await until(() => slack.of('chat.update')[0]);
    assert.equal(upd.body.channel, 'C1');
    assert.match(texts(upd.body.blocks), /Answered in Slack by alex/);
    assert.match(texts(upd.body.blocks), /review: changes are needed: Approve/);
    assert.ok(!upd.body.blocks.some((b) => b.type === 'actions'));
    const again = (await onInteraction(data, runs, submission(RUN, '1700-0', APPROVE), slack.base)) as { response_action: string; view: View };
    assert.equal(again.response_action, 'update');
    assert.match(texts(again.view.blocks), /Already answered in Slack\./);
  }));

test("a paused run's leftover ask says no longer waiting", () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    writeFileSync(join(runs, RUN, 'host.json'), JSON.stringify({ pid: 999999, page: true })); // paused: the host is gone, the ask file stays
    await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
    await onInteraction(data, runs, action(RUN, '1700-0'), slack.base);
    const v = await until(() => slack.of('views.open')[0]);
    assert.equal(v.body.view.submit, undefined);
    assert.match(texts(v.body.view.blocks), /No longer waiting\./);
  }));

test('a number that is not a number keeps the modal open, and nothing is written', () =>
  withSlack(async (slack) => {
    const ask: PageAsk = { ...GATE, heading: '-- build asks:', questions: [{ id: 'n', kind: 'number', prompt: 'How many?' }] };
    const { data, runs } = setup({ asks: [ask] });
    saveSlackTokens(data, { bot: BOT });
    const r = await onInteraction(data, runs, submission(RUN, '1700-0', { q0: { v: { type: 'plain_text_input', value: 'lots' } } }), slack.base);
    assert.deepEqual(r, { response_action: 'errors', errors: { q0: 'a number, like 3 or 2.5' } });
    assert.ok(!existsSync(join(runs, RUN, 'answers', '1700-0.json')));
  }));

test("the page's answer repaints the message; a late Answer click says so", () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    await noteAnswered(data, runs, RUN, '1700-0', { decision: 'retry', note: '' }, 'Lamproom', { base: slack.base });
    const upd = slack.of('chat.update')[0];
    assert.match(texts(upd.body.blocks), /Answered in Lamproom/);
    assert.match(texts(upd.body.blocks), /review: changes are needed: Retry/);
    assert.match(texts(upd.body.blocks), /Note for the next run \(optional\)/);
    assert.doesNotMatch(texts(upd.body.blocks), /Note for the next run \(optional\): /); // a typed question shows its prompt alone
    await onInteraction(data, runs, action(RUN, '1700-0'), slack.base);
    const v = await until(() => slack.of('views.open')[0]);
    assert.match(texts(v.body.view.blocks), /Already answered in Lamproom\./);
    assert.equal(v.body.view.submit, undefined);
    await escalationTick(data, runs, { now: AT + 7 * MIN, base: slack.base, log });
    assert.equal(slack.of('chat.update').length, 1); // painted once
  }));

test('answering in Lamproom writes the answer and repaints Slack; a second answer says who was first', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    const r = answerInLamproom(data, runs, RUN, '1700-0', { decision: 'retry', note: '' }, slack.base);
    assert.ok('noted' in r);
    await r.noted;
    assert.deepEqual(JSON.parse(readFileSync(join(runs, RUN, 'answers', '1700-0.json'), 'utf8')), { decision: 'retry', note: null });
    assert.match(texts(slack.of('chat.update')[0].body.blocks), /Answered in Lamproom/);
    assert.deepEqual(answerInLamproom(data, runs, RUN, '1700-0', { decision: 'approve' }, slack.base), { error: 'Already answered in Lamproom.' });
    assert.deepEqual(answerInLamproom(data, runs, RUN, 'nope', { decision: 'approve' }, slack.base), { error: 'that question is no longer open' });
  }));

test('an answer that lands while the post is in flight keeps its source', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    slack.reply['chat.postMessage'] = () => {
      answerAsk(runs, RUN, '1700-0', { decision: 'retry', note: '' });
      void noteAnswered(data, runs, RUN, '1700-0', { decision: 'retry', note: '' }, 'Lamproom', { base: slack.base });
      return { ok: true, channel: 'C1', ts: '1.1' };
    };
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    rmSync(join(runs, RUN, 'asks', '1700-0.json')); // the host took the answer away
    await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
    const upd = await until(() => slack.of('chat.update')[0]);
    assert.match(texts(upd.body.blocks), /Answered in Lamproom/);
  }));

test('a write failure while noting a Slack answer is logged, not thrown', { skip: process.getuid?.() === 0 }, () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    const errors: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => void errors.push(a.join(' '));
    chmodSync(data, 0o500); // the data folder can no longer be written
    try {
      await onInteraction(data, runs, submission(RUN, '1700-0', APPROVE), slack.base);
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      chmodSync(data, 0o700);
      console.error = orig;
    }
    assert.equal(errors.filter((l) => /^-- escalation: /.test(l)).length, 1, errors.join('\n'));
  }));

test('a gone ask repaints: the terminal while the run lives, no longer waiting once it ended', () =>
  withSlack(async (slack) => {
    const { data, runs, repo } = setup();
    const other = '2026-11-15T10-01-00-delivery';
    makeRun(runs, other, repo, { asks: [{ ...GATE, id: '1900-0' }] });
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 2);
    rmSync(join(runs, RUN, 'asks', '1700-0.json')); // answered in the terminal: the host took it away
    rmSync(join(runs, other, 'asks', '1900-0.json'));
    writeFileSync(join(runs, other, 'host.json'), JSON.stringify({ pid: 999999, page: true })); // stopped
    await escalationTick(data, runs, { now: AT + 7 * MIN, base: slack.base, log });
    const ups = slack.of('chat.update').map((u) => texts(u.body.blocks));
    assert.equal(ups.length, 2);
    assert.ok(ups.some((t) => t.includes('Answered in the terminal')));
    assert.ok(ups.some((t) => t.includes('No longer waiting: the run ended')));
    await escalationTick(data, runs, { now: AT + 8 * MIN, base: slack.base, log });
    assert.equal(slack.of('chat.update').length, 2);
    await onInteraction(data, runs, action(other, '1900-0'), slack.base);
    const v = await until(() => slack.of('views.open')[0]);
    assert.match(texts(v.body.view.blocks), /No longer waiting\./);
  }));

test('the budget is posted once at the alert and once at the cap, each month', () =>
  withSlack(async (slack) => {
    const now = new Date(2026, 10, 15, 12).getTime();
    const { data, runs, repo } = setup({ overrides: { budget: { capUsd: 10, alertAt: 80, onLimit: 'ask' } }, asks: [] });
    rmSync(join(runs, RUN), { recursive: true });
    makeRun(runs, '2026-11-15T11-00-00-delivery', repo, { status: 'done', asks: [], costUsd: 8.5 });
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now, base: slack.base, log });
    await escalationTick(data, runs, { now: now + MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 1);
    assert.match(texts(posts(slack)[0].body.blocks), /Scratch has spent 85% of its \$10\.00 for November 2026\./);
    makeRun(runs, '2026-11-15T11-30-00-delivery', repo, { status: 'done', asks: [], costUsd: 2 });
    await escalationTick(data, runs, { now: now + 2 * MIN, base: slack.base, log });
    await escalationTick(data, runs, { now: now + 3 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 2);
    assert.match(texts(posts(slack)[1].body.blocks), /Scratch has spent \$10\.50 of its \$10\.00 for November 2026; new runs ask first, and Start anyway is on the runs page: http:\/\/127\.0\.0\.1:5267\/runs/);
    makeRun(runs, '2026-12-01T11-00-00-delivery', repo, { status: 'done', asks: [], costUsd: 9 });
    await escalationTick(data, runs, { now: new Date(2026, 11, 1, 12).getTime(), base: slack.base, log });
    assert.equal(posts(slack).length, 3);
    assert.match(texts(posts(slack)[2].body.blocks), /90% of its \$10\.00 for December 2026/);
  }));

test('startEscalation connects, takes a modal submission through the socket end to end, and starts once', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup({ asks: [{ ...GATE, at: new Date(Date.now() - 10 * MIN).toISOString() }] });
    saveSlackTokens(data, { bot: BOT, app: 'xapp-1-A1-3-abcdefghijkl' });
    const host = startEscalation(data, runs, { everyMs: 50, base: slack.base });
    try {
      assert.equal(startEscalation(data, runs, { everyMs: 50, base: slack.base }), host);
      assert.equal(escalationHost(), host);
      const conn = await until(() => slack.conns[0], 5000, 'a socket');
      conn.send({ type: 'hello', connection_info: { app_id: 'A1' } });
      await until(() => host.state().state === 'connected', 5000, 'connected');
      await until(() => posts(slack).length, 5000, 'the post');
      conn.send({ envelope_id: 'e1', type: 'interactive', payload: { ...submission(RUN, '1700-0', APPROVE), api_app_id: 'A1', team: { id: 'T1' } } });
      await until(() => conn.received.length, 5000, 'the ack');
      assert.deepEqual(conn.received[0], { envelope_id: 'e1' });
      assert.ok(existsSync(join(runs, RUN, 'answers', '1700-0.json')));
      await until(() => slack.of('chat.update').length, 5000, 'the repaint');
      assert.equal(slack.conns.length, 1);
      removeSlack(data);
      host.refresh();
      assert.deepEqual(host.state(), { state: 'off' });
    } finally {
      host.stop();
    }
    assert.equal(escalationHost(), undefined);
  }));

test('a malformed ask neither stops the pass nor the asks behind it', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    const dir = join(runs, RUN, 'asks');
    writeFileSync(join(dir, '0-bad.json'), JSON.stringify({ id: '0-bad', heading: 5, questions: 'nope', at: GATE.at }));
    writeFileSync(join(dir, '0-bad2.json'), JSON.stringify({ id: '0-bad2', heading: '', questions: [{ id: 'q', kind: 'text', prompt: { toString: 1 } }], at: GATE.at }));
    writeFileSync(join(dir, '0-bad3.json'), '{ not json');
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 1);
    assert.match(texts(posts(slack)[0].body.blocks), /review: changes are needed/);
  }));

test('a flood of asks is posted at most 10 per run and 20 per pass', () =>
  withSlack(async (slack) => {
    const many = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ ...GATE, id: `${from + i}-0` }));
    const { data, runs, repo } = setup({ asks: many(30, 1000) });
    makeRun(runs, '2026-11-15T10-01-00-delivery', repo, { asks: many(10, 2000) });
    makeRun(runs, '2026-11-15T10-02-00-delivery', repo, { asks: many(10, 3000) });
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 20);
    await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 30); // 10 from each run; the flooding run's other 20 never go
    await escalationTick(data, runs, { now: AT + 7 * MIN, base: slack.base, log });
    assert.equal(posts(slack).length, 30);
    assert.equal(slack.of('chat.update').length, 0); // asks past the cap still count as open
  }));

test('a pass that throws on one ask still repaints and posts the budget', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    // a stored entry whose copy of the ask is broken (hand-edited) must not stop the repaint of the others
    const file = join(data, 'escalations.json');
    const s = JSON.parse(readFileSync(file, 'utf8'));
    s.asks['2026-11-15T09-00-00-delivery/1-0'] = { project: 'S', channel: '#lamproom', ask: { id: '1-0', heading: '', questions: 'x', at: '' }, triedAt: '', slackChannel: 'C1', ts: '1.1' };
    writeFileSync(file, JSON.stringify(s));
    rmSync(join(runs, RUN, 'asks', '1700-0.json'));
    await escalationTick(data, runs, { now: AT + 6 * MIN, base: slack.base, log });
    assert.ok(slack.of('chat.update').some((u) => texts(u.body.blocks).includes('Answered in the terminal')));
  }));
