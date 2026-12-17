import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PREVIEW_PORTS } from '../src/preview-box.ts';

const SCRIPT = join(import.meta.dirname, '../src/preview-box.ts');
const sh = process.platform === 'win32' ? { skip: 'the forwarder runs the app with sh' } : {};

/** The stand-in app: an http server on $HOST:$PORT (default 127.0.0.1) that writes its pid to a file and answers "hello". */
const SERVER = `
const http = require('node:http');
require('node:fs').writeFileSync('pid', String(process.pid));
http.createServer((q, r) => r.end('hello ' + q.url)).listen(process.env.PORT, process.env.HOST || '127.0.0.1');
`;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
const alive = (pid: number) => {
  if (!(pid > 0)) return false; // pid 0 would signal the runner's own group
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until(ok: () => boolean, what: string, ms = 10_000) {
  for (let i = 0; i < ms / 50; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`gave up waiting for ${what}`);
}

/** Runs the forwarder with the stand-in app (or `command`) in a temp folder; `cleanup` kills what a failed test left. */
async function run(command: string, env: Record<string, string> = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-preview-box-')));
  writeFileSync(join(dir, 'server.js'), SERVER);
  const appPort = await freePort();
  const listenPort = await freePort();
  const arg = Buffer.from(JSON.stringify({ command, appPort, listenPort })).toString('base64url');
  const child = spawn(process.execPath, [SCRIPT, arg], { cwd: dir, env: { ...process.env, ...env } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)));
  const pid = () => Number(readFileSync(join(dir, 'pid'), 'utf8'));
  const cleanup = () => {
    child.kill('SIGKILL');
    try {
      const app = pid();
      if (app > 0) process.kill(app, 'SIGKILL'); // an empty pid file reads as 0, which would hit the runner's group
    } catch {
      // no pid file, or already gone
    }
    rmSync(dir, { recursive: true, force: true });
  };
  return { child, done, dir, out: () => out, listenPort, appPort, pid, cleanup };
}

test('PREVIEW_PORTS are the box ports', () => {
  assert.deepEqual(PREVIEW_PORTS, { appPort: 3000, listenPort: 9100 });
});

test('the app answers through the forwarder, which listens on 0.0.0.0', sh, async () => {
  const p = await run('node server.js');
  try {
    await until(() => p.out().includes('-- preview-box listening on 0.0.0.0:'), 'the ready line');
    assert.match(p.out(), new RegExp(`-- preview-box listening on 0\\.0\\.0\\.0:${p.listenPort}\\n`));
    let body = '';
    for (let i = 0; i < 100 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${p.listenPort}/a`).then((r) => r.text(), () => '');
      if (!body) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(body, 'hello /a');
  } finally {
    p.cleanup();
  }
});

test('an app bound to ::1 only is reached', sh, async () => {
  const p = await run('node server.js', { HOST: '::1' });
  try {
    await until(() => p.out().includes('-- preview-box listening'), 'the ready line');
    let body = '';
    for (let i = 0; i < 100 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${p.listenPort}/v6`).then((r) => r.text(), () => '');
      if (!body) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(body, 'hello /v6');
  } finally {
    p.cleanup();
  }
});

test('SIGTERM stops the app and exits', sh, async () => {
  const p = await run('node server.js');
  try {
    await until(() => { try { return alive(p.pid()); } catch { return false; } }, 'the app');
    const pid = p.pid();
    p.child.kill('SIGTERM');
    await p.done;
    await until(() => !alive(pid), 'the app to be gone', 3000);
  } finally {
    p.cleanup();
  }
});

test('SIGTERM kills an app that ignores it, within the grace', sh, async () => {
  const p = await run(`node -e "process.on('SIGTERM',()=>{});require('node:fs').writeFileSync('pid',String(process.pid));setInterval(()=>{},1000)"`);
  try {
    await until(() => { try { return alive(p.pid()); } catch { return false; } }, 'the app');
    const pid = p.pid();
    const started = Date.now();
    p.child.kill('SIGTERM');
    await p.done;
    assert.ok(Date.now() - started < 3000);
    await until(() => !alive(pid), 'the app to be gone', 3000);
  } finally {
    p.cleanup();
  }
});

test('the app exiting ends the forwarder with its code, after the app\'s last output', sh, async () => {
  const p = await run(`node -e "process.stdout.write('x'.repeat(500000)+'\\nlast words\\n');process.stderr.write('and stderr\\n');process.exitCode=3"`);
  try {
    assert.equal(await p.done, 3);
    assert.match(p.out(), /last words\n[\s\S]*-- the app exited \(3\)\n$/);
    assert.match(p.out(), /and stderr\n[\s\S]*-- the app exited \(3\)\n$/);
  } finally {
    p.cleanup();
  }
});

test('the grace covers the whole group when sh dies at once on SIGTERM', sh, async () => {
  // sh stays the parent (`; true` stops it from exec'ing node) and sh's own SIGTERM default kills it; the app traps SIGTERM and finishes 300 ms later
  const app = `process.on('SIGTERM',()=>setTimeout(()=>{require('node:fs').writeFileSync('marker','done');process.exit(0)},300));require('node:fs').writeFileSync('pid',String(process.pid));setInterval(()=>{},1000)`;
  const p = await run(`node -e "${app}"; true`);
  try {
    await until(() => { try { return alive(p.pid()); } catch { return false; } }, 'the app');
    p.child.kill('SIGTERM');
    const started = Date.now();
    await p.done;
    assert.ok(Date.now() - started < 1500);
    assert.equal(readFileSync(join(p.dir, 'marker'), 'utf8'), 'done'); // the app was given time, not killed with sh
  } finally {
    p.cleanup();
  }
});

test('importing the module starts nothing', () => {
  assert.equal(typeof PREVIEW_PORTS.appPort, 'number'); // the import at the top ran without an argument and without exiting
});
