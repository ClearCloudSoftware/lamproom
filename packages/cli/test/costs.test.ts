import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { burnOf, type CostView, costView, spendOf, windowDays } from '../src/costs.ts';
import { listRuns } from '../src/flow-logs.ts';

process.env.TZ = 'Europe/Berlin'; // the DST dates below are the same on every machine
const now = new Date(2026, 11, 6, 12).getTime();

const tmp = () => mkdtempSync(join(tmpdir(), 'lr-costs-'));
interface Opts { folder?: string; status?: string; runs?: unknown; raw?: string; host?: number; steps?: object; logs?: Record<string, object[]> }
function mkRun(runs: string, name: string, { folder = '/nowhere', status = 'done', runs: rs, raw, host, steps, logs = {} }: Opts) {
  const dir = join(runs, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: name.slice(20), folder, steps: steps ?? {} } }));
  if (rs !== undefined) writeFileSync(join(dir, 'state.json'), JSON.stringify({ status, steps: {}, runs: rs }));
  else if (raw !== undefined) writeFileSync(join(dir, 'state.json'), raw);
  if (host !== undefined) writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: host }));
  for (const [f, lines] of Object.entries(logs)) writeFileSync(join(dir, f), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}
const kept = (id: number, step: string, costUsd: number | null) => ({ id, step, attempt: 1, costUsd, wasted: false });

test('windowDays: one entry per local day across a DST change', () => {
  const d = windowDays(30, new Date(2026, 3, 5, 0, 30).getTime()); // 00:30 on 5 Apr; Berlin skipped an hour on 29 Mar
  assert.equal(d.length, 30);
  assert.deepEqual([d[0], d[22], d[23], d[29]], ['2026-03-07', '2026-03-29', '2026-03-30', '2026-04-05']);
  assert.equal(new Set(d).size, 30);
});

test("spendOf: each step run's cost counts on the day it was spent (the run's start day without a costAt), kept and wasted apart, every day listed", () => {
  const runs = tmp();
  mkRun(runs, '2026-12-06T09-00-00-delivery', { runs: [kept(1, 'plan', 0.5), { ...kept(2, 'review', 0.25), wasted: true }, kept(3, 'check', null)] });
  mkRun(runs, '2026-12-04T23-30-00-delivery', { runs: [kept(1, 'plan', 1)] });
  mkRun(runs, '2026-11-07T00-00-01-delivery', { runs: [kept(1, 'plan', 2)] }); // the window's first day
  mkRun(runs, '2026-11-06T23-59-59-delivery', { runs: [kept(1, 'plan', 8)] }); // the day before the window
  const s = spendOf(runs, listRuns(runs), [], 30, now);
  assert.equal(s.days.length, 30);
  assert.deepEqual(s.days[0], { day: '2026-11-07', keptUsd: 2, wastedUsd: 0 });
  assert.deepEqual(s.days.slice(-3), [
    { day: '2026-12-04', keptUsd: 1, wastedUsd: 0 },
    { day: '2026-12-05', keptUsd: 0, wastedUsd: 0 },
    { day: '2026-12-06', keptUsd: 0.5, wastedUsd: 0.25 },
  ]);
  assert.equal(s.unpriced, 1);
  assert.equal(spendOf(runs, listRuns(runs), [], 7, now).days[0].day, '2026-11-30');
});

test('spendOf: a run that started before the window books an entry inside it on that entry\'s day', () => {
  const runs = tmp();
  const day = (d: number, h = 12) => new Date(2026, 10, d, h).toISOString(); // noon local
  mkRun(runs, '2026-11-06T23-59-59-delivery', { runs: [
    { ...kept(1, 'plan', 8), costAt: day(6) }, // before the window
    { ...kept(2, 'build', 2), costAt: day(7) }, // the window's first day
    { ...kept(3, 'check', 1), wasted: true, costAt: day(9) },
    { ...kept(4, 'odd', 0.5), costAt: 'not a date' }, // the start day: before the window
    { ...kept(5, 'odd', 0.25), costAt: 7 },
  ] });
  const s = spendOf(runs, listRuns(runs), [], 30, now);
  assert.deepEqual(s.days.filter((d) => d.keptUsd || d.wastedUsd), [{ day: '2026-11-07', keptUsd: 2, wastedUsd: 0 }, { day: '2026-11-09', keptUsd: 0, wastedUsd: 1 }]);
  assert.equal(s.wasted[0].startedAt, new Date(2026, 10, 6, 23, 59, 59).getTime()); // Started stays the run's start
});

test('a costAt far in the future or far in the past is not clamped: its spend counts on that day, so in no day of the window and no month near it', () => {
  const runs = tmp();
  mkRun(runs, '2026-12-06T09-00-00-delivery', { runs: [
    { ...kept(1, 'plan', 4), costAt: new Date(9999, 5, 1, 12).toISOString() }, // noon local, as the days are
    { ...kept(2, 'build', 2), costAt: new Date(1970, 0, 1, 12).toISOString() },
    { ...kept(3, 'check', 1), costAt: '+275761-01-01T00:00:00.000Z' }, // past the last time a Date holds: the run's start day
  ] });
  const s = spendOf(runs, listRuns(runs), [], 30, now);
  assert.deepEqual(s.days.filter((d) => d.keptUsd || d.wastedUsd), [{ day: '2026-12-06', keptUsd: 1, wastedUsd: 0 }]);
  const [r] = listRuns(runs);
  assert.equal(r.spentUsd, 7); // the run's own total still shows all of it
  assert.deepEqual(r.spentByDay, { '9999-06-01': 4, '1970-01-01': 2, '2026-12-06': 1 });
});

test('spendOf: wasted step runs costliest first, with why; one that cost nothing is not listed', () => {
  const runs = tmp();
  const api = { id: 'p1', slug: 'api', repoPath: tmp() };
  mkRun(runs, '2026-12-05T10-00-00-delivery', {
    folder: join(api.repoPath, '.lamproom', 'worktrees', 't1'),
    runs: [
      { id: 1, step: 'implement', attempt: 1, costUsd: 0.5, wasted: true, error: 'exit code 1' },
      { id: 2, step: 'implement', attempt: 1, costUsd: 0.125, wasted: true, error: 'interrupted' },
      { id: 3, step: 'review', attempt: 1, costUsd: 0.75, wasted: true },
      { id: 4, step: 'check', attempt: 1, costUsd: 0, wasted: true, error: 'exit code 2' },
      { id: 5, step: 'review', attempt: 2, costUsd: 0.25, wasted: false },
      { id: 6, step: 'docs', attempt: 1, costUsd: 0.0625, wasted: true, error: 'superseded' },
    ],
  });
  const s = spendOf(runs, listRuns(runs), [api], 30, now);
  assert.deepEqual(s.wasted.map((w) => [w.step, w.attempt, w.costUsd, w.kind, w.error]), [
    ['review', 1, 0.75, 'redone', undefined],
    ['implement', 1, 0.5, 'failed', 'exit code 1'],
    ['implement', 1, 0.125, 'interrupted', undefined],
    ['docs', 1, 0.0625, 'redone', undefined], // a rework stopped it while it ran
  ]);
  const w = s.wasted[0];
  assert.deepEqual([w.run, w.flow, w.project, w.startedAt], ['2026-12-05T10-00-00-delivery', 'delivery', 'api', new Date(2026, 11, 5, 10).getTime()]);
  assert.deepEqual(s.days.at(-2), { day: '2026-12-05', keptUsd: 0.25, wastedUsd: 1.4375 });
});

test('spendOf: odd records count nothing and never throw', () => {
  const runs = tmp();
  mkRun(runs, '2026-12-06T08-00-00-a', { raw: '{' }); // not JSON
  mkRun(runs, '2026-12-06T08-00-01-b', { runs: 'x' });
  mkRun(runs, '2026-12-06T08-00-02-c', {
    runs: [null, 3, { step: 7 }, { id: 1, step: 'plan', attempt: 1, costUsd: -5, wasted: false }, { id: 2, step: 'plan', attempt: 1, costUsd: 'lots', wasted: true }],
  });
  const s = spendOf(runs, listRuns(runs), [], 7, now);
  assert.deepEqual(s.days.at(-1), { day: '2026-12-06', keptUsd: 0, wastedUsd: 0 });
  assert.deepEqual([s.wasted, s.unpriced], [[], 0]);
});

test('burnOf: what the running agents spent in the last 10 minutes, per hour', () => {
  const runs = tmp();
  const t = (min: number) => new Date(now - min * 60_000).toISOString();
  const use = (min: number, usage: object) => ({ kind: 'event', at: t(min), event: { type: 'usage', usage } });
  const claude = (model: string) => ({ kind: 'ai', run: { adapter: 'claude-code', spec: { model } } });
  const live = (id: number, step: string) => ({ id, step, attempt: 1, live: true, costUsd: 0, wasted: false });
  const going = { status: 'running', host: process.pid };
  const a = {
    ...going,
    steps: { plan: claude('sonnet'), check: { kind: 'shell', command: 'true' } },
    runs: [live(1, 'plan'), live(2, 'check')],
    logs: { '001-plan.jsonl': [{ kind: 'start', at: t(20) }, use(12, { input: 100_000, output: 0 }), use(1, { input: 200_000, output: 20_000 })] },
  };
  mkRun(runs, '2026-12-06T11-30-00-a', a);
  mkRun(runs, '2026-12-06T11-55-00-b', {
    ...going,
    steps: { build: { kind: 'ai', run: { adapter: 'opencode', spec: { model: 'openrouter/x' } } } },
    runs: [live(1, 'build')],
    logs: { '001-build.jsonl': [{ kind: 'start', at: t(3) }, use(2, { input: 10, output: 10, costUsd: 0.05 })] },
  });
  mkRun(runs, '2026-12-06T11-56-00-c', { ...going, steps: { plan: { kind: 'ai', run: { adapter: 'opencode', spec: { model: 'openrouter/mystery' } } } }, runs: [live(1, 'plan')], logs: { '001-plan.jsonl': [{ kind: 'start', at: t(2) }, use(1, { input: 5, output: 5 })] } });
  mkRun(runs, '2026-12-06T11-57-00-d', { ...a, host: 999999 }); // its host is gone, so it is paused
  mkRun(runs, '2026-12-06T11-58-00-e', { ...going, steps: { plan: claude('opus') }, runs: [{ ...live(1, 'plan'), live: false, costUsd: 2 }] }); // waiting at a gate
  mkRun(runs, '2026-12-06T11-59-00-f', { ...going, steps: { '../../../../x': claude('sonnet') }, runs: [live(1, '../../../../x')] });
  const b = burnOf(runs, listRuns(runs), now);
  assert.equal(b.usdPerHour.toFixed(2), '0.30'); // B's 0.05 x 6; A's Claude plan step runs on the subscription, so it is not burn
  assert.deepEqual([b.running, b.unpriced], [2, 1]); // B and C (no price for its model); not A's plan (Claude), the shell step, D, E or F
});

test("costView: one project's view holds only the runs its innermost project owns; All runs holds every run", () => {
  const runs = tmp();
  const outer = { id: 'o', slug: 'outer', repoPath: join(tmpdir(), 'lr-no-such', 'outer') };
  const inner = { id: 'i', slug: 'inner', repoPath: join(outer.repoPath, 'vendor', 'lib') }; // neither folder exists
  mkRun(runs, '2026-12-05T09-00-00-a', { folder: inner.repoPath, runs: [kept(1, 'plan', 4)] });
  mkRun(runs, '2026-12-05T10-00-00-b', { folder: outer.repoPath, runs: [kept(1, 'plan', 1)] });
  mkRun(runs, '2026-12-05T11-00-00-c', { folder: join(tmpdir(), 'lr-no-such', 'elsewhere'), runs: [kept(1, 'plan', 2)] });
  const dec5 = (v: CostView) => v.days.at(-2)!.keptUsd;
  assert.equal(dec5(costView(runs, [outer, inner], { days: 7 }, now)), 7);
  assert.equal(dec5(costView(runs, [outer, inner], { days: 7, project: 'outer' }, now)), 1);
  assert.equal(dec5(costView(runs, [outer, inner], { days: 7, project: 'inner' }, now)), 4);
  assert.deepEqual(costView(runs, [outer, inner], { days: 7 }, now).projects, ['outer', 'inner']);
});

test('burnOf: a log line that is valid JSON but not an object is skipped, not thrown on', () => {
  const runs = tmp();
  const ai = { plan: { kind: 'ai', run: { adapter: 'opencode', spec: { model: 'openrouter/x' } } } };
  mkRun(runs, '2026-12-06T11-50-00-a', { status: 'running', host: process.pid, steps: ai, runs: [{ id: 1, step: 'plan', attempt: 1, live: true, costUsd: 0, wasted: false }], logs: { '001-plan.jsonl': [null as unknown as object, 3 as unknown as object, { kind: 'start', at: new Date(now - 60_000).toISOString() }] } });
  assert.deepEqual(burnOf(runs, listRuns(runs), now), { usdPerHour: 0, running: 1, unpriced: 0 });
});

test('spendOf: two infra retries of one attempt stay two rows, told apart by their run id', () => {
  const runs = tmp();
  const fail = (id: number) => ({ id, step: 'implement', attempt: 1, costUsd: 0.25, wasted: true, error: 'rate limited' });
  mkRun(runs, '2026-12-06T09-00-00-delivery', { runs: [fail(1), fail(2)] });
  assert.deepEqual(spendOf(runs, listRuns(runs), [], 7, now).wasted.map((w) => w.id), [1, 2]);
});

test('spendOf: a wasted row carries the infra retry it was; a first try has none', () => {
  const runs = tmp();
  mkRun(runs, '2026-12-06T09-00-00-delivery', { runs: [
    { id: 1, step: 'implement', attempt: 1, costUsd: 0.5, wasted: true, error: 'rate limited' },
    { id: 2, step: 'implement', attempt: 1, costUsd: 0.25, wasted: true, error: 'rate limited', retry: 2 },
    { id: 3, step: 'implement', attempt: 1, costUsd: 0.125, wasted: true, error: 'rate limited', retry: 'two' }, // an agent wrote it: still counted, without a label
  ] });
  const s = spendOf(runs, listRuns(runs), [], 7, now);
  assert.deepEqual(s.wasted.map((w) => w.retry), [undefined, 2, undefined]);
  assert.equal(s.days.at(-1)?.wastedUsd, 0.875);
});

test('costView: sends the 50 costliest wasted rows and how many it left out', () => {
  const runs = tmp();
  mkRun(runs, '2026-12-06T09-00-00-delivery', { runs: Array.from({ length: 60 }, (_, i) => ({ id: i + 1, step: 'implement', attempt: 1, costUsd: (i + 1) / 100, wasted: true, error: 'x' })) });
  const v = costView(runs, [], { days: 7 }, now);
  assert.equal(v.wasted.length, 50);
  assert.equal(v.wastedMore, 10);
  assert.equal(v.wasted[0].costUsd, 0.6);
  assert.equal(v.wasted[49].costUsd, 0.11);
});

test('a claude-code step run leaves the money totals and an opencode one stays; Claude\'s list price is totalled apart', () => {
  const runs = tmp();
  const steps = { plan: { kind: 'ai', run: { adapter: 'claude-code', spec: { model: 'sonnet' } } }, build: { kind: 'ai', run: { adapter: 'opencode', spec: { model: 'openrouter/x' } } } };
  mkRun(runs, '2026-12-06T09-00-00-delivery', { steps, runs: [kept(1, 'plan', 3), { ...kept(2, 'plan', 1), wasted: true, error: 'exit code 1' }, kept(3, 'build', 0.5), { ...kept(4, 'build', 0.25), wasted: true, error: 'exit code 1' }, kept(5, 'plan', null)] });
  mkRun(runs, '2026-11-01T09-00-00-delivery', { steps, runs: [kept(1, 'plan', 100)] }); // before the 30-day window: not in the list-price line
  const all = listRuns(runs);
  const s = spendOf(runs, all, [], 30, now);
  assert.deepEqual(s.days.at(-1), { day: '2026-12-06', keptUsd: 0.5, wastedUsd: 0.25 });
  assert.deepEqual([s.claudeUsd, s.unpriced], [4, 0]); // kept and wasted Claude both count at list price; its unpriced run is not money
  assert.deepEqual(s.wasted.map((w) => w.step), ['build']);
  const [run] = all;
  assert.deepEqual([run.spentUsd, run.claudeUsd, run.claudeByDay], [4.75, 4, { '2026-12-06': 4 }]); // the cap and the run list still see all of it
  assert.equal(costView(runs, [], { days: 7 }, now).claudeUsd, 4);
  assert.equal(spendOf(runs, all, [], 7, now).claudeUsd, 4);
});

test('a run with no Claude step has no list price', () => {
  const runs = tmp();
  mkRun(runs, '2026-12-06T09-00-00-delivery', { steps: { build: { kind: 'ai', run: { adapter: 'opencode', spec: { model: 'x' } } } }, runs: [kept(1, 'build', 1)] });
  assert.equal(spendOf(runs, listRuns(runs), [], 7, now).claudeUsd, 0);
  assert.equal(listRuns(runs)[0].claudeUsd, undefined);
});
