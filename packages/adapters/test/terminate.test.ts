import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type ChildProcess, spawn, type spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { killTree, terminate } from '../src/exec/terminate.ts';

/** A `spawnSync` that runs nothing and records each command line. */
function fakeRun() {
  const calls: string[] = [];
  const run = ((cmd: string, args: string[]) => {
    calls.push([cmd, ...args].join(' '));
    return { status: 0 };
  }) as unknown as typeof spawnSync;
  return { calls, run };
}

test('on Windows a hard stop force-kills the whole tree with taskkill', (t) => {
  t.mock.method(process, 'kill', () => true); // pid 42 is alive
  const { calls, run } = fakeRun();
  assert.equal(killTree(42, 'SIGKILL', true, 'win32', run), true);
  assert.deepEqual(calls, ['taskkill /pid 42 /T /F']);
});

test('on Windows a soft stop asks the tree to close, without /F', (t) => {
  t.mock.method(process, 'kill', () => true);
  const { calls, run } = fakeRun();
  assert.equal(killTree(42, 'SIGTERM', true, 'win32', run), true);
  assert.deepEqual(calls, ['taskkill /pid 42 /T']);
});

test('on Windows a process that has gone is not signalled, and reads as gone', (t) => {
  t.mock.method(process, 'kill', () => {
    throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
  });
  const { calls, run } = fakeRun();
  assert.equal(killTree(42, 'SIGKILL', true, 'win32', run), false);
  assert.deepEqual(calls, []);
});

test('on macOS a group stop signals the process group, as before', (t) => {
  const kill = t.mock.method(process, 'kill', () => true);
  const { calls, run } = fakeRun();
  assert.equal(killTree(42, 'SIGTERM', true, 'darwin', run), true);
  assert.deepEqual(kill.mock.calls.map((c) => c.arguments), [[-42, 'SIGTERM']]);
  assert.deepEqual(calls, []);
});

test('on Windows terminate asks the tree to close, then force-kills it after the grace', async (t) => {
  t.mock.method(process, 'kill', () => true);
  const { calls, run } = fakeRun();
  const child = Object.assign(new EventEmitter(), { pid: 42, exitCode: null, signalCode: null }) as unknown as ChildProcess;
  terminate(child, 20, false, 'win32', run);
  assert.deepEqual(calls, ['taskkill /pid 42 /T']);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(calls, ['taskkill /pid 42 /T', 'taskkill /pid 42 /T /F']);
});

test('on Windows a group stop is still taskkill /T', async (t) => {
  t.mock.method(process, 'kill', () => true);
  const { calls, run } = fakeRun();
  const child = Object.assign(new EventEmitter(), { pid: 42, exitCode: null, signalCode: null }) as unknown as ChildProcess;
  terminate(child, 20, true, 'win32', run);
  assert.deepEqual(calls, ['taskkill /pid 42 /T']);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(calls, ['taskkill /pid 42 /T', 'taskkill /pid 42 /T /F']);
});

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/**
 * A node process that calls `endChildrenOnSignals()`, tracks a detached shell whose `sleep 30` is in its group, and
 * prints the shell's pid (its group's id) and that sleep's. With `next`, a SIGTERM handler of its own stands in for
 * Next's: it prints `handled` and would exit only after 5 s, and the process is killed (SIGKILL) as soon as it has
 * printed, as `next dev` kills its server shortly after the signal. A killed process runs no exit hook, so then only
 * the signal hook can have ended the sleep.
 */
async function signalled(sig: NodeJS.Signals, next: boolean) {
  const script = `
    import { endChildrenOnSignals, endWithProcess } from ${JSON.stringify(new URL('../src/exec/terminate.ts', import.meta.url).href)};
    import { spawn } from 'node:child_process';
    endChildrenOnSignals();
    ${next ? "process.on('SIGTERM', () => { process.stdout.write('handled\\n'); setTimeout(() => process.exit(143), 5000); });" : ''}
    const child = spawn('sh', ['-c', 'sleep 30 & echo $!; sleep 30'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    endWithProcess(child);
    child.stdout.once('data', (d) => process.stdout.write(child.pid + ' ' + d));
    setInterval(() => {}, 1000);
  `;
  const proc = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((r) => proc.once('close', (code, signal) => r({ code, signal })));
  let out = '';
  proc.stdout.on('data', (d) => (out += d));
  /** What `re` matches in the output, once it does; fails saying `what` after 10 s. */
  const printed = async (re: RegExp, what: string) => {
    for (const end = Date.now() + 10_000; !re.test(out); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) assert.fail(what);
    return re.exec(out)!;
  };
  let group = 0;
  try {
    const [, shell, sleep] = await printed(/^(\d+) (\d+)\n/, 'the script never printed its pids');
    group = Number(shell);
    const sleeper = Number(sleep);
    assert.ok(alive(sleeper));
    proc.kill(sig);
    if (next) {
      await printed(/^handled$/m, 'the handler never ran');
      proc.kill('SIGKILL');
    }
    const result = await closed;
    for (const end = Date.now() + 2000; alive(sleeper) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
    return { ...result, gone: !alive(sleeper) };
  } finally {
    if (group > 0) {
      try {
        process.kill(-group, 'SIGKILL'); // the shell, its sleeps: the whole group, should a check have failed
      } catch {
        // gone already
      }
    }
    proc.kill('SIGKILL');
  }
}

const posix = { skip: process.platform === 'win32' && 'needs sleep and signals' };

test('SIGTERM to a process whose only listener is the hook ends its children, then the process, by the signal', posix, async () => {
  const r = await signalled('SIGTERM', false);
  assert.equal(r.signal, 'SIGTERM');
  assert.equal(r.gone, true);
});

test('SIGHUP, when the terminal running the server closes, ends its children, then the process, by the signal', posix, async () => {
  const r = await signalled('SIGHUP', false);
  assert.equal(r.signal, 'SIGHUP');
  assert.equal(r.gone, true);
});

test('SIGTERM to a process with a slow handler of its own ends its children though it is killed before it exits, and the handler still runs', posix, async () => {
  const r = await signalled('SIGTERM', true); // `signalled` waits for the handler's line before the SIGKILL
  assert.equal(r.signal, 'SIGKILL'); // killed, as next dev kills its server: no exit hook ran
  assert.equal(r.gone, true);
});
