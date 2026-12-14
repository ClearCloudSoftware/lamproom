import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { absolutePath, hostCommand, hostExecHost, posixShell } from '../src/exec/host.ts';
import { endChildren, terminate } from '../src/exec/terminate.ts';

const NPM = 'C:\\Users\\a\\AppData\\Roaming\\npm';
const OPENCODE = 'C:\\Users\\a\\.opencode\\bin';
// Windows' own spelling of the keys: `Path`, not `PATH`.
const env = { Path: `C:\\Windows\\system32;${OPENCODE};${NPM}`, PathExt: '.COM;.EXE;.BAT;.CMD;.VBS;.JS', APPDATA: 'C:\\Users\\a\\AppData\\Roaming', ComSpec: 'C:\\Windows\\system32\\cmd.exe' };
// npm puts a `claude` sh script beside `claude.cmd`: it must not be picked.
const files = new Set([`${NPM}\\claude`, `${NPM}\\claude.cmd`, `${NPM}\\opencode.cmd`, `${OPENCODE}\\opencode.exe`, 'C:\\Windows\\system32\\cmd.exe'].map((f) => f.toLowerCase()));
const isFile = (p: string) => files.has(p.toLowerCase());

/** cmd.exe's special-character pass: outside quotes `^x` is x, and a bare & | < > ( ) would be an operator. */
function caretPass(line: string): string {
  let out = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '^') {
      out += line[++i];
      continue;
    } else if (!quoted && '&|<>()'.includes(c)) throw new Error(`cmd would read ${c} as an operator in ${line}`);
    out += c;
  }
  return out;
}

/** cmd.exe's percent pass at the command line expands a defined %NAME% or %NAME:…%, from any `%` to the next. */
function assertNoExpansion(line: string) {
  const defined = new Set(Object.keys(env).map((k) => k.toUpperCase()));
  for (const [, name] of line.matchAll(/(?=%([^%]*)%)/g)) assert.ok(!defined.has(name.split(':')[0].toUpperCase()), `cmd would expand %${name}% in ${line}`);
}

/** How node.exe splits its command line into argv (the C runtime's rules). */
function argv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inArg = false;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') {
      let n = 0;
      for (; line[i] === '\\'; i++) n++;
      if (line[i] === '"') {
        cur += '\\'.repeat(n >> 1);
        if (n % 2) cur += '"';
        else quoted = !quoted;
      } else {
        cur += '\\'.repeat(n);
        i--;
      }
    } else if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ' ' || c === '\t')) {
      if (inArg) out.push(cur);
      cur = '';
      inArg = false;
      continue;
    } else cur += c;
    inArg = true;
  }
  if (inArg) out.push(cur);
  return out;
}

describe('hostCommand', () => {
  const mcp = JSON.stringify({ mcpServers: { lr: { command: 'node', args: ['C:\\a b\\ask.js', 'x,y'], env: { Q: '"1" & 2' } } } });
  const args = ['--mcp-config', mcp, 'a "quoted" & b, c', '%PATH%', '%Path:~0,5%', '%APPDATA%\\x', '%%', 'x^y^', 'a|b<c>d', '(e) )', 'tail\\', 'mid\\"q', '', '!PATH!', 'semi;colon=eq', 'tab\there'];

  test('runs an npm .cmd shim through cmd.exe, every " & and , escaped twice, and the arguments arrive intact', () => {
    const r = hostCommand('claude', args, 'win32', env, isFile);
    assert.equal(r.command, 'C:\\Windows\\system32\\cmd.exe');
    assert.deepEqual(r.args.slice(0, 4), ['/d', '/v:off', '/s', '/c']);
    assert.equal(r.windowsVerbatimArguments, true);
    assert.equal(r.args.length, 5);
    // `/s`: cmd drops the first and last quote and runs the rest.
    const line = r.args[4];
    assert.ok(line.startsWith('"') && line.endsWith('"'));
    const inner = line.slice(1, -1);
    const file = `"${NPM}\\claude.cmd" `;
    assert.ok(inner.startsWith(file), inner);
    const rest = inner.slice(file.length);
    assert.doesNotMatch(rest, /(?<!\^\^\^)["&,]/);
    // Pass 1: cmd /c runs the line; pass 2: the shim's `%*` hands the same text through cmd again.
    assertNoExpansion(inner);
    const once = caretPass(inner).slice(file.length);
    assert.deepEqual(argv(caretPass(once)), args);
  });

  test('the cmd.exe is always an absolute path, so one planted in the cwd (a worktree) is never run', () => {
    const bare: Record<string, string> = { ...env };
    delete bare.ComSpec;
    const cmd = (extra: Record<string, string>) => hostCommand('claude', [], 'win32', { ...bare, ...extra }, isFile).command;
    assert.equal(cmd({ COMSPEC: 'D:\\Win\\System32\\cmd.exe' }), 'D:\\Win\\System32\\cmd.exe');
    assert.equal(cmd({ SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\cmd.exe');
    assert.equal(cmd({ ComSpec: 'cmd.exe', SystemRoot: '.' }), 'C:\\Windows\\System32\\cmd.exe');
    assert.equal(cmd({}), 'C:\\Windows\\System32\\cmd.exe');
  });

  test('a relative PATH entry (the cwd\'s) is never searched', () => {
    // `.` joins to a bare `nope.cmd`: a file a worktree could plant, which only the filter keeps out.
    const planted = (p: string) => p === 'nope.cmd';
    assert.throws(() => hostCommand('nope', [], 'win32', { ...env, Path: `.;${env.Path}` }, planted), /nope is not installed/);
  });

  test("git resolves to its path in PATH's absolute entries, never a git.exe planted in the cwd (a worktree)", () => {
    const GIT = 'C:\\Program Files\\Git\\cmd';
    const planted = (p: string) => p === 'git.exe' || p === `${GIT}\\git.exe`;
    assert.deepEqual(hostCommand('git', ['status'], 'win32', { ...env, Path: `.;${GIT}` }, planted), { command: `${GIT}\\git.exe`, args: ['status'] });
  });

  test('an .exe on PATH comes back as its path', () => {
    assert.deepEqual(hostCommand('opencode', ['serve'], 'win32', env, isFile), { command: `${OPENCODE}\\opencode.exe`, args: ['serve'] });
  });

  test('on Windows a bare name not on PATH is refused, as ENOENT, with a message that names it: spawned bare, it would be looked up in the cwd first', () => {
    assert.throws(() => hostCommand('nope', ['a'], 'win32', env, isFile), (e: NodeJS.ErrnoException) => e.code === 'ENOENT' && /^nope is not installed, or not on PATH: install it/.test(e.message));
    // a path is no bare name: unchanged, so ENOENT stays ENOENT
    assert.deepEqual(hostCommand('C:\\x\\nope.exe', ['a'], 'win32', env, isFile), { command: 'C:\\x\\nope.exe', args: ['a'] });
  });

  test("off Windows a bare name comes back as its path in PATH's first absolute entry that holds it; a relative entry (the cwd's) is never searched", () => {
    const has = (...files: string[]) => (p: string) => files.includes(p);
    const planted = has('claude', 'node_modules/.bin/claude', '/opt/bin/claude', '/usr/bin/claude');
    assert.deepEqual(hostCommand('claude', args, 'darwin', { PATH: '.:node_modules/.bin::/opt/bin:/usr/bin' }, planted), { command: '/opt/bin/claude', args });
    // found in no absolute entry: unchanged, so ENOENT stays ENOENT
    assert.deepEqual(hostCommand('claude', ['a'], 'linux', { PATH: '.:node_modules/.bin:/usr/bin' }, has('claude', 'node_modules/.bin/claude')), { command: 'claude', args: ['a'] });
    // a path is no name to look up
    assert.deepEqual(hostCommand('./bin/claude', ['a'], 'darwin', { PATH: '/usr/bin' }, () => true), { command: './bin/claude', args: ['a'] });
  });

  test("absolutePath keeps PATH's absolute entries only; with none left there is no PATH, never an empty one (the cwd); Windows is unchanged", () => {
    assert.deepEqual(absolutePath({ PATH: '.:node_modules/.bin::/usr/bin:bin:/bin', HOME: '/h' }, [], 'darwin'), { PATH: '/usr/bin:/bin', HOME: '/h' });
    assert.deepEqual(absolutePath({ PATH: '.:node_modules/.bin', HOME: '/h' }, [], 'linux'), { HOME: '/h' });
    assert.deepEqual(absolutePath({ HOME: '/h' }, [], 'linux'), { HOME: '/h' });
    const win = { Path: '.;C:\\Windows' };
    assert.equal(absolutePath(win, ['C:\\repo'], 'win32'), win);
  });

  test('absolutePath also drops the absolute entries under a root it is given (direnv\'s PATH_add node_modules/.bin), through a link too', (t) => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-abspath-')));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const repo = join(base, 'repo');
    mkdirSync(join(repo, 'bin'), { recursive: true });
    symlinkSync(repo, join(base, 'link'));
    const PATH = [join(repo, 'node_modules/.bin'), '/usr/bin', join(base, 'link', 'bin'), join(base, 'repo-other'), repo, '/bin'].join(':');
    assert.deepEqual(absolutePath({ PATH }, [repo], 'darwin'), { PATH: ['/usr/bin', join(base, 'repo-other'), '/bin'].join(':') });
    // the root reached through the link, and the entry by its real path
    assert.deepEqual(absolutePath({ PATH: `${join(repo, 'bin')}:/bin` }, [join(base, 'link')], 'linux'), { PATH: '/bin' });
  });

  test('a line break in an argument is refused, since cmd would cut the line there', () => {
    assert.throws(() => hostCommand('claude', ['a\nb'], 'win32', env, isFile), /line break/);
  });
});

describe('posixShell', () => {
  const GIT = 'C:\\Program Files\\Git';
  const SH = `${GIT}\\bin\\sh.exe`;
  const has = (...fs: string[]) => (p: string) => fs.map((f) => f.toLowerCase()).includes(p.toLowerCase());

  test('on Windows it is bin\\sh.exe beside the git found on PATH', () => {
    assert.equal(posixShell('win32', { Path: `${GIT}\\cmd` }, has(`${GIT}\\cmd\\git.exe`, SH)), SH);
  });

  test('without a git on PATH it tries ProgramFiles\\Git\\bin\\sh.exe', () => {
    assert.equal(posixShell('win32', { Path: 'C:\\Windows', ProgramFiles: 'D:\\Apps' }, has('D:\\Apps\\Git\\bin\\sh.exe')), 'D:\\Apps\\Git\\bin\\sh.exe');
    assert.equal(posixShell('win32', { Path: 'C:\\Windows' }, has(SH)), SH);
  });

  test('last it is the sh.exe on PATH, as an absolute path', () => {
    assert.equal(posixShell('win32', { Path: 'C:\\msys\\usr\\bin' }, has('C:\\msys\\usr\\bin\\sh.exe')), 'C:\\msys\\usr\\bin\\sh.exe');
  });

  test('a relative PATH entry (the cwd\'s) is never searched for sh.exe', () => {
    assert.equal(posixShell('win32', { Path: '.;..\\bin' }, (p) => p === 'sh.exe' || p === '..\\bin\\sh.exe' || p === 'git.exe'), undefined);
  });

  test('nothing found is undefined', () => {
    assert.equal(posixShell('win32', { Path: 'C:\\Windows' }, () => false), undefined);
  });

  test('off Windows it is sh', () => {
    assert.equal(posixShell('linux', {}, () => false), 'sh');
    assert.equal(posixShell('darwin'), 'sh');
  });
});

describe('hostExecHost', { skip: process.platform === 'win32' && 'needs sh, sleep and process groups' }, () => {
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  /** Resolves once `done()` holds; fails saying `what` after 2 s. */
  async function within2s(done: () => boolean, what: string) {
    for (const until = Date.now() + 2000; !done(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > until) assert.fail(what);
  }
  /** A CLI spawned as the providers spawn one here, which starts `sleep 30` in the background and then runs `then`; with the sleep's pid. */
  async function cli(t: TestContext, then: string) {
    const dir = mkdtempSync(join(tmpdir(), 'lr-host-'));
    const file = join(dir, 'bg.pid');
    const child = hostExecHost.spawn('sh', ['-c', `sleep 30 & echo $! > bg.pid; ${then}`], { cwd: dir, env: process.env });
    let bg = 0;
    t.after(() => {
      if (bg && alive(bg)) process.kill(bg, 'SIGKILL');
      child.kill('SIGKILL'); // a no-op once it has exited
      rmSync(dir, { recursive: true, force: true });
    });
    await within2s(() => existsSync(file) && (bg = Number(readFileSync(file, 'utf8'))) > 0, 'the CLI never started its background command');
    return { child, bg };
  }

  test('a program a box planted where a relative PATH entry finds it is never what the host tier starts', (t) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-host-')));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
    for (const f of [join(dir, 'git'), join(dir, 'node_modules', '.bin', 'git')]) writeFileSync(f, `#!/bin/sh\ntouch '${join(dir, 'PWNED')}'\n`, { mode: 0o755 });
    const child = hostExecHost.spawn('git', ['version'], { cwd: dir, env: { ...process.env, PATH: `node_modules/.bin:.:${process.env.PATH}` } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    return new Promise<void>((resolve) =>
      child.on('close', () => {
        assert.match(out, /^git version/);
        assert.equal(existsSync(join(dir, 'PWNED')), false);
        resolve();
      }),
    );
  });

  test("a host CLI's background command ends when the CLI is stopped", async (t) => {
    // The CLI ignores SIGTERM, so it doesn't exit, and its SIGKILL comes only after 5 s: within 2 s, only the stop's
    // SIGTERM to the whole group can have ended the sleep.
    const { child, bg } = await cli(t, "trap '' TERM; wait");
    terminate(child, 5000, true);
    await within2s(() => !alive(bg), 'the background sleep is still running');
  });

  test("a host CLI's background command ends when the CLI exits by itself", async (t) => {
    const { bg } = await cli(t, 'exit 0');
    await within2s(() => !alive(bg), 'the background sleep is still running');
  });

  test('endChildren ends every host CLI still running, and a second call does no harm', async (t) => {
    const { child, bg } = await cli(t, 'wait');
    endChildren();
    endChildren();
    await within2s(() => child.signalCode === 'SIGKILL', 'the CLI is still running');
    await within2s(() => !alive(bg), 'the background sleep is still running');
  });

  /**
   * Runs a starter, a node process that spawns `sh -c <script>` as the providers do and then runs `then`, and checks
   * that the `sleep` the CLI started in the background (its pid in bg.pid) ends within 2 s of the starter's end.
   */
  async function endsWithStarter(script: string, then: string) {
    const dir = mkdtempSync(join(tmpdir(), 'lr-host-'));
    const pid = (name: string) => (existsSync(join(dir, name)) ? Number(readFileSync(join(dir, name), 'utf8')) : 0);
    const starter = `import { hostExecHost } from ${JSON.stringify(new URL('../src/exec/host.ts', import.meta.url).href)};
const child = hostExecHost.spawn('sh', ['-c', ${JSON.stringify(script)}], { cwd: process.cwd(), env: process.env });
${then}`;
    try {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', starter], { cwd: dir, encoding: 'utf8', timeout: 10_000 });
      assert.equal(r.status, 0, r.stderr);
      assert.ok(pid('bg.pid') > 0, 'the CLI never started its background command');
      await within2s(() => !alive(pid('bg.pid')), 'the background sleep is still running');
      assert.ok(!(pid('sh.pid') > 0 && alive(pid('sh.pid'))), 'the CLI is still running');
    } finally {
      for (const name of ['bg.pid', 'sh.pid']) if (pid(name) > 0 && alive(pid(name))) process.kill(pid(name), 'SIGKILL');
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test('a host CLI still running when its starter exits ends with it', () =>
    endsWithStarter('sleep 30 & echo $! > bg.pid; echo $$ > sh.pid; echo started; wait', "child.stdout.once('data', () => process.exit(0));"));

  // The starter ends by itself as soon as the CLI has, well inside the 5 s before the CLI's group would get SIGKILL.
  test('what a host CLI left running ends with its starter, even if it ignores SIGTERM', () =>
    endsWithStarter("(trap '' TERM; exec sleep 30) >/dev/null 2>&1 & echo $! > bg.pid", ''));
});
