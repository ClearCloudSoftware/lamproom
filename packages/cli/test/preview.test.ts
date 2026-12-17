import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeWorkspace } from '@lamproom/adapters';
import { processStart } from '../src/flow-exec.ts';
import { setProjectSecret } from '../src/secrets.ts';
import { previewLog, previewOf, startPreview, stopPreview } from '../src/preview.ts';
import type { PreviewState } from '../src/preview.ts';

const noDocker = spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0 && 'docker is not running';
const sh = process.platform === 'win32' ? { skip: 'the stand-in app runs under sh' } : {};

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

/** The stand-in app: answers `hello <A_B>` on 127.0.0.1:$PORT only, after `$WAIT` seconds; writes its pid to `pid`. */
const SERVER = `
const http = require('node:http');
require('node:fs').writeFileSync('pid', String(process.pid));
setTimeout(() => http.createServer((q, r) => r.end('hello ' + process.env.A_B)).listen(process.env.PORT, '127.0.0.1'), Number(process.env.WAIT || 0) * 1000);
`;
const SECRET = 'x"$y\nz \' `id` ;&|';

/** A repo with the stand-in app committed and `app:` set to `command`, a data folder whose project has `trust`, and task `t1`'s workspace. */
async function setup(command: string | undefined, trust: 'normal' | 'trusted' = 'normal') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-preview-')));
  const root = join(base, 'repo');
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'server.js'), SERVER);
  writeFileSync(join(root, '.gitignore'), 'pid\n');
  if (command) writeFileSync(join(root, '.lamproom.yaml'), `app:\n  command: ${JSON.stringify(command)}\n`);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'start');
  const data = join(base, 'data');
  mkdirSync(data);
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'repo', slug: 'repo', repoPath: root, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: { trust } }]));
  const runs = join(base, 'runs');
  await worktreeWorkspace(root).create({ id: 't1' });
  const ws = join(root, '.lamproom', 'worktrees', 'task-t1');
  return { base, root, data, runs, ws };
}

async function until<T>(get: () => T | undefined, what: string, ms = 90_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    const v = get();
    if (v) return v;
  }
  return assert.fail(`gave up waiting for ${what}`);
}

const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' });
/** What the log names: the box and the proxy (`lr-proxy-<id>.internal`). */
const named = (log: string) => ({ box: /^-- preview box (\S+)$/m.exec(log)?.[1], proxy: /^-- sandbox: proxy lr-proxy-(\w+)\.internal/m.exec(log)?.[1] });
const containerExists = (name: string) => docker('ps', '-a', '-q', '--filter', `name=^${name}$`).stdout.trim() !== '';
const networkExists = (name: string) => docker('network', 'ls', '-q', '--filter', `name=^${name}$`).stdout.trim() !== '';

/** Kills what a failed test left: the preview's process, its box, proxy and network. */
function cleanup(s: { base: string; data: string }) {
  const st = previewOf(s.data, 'p1', 't1');
  if (st && st.state !== 'failed') spawnSync('kill', ['-9', String(st.pid)]);
  let log = '';
  try {
    log = readFileSync(join(s.data, 'previews', 'p1', 't1.log'), 'utf8');
  } catch {
    // never started
  }
  const { box, proxy } = named(log);
  if (box) docker('rm', '-f', box);
  if (proxy) {
    docker('rm', '-f', `lr-proxy-${proxy}.internal`);
    docker('network', 'rm', `lr-net-${proxy}`);
  }
  rmSync(s.base, { recursive: true, force: true });
}

/** The status `url` answers a GET sent with Host `host` (fetch will not send another Host). */
const statusFor = (url: string, host: string) =>
  new Promise<number>((resolve, reject) => http.get(url, { headers: { host } }, (res) => (res.resume(), resolve(res.statusCode!))).on('error', reject));

const ready = (data: string) => until(() => {
  const st = previewOf(data, 'p1', 't1');
  if (st?.state === 'failed') assert.fail(`the preview failed: ${st.error}\n${previewLog(data, 'p1', 't1')}`);
  return st?.state === 'ready' ? st : undefined;
}, 'the preview to be ready');

test('a preview in a box: ready once the app answers, its page through the relay, a secret reaches the app unchanged and is never on a command line', { skip: noDocker || sh.skip, timeout: 180_000 }, async (t) => {
  const s = await setup('node server.js');
  t.after(() => cleanup(s));
  setProjectSecret(s.data, 'p1', 'A_B', SECRET);
  const r = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.state.state, 'starting');
  assert.ok(r.state.pid > 0);
  const st = await ready(s.data);
  assert.match(st.url!, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(st.image, 'lamproom:cli');
  const res = await fetch(st.url!);
  assert.equal(await res.text(), `hello ${SECRET}`);
  // the value is in no process's command line, nor in what Lamproom wrote
  const ps = execFileSync('ps', ['-ax', '-o', 'command'], { encoding: 'utf8' });
  assert.ok(!ps.includes('x"$y') && !ps.includes('`id`'), 'the secret is in the process list');
  const log = previewLog(s.data, 'p1', 't1');
  assert.ok(!log.includes('x"$y'), log);
  assert.ok(!readFileSync(join(s.data, 'previews', 'p1', 't1.json'), 'utf8').includes('x"$y'));
  const { box, proxy } = named(log);
  assert.ok(box && proxy, log);
  assert.match(docker('inspect', '--format', '{{index .Config.Labels "lamproom"}}', box).stdout.trim(), /^preview$/);
  // one preview per workspace: a second start shows the first's address
  const again = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(!again.ok && again.error.includes(st.url!), JSON.stringify(again));
  const stopped = await stopPreview(s.data, 'p1', 't1');
  assert.deepEqual(stopped, { stopped: true });
  assert.equal(previewOf(s.data, 'p1', 't1'), undefined);
  assert.ok(!existsSync(join(s.data, 'previews', 'p1', 't1.json')));
  assert.ok(!containerExists(box!), 'the box is still there');
  assert.ok(!networkExists(`lr-net-${proxy}`), 'the proxy network is still there');
  await assert.rejects(fetch(st.url!), 'the relay still answers');
});

for (const when of ['at once', 'once the box is up'] as const)
  test(`a stop while the preview is starting (${when}) leaves no box, proxy or network`, { skip: noDocker || sh.skip, timeout: 180_000 }, async (t) => {
    const s = await setup('WAIT=30 node server.js');
    t.after(() => cleanup(s));
    const r = await startPreview(s.data, s.runs, s.root, 't1');
    assert.ok(r.ok, JSON.stringify(r));
    if (when === 'once the box is up') await until(() => named(previewLog(s.data, 'p1', 't1')).box, 'the box');
    const stopped = await stopPreview(s.data, 'p1', 't1');
    assert.equal(stopped.stopped, true);
    assert.equal(previewOf(s.data, 'p1', 't1'), undefined);
    const { box, proxy } = named(previewLog(s.data, 'p1', 't1'));
    if (box) assert.ok(!containerExists(box), 'the box is still there');
    if (proxy) {
      assert.ok(!containerExists(`lr-proxy-${proxy}.internal`), 'the proxy is still there');
      assert.ok(!networkExists(`lr-net-${proxy}`), 'the proxy network is still there');
    }
  });

test("a preview process killed outright leaves nothing behind: the next read of its state removes its box, proxy and network", { skip: noDocker || sh.skip, timeout: 180_000 }, async (t) => {
  const s = await setup('node server.js');
  t.after(() => cleanup(s));
  const r = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(r.ok, JSON.stringify(r));
  await ready(s.data);
  const { box, proxy } = named(previewLog(s.data, 'p1', 't1'));
  assert.ok(box && proxy);
  const labelled = () => docker('ps', '-a', '-q', '--filter', 'label=lamproom.preview=p1/t1').stdout.trim();
  assert.ok(labelled(), 'the box carries no label naming its workspace');
  process.kill(r.state.pid, 'SIGKILL');
  await until(() => previewOf(s.data, 'p1', 't1') === undefined || undefined, 'the dead preview to read as stopped', 10_000);
  assert.ok(!existsSync(join(s.data, 'previews', 'p1', 't1.json')));
  await until(() => !labelled() || undefined, 'the box to go', 15_000);
  assert.ok(!containerExists(`lr-proxy-${proxy}.internal`), 'the proxy is still there');
  await until(() => !networkExists(`lr-net-${proxy}`) || undefined, 'the proxy network to go', 15_000);
});

test('a Trusted preview runs on this machine: ready on 127.0.0.1, the secret in its env, Stop ends it and counts the files it left', { ...sh, timeout: 60_000 }, async (t) => {
  const s = await setup('echo made > made.txt; node server.js', 'trusted');
  t.after(() => cleanup(s));
  setProjectSecret(s.data, 'p1', 'A_B', SECRET);
  const r = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(r.ok, JSON.stringify(r));
  const st = await ready(s.data);
  assert.match(st.url!, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(st.image, undefined);
  assert.equal(await (await fetch(st.url!)).text(), `hello ${SECRET}`);
  // the link is a relay that refuses another name for 127.0.0.1 (DNS rebinding), not the app's own port
  assert.equal(await statusFor(st.url!, 'evil.example'), 403);
  const ps = execFileSync('ps', ['-ax', '-o', 'command'], { encoding: 'utf8' });
  assert.ok(!ps.includes('x"$y'), 'the secret is in the process list');
  // the log can hold what the app prints: owner-only, in an owner-only folder
  assert.equal(statSync(join(s.data, 'previews', 'p1', 't1.log')).mode & 0o777, 0o600);
  assert.equal(statSync(join(s.data, 'previews', 'p1')).mode & 0o777, 0o700);
  const app = Number(readFileSync(join(s.ws, 'pid'), 'utf8'));
  assert.deepEqual(await stopPreview(s.data, 'p1', 't1'), { stopped: true, leftFiles: 1 });
  assert.equal(spawnSync('kill', ['-0', String(app)]).status === 0, false, 'the app is still running');
  assert.equal(previewOf(s.data, 'p1', 't1'), undefined);
});

test('an app that exits leaves the preview failed, with why; the failed file is kept until the next start', { ...sh, timeout: 60_000 }, async (t) => {
  const s = await setup('echo boom; exit 3', 'trusted');
  t.after(() => cleanup(s));
  const r = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(r.ok, JSON.stringify(r));
  const st = await until(() => { const x = previewOf(s.data, 'p1', 't1'); return x?.state === 'failed' ? x : undefined; }, 'the preview to fail');
  assert.equal(st.error, 'the app exited (3)');
  assert.match(previewLog(s.data, 'p1', 't1'), /boom/);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(previewOf(s.data, 'p1', 't1')?.state, 'failed', 'a failed preview reads as failed after its process ended');
  // the next start replaces it
  writeFileSync(join(s.ws, '.lamproom.yaml'), `app:\n  command: "node server.js"\n`);
  const again = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(again.ok, JSON.stringify(again));
  await ready(s.data);
  assert.ok(!previewLog(s.data, 'p1', 't1').includes('boom'), 'the old log is gone');
  assert.equal((await stopPreview(s.data, 'p1', 't1')).stopped, true);
});

test('refusals: no workspace, no app command, a run holding the workspace', async (t) => {
  const s = await setup(undefined);
  t.after(() => cleanup(s));
  const none = await startPreview(s.data, s.runs, s.root, 'nope');
  assert.ok(!none.ok && /no workspace/.test(none.error), JSON.stringify(none));
  const noApp = await startPreview(s.data, s.runs, s.root, 't1');
  assert.deepEqual(noApp, { ok: false, error: 'Set the app command in Settings → General' });
  // the workspace's own .lamproom.yaml is enough
  writeFileSync(join(s.ws, '.lamproom.yaml'), 'app:\n  command: "node server.js"\n');
  mkdirSync(join(s.ws, '.lamproom'), { recursive: true });
  writeFileSync(join(s.ws, '.lamproom', 'lock'), JSON.stringify({ pid: process.pid }));
  const held = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(!held.ok && /a run is working/.test(held.error), JSON.stringify(held));
  assert.equal(previewOf(s.data, 'p1', 't1'), undefined);
});

test('a preview whose process is gone reads as stopped, and its file is deleted', async (t) => {
  const s = await setup(undefined);
  t.after(() => cleanup(s));
  const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  const file = join(s.data, 'previews', 'p1', 't1.json');
  mkdirSync(join(s.data, 'previews', 'p1'), { recursive: true });
  writeFileSync(file, JSON.stringify({ pid: Number(gone.stdout.trim()), state: 'ready', url: 'http://127.0.0.1:1', startedAt: new Date().toISOString() } satisfies PreviewState));
  assert.equal(previewOf(s.data, 'p1', 't1'), undefined);
  assert.ok(!existsSync(file));
  assert.deepEqual(await stopPreview(s.data, 'p1', 't1'), { stopped: false });
});

test('a pid the system has given another process (a reboot) is not the preview: it reads as stopped, and Stop never signals it', async (t) => {
  const s = await setup(undefined);
  t.after(() => cleanup(s));
  const file = join(s.data, 'previews', 'p1', 't1.json');
  mkdirSync(join(s.data, 'previews', 'p1'), { recursive: true });
  const at = (pidStart: string | undefined) => writeFileSync(file, JSON.stringify({ pid: process.pid, state: 'ready', url: 'http://127.0.0.1:1', startedAt: new Date().toISOString(), ...(pidStart && { pidStart }) } satisfies PreviewState));
  // this process, as it started: the preview's
  at(processStart(process.pid));
  assert.equal(previewOf(s.data, 'p1', 't1')?.state, 'ready');
  // the same pid, started at another time: a stranger
  at('Mon Jan  1 00:00:00 2001');
  let signalled = false;
  const caught = () => (signalled = true);
  process.on('SIGTERM', caught);
  t.after(() => process.off('SIGTERM', caught));
  assert.deepEqual(await stopPreview(s.data, 'p1', 't1'), { stopped: false });
  assert.ok(!existsSync(file));
  at('Mon Jan  1 00:00:00 2001');
  assert.equal(previewOf(s.data, 'p1', 't1'), undefined);
  assert.ok(!existsSync(file));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(signalled, false, 'Stop signalled a process that is not the preview');
});

test('an app that exits leaves nothing of its group running, even what ignores SIGTERM', { ...sh, timeout: 60_000 }, async (t) => {
  const s = await setup("(trap '' TERM; exec sleep 60) >/dev/null 2>&1 & echo $! > bg; exit 3", 'trusted');
  t.after(() => cleanup(s));
  const r = await startPreview(s.data, s.runs, s.root, 't1');
  assert.ok(r.ok, JSON.stringify(r));
  await until(() => previewOf(s.data, 'p1', 't1')?.state === 'failed' || undefined, 'the preview to fail');
  const bg = Number(readFileSync(join(s.ws, 'bg'), 'utf8'));
  t.after(() => spawnSync('kill', ['-9', String(bg)]));
  await until(() => spawnSync('kill', ['-0', String(r.state.pid)]).status !== 0 || undefined, 'the preview process to end', 10_000);
  assert.notEqual(spawnSync('kill', ['-0', String(bg)]).status, 0, 'the app left a process running');
});

test('a start time `ps` cannot read (it timed out, or no fork) keeps a live preview: unknown is not a stranger', { ...sh }, async (t) => {
  const s = await setup(undefined);
  t.after(() => cleanup(s));
  const file = join(s.data, 'previews', 'p1', 't1.json');
  mkdirSync(join(s.data, 'previews', 'p1'), { recursive: true });
  const app = spawn('sleep', ['60']); // not this process: cleanup kills a live preview's pid
  t.after(() => app.kill());
  await until(() => processStart(app.pid!), 'the stand-in to start');
  writeFileSync(file, JSON.stringify({ pid: app.pid!, state: 'ready', url: 'http://127.0.0.1:1', startedAt: '', pidStart: processStart(app.pid!)! } satisfies PreviewState));
  // a `ps` that fails, first on PATH
  const bin = join(s.base, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 1\n');
  chmodSync(join(bin, 'ps'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => (process.env.PATH = path));
  assert.equal(processStart(app.pid!), undefined);
  assert.equal(previewOf(s.data, 'p1', 't1')?.state, 'ready');
  assert.ok(existsSync(file));
});

test('a preview that outlives the 10 s wait is said to be running, not stopped nor gone', { ...sh, timeout: 30_000 }, async (t) => {
  const s = await setup(undefined);
  t.after(() => cleanup(s));
  const stubborn = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"]);
  t.after(() => stubborn.kill('SIGKILL'));
  await new Promise((r) => setTimeout(r, 300)); // its SIGTERM handler is set
  mkdirSync(join(s.data, 'previews', 'p1'), { recursive: true });
  writeFileSync(join(s.data, 'previews', 'p1', 't1.json'), JSON.stringify({ pid: stubborn.pid!, state: 'ready', url: 'http://127.0.0.1:1', startedAt: '' } satisfies PreviewState));
  assert.deepEqual(await stopPreview(s.data, 'p1', 't1'), { stopped: false, running: true });
  assert.equal(previewOf(s.data, 'p1', 't1')?.state, 'ready');
});
