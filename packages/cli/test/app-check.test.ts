import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OUTPUT_TAIL } from '../src/flow-exec.ts';

const APP_CHECK = join(import.meta.dirname, '../src/app-check.ts');
const sh = process.platform === 'win32' ? { skip: 'the check runs the app with sh, which Windows has only with Git' } : {};

/** The test app: a node server on $PORT that writes its pid and port to files in its folder, and answers by path. */
const SERVER = `
const http = require('node:http');
const fs = require('node:fs');
if (process.env.IGNORE_TERM) process.on('SIGTERM', () => {});
if (process.env.BIG) for (let i = 0; i < 200; i++) console.log('line ' + i + ' ' + 'x'.repeat(400));
const s = http.createServer((q, r) => {
  console.log('GET ' + q.url);
  const html = (code, body, h = {}) => { r.writeHead(code, { 'content-type': 'text/html', ...h }); r.end(body); };
  if (q.url === '/boom') return html(500, '<title>broken</title>');
  if (q.url === '/hang') return;
  if (q.url === '/crash') process.exit(1);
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

/** Kills what a test's app or straggler left (their pids are in files), then removes the folder: a failed test leaves nothing running. */
function cleanup(dir: string) {
  for (const file of ['pid', 'straggler']) {
    try {
      process.kill(Number(readFileSync(join(dir, file), 'utf8')), 'SIGKILL');
    } catch {
      // no such file, or already gone
    }
  }
  rmSync(dir, { recursive: true, force: true });
}

function folder() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-app-check-')));
  writeFileSync(join(dir, 'server.js'), SERVER);
  return dir;
}

interface Result { code: number | null; out: string; err: string }
/** Runs app-check as a plain `node` child from `cwd`, as a sandbox box does. `times` are the test-only shorter waits; a string is passed as it is. */
function appCheck(cwd: string, app: object | string, times: { waitMs?: number; pathMs?: number; pollMs?: number } | string = {}, nodeArgs: string[] = []) {
  const child = spawn(process.execPath, [...nodeArgs, APP_CHECK, typeof app === 'string' ? app : JSON.stringify(app)], {
    cwd,
    env: { ...process.env, LAMPROOM_APP_CHECK_TEST_TIMES: typeof times === 'string' ? times : JSON.stringify({ waitMs: 20_000, pathMs: 5000, pollMs: 50, ...times }) },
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
    s.listen(port, () => s.close(() => resolve(true))); // no host: the app may hold [::]:port while 127.0.0.1:port looks free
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
/** Resolves once `ok()` holds; fails after `ms`. */
async function until(ok: () => boolean | Promise<boolean>, what: string, ms = 10_000) {
  for (let i = 0; i < ms / 50; i++) {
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
    cleanup(dir);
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
    cleanup(dir);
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
    cleanup(dir);
  }
});

test('a malformed LAMPROOM_APP_CHECK_TEST_TIMES is ignored: the check still runs, with its own waits', sh, async () => {
  const dir = folder();
  try {
    for (const times of ['{oops', '{"waitMs":"soon"}', '{"pollMs":-5}', 'null', '"fast"']) {
      const { code, out, err } = await appCheck(dir, { command: 'exit 3' }, times).done;
      assert.equal(code, 1, times);
      assert.match(out, /^App check on http:\/\/localhost:\d+: FAILED/, `${times}: ${err}`);
      assert.match(out, /stopped before it answered \(exit code 3\)/, times);
    }
  } finally {
    cleanup(dir);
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
    cleanup(dir);
  }
});

test('a page that never answers fails on its own timeout', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['/', '/hang'] }, { pathMs: 300 }).done;
    assert.equal(code, 1);
    assert.match(out, /^\| \/hang \| error \| \d+ \| .*timed out/m);
  } finally {
    cleanup(dir);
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
    cleanup(dir);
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
    cleanup(dir);
  }
});

test('a path that would leave the app is refused before anything is fetched', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['//example.invalid/x', '/\\example.invalid'] }).done;
    assert.equal(code, 1);
    const [first, second] = rows(out);
    assert.match(first, /^\| \/\/example\.invalid\/x \| error \| \d+ \| outside the app, not fetched \|$/);
    assert.match(second, /^\| \/\\example\.invalid \| error \| \d+ \| outside the app, not fetched \|$/);
    assert.equal(rows(out).length, 2);
  } finally {
    cleanup(dir);
  }
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  test(`${signal} to the check ends the app, whatever the command left running, and frees the port`, sh, async () => {
    const dir = folder();
    try {
      // `; true` keeps sh around as the parent of node, so the app is a grandchild of the check
      const { child, done } = appCheck(dir, { command: 'node server.js; true', paths: ['/hang'] }, { pathMs: 20_000 });
      await until(() => existsSync(join(dir, 'port')), 'the app to start');
      const port = Number(readFileSync(join(dir, 'port'), 'utf8'));
      const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
      await until(async () => (await answers(port)) && alive(pid), 'the app to answer');
      child.kill(signal);
      const { code } = await done;
      assert.notEqual(code, 0);
      await until(() => !alive(pid), 'the app process to be gone');
      assert.equal(await canListen(port), true);
    } finally {
      cleanup(dir);
    }
  });
}

/** An app whose shell and server both ignore SIGTERM, so the check's own grace runs out before either goes. */
const TERM_DEAF = "trap '' TERM; IGNORE_TERM=1 node server.js; true";

/** Starts the check on an app that hangs a page, and waits until the app answers. */
async function runningApp(dir: string, command: string, nodeArgs: string[] = []) {
  const run = appCheck(dir, { command, paths: ['/hang'] }, { pathMs: 20_000 }, nodeArgs);
  await until(() => existsSync(join(dir, 'port')), 'the app to start');
  const port = Number(readFileSync(join(dir, 'port'), 'utf8'));
  const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
  await until(async () => (await answers(port)) && alive(pid), 'the app to answer');
  return { ...run, port, pid };
}

test("an app that ignores SIGTERM is gone before the check exits, within the check's own grace", sh, async () => {
  const dir = folder();
  try {
    const { child, done, port, pid } = await runningApp(dir, TERM_DEAF);
    const started = Date.now();
    child.kill('SIGTERM');
    const { code } = await done;
    assert.equal(code, 1);
    // its grace (1 s, and 0.3 s to see the app go) stays under flow-exec's SIGKILL 2 s after its SIGTERM; the slack is for a loaded machine
    assert.ok(Date.now() - started < 2500, `the check took ${Date.now() - started} ms`);
    assert.equal(alive(pid), false);
    assert.equal(await canListen(port), true);
  } finally {
    cleanup(dir);
  }
});

test('SIGKILL to the check while it is still stopping the app: the watchdog ends the app within a few seconds', sh, async () => {
  const dir = folder();
  try {
    const { child, done, port, pid } = await runningApp(dir, TERM_DEAF);
    const started = Date.now();
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 300); // inside the check's 1 s grace, so it meets a live check
    const closed = new Promise<NodeJS.Signals | null>((resolve) => child.once('close', (_code, signal) => resolve(signal)));
    await done;
    assert.equal(await closed, 'SIGKILL');
    await until(() => !alive(pid), 'the watchdog to end the app', 4000 - (Date.now() - started)); // it looks once a second
    assert.equal(await canListen(port), true);
  } finally {
    cleanup(dir);
  }
});

test('a check that crashes ends the app group as it exits, not later by the watchdog', sh, async () => {
  const dir = folder();
  try {
    // An uncaught throw in the check once the app is up: its 'exit' handler is what is left to end the app.
    const crash = ['--import', "data:text/javascript,process.on('SIGUSR2',()=>{throw new Error('crash')})"];
    const { child, done, port, pid } = await runningApp(dir, 'IGNORE_TERM=1 node server.js; true', crash);
    child.kill('SIGUSR2');
    const { code, err } = await done;
    assert.equal(code, 1);
    assert.match(err, /Error: crash/);
    await until(() => !alive(pid), 'the app to be gone as the check exits', 300);
    assert.equal(await canListen(port), true);
  } finally {
    cleanup(dir);
  }
});

test('SIGKILL to the check straight away: the watchdog ends the app group within about 3 s', sh, async () => {
  const dir = folder();
  try {
    const { child, done, port, pid } = await runningApp(dir, 'IGNORE_TERM=1 node server.js; true');
    const started = Date.now();
    child.kill('SIGKILL');
    await done;
    await until(() => !alive(pid), 'the watchdog to end the app', 3000);
    assert.ok(Date.now() - started < 3500, String(Date.now() - started));
    assert.equal(await canListen(port), true);
  } finally {
    cleanup(dir);
  }
});

test('what the command leaves running in its group after it exits is killed', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'sleep 30 & echo $! > straggler; exit 0' }).done;
    assert.equal(code, 1);
    assert.match(out, /stopped before it answered \(exit code 0\)/);
    await until(() => !alive(Number(readFileSync(join(dir, 'straggler'), 'utf8'))), 'the straggler to be gone as the check ends, not later by the watchdog', 300);
  } finally {
    cleanup(dir);
  }
});

test('an app that dies on a page fails the check and leaves nothing running', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: 'node server.js', paths: ['/', '/crash'] }).done;
    assert.equal(code, 1);
    assert.match(out, /^\| \/crash \| error \|/m);
    assert.equal(await canListen(Number(readFileSync(join(dir, 'port'), 'utf8'))), true);
  } finally {
    cleanup(dir);
  }
});

test('a big output and twenty long paths still give a report under OUTPUT_TAIL, with the app output after a blank line', sh, async () => {
  const dir = folder();
  try {
    const paths = Array.from({ length: 20 }, (_, i) => `/${'p'.repeat(150)}${i}`);
    const { code, out } = await appCheck(dir, { command: 'BIG=1 node server.js', paths }).done;
    assert.equal(code, 0);
    assert.ok(out.length > 10_000 && out.length <= OUTPUT_TAIL, String(out.length)); // a real cut, not a small report
    assert.match(out, /The app's output \(last \d+ lines\):\n\n    /); // indented only after a blank line: a code block, not a paragraph
    assert.match(out, /line 199 /);
    assert.equal(rows(out).length, 20);
  } finally {
    cleanup(dir);
  }
});

test('carriage returns: CRLF ends a line, and a redraw shows only its last version; nothing becomes ?', sh, async () => {
  const dir = folder();
  try {
    const { code, out } = await appCheck(dir, { command: "printf 'one\\r\\nspin 1\\rspin 2\\rdone\\n'; node server.js" }).done;
    assert.equal(code, 0, out);
    assert.match(out, /^ {4}one$/m);
    assert.match(out, /^ {4}done$/m);
    assert.doesNotMatch(out, /spin|\?/);
  } finally {
    cleanup(dir);
  }
});

test("app-check's OUTPUT_TAIL is flow-exec's", () => {
  assert.equal(Number(/const OUTPUT_TAIL = ([\d_]+)/.exec(readFileSync(APP_CHECK, 'utf8'))?.[1].replaceAll('_', '')), OUTPUT_TAIL);
});

test('the argument may be base64url of the JSON, as a flow step passes it, or the JSON itself', sh, async () => {
  const dir = folder();
  try {
    // a backslash and quotes in the command: what Windows quoting would have changed in raw JSON
    const app = { command: 'node server.js --note "a\\b" # \'x\'', paths: ['/', '/about'] };
    const r = await appCheck(dir, Buffer.from(JSON.stringify(app)).toString('base64url')).done;
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /\| \/about \| 200 \| \d+ \| About us \|/);
    const raw = await appCheck(dir, JSON.stringify({ command: 'node server.js' })).done;
    assert.equal(raw.code, 0, raw.out + raw.err);
    // typed by hand with a space before it, and a tab and a newline in the command, which a script may have
    const spaced = await appCheck(dir, ` ${JSON.stringify({ command: 'true\n\tnode server.js' })}`).done;
    assert.equal(spaced.code, 0, spaced.out + spaced.err);
  } finally {
    cleanup(dir);
  }
});

test('a bad argument is a plain message and exit code 2', async () => {
  const dir = folder();
  try {
    const b64 = (s: string) => Buffer.from(s).toString('base64url');
    for (const bad of [{ paths: ['/'] }, { command: '' }, { command: 'x', paths: 'no' }, { command: 'a\0b' }, { command: 'a\x1bb' }, { command: 'a\rb' }, '', 'not base64url!', b64('not json'), b64('{"command":'), '{"command":']) {
      const r = await appCheck(dir, bad).done;
      assert.equal(r.code, 2, JSON.stringify(bad));
      assert.match(r.err, /app-check: /);
    }
  } finally {
    cleanup(dir);
  }
});
