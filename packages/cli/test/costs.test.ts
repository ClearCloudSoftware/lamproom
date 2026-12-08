import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spendOf, windowDays } from '../src/costs.ts';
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

test("spendOf: a run's whole cost counts on the day it started, kept and wasted apart, every day listed", () => {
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
