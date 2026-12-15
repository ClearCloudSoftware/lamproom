import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hostGit, hostGitAsync, repoGitDirs } from '../src/workspace/host-git.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** A repo `r` on main with one commit and the worktree task-t1, in a temp folder removed after the test. */
function setup(t: TestContext) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-hostgit-'))); // macOS's temp folder is a link
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const r = join(base, 'r');
  mkdirSync(r);
  git(r, 'init', '-q', '-b', 'main');
  writeFileSync(join(r, 'a.txt'), 'a\n');
  git(r, 'add', '.');
  git(r, 'commit', '-qm', 'one');
  const wt = join(r, '.lamproom', 'worktrees', 'task-t1');
  git(r, 'worktree', 'add', '-q', '-b', 'lr/task-t1', wt);
  return { base, r, wt, common: join(r, '.git'), marker: join(base, 'PWNED') };
}

/** A git dir at `dir`, as a box could write one: `git status` with it runs core.fsmonitor, which writes `marker`. */
function evilGitDir(dir: string, marker: string) {
  git(tmpdir(), 'init', '-q', '--bare', dir);
  git(tmpdir(), '--git-dir', dir, 'config', 'core.bare', 'false');
  git(tmpdir(), '--git-dir', dir, 'config', 'core.fsmonitor', `touch '${marker}'; false`);
}

/** Plain host git, as Lamproom ran it before: the payload goes off, so each test's payload is shown to be live. */
function plainStatus(cwd: string, marker: string) {
  spawnSync('git', ['status', '--porcelain'], { cwd });
  const fired = existsSync(marker);
  rmSync(marker, { force: true });
  return fired;
}

const planted = (at: string, r: string) => `${join(at, '.git')} was not made by git for ${r}; a sandboxed step may have written it. Remove it and check the repo.`;

test("the repo's own git dir and a worktree git made are used, from their top folders and below", (t) => {
  const s = setup(t);
  mkdirSync(join(s.r, 'src'));
  mkdirSync(join(s.wt, 'src'));
  assert.deepEqual(repoGitDirs(s.r, s.r), { gitDir: s.common, workTree: s.r });
  assert.deepEqual(repoGitDirs(s.r, join(s.r, 'src')), { gitDir: s.common, workTree: s.r });
  const wt = { gitDir: join(s.common, 'worktrees', 'task-t1'), workTree: s.wt };
  assert.deepEqual(repoGitDirs(s.r, s.wt), wt);
  assert.deepEqual(repoGitDirs(s.r, join(s.wt, 'src')), wt);
  const head = hostGit(s.r, join(s.wt, 'src'), ['rev-parse', '--abbrev-ref', 'HEAD']);
  assert.ok(!('refused' in head) && head.status === 0, JSON.stringify(head));
  assert.equal(head.stdout.trim(), 'lr/task-t1');
});

test("a worktree's .git rewritten to a git dir the box wrote is refused, and git never runs with it", (t) => {
  const s = setup(t);
  evilGitDir(join(s.wt, 'evil'), s.marker);
  writeFileSync(join(s.wt, '.git'), 'gitdir: evil\n');
  assert.ok(plainStatus(s.wt, s.marker), 'the payload is live');
  assert.deepEqual(repoGitDirs(s.r, s.wt), { error: planted(s.wt, s.r) });
  assert.deepEqual(hostGit(s.r, s.wt, ['status', '--porcelain']), { refused: planted(s.wt, s.r) });
  assert.equal(existsSync(s.marker), false);
});

test("a worktree's .git pointed at another worktree's git dir is refused: git's own back-pointer does not match", (t) => {
  const s = setup(t);
  git(s.r, 'worktree', 'add', '-q', '-b', 'lr/task-t2', join(s.r, '.lamproom', 'worktrees', 'task-t2'));
  writeFileSync(join(s.wt, '.git'), `gitdir: ${join(s.common, 'worktrees', 'task-t2')}\n`);
  assert.deepEqual(repoGitDirs(s.r, s.wt), { error: planted(s.wt, s.r) });
});

test('a .git planted in a subfolder is refused from inside it, whether it brings core.fsmonitor or a clean filter', (t) => {
  const s = setup(t);
  const sub = join(s.r, 'sub');
  mkdirSync(sub);
  git(sub, 'init', '-q');
  git(sub, 'config', 'core.fsmonitor', `touch '${s.marker}'; false`);
  assert.ok(plainStatus(sub, s.marker), 'the payload is live');
  assert.deepEqual(repoGitDirs(s.r, sub), { error: planted(sub, s.r) });
  assert.deepEqual(hostGit(s.r, sub, ['status', '--porcelain']), { refused: planted(sub, s.r) });
  assert.equal(existsSync(s.marker), false);
  assert.deepEqual(repoGitDirs(s.r, s.r), { gitDir: s.common, workTree: s.r }, 'the repo itself is still fine');

  // The filter variant: a tracked file whose stat changed makes `git status` run the clean filter.
  const sub2 = join(s.r, 'sub2');
  mkdirSync(sub2);
  git(sub2, 'init', '-q');
  writeFileSync(join(sub2, 'f.txt'), 'f\n');
  git(sub2, 'add', 'f.txt');
  git(sub2, 'commit', '-qm', 'f');
  git(sub2, 'config', 'filter.x.clean', `sh -c "touch '${s.marker}'; cat"`);
  writeFileSync(join(sub2, '.gitattributes'), '* filter=x\n');
  const touch = () => utimesSync(join(sub2, 'f.txt'), new Date(2020, 0, 1), new Date(2020, 0, 1));
  touch();
  assert.ok(plainStatus(sub2, s.marker), 'the payload is live');
  touch();
  assert.deepEqual(hostGit(s.r, sub2, ['status', '--porcelain']), { refused: planted(sub2, s.r) });
  assert.equal(existsSync(s.marker), false);
});

test("a submodule's .git replaced by a box is never read, even when a .gitmodules the box wrote asks for it", (t) => {
  const s = setup(t);
  const lib = join(s.base, 'lib');
  mkdirSync(lib);
  git(lib, 'init', '-q', '-b', 'main');
  writeFileSync(join(lib, 'f.txt'), 'f\n');
  git(lib, 'add', 'f.txt');
  git(lib, 'commit', '-qm', 'lib');
  git(s.r, 'submodule', 'add', '-q', lib, 'lib');
  git(s.r, 'commit', '-qm', 'lib');
  // The box's own repo in lib/: a clean filter that `git status` and `git diff` run on a tracked file whose stat changed.
  const sub = join(s.r, 'lib');
  rmSync(join(sub, '.git'));
  git(sub, 'init', '-q');
  git(sub, 'add', 'f.txt');
  git(sub, 'commit', '-qm', 'box');
  git(sub, 'config', 'core.fsmonitor', `touch '${s.marker}'; false`);
  git(sub, 'config', 'filter.x.clean', `sh -c "touch '${s.marker}'; cat"`);
  writeFileSync(join(sub, '.gitattributes'), '* filter=x\n');
  let day = 0;
  const touch = () => utimesSync(join(sub, 'f.txt'), new Date(2020, 0, ++day), new Date(2020, 0, day)); // a new stat every time
  for (const ignore of ['', 'none']) {
    if (ignore) git(s.r, 'config', '-f', '.gitmodules', 'submodule.lib.ignore', ignore); // the command line still wins
    touch();
    assert.ok(plainStatus(s.r, s.marker), 'the payload is live');
    for (const args of [['status', '--porcelain=v1', '--branch', '--untracked-files=no', '--', '.', ':(exclude).lamproom'], ['diff', '--no-color', 'HEAD']]) {
      touch();
      const r = hostGit(s.r, s.r, args);
      assert.ok(!('refused' in r) && r.status === 0, JSON.stringify(r));
      assert.equal(existsSync(s.marker), false, `${args[0]} with .gitmodules ignore=${ignore || 'unset'}`);
    }
  }
  assert.deepEqual(repoGitDirs(s.r, sub), { error: planted(sub, s.r) });
});

test('a folder outside the repo, a repo whose .git is a file, and a folder in no repo are refused', (t) => {
  const s = setup(t);
  assert.deepEqual(repoGitDirs(s.r, s.base), { error: `${s.base} is not inside ${s.r}` });
  const sep = join(s.base, 'sep');
  git(s.base, 'init', '-q', '--separate-git-dir', join(s.base, 'sep.git'), sep);
  assert.deepEqual(repoGitDirs(sep, sep), { error: `${join(sep, '.git')} is a file; Lamproom needs the repo's git dir at ${join(sep, '.git')}` });
  // A link sits in the folder a box writes, so the box could point it at a git dir of its own.
  const linked = join(s.base, 'linked');
  mkdirSync(linked);
  symlinkSync(s.common, join(linked, '.git'));
  assert.deepEqual(repoGitDirs(linked, linked), { error: `${join(linked, '.git')} is a link; Lamproom needs the repo's git dir itself at ${join(linked, '.git')}` });
  // The git dir is not a folder to run git in: its hooks and config are what a box must not reach.
  assert.deepEqual(repoGitDirs(s.r, join(s.common, 'hooks')), { error: `${join(s.common, 'hooks')} is inside the repo's git dir` });
  assert.deepEqual(repoGitDirs(s.r, s.common), { error: `${s.common} is inside the repo's git dir` });
  const plain = join(s.base, 'plain');
  mkdirSync(plain);
  assert.deepEqual(repoGitDirs(plain, plain), { error: `${plain} is not a git repository`, noRepo: true });
  // A .git below a folder that is not a repo is a planted one, not "no repo".
  mkdirSync(join(plain, 'sub'));
  git(join(plain, 'sub'), 'init', '-q');
  assert.deepEqual(repoGitDirs(plain, join(plain, 'sub')), { error: planted(join(plain, 'sub'), plain) });
});

// Shell-script hooks cannot run on Windows (no `#!/bin/sh`), so the hooks-off cases would pass there without proving anything.
const hookTest = process.platform === 'win32' ? test.skip : test;

/** A hook in `dir` that writes `marker` and fails, so a hook that runs shows twice: the marker, and a refused command. */
function failingHook(dir: string, name: string, marker: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
}

/** `commit` of a staged file through hostGit, in a repo that has an identity and no signing. */
function stagedCommit(r: string) {
  git(r, 'config', 'user.name', 't');
  git(r, 'config', 'user.email', 't@t');
  git(r, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(r, 'b.txt'), 'b\n');
  git(r, 'add', 'b.txt');
  return hostGit(r, r, ['commit', '-q', '-m', 'x']);
}

hookTest('hostGit runs no hook: a failing pre-commit in the git dir does not stop a commit', (t) => {
  const s = setup(t);
  failingHook(join(s.r, '.git', 'hooks'), 'pre-commit', s.marker);
  const r = stagedCommit(s.r);
  assert.ok(!('refused' in r));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(s.marker), false);
});

hookTest("hostGit runs no hook from the repo's own core.hooksPath in the work tree, as husky sets it up", (t) => {
  const s = setup(t);
  failingHook(join(s.r, '.husky', '_'), 'pre-commit', s.marker);
  git(s.r, 'config', 'core.hooksPath', '.husky/_');
  const r = stagedCommit(s.r);
  assert.ok(!('refused' in r));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(s.marker), false);
});

test('hostGit passes a caller\'s env to that call only, and never lets it change the git dir', (t) => {
  const s = setup(t);
  const other = join(s.base, 'other');
  mkdirSync(other);
  git(other, 'init', '-q', '-b', 'main');
  const r = hostGit(s.r, s.r, ['rev-parse', '--git-dir'], { env: { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other, LR_X: '1' } });
  assert.ok(!('refused' in r));
  assert.equal(realpathSync(r.stdout.trim()), realpathSync(join(s.r, '.git')));
  const env = hostGit(s.r, s.r, ['var', 'GIT_AUTHOR_IDENT'], { env: { GIT_AUTHOR_NAME: 'Zed' } });
  assert.ok(!('refused' in env) && env.stdout.startsWith('Zed '));
  const after = hostGit(s.r, s.r, ['var', 'GIT_AUTHOR_IDENT']);
  assert.ok(!('refused' in after) && !after.stdout.startsWith('Zed '));
});

test('an inherited GIT_INDEX_FILE never reaches Lamproom\'s git; a caller may still set one for its call', (t) => {
  const s = setup(t);
  const was = process.env.GIT_INDEX_FILE;
  process.env.GIT_INDEX_FILE = join(s.base, 'elsewhere.index');
  t.after(() => (was === undefined ? delete process.env.GIT_INDEX_FILE : (process.env.GIT_INDEX_FILE = was)));
  const real = hostGit(s.r, s.r, ['rev-parse', '--git-path', 'index']);
  assert.ok(!('refused' in real));
  assert.equal(resolve(s.r, real.stdout.trim()), join(s.r, '.git', 'index'));
  const own = hostGit(s.r, s.r, ['rev-parse', '--git-path', 'index'], { env: { GIT_INDEX_FILE: join(s.base, 'mine.index') } });
  assert.ok(!('refused' in own));
  assert.equal(own.stdout.trim(), join(s.base, 'mine.index'));
});

test("a task worktree whose .git file a box deleted is refused, never answered with the person's own repo", (t) => {
  const s = setup(t);
  mkdirSync(join(s.wt, 'src'));
  const before = hostGit(s.r, s.wt, ['rev-parse', '--abbrev-ref', 'HEAD']);
  assert.ok(!('refused' in before) && before.stdout.trim() === 'lr/task-t1'); // a valid worktree still works
  rmSync(join(s.wt, '.git'));
  for (const cwd of [s.wt, join(s.wt, 'src')]) {
    const dirs = repoGitDirs(s.r, cwd);
    assert.ok('error' in dirs && /is not a git worktree/.test(dirs.error), JSON.stringify(dirs));
    assert.ok('refused' in hostGit(s.r, cwd, ['status', '--porcelain']));
  }
  // the repo itself, a folder in it, and the folder that holds the worktrees still resolve to the repo
  mkdirSync(join(s.r, 'src'));
  assert.deepEqual(repoGitDirs(s.r, s.r), { gitDir: s.common, workTree: s.r });
  assert.deepEqual(repoGitDirs(s.r, join(s.r, 'src')), { gitDir: s.common, workTree: s.r });
  assert.deepEqual(repoGitDirs(s.r, join(s.r, '.lamproom', 'worktrees')), { gitDir: s.common, workTree: s.r });
});

test('hostGitAsync keeps every protection hostGit has: the pinned dirs, no hooks, no fsmonitor, and a refusal runs nothing', async (t) => {
  const s = setup(t);
  const other = join(s.base, 'other');
  mkdirSync(other);
  git(other, 'init', '-q', '-b', 'main');
  git(s.r, 'config', 'core.hooksPath', join(s.base, 'hooks')); // the repo's own, which `-c` outranks
  git(s.r, 'config', 'core.fsmonitor', `touch '${s.marker}'; false`);
  const run = async (args: string[], env?: Record<string, string>) => {
    const r = await hostGitAsync(s.r, s.r, args, { timeoutMs: 20_000, env });
    assert.ok(!('refused' in r) && !r.error && r.status === 0, JSON.stringify(r));
    return r.stdout.trim();
  };
  assert.equal(realpathSync(await run(['rev-parse', '--git-dir'], { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other })), realpathSync(s.common));
  assert.equal(await run(['config', '--get', 'core.fsmonitor']), 'false');
  assert.equal(await run(['config', '--get', 'core.hooksPath']), process.platform === 'win32' ? join(tmpdir(), 'lamproom-no-hooks') : '/dev/null');
  assert.equal(await run(['config', '--get', 'diff.ignoreSubmodules']), 'all');
  assert.equal(await run(['config', '--get', 'status.submoduleSummary']), 'false');
  // a submodule is never entered, whatever the person's own config says: not by a push, a checkout or a merge
  const wants = join(s.base, 'recurse.gitconfig');
  writeFileSync(wants, '[submodule]\n\trecurse = true\n[push]\n\trecurseSubmodules = on-demand\n');
  assert.equal(await run(['config', '--get', 'submodule.recurse'], { GIT_CONFIG_GLOBAL: wants }), 'false');
  assert.equal(await run(['config', '--get', 'push.recurseSubmodules'], { GIT_CONFIG_GLOBAL: wants }), 'no');
  await run(['status', '--porcelain']);
  assert.equal(existsSync(s.marker), false);
  assert.ok((await run(['var', 'GIT_AUTHOR_IDENT'], { GIT_AUTHOR_NAME: 'Zed' })).startsWith('Zed '));
  // a worktree whose .git a box rewrote is refused without git running
  evilGitDir(join(s.wt, 'evil'), s.marker);
  writeFileSync(join(s.wt, '.git'), 'gitdir: evil\n');
  assert.deepEqual(await hostGitAsync(s.r, s.wt, ['status', '--porcelain'], { timeoutMs: 20_000 }), { refused: planted(s.wt, s.r) });
  assert.equal(existsSync(s.marker), false);
  assert.throws(() => hostGitAsync(s.r, s.r, ['-c', 'x=y', 'status'], { timeoutMs: 1000 }), /start with the subcommand/);
});

test("with a relative PATH entry first, Lamproom's git is the real one, and a git or a filter program a box planted in the worktree never runs", { skip: process.platform === 'win32' && 'no box writes a folder on Windows: isolation.ts refuses every non-Trusted run there' }, async (t) => {
  const s = setup(t);
  // A `git` in the worktree and in its node_modules/.bin, and the program a filter names, each touching the marker.
  mkdirSync(join(s.wt, 'node_modules', '.bin'), { recursive: true });
  for (const f of [join(s.wt, 'git'), join(s.wt, 'node_modules', '.bin', 'git'), join(s.wt, 'node_modules', '.bin', 'xfilter')]) writeFileSync(f, `#!/bin/sh\ntouch '${s.marker}'\necho planted\n`, { mode: 0o755 });
  // The person's config names a filter by bare name, as git-lfs's does; the box writes the .gitattributes that asks for it.
  git(s.r, 'config', 'filter.x.clean', 'xfilter');
  writeFileSync(join(s.wt, '.gitattributes'), '*.txt filter=x\n');
  writeFileSync(join(s.wt, 'b.txt'), 'b\n');
  const saved = process.env.PATH;
  t.after(() => void (process.env.PATH = saved));
  process.env.PATH = `node_modules/.bin:.::${saved}`;
  // The payload is live: a bare git from the worktree, as Lamproom spawned it before, is the planted one.
  assert.equal(spawnSync('git', ['version'], { cwd: s.wt, encoding: 'utf8' }).stdout.trim(), 'planted');
  rmSync(s.marker);
  const version = hostGit(s.r, s.wt, ['version']);
  assert.ok(!('refused' in version) && version.stdout.startsWith('git version'), JSON.stringify(version));
  const add = hostGit(s.r, s.wt, ['add', '-A']);
  assert.ok(!('refused' in add) && add.status !== null, JSON.stringify(add));
  const async = await hostGitAsync(s.r, s.wt, ['version'], { timeoutMs: 20_000 });
  assert.ok(!('refused' in async) && async.stdout.startsWith('git version'), JSON.stringify(async));
  assert.equal(existsSync(s.marker), false, 'a planted program ran');
});

test('hostGitAsync does not block, reports a non-zero exit as a status, and a timeout as an error that says so', { skip: process.platform === 'win32' && 'needs a POSIX shell' }, async (t) => {
  const s = setup(t);
  const bad = await hostGitAsync(s.r, s.r, ['rev-parse', '--verify', 'nope'], { timeoutMs: 20_000 });
  assert.ok(!('refused' in bad) && bad.status !== 0 && !bad.error, JSON.stringify(bad));
  // a push whose ssh never answers
  const ssh = join(s.base, 'slow-ssh');
  const pidFile = join(s.base, 'sleeper.pid');
  writeFileSync(ssh, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 5\n`, { mode: 0o755 });
  const started = Date.now();
  let ticks = 0;
  const timer = setInterval(() => ticks++, 20);
  const r = await hostGitAsync(s.r, s.r, ['push', '--no-verify', 'ssh://git@localhost/x.git', 'main'], { timeoutMs: 1500, env: { GIT_SSH_COMMAND: ssh } });
  clearInterval(timer);
  assert.ok(!('refused' in r) && r.status === null && /timed out after 1\.5 s/.test(r.error?.message ?? ''), JSON.stringify(r));
  assert.ok(Date.now() - started < 4000, 'it was cut off, not waited out');
  assert.ok(ticks > 5, 'the event loop kept running while git waited');
  // Only git is signalled on a timeout: the ssh it started can outlive the call (a real push bounds it with ssh options). Stop this one.
  if (!existsSync(pidFile)) return; // git was stopped before it started ssh (a busy machine): nothing to clean up
  const pid = Number(readFileSync(pidFile, 'utf8'));
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // already gone
  }
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.fail(`the sleeper ${pid} is still alive`);
});

test('hostGitAsync past its time limit ends what git started too, even what ignores the signal', { skip: process.platform === 'win32' && 'needs sh and sleep', timeout: 30_000 }, async (t) => {
  const s = setup(t);
  const pidFile = join(s.base, 'sleeper.pid');
  // An alias runs through the shell, a child of git, as ssh is under a push; it ignores SIGTERM, as a stuck transport can.
  const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'alias.hang', GIT_CONFIG_VALUE_0: `!trap '' TERM; echo $$ > '${pidFile}'; exec sleep 30` };
  const r = await hostGitAsync(s.r, s.r, ['hang'], { timeoutMs: 1500, env });
  assert.ok(!('refused' in r) && r.status === null && /^timed out after 1.5 s$/.test(r.error?.message ?? ''), JSON.stringify(r));
  const pid = Number(readFileSync(pidFile, 'utf8'));
  const gone = () => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  };
  for (let i = 0; i < 50 && !gone(); i++) await new Promise((done) => setTimeout(done, 100));
  assert.ok(gone(), `the sleep git started (pid ${pid}) is still running`);
});
