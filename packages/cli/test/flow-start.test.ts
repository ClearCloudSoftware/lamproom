import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monthOf } from '../src/budget.ts';
import { runStatus } from '../src/flow-logs.ts';
import { launch, refusalLine, resumeRun, startRun } from '../src/flow-start.ts';
import { alive } from '../src/lock.ts';
import { registerProject } from './fixtures/flow.ts';

// the stand-ins and the lr-run-flow these tests start read no machine git config
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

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

/**
 * A stand-in for lr-run-flow in a folder of its own: it runs `code`, then writes its pid to `pid`, whole (a temp file
 * renamed): an empty file would read as pid 0, and a signal to 0 reaches this test's own process group. `start`
 * launches it with a quiet limit; `end` kills it and what it started.
 */
const fake = (code: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-start-fake-'));
  const script = join(dir, 'fake.mjs');
  const log = join(dir, 'out.log');
  writeFileSync(script, `import { spawn } from 'node:child_process';\nimport { renameSync, writeFileSync } from 'node:fs';\n${code}\nwriteFileSync('pid.tmp', String(process.pid));\nrenameSync('pid.tmp', 'pid');\n`);
  const pid = () => Number(readFileSync(join(dir, 'pid'), 'utf8'));
  const start = async (quietMs: number, platform?: NodeJS.Platform) => {
    const started = launch([], dir, undefined, log, /^-- run folder (.+)$/m, quietMs, true, script, undefined, platform);
    // A busy machine can take seconds to start a process (the whole suite at once does): until the fake is up, the
    // log is kept growing for it, so the quiet limit times the fake, not the machine.
    let settled = false;
    const settle = () => (settled = true);
    started.then(settle, settle);
    while (!settled && !existsSync(join(dir, 'pid'))) {
      appendFileSync(log, '-- starting\n');
      await new Promise((r) => setTimeout(r, 100));
    }
    return started;
  };
  const end = () => {
    try {
      const p = pid();
      if (p > 0) process.kill(process.platform === 'win32' ? p : -p, 'SIGKILL');
    } catch {
      // gone already, or never started
    }
  };
  return { dir, log, pid, start, end };
};
/** Whether `ok` comes true within `ms`. */
const until = async (ok: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
};

test('a start that keeps printing is not stopped', { timeout: 30_000 }, async (t) => {
  // A line every 100 ms for 1.5 s, then the run folder.
  const f = fake(`console.log('-- setting up');
let n = 0;
const tick = setInterval(() => {
  if (++n < 15) return console.log('-- still setting up');
  clearInterval(tick);
  console.log('-- run folder x');
}, 100);`);
  t.after(f.end);
  const r = await f.start(400);
  assert.equal('ready' in r ? r.ready?.[1] : undefined, 'x', JSON.stringify(r));
});

test("a start pulling a big image is not stopped: the pull says it is still going, past the quiet limit", { timeout: 30_000 }, async (t) => {
  // As lr-run-flow pulls a project image: a 1.5 s pull, said every 100 ms, against a 400 ms quiet limit.
  const said = new URL('../src/project-image.ts', import.meta.url).href;
  const f = fake(`const { pullSaying } = await import(${JSON.stringify(said)});
await pullSaying(() => new Promise((r) => setTimeout(() => r(undefined), 1500)), 'big:1', (l) => console.log(l), 100);
console.log('-- run folder x');`);
  t.after(f.end);
  const r = await f.start(400);
  assert.equal('ready' in r ? r.ready?.[1] : undefined, 'x', JSON.stringify(r));
  assert.match(readFileSync(f.log, 'utf8'), /^-- still pulling big:1 \(\d+s\)$/m);
});

test('a start that goes quiet is stopped, and what it waits on finishes', { timeout: 30_000, skip: process.platform === 'win32' && 'needs sh, sleep and touch' }, async (t) => {
  // An ordinary child, so in the fake's process group, as `git worktree add` is in lr-run-flow's; then it hangs.
  const f = fake("spawn('sh', ['-c', 'sleep 1; touch done'], { stdio: 'ignore' });\nsetInterval(() => {}, 60_000);");
  t.after(f.end);
  const r = await f.start(300);
  assert.deepEqual(r, { said: `lr-run-flow named no run folder and was stopped after 0.3 s with no new output; its output is in ${f.log}`, code: null });
  const pid = f.pid();
  assert.ok(pid > 0, `the fake wrote no pid: ${pid}`);
  assert.ok(await until(() => !alive(pid)), `the fake (pid ${pid}) is still running`);
  assert.ok(await until(() => existsSync(join(f.dir, 'done'))), 'what the fake waited on was cut off');
});

test('on Windows a start that goes quiet is not stopped: it is asked to, and ends itself before its next setup step, so what it waits on is never cut off', { timeout: 30_000 }, async (t) => {
  // As lr-run-flow between its setup steps: it ends itself once the page has made the start's file.
  const f = fake(`const file = process.env.LAMPROOM_START_FILE;
const tick = setInterval(async () => {
  const { existsSync } = await import('node:fs');
  if (!existsSync(file)) return;
  clearInterval(tick);
  writeFileSync('saw', file);
  process.exitCode = 3;
}, 50);`);
  t.after(f.end);
  const r = await f.start(300, 'win32');
  assert.deepEqual(r, { said: `lr-run-flow named no run folder after 0.3 s with no new output, so it was asked to stop before its next setup step; its output is in ${f.log}`, code: null });
  const pid = f.pid();
  assert.ok(await until(() => existsSync(join(f.dir, 'saw'))), 'the fake never saw the start file');
  assert.ok(await until(() => !alive(pid)), `the fake (pid ${pid}) is still running`);
  assert.equal(readFileSync(join(f.dir, 'saw'), 'utf8'), `${f.log}.start`);
});

test('a start that took its file first is past giving up on: the page waits for its run folder instead of stopping it', { timeout: 30_000 }, async (t) => {
  const f = fake(`writeFileSync(process.env.LAMPROOM_START_FILE, String(process.pid), { flag: 'wx' });
setTimeout(() => console.log('-- run folder late'), 1000);`);
  t.after(f.end);
  for (const platform of ['win32', 'darwin'] as const) {
    rmSync(`${f.log}.start`, { force: true });
    rmSync(join(f.dir, 'pid'), { force: true });
    const r = await f.start(300, platform);
    assert.equal('ready' in r ? r.ready?.[1] : undefined, 'late', `${platform}: ${JSON.stringify(r)}`);
  }
});

test('a start whose process cannot be spawned says why at once, without waiting out the quiet limit', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-start-fail-'));
  // A folder that isn't there makes the spawn emit 'error' (ENOENT) and no 'exit', as EAGAIN would.
  const r = await launch([], join(dir, 'gone'), undefined, join(dir, 'out.log'), /^-- run folder/m, 60_000, true);
  assert.ok('said' in r, JSON.stringify(r));
  assert.equal(r.code, null);
  assert.match(r.said, /^lr-run-flow could not start: .*ENOENT/);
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

test("`from` is passed to lr-run-flow as --from: a new workspace starts at the other task's branch, and a missing branch is refused", { timeout: 60_000 }, async () => {
  const p = project();
  const gitIn = (...a: string[]) => execFileSync('git', a, { cwd: p.folder, encoding: 'utf8' }).trim();
  const lost = await startRun(p.runs, p.flows, { flow: 'quick', folder: p.folder, task: 'do it', workspace: 'b', from: 'a' }, p.data);
  assert.equal(lost.ok, false);
  assert.match((lost as { error: string }).error, /--workspace: task a has no branch lr\/task-a to build on/);
  gitIn('branch', 'lr/task-a');
  const r = await startRun(p.runs, p.flows, { flow: 'quick', folder: p.folder, task: 'do it', workspace: 'b', from: 'a' }, p.data);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(gitIn('rev-parse', '--abbrev-ref', 'lr/task-b@{upstream}'), 'lr/task-a');
  for (let i = 0; i < 200 && runStatus(p.runs, r.name) !== 'done'; i++) await new Promise((done) => setTimeout(done, 100)); // the run ends before its folders go
  rmSync(p.base, { recursive: true, force: true });
});

test('a refusal is shown as the first line that says why, past lr-run-flow\'s own progress lines', () => {
  assert.equal(refusalLine("-- checking Docker\nCLAUDE_CODE_OAUTH_TOKEN is not set: a container cannot use this machine's login. more\nsecond"), "CLAUDE_CODE_OAUTH_TOKEN is not set: a container cannot use this machine's login. more");
  assert.equal(refusalLine('the folder has uncommitted changes'), 'the folder has uncommitted changes');
  assert.equal(refusalLine('the folder has uncommitted changes\r\nsecond\r\n'), 'the folder has uncommitted changes');
  // only progress lines: the reason is the last line, which lr-run-flow writes as it refuses, even one that starts with `-- `
  assert.equal(refusalLine('-- checking Docker\n-- the reason\n'), '-- the reason');
  assert.equal(refusalLine(''), 'lr-run-flow gave no reason');
  assert.equal(refusalLine(' \r\n\n'), 'lr-run-flow gave no reason');
});

test("a spawn that throws closes the start's log", { skip: !existsSync('/dev/fd') && 'needs /dev/fd' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-start-'));
  const open = () => readdirSync('/dev/fd').length;
  const before = open();
  // a NUL in an argument makes spawn() throw instead of emitting 'error'
  await assert.rejects(launch(['bad\0arg'], dir, undefined, join(dir, 'x.log'), /never/, 1000));
  assert.equal(open(), before);
  rmSync(dir, { recursive: true, force: true });
});

test('a start passes the runs folder it is given as LAMPROOM_RUNS_DIR, over the server’s own; without one the server’s goes through', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-start-runs-'));
  const script = join(dir, 'fake.mjs');
  writeFileSync(script, 'console.log(`-- run folder ${process.env.LAMPROOM_RUNS_DIR ?? "none"}`);\n');
  const was = process.env.LAMPROOM_RUNS_DIR;
  process.env.LAMPROOM_RUNS_DIR = '/from/the/server';
  try {
    const given = await launch([], dir, undefined, join(dir, 'a.log'), /^-- run folder (.+)$/m, 20_000, true, script, '/given/by/the/page');
    assert.equal('ready' in given && given.ready?.[1], '/given/by/the/page');
    const inherited = await launch([], dir, undefined, join(dir, 'b.log'), /^-- run folder (.+)$/m, 20_000, true, script);
    assert.equal('ready' in inherited && inherited.ready?.[1], '/from/the/server');
  } finally {
    if (was === undefined) delete process.env.LAMPROOM_RUNS_DIR;
    else process.env.LAMPROOM_RUNS_DIR = was;
  }
});
