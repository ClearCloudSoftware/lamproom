import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PageAsk } from '../src/ask/page.ts';
import { runAt, runsCli, type RunsDeps } from '../src/runs-cli.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-runs-cli-')));
const AT = Date.parse('2026-12-08T10:00:00.000Z');
const GATE: PageAsk = {
  id: '1700-0',
  heading: '',
  at: new Date(AT).toISOString(),
  questions: [
    { id: 'decision', kind: 'single_select', prompt: 'review: approval needed', options: [{ value: 'approve', label: 'Approve (pass)' }, { value: 'retry', label: 'Retry this step' }] },
    { id: 'note', kind: 'text', prompt: 'Note for the next run (optional)', required: false },
  ],
};
/** A run of a one-step flow (`review`, a shell step, its run 1 live) working in /repo; its host is this process unless `pid` says otherwise. */
function makeRun(runs: string, name: string, o: { pid?: number; page?: boolean; flow?: string; state?: object; asks?: PageAsk[] } = {}) {
  const dir = join(runs, name);
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(join(dir, 'answers'), { recursive: true });
  const config = { name: o.flow ?? 'delivery', folder: '/repo', budgetUsd: 5, warnings: [], flow: { steps: [{ id: 'review', requires: [], produces: [], approval: false, maxAttempts: 3 }], edges: [] }, steps: { review: { kind: 'shell', command: 'pnpm test', timeoutMinutes: 1 } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify(o.state ?? { status: 'running', steps: { review: { state: 'running', attempts: 1, inputs: [] } }, runs: [{ id: 1, step: 'review', attempt: 1, live: true, costUsd: 0.25, wasted: false }] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: o.pid ?? process.pid, page: o.page ?? true }));
  for (const a of o.asks ?? []) writeFileSync(join(dir, 'asks', `${a.id}.json`), JSON.stringify(a));
  return dir;
}
const deps = (runs: string, more: Partial<RunsDeps> = {}): RunsDeps => ({ cwd: temp(), dataDir: temp(), runsDir: runs, tty: false, ...more });
async function cli(args: string[], d: RunsDeps) {
  const c = { out: '', err: '' };
  const code = await runsCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, d);
  return { code, ...c };
}

test('list says which runs folder it read; show gives the steps, open asks and what to type next', async () => {
  const runs = temp();
  makeRun(runs, '2026-12-08T10-00-00-delivery', { asks: [GATE] });
  makeRun(runs, '2026-12-08T09-00-00-delivery', { pid: 999999 }); // its host is gone: paused
  const d = deps(runs);
  const listed = await cli(['list'], d);
  assert.match(listed.out, new RegExp(`^runs in ${runs}$`, 'm'));
  assert.match(listed.out, /^2026-12-08T10-00-00-delivery  waiting  delivery  \$0\.25  \/repo  1 waiting on you$/m);
  assert.match(listed.out, /^2026-12-08T09-00-00-delivery  paused  delivery  \$0\.25  \/repo$/m);
  assert.deepEqual(JSON.parse((await cli(['list', '--json'], d)).out).map((r: { status: string }) => r.status), ['waiting', 'paused']);
  const shown = (await cli(['show', '2026-12-08T10-00-00-delivery'], d)).out;
  assert.match(shown, /^2026-12-08T10-00-00-delivery · delivery · waiting$/m);
  assert.match(shown, /^spent +\$0\.25 of \$5\.00$/m);
  assert.match(shown, /^  review  running  1\/3  pnpm test$/m);
  assert.match(shown, /^  1700-0  review: approval needed  → pnpm lr-runs answer 2026-12-08T10-00-00-delivery 1700-0$/m);
  const paused = join(runs, '2026-12-08T09-00-00-delivery');
  assert.match((await cli(['show', paused], d)).out, new RegExp(`^-- continue with: pnpm lr-run-flow --resume ${paused}$`, 'm'));
  const none = await cli(['show', 'nope'], d);
  assert.deepEqual([none.code, none.err.trim()], [1, `lr-runs: no run nope in ${runs}`]);
});

test('a run argument with a slash is a run folder’s path, from where pnpm ran', () => {
  assert.deepEqual(runAt('2026-12-08T10-00-00-delivery', '/work', '/app/runs'), { runsDir: '/app/runs', name: '2026-12-08T10-00-00-delivery' });
  assert.deepEqual(runAt('old/runs/r1', '/work', '/app/runs'), { runsDir: resolve('/work', 'old/runs'), name: 'r1' });
  assert.deepEqual(runAt('/abs/runs/r2/', '/work', '/app/runs'), { runsDir: '/abs/runs', name: 'r2' });
});

test('stop and pause write the files the host follows; a run that is not going is refused with why', async () => {
  const runs = temp();
  const dir = makeRun(runs, 'r1');
  const d = deps(runs);
  assert.equal((await cli(['stop', 'r1', '--step', 'x'], d)).code, 2);
  assert.equal((await cli(['stop', 'r1', '--step', '1'], d)).code, 0);
  assert.ok(existsSync(join(dir, 'stops', '1')));
  assert.equal((await cli(['pause', 'r1'], d)).code, 0);
  assert.ok(existsSync(join(dir, 'pause')));
  assert.equal((await cli(['stop', 'r1'], d)).code, 0);
  assert.ok(existsSync(join(dir, 'stop')));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999, page: true }));
  const late = await cli(['stop', 'r1'], d);
  assert.deepEqual([late.code, late.err.trim()], [1, 'lr-runs: the run is paused; nothing to stop']);
});

test('text a run folder holds never drives the terminal', async () => {
  const runs = temp();
  makeRun(runs, 'r1', { flow: 'evil\x1b[2J' });
  const d = deps(runs);
  const out = (await cli(['list'], d)).out + (await cli(['show', 'r1'], d)).out;
  assert.doesNotMatch(out, /\x1b/);
  assert.match(out, /evil\?\[2J/);
});
