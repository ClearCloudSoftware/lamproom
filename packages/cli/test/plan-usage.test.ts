import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PlanUsage } from '@lamproom/core';
import { updateAppSettings } from '../src/app-settings.ts';
import { openDb } from '../src/db.ts';
import { planUsageView, type PlanFn } from '../src/plan-usage.ts';
import { savePlanWindows } from '../src/plan-usage-store.ts';

const T0 = new Date('2026-12-18T10:00:00Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const win = (id: string, usedPct: number) => ({ id, usedPct, resetsAt: '2026-12-18T15:00:00.000Z' });
const answer: PlanUsage = { plan: 'max', windows: [win('five_hour', 42), { ...win('model:Opus', 7), label: 'Opus' }] };

/** A stand-in for each CLI: answers `--version` and `auth status`, so `harnessStatus` finds it installed. The opencode one leaves a marker when started. */
function setup() {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-plan-usage-')));
  const bin = (name: string, body: string) => {
    const file = join(data, name);
    writeFileSync(file, `#!/bin/sh\ncd ${data}\n${body}echo 1.0.0\n`);
    chmodSync(file, 0o755);
    return file;
  };
  const started = join(data, 'opencode-started');
  const r = updateAppSettings(data, { agents: { 'claude-code': { path: bin('claude', 'if [ -f slow ]; then sleep 1; fi\n') }, opencode: { path: bin('opencode', `touch ${started}\n`) } } });
  assert.ok(r.ok);
  return { data, started };
}

test('only agents with plan_usage appear, and an OpenCode that has none is never started', async () => {
  const { data, started } = setup();
  const db = openDb(join(data, 'lamproom.db'));
  savePlanWindows(db, 'opencode', [win('five_hour', 99)], 'run'); // another agent's rows are not Claude's
  const asked: string[] = [];
  const plan: PlanFn = async (cli) => (asked.push(cli), answer);
  const v = await planUsageView(data, { plan, now: T0 });
  assert.deepEqual(asked, ['claude-code']);
  assert.equal(existsSync(started), false);
  assert.deepEqual(v.agents.map((a) => [a.id, a.name]), [['claude-code', 'Claude Code']]);
});

test('the answer is stored as probe rows, with plan and default levels from the probe, and read back as the route shape', async () => {
  const { data } = setup();
  const v = await planUsageView(data, { plan: async () => answer, now: T0 });
  assert.deepEqual(v, {
    agents: [{
      id: 'claude-code', name: 'Claude Code', plan: 'max', levels: { warning: 75, critical: 90 },
      windows: [
        { id: 'five_hour', usedPct: 42, resetsAt: '2026-12-18T15:00:00.000Z', source: 'probe', seenAt: T0.toISOString() },
        { id: 'model:Opus', usedPct: 7, resetsAt: '2026-12-18T15:00:00.000Z', label: 'Opus', source: 'probe', seenAt: T0.toISOString() },
      ],
      probe: { at: T0.toISOString() },
    }],
  });
  const own = await planUsageView(data, { plan: async () => ({ plan: null, windows: [], levels: { warning: 50, critical: 80 } }), now: min(6) });
  assert.deepEqual([own.agents[0].plan, own.agents[0].levels], [null, { warning: 50, critical: 80 }]);
});

test('a probe under 5 minutes old starts no call; an older one starts one for two callers; refresh waits only 1 minute', async () => {
  const { data } = setup();
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const plan: PlanFn = async () => (calls++, await gate, answer);
  const first = planUsageView(data, { plan, now: T0 });
  while (!calls) await new Promise((r) => setTimeout(r, 10)); // the first caller's call is under way
  const second = planUsageView(data, { plan, now: T0 });
  await new Promise((r) => setTimeout(r, 1000)); // the second gets past the installed check and finds the call under way
  release();
  const both = Promise.all([first, second]);
  const [a, b] = await both;
  assert.deepEqual([calls, b], [1, a]);
  await planUsageView(data, { plan, now: min(4.9) });
  assert.equal(calls, 1);
  await planUsageView(data, { plan, now: min(2), refresh: true });
  assert.equal(calls, 2);
  await planUsageView(data, { plan, now: min(2.5), refresh: true }); // under a minute since the last
  assert.equal(calls, 2);
  await planUsageView(data, { plan, now: min(7.1) });
  assert.equal(calls, 3);
});

test('a caller that is late past the installed check finds the probe done, and starts no second call', async () => {
  const { data } = setup();
  writeFileSync(join(data, 'slow'), ''); // the stub CLI's first command, B's `--version`, takes a second
  let calls = 0;
  const plan: PlanFn = async () => (calls++, answer);
  const b = planUsageView(data, { plan, now: T0 });
  await new Promise((r) => setTimeout(r, 300)); // B is in its installed check
  rmSync(join(data, 'slow'));
  await planUsageView(data, { plan, now: T0 }); // A runs through and probes while B is still in it
  assert.equal(calls, 1);
  await b;
  assert.equal(calls, 1);
});

test('two agents with plan_usage give two entries, Claude first, each holding only its own rows', async () => {
  const { data } = setup();
  const db = openDb(join(data, 'lamproom.db'));
  savePlanWindows(db, 'opencode', [win('five_hour', 11)], 'run', T0.toISOString());
  const plan: PlanFn = async (cli) => ({ plan: cli, windows: [win('five_hour', cli === 'opencode' ? 22 : 33)] });
  const v = await planUsageView(data, { plan, capable: () => true, now: min(1) });
  assert.deepEqual(v.agents.map((a) => [a.id, a.plan, a.windows.map((w) => w.usedPct)]), [['claude-code', 'claude-code', [33]], ['opencode', 'opencode', [22]]]);
});

test('a failed probe keeps the rows and the plan, says why, and waits 5 minutes too; a hung one is stopped by the timeout', async () => {
  const { data } = setup();
  await planUsageView(data, { plan: async () => answer, now: T0 });
  let calls = 0;
  const bad: PlanFn = async () => (calls++, Promise.reject(new Error('not signed in')));
  const v = await planUsageView(data, { plan: bad, now: min(6) });
  assert.deepEqual([v.agents[0].plan, v.agents[0].windows.length, v.agents[0].probe], ['max', 2, { at: min(6).toISOString(), error: 'not signed in' }]);
  await planUsageView(data, { plan: bad, now: min(10) });
  assert.equal(calls, 1);
  const hung: PlanFn = (_c, _p, signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
  const h = await planUsageView(data, { plan: hung, now: min(12), timeoutMs: 20 });
  assert.equal(h.agents[0].probe?.error, 'no answer in 0.02 s');
});

test('a login that cannot read plan usage is marked unavailable, and a later answer clears it', async () => {
  const { data } = setup();
  const v = await planUsageView(data, { plan: async () => null, now: T0 });
  assert.deepEqual([v.agents[0].windows, v.agents[0].probe], [[], { at: T0.toISOString(), unavailable: true }]);
  const ok = await planUsageView(data, { plan: async () => answer, now: min(6) });
  assert.deepEqual(ok.agents[0].probe, { at: min(6).toISOString() });
});

test('a newer run row beats an older probe row', async () => {
  const { data } = setup();
  savePlanWindows(openDb(join(data, 'lamproom.db')), 'claude-code', [win('five_hour', 80)], 'run', min(1).toISOString());
  const v = await planUsageView(data, { plan: async () => answer, now: T0 });
  assert.deepEqual(v.agents[0].windows.find((w) => w.id === 'five_hour'), { id: 'five_hour', usedPct: 80, resetsAt: '2026-12-18T15:00:00.000Z', source: 'run', seenAt: min(1).toISOString() });
});
