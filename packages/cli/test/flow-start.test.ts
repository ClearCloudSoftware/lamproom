import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monthOf } from '../src/budget.ts';
import { resumeRun, startRun } from '../src/flow-start.ts';
import { registerProject } from './fixtures/flow.ts';

const project = () => {
  const base = mkdtempSync(join(tmpdir(), 'lr-start-'));
  const folder = join(base, 'proj');
  mkdirSync(folder);
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: folder, stdio: 'pipe' });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  mkdirSync(join(base, 'flows'));
  writeFileSync(join(base, 'flows', 'quick.yaml'), 'budget_usd: 0\nsteps:\n  a: { shell: "true" }\n');
  // The app's data folder is not where lr-run-flow starts (base): lr-run-flow finds the project only if it is given it.
  registerProject(join(base, 'app'), realpathSync(folder), 'trusted');
  return { base, folder, runs: join(base, 'runs'), flows: join(base, 'flows'), data: join(base, 'app', 'data') };
};

test('a start that names no run folder in time is stopped: no run outlives it', { timeout: 30_000 }, async () => {
  const p = project();
  const r = await startRun(p.runs, p.flows, { flow: 'quick', folder: p.folder, task: 'do it' }, p.data, 1);
  await new Promise((done) => setTimeout(done, 5000)); // a run left running would have made its folder by now
  const made = existsSync(p.runs) ? readdirSync(p.runs).filter((n) => n.endsWith('-quick')) : [];
  if (r.ok) assert.deepEqual(made, [r.name]);
  else assert.deepEqual(made, [], JSON.stringify(r));
});

test('a run started from the page is named as soon as lr-run-flow makes its folder', { timeout: 30_000 }, async () => {
  const p = project();
  const r = await startRun(p.runs, p.flows, { flow: 'quick', folder: p.folder, task: 'do it' }, p.data);
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(r.name, /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-quick$/);
  assert.ok(existsSync(join(p.runs, r.name, 'flow.json')));
});

test("lr-run-flow reads the projects in the app's data folder, given as LAMPROOM_DATA_DIR, not in data/ where it starts", { timeout: 30_000 }, async () => {
  const p = project();
  registerProject(p.base, realpathSync(p.folder), 'trusted'); // a project in data/ where lr-run-flow starts, to be ignored
  const r = await startRun(p.runs, p.flows, { flow: 'quick', folder: p.folder, task: 'do it' }, join(p.base, 'empty'));
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /not in a Lamproom project/);
});

test('a run lr-run-flow refuses comes back with what it said', { timeout: 30_000 }, async () => {
  const p = project();
  const r = await startRun(p.runs, p.flows, { flow: 'quick', folder: join(p.base, 'nope'), task: 'do it' }, p.data);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /nope/);
  assert.deepEqual(await startRun(p.runs, p.flows, { flow: 'quick', folder: 'rel', task: 'x' }, p.data), { ok: false, error: 'the folder must be an absolute path, or start with ~/' });
  assert.deepEqual(await startRun(p.runs, p.flows, { flow: '../x', folder: p.folder, task: 'x' }, p.data), { ok: false, error: '"../x": not a flow name' });
});

test('a resume lr-run-flow refuses comes back with what it said this time, and the log keeps it', { timeout: 30_000 }, async () => {
  const p = project();
  const run = join(p.runs, 'r1');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'resume.log'), '-- resuming an earlier time\n');
  const r = await resumeRun(run, p.data);
  assert.deepEqual(r, { ok: false, error: `${run}: cannot resume: no state.json` });
  assert.match(readFileSync(join(run, 'resume.log'), 'utf8'), /^-- resuming an earlier time\n.*cannot resume: no state.json/s);
});

test('ask me first: a start lr-run-flow refuses for the cap says the page may ask, and overProjectBudget sends the flag', { timeout: 60_000 }, async () => {
  const p = project();
  const path = join(p.data, 'projects.json');
  const [rec] = JSON.parse(readFileSync(path, 'utf8'));
  rec.overrides.budget = { capUsd: 1, alertAt: 80, onLimit: 'ask' };
  writeFileSync(path, JSON.stringify([rec]));
  const spent = join(p.runs, `${monthOf(Date.now())}-01T00-00-01-other`);
  mkdirSync(spent, { recursive: true });
  writeFileSync(join(spent, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'other', folder: realpathSync(p.folder) } }));
  writeFileSync(join(spent, 'state.json'), JSON.stringify({ status: 'done', runs: [{ costUsd: 2 }] }));
  // An AI step, since a flow with none skips the cap; a tracked file is changed so the run that gets past the cap stops there and spends nothing.
  writeFileSync(join(p.flows, 'ai.yaml'), 'budget_usd: 0\ndefaults: { adapter: claude-code, model: sonnet }\nsteps:\n  a: { prompt: prompts/a.md }\n');
  mkdirSync(join(p.flows, 'prompts'));
  writeFileSync(join(p.flows, 'prompts', 'a.md'), 'a');
  writeFileSync(join(p.folder, 'tracked.txt'), 'x');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'add', 'tracked.txt'], { cwd: p.folder });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'add'], { cwd: p.folder });
  writeFileSync(join(p.folder, 'tracked.txt'), 'y');
  // Tests spend nothing: if the dirty check ever stops this run before its agent, the run still finds no `claude`
  // on its PATH (the child inherits it), only git.
  const bin = join(p.base, 'bin');
  mkdirSync(bin);
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
  const oldPath = process.env.PATH;
  process.env.PATH = bin;
  try {
    const r = await startRun(p.runs, p.flows, { flow: 'ai', folder: p.folder, task: 'do it' }, p.data);
    assert.equal(r.ok, false);
    assert.equal((r as { askOver?: true }).askOver, true, JSON.stringify(r));
    const again = await startRun(p.runs, p.flows, { flow: 'ai', folder: p.folder, task: 'do it', overProjectBudget: true }, p.data);
    assert.equal(again.ok, false);
    assert.match((again as { error: string }).error, /uncommitted changes/);
    assert.equal((again as { askOver?: true }).askOver, undefined);
  } finally {
    process.env.PATH = oldPath;
  }
  // a refusal for anything else does not ask
  const other = await startRun(p.runs, p.flows, { flow: 'quick', folder: join(p.base, 'nope'), task: 'do it' }, p.data);
  assert.equal((other as { askOver?: true }).askOver, undefined);
});
