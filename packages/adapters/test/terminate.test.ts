import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess, spawnSync } from 'node:child_process';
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
