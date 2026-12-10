import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP_CHECK = join(import.meta.dirname, '../src/app-check.ts');
const OUTPUT_TAIL = 20_000; // flow-exec.ts's; app-check cannot import it
const sh = process.platform === 'win32' ? { skip: 'the check runs the app with sh, which Windows has only with Git' } : {};

/** The test app: a node server on $PORT that writes its pid and port to files in its folder, and answers by path. */
const SERVER = `
const http = require('node:http');
const fs = require('node:fs');
const s = http.createServer((q, r) => {
  console.log('GET ' + q.url);
  const html = (code, body, h = {}) => { r.writeHead(code, { 'content-type': 'text/html', ...h }); r.end(body); };
  if (q.url === '/boom') return html(500, '<title>broken</title>');
  if (q.url === '/hang') return;
  if (q.url === '/out') return html(302, '', { location: 'http://example.invalid/' });
  if (q.url === '/in') return html(302, '', { location: '/about' });
  if (q.url === '/loop') return html(302, '', { location: '/loop' });
  if (q.url === '/about') return html(200, '<TITLE lang="en">About us</TITLE>');
  if (q.url === '/weird') return html(200, '<title>a|b\\nc\\u0007d<script>' + 'x'.repeat(500) + '</title>');
  html(200, '<title>ok</title>');
});
s.listen(process.env.PORT, () => {
  fs.writeFileSync('pid', String(process.pid));
  fs.writeFileSync('port', process.env.PORT);
  console.log('listening on ' + process.env.PORT);
});
`;

function folder() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-app-check-')));
  writeFileSync(join(dir, 'server.js'), SERVER);
  return dir;
}

interface Result { code: number | null; out: string; err: string }
/** Runs app-check as a plain `node` child from `cwd`, as a sandbox box does. `times` are the test-only shorter waits. */
function appCheck(cwd: string, app: object, times: { waitMs?: number; pathMs?: number; pollMs?: number } = {}) {
  const child = spawn(process.execPath, [APP_CHECK, JSON.stringify(app)], {
    cwd,
    env: { ...process.env, LAMPROOM_APP_CHECK_TEST_TIMES: JSON.stringify({ waitMs: 20_000, pathMs: 5000, pollMs: 50, ...times }) },
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const done = new Promise<Result>((resolve) => child.on('close', (code) => resolve({ code, out, err })));
  return { child, done };
}

const canListen = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
const answers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const c = connect(port, '127.0.0.1');
    c.once('connect', () => (c.destroy(), resolve(true)));
    c.once('error', () => resolve(false));
  });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** Resolves once `ok()` holds; fails after 10 s. */
async function until(ok: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`gave up waiting for ${what}`);
}
const rows = (out: string) => out.split('\n').filter((l) => l.startsWith('| /'));

test('the check starts the app, fetches its pages, reports a table and the output, and frees the port', sh, async () => {
  const dir = folder();
  try {
    const { code, out, err } = await appCheck(dir, { command: 'node server.js', paths: ['/', '/in', '/about'] }).done;
    assert.equal(code, 0, out + err);
    const table = rows(out);
    assert.match(table[0], /^\| \/ \| 200 \| \d+ \| ok \|$/);
    assert.match(table[1], /^\| \/in \| 200 \| \d+ \| About us \|$/); // a redirect inside the app is followed
    assert.match(table[2], /^\| \/about \| 200 \| \d+ \| About us \|$/);
    assert.match(out, /listening on \d+/);
    assert.ok(out.length <= OUTPUT_TAIL);
    const port = Number(readFileSync(join(dir, 'port'), 'utf8'));
    assert.equal(await canListen(port), true);
    assert.equal(alive(Number(readFileSync(join(dir, 'pid'), 'utf8'))), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a path that answers 500 fails the check and is named', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['/', '/boom'] }).done;
    assert.equal(code, 1);
    assert.match(out, /^\| \/boom \| 500 \| \d+ \| broken \|$/m);
    assert.match(out, /failed: \/boom answered 500/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a command that exits at once fails with "stopped before it answered" and its output', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'echo starting up; echo no such module >&2; exit 3' }).done;
    assert.equal(code, 1);
    assert.match(out, /stopped before it answered \(exit code 3\)/);
    assert.match(out, /starting up/);
    assert.match(out, /no such module/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an app that never answers fails after the wait, and is stopped', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'echo $$ > pid; exec sleep 60' }, { waitMs: 400 }).done;
    assert.equal(code, 1);
    assert.match(out, /did not answer on port \d+ within/);
    await until(() => !alive(Number(readFileSync(join(dir, 'pid'), 'utf8'))), 'the app to stop');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page that never answers fails on its own timeout', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['/', '/hang'] }, { pathMs: 300 }).done;
    assert.equal(code, 1);
    assert.match(out, /^\| \/hang \| error \| \d+ \| .*timed out/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a redirect out of the app is reported, not followed; a loop inside it fails', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['/out'] }).done;
    assert.equal(code, 0, out);
    assert.match(out, /^\| \/out \| 302 \| \d+ \| redirects to example\.invalid, not followed \|$/m);
    assert.doesNotMatch(out, /ENOTFOUND|fetch failed|error/); // the check never asked example.invalid
    const loop = await appCheck(dir, { command: 'node server.js', paths: ['/loop'] }).done;
    assert.equal(loop.code, 1);
    assert.match(loop.out, /\| \/loop \| error \| \d+ \| more than 5 redirects \|/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a title is data: control characters go, | and newlines are escaped, and it is cut to 200 characters', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['/weird'] }).done;
    assert.equal(code, 0, out);
    const [row] = rows(out);
    assert.match(row, /^\| \/weird \| 200 \| \d+ \| a\\\|b c\?d<script>x+ \|$/);
    const title = row.split(' | ')[3].slice(0, -2); // without the closing " |"
    assert.equal(title.length, 200 + 1); // 200 characters, and the backslash before the |
    assert.doesNotMatch(out, /\u0007/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a path that would leave the app is refused before anything is fetched', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['//example.invalid/x', '/\\example.invalid'] }).done;
    assert.equal(code, 1);
    assert.match(out, /\| error \| \d+ \| outside the app, not fetched \|/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SIGTERM to the check ends the app, whatever the command left running, and frees the port', sh, async () => {
  const dir = folder();
  try {
    // `; true` keeps sh around as the parent of node, so the app is a grandchild of the check
    const { child, done } = appCheck(dir, { command: 'node server.js; true', paths: ['/hang'] }, { pathMs: 20_000 });
    await until(() => existsSync(join(dir, 'port')), 'the app to start');
    const port = Number(readFileSync(join(dir, 'port'), 'utf8'));
    const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
    await until(async () => (await answers(port)) && alive(pid), 'the app to answer');
    child.kill('SIGTERM');
    const { code } = await done;
    assert.notEqual(code, 0);
    await until(() => !alive(pid), 'the app process to be gone');
    assert.equal(await canListen(port), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a bad argument is a plain message and exit code 2', async () => {
  const dir = folder();
  try {
    for (const bad of [{ paths: ['/'] }, { command: '' }, { command: 'x', paths: 'no' }]) {
      const r = await appCheck(dir, bad).done;
      assert.equal(r.code, 2);
      assert.match(r.err, /app-check: /);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
