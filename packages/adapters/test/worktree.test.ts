import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeWorkspace } from '../src/workspace/worktree.ts';

// git here reads no machine config: a global signing or hooks setting must not decide these tests
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

/** A repo with one commit. */
function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-ws-'))); // macOS's temp folder is a link
  git(dir, 'init', '-q');
  writeFileSync(join(dir, 'f.txt'), 'one');
  git(dir, 'add', 'f.txt');
  git(dir, 'commit', '-qm', 'one');
  return dir;
}

test('create cuts a worktree on lr/task-<id> from HEAD and keeps the repo clean; a second create picks it up', async () => {
  const r = repo();
  const ws = worktreeWorkspace(r);
  const h = await ws.create({ id: 't1' });
  assert.deepEqual(h, { path: join(r, '.lamproom', 'worktrees', 'task-t1'), branch: 'lr/task-t1', reused: false });
  assert.equal(git(h.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'lr/task-t1');
  assert.equal(readFileSync(join(h.path, 'f.txt'), 'utf8'), 'one');
  assert.equal(git(r, 'status', '--porcelain'), '');
  assert.equal((readFileSync(join(r, '.git', 'info', 'exclude'), 'utf8').match(/^\.lamproom\/$/gm) ?? []).length, 1);
  assert.deepEqual(await ws.create({ id: 't1' }), { ...h, reused: true });
  assert.equal((readFileSync(join(r, '.git', 'info', 'exclude'), 'utf8').match(/^\.lamproom\/$/gm) ?? []).length, 1);
});

test('a worktree git still makes, or one locked with git worktree lock, is refused until it is unlocked', async () => {
  const r = repo();
  const ws = worktreeWorkspace(r);
  const h = await ws.create({ id: 't1' });
  // git worktree add writes <gitdir>/locked until its checkout is done; `git worktree lock` writes the same file
  git(r, 'worktree', 'lock', '--reason', 'anything, in any language', h.path);
  await assert.rejects(ws.create({ id: 't1' }), /is locked: .*git worktree lock.*git worktree unlock/);
  git(r, 'worktree', 'unlock', h.path);
  assert.deepEqual(await ws.create({ id: 't1' }), { ...h, reused: true });
});

test('destroy refuses uncommitted work without force, and removes the folder and a merged branch', async () => {
  const r = repo();
  const ws = worktreeWorkspace(r);
  const { path } = await ws.create({ id: 't1' });
  writeFileSync(join(path, 'f.txt'), 'edited');
  await assert.rejects(ws.destroy({ id: 't1' }), /pass --force/);
  assert.ok(existsSync(path));
  assert.deepEqual(await ws.destroy({ id: 't1' }, { force: true }), {});
  assert.equal(existsSync(path), false);
  assert.equal(git(r, 'branch', '--list', 'lr/task-t1'), '');
  await assert.rejects(ws.destroy({ id: 't1' }), /task t1 has no workspace/);
});

test("destroy keeps a branch with unmerged commits, and the next create picks the task's work up again", async () => {
  const r = repo();
  const ws = worktreeWorkspace(r);
  const { path } = await ws.create({ id: 't1' });
  writeFileSync(join(path, 'g.txt'), 'work');
  git(path, 'add', 'g.txt');
  git(path, 'commit', '-qm', 'work');
  assert.deepEqual(await ws.destroy({ id: 't1' }), { branchKept: 'lr/task-t1' });
  assert.equal(existsSync(path), false);
  const again = await ws.create({ id: 't1' });
  assert.equal(again.reused, true);
  assert.equal(readFileSync(join(again.path, 'g.txt'), 'utf8'), 'work');
});

test('a worktree folder deleted by hand is made again', async () => {
  const r = repo();
  const ws = worktreeWorkspace(r);
  const { path } = await ws.create({ id: 't1' });
  execFileSync('rm', ['-rf', path]);
  assert.equal((await ws.create({ id: 't1' })).reused, true); // the branch was still there
  assert.ok(existsSync(join(path, 'f.txt')));
});

test('bad ids, a plain folder in the way, and a switched branch are refused', async () => {
  const r = repo();
  const ws = worktreeWorkspace(r);
  for (const id of ['', '-x', '../x', 'a/b', 'a b', '.x']) await assert.rejects(ws.create({ id }), /task id/, id);
  mkdirSync(join(r, '.lamproom', 'worktrees', 'task-plain'), { recursive: true });
  await assert.rejects(ws.create({ id: 'plain' }), /is not a git worktree/);
  const { path } = await ws.create({ id: 't1' });
  git(path, 'switch', '-q', '-c', 'other');
  await assert.rejects(ws.create({ id: 't1' }), /is on other, not lr\/task-t1/);
});

test("a worktree whose .git a box rewrote is refused, not picked up or cleaned with the box's git dir", async (t) => {
  const r = repo();
  t.after(() => rmSync(r, { recursive: true, force: true }));
  const ws = worktreeWorkspace(r);
  const { path } = await ws.create({ id: 't1' });
  git(path, 'init', '-q', '--bare', 'evil');
  git(path, '--git-dir', 'evil', 'config', 'core.bare', 'false');
  writeFileSync(join(path, '.git'), 'gitdir: evil\n');
  const planted = `${join(path, '.git')} was not made by git for ${r}; a sandboxed step may have written it. Remove it and check the repo.`;
  await assert.rejects(ws.create({ id: 't1' }), { message: planted });
  await assert.rejects(ws.destroy({ id: 't1' }), /does not point back/); // git's own check
});

// A shell-script hook cannot run on Windows, so there the test would pass without proving anything.
test('adding a worktree runs no hook: a post-checkout hook that would write a marker does not run', { skip: process.platform === 'win32' }, async () => {
  const r = repo();
  const marker = join(r, '..', `HOOK-RAN-${Date.now()}`);
  writeFileSync(join(r, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  const h = await worktreeWorkspace(r).create({ id: 't1' });
  assert.equal(git(h.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'lr/task-t1');
  assert.equal(existsSync(marker), false);
});

/** `repo()` with task a made and one commit on its branch. */
async function stacked() {
  const r = repo();
  const ws = worktreeWorkspace(r);
  const a = await ws.create({ id: 'a' });
  writeFileSync(join(a.path, 'a.txt'), 'from a');
  git(a.path, 'add', 'a.txt');
  git(a.path, 'commit', '-qm', 'a work');
  return { r, ws, a };
}

test("create with `from` cuts the branch at the other task's tip and tracks it", async () => {
  const { r, ws, a } = await stacked();
  const b = await ws.create({ id: 'b' }, { from: 'a' });
  assert.deepEqual(b, { path: join(r, '.lamproom', 'worktrees', 'task-b'), branch: 'lr/task-b', reused: false });
  assert.equal(git(b.path, 'rev-parse', 'HEAD'), git(a.path, 'rev-parse', 'HEAD'));
  assert.equal(readFileSync(join(b.path, 'a.txt'), 'utf8'), 'from a');
  assert.equal(git(r, 'rev-parse', '--abbrev-ref', 'lr/task-b@{upstream}'), 'lr/task-a'); // what a later land and update read
  rmSync(r, { recursive: true, force: true });
});

test('`from` is refused when it is the task itself, not a task id, or has no branch; nothing is made', async () => {
  const { r, ws } = await stacked();
  await assert.rejects(ws.create({ id: 'b' }, { from: 'b' }), /cannot build on itself/);
  await assert.rejects(ws.create({ id: 'b' }, { from: '../a' }), /--from "\.\.\/a": use letters/);
  await assert.rejects(ws.create({ id: 'b' }, { from: '--x' }), /--from "--x": use letters/);
  await assert.rejects(ws.create({ id: 'b' }, { from: 'nope' }), /task nope has no branch lr\/task-nope to build on/);
  assert.equal(existsSync(join(r, '.lamproom', 'worktrees', 'task-b')), false);
  assert.equal(git(r, 'branch', '--list', 'lr/task-b'), '');
  rmSync(r, { recursive: true, force: true });
});

test('a workspace that exists ignores `from`, folder or only branch', async () => {
  const { r, ws, a } = await stacked();
  const own = await ws.create({ id: 'c' });
  assert.deepEqual(await ws.create({ id: 'c' }, { from: 'a' }), { ...own, reused: true });
  assert.notEqual(git(own.path, 'rev-parse', 'HEAD'), git(a.path, 'rev-parse', 'HEAD'));
  const d = await ws.create({ id: 'd' });
  writeFileSync(join(d.path, 'd.txt'), 'd');
  git(d.path, 'add', 'd.txt');
  git(d.path, 'commit', '-qm', 'd work');
  await ws.destroy({ id: 'd' }); // the folder goes, the branch with its commit stays
  const back = await ws.create({ id: 'd' }, { from: 'a' }); // branch only: picked up again, not cut again
  assert.equal(back.reused, true);
  assert.equal(git(back.path, 'log', '-1', '--format=%s'), 'd work');
  assert.equal(existsSync(join(back.path, 'a.txt')), false);
  rmSync(r, { recursive: true, force: true });
});

test('`from` names the branch in full, so a tag called lr/task-<from> is not in the way', async () => {
  const { r, ws, a } = await stacked();
  git(r, 'tag', 'lr/task-a', 'HEAD'); // the repo's own HEAD, not a's tip: the bare name is now ambiguous
  const b = await ws.create({ id: 'b' }, { from: 'a' });
  assert.equal(git(b.path, 'rev-parse', 'HEAD'), git(a.path, 'rev-parse', 'HEAD'));
  assert.equal(git(r, 'config', '--get', 'branch.lr/task-b.merge'), 'refs/heads/lr/task-a');
  rmSync(r, { recursive: true, force: true });
});

test('a failed add takes back the branch it made, so the next create cuts it again; a kept branch stays', async () => {
  const { r, a } = await stacked();
  // a folder that appears just before git adds the worktree there: git makes the branch, then refuses the folder
  const planted = (p: string) => {
    mkdirSync(p, { recursive: true });
    writeFileSync(join(p, 'x'), 'x');
  };
  await assert.rejects(worktreeWorkspace(r, planted).create({ id: 'b' }, { from: 'a' }), /git worktree add: .*already exists/);
  assert.equal(git(r, 'branch', '--list', 'lr/task-b'), '');
  assert.ok(existsSync(join(r, '.lamproom', 'worktrees', 'task-b', 'x')), 'the folder that was in the way is not touched');
  rmSync(join(r, '.lamproom', 'worktrees', 'task-b'), { recursive: true, force: true });
  const b = await worktreeWorkspace(r).create({ id: 'b' }, { from: 'a' });
  assert.equal(b.reused, false);
  assert.equal(git(b.path, 'rev-parse', 'HEAD'), git(a.path, 'rev-parse', 'HEAD'));
  assert.equal(git(r, 'config', '--get', 'branch.lr/task-b.merge'), 'refs/heads/lr/task-a');
  // a branch kept from before holds the task's work: a failed add leaves it
  const ws = worktreeWorkspace(r);
  const d = await ws.create({ id: 'd' });
  writeFileSync(join(d.path, 'd.txt'), 'd');
  git(d.path, 'add', 'd.txt');
  git(d.path, 'commit', '-qm', 'd work');
  await ws.destroy({ id: 'd' });
  await assert.rejects(worktreeWorkspace(r, planted).create({ id: 'd' }), /git worktree add: .*already exists/);
  assert.equal(git(r, 'log', '-1', '--format=%s', 'lr/task-d'), 'd work');
  rmSync(r, { recursive: true, force: true });
});

test('a branch another create made after this one looked is not this one to delete', async () => {
  const { r, a } = await stacked();
  // the other create has cut lr/task-b and not yet added its worktree
  const other = () => git(r, 'branch', 'lr/task-b', 'lr/task-a');
  await assert.rejects(worktreeWorkspace(r, other).create({ id: 'b' }, { from: 'a' }), /a branch named 'lr\/task-b' already exists/);
  assert.equal(git(r, 'rev-parse', 'lr/task-b'), git(a.path, 'rev-parse', 'HEAD'), "the other create's branch is still there");
  assert.equal(existsSync(join(r, '.lamproom', 'worktrees', 'task-b')), false);
  rmSync(r, { recursive: true, force: true });
});

test("a start whose add fails after another start took up its new branch deletes nothing: git refuses, and the other start's worktree stays", { skip: process.platform === 'win32' }, async (t) => {
  const r = repo();
  // A git first on PATH that, at this start's `worktree add`, first runs the same add as the other start, which looked
  // once this one had cut the branch (so it picked the branch up). This start's add then finds the folder taken.
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'lr-ws-git-')));
  const mark = join(bin, 'raced');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"worktree add"*) [ -e '${mark}' ] || { : > '${mark}'; '${real}' "$@"; } ;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => {
    process.env.PATH = path;
    rmSync(bin, { recursive: true, force: true });
    rmSync(r, { recursive: true, force: true });
  });
  await assert.rejects(worktreeWorkspace(r).create({ id: 'x' }), /git worktree add: /);
  process.env.PATH = path;
  assert.ok(existsSync(mark), 'the other start ran');
  const wt = join(r, '.lamproom', 'worktrees', 'task-x');
  assert.equal(git(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), 'lr/task-x', "the other start's worktree is whole, on the branch the failed start did not delete");
  assert.deepEqual(await worktreeWorkspace(r).create({ id: 'x' }), { path: wt, branch: 'lr/task-x', reused: true });
});

test('an upstream git cannot record takes back the branch it was for, so the retry tracks the other task', async () => {
  const { r } = await stacked();
  const lock = join(r, '.git', 'config.lock'); // another git writing the config: the branch is made, its upstream is not
  await assert.rejects(worktreeWorkspace(r, () => writeFileSync(lock, '')).create({ id: 'b' }, { from: 'a' }), /git branch --set-upstream-to: /);
  assert.equal(git(r, 'branch', '--list', 'lr/task-b'), '');
  rmSync(lock);
  await worktreeWorkspace(r).create({ id: 'b' }, { from: 'a' });
  assert.equal(git(r, 'config', '--get', 'branch.lr/task-b.merge'), 'refs/heads/lr/task-a');
  rmSync(r, { recursive: true, force: true });
});

test('`from` is checked before anything is written: a refused one leaves the exclude file and the registered worktrees as they were', async () => {
  const r = repo();
  git(r, 'branch', 'lr/task-a'); // a task branch, with Lamproom never run in this repo
  git(r, 'worktree', 'add', '-q', join(r, 'gone'), 'lr/task-a');
  rmSync(join(r, 'gone'), { recursive: true, force: true }); // registered, folder deleted by hand: a prune would drop it
  const file = join(r, '.git', 'info', 'exclude');
  const exclude = () => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const before = exclude();
  const registered = git(r, 'worktree', 'list', '--porcelain');
  await assert.rejects(worktreeWorkspace(r).create({ id: 'b' }, { from: 'nope' }), /task nope has no branch lr\/task-nope to build on/);
  await assert.rejects(worktreeWorkspace(r).create({ id: 'b' }, { from: '../a' }), /--from "\.\.\/a": use letters/);
  assert.equal(exclude(), before);
  assert.equal(git(r, 'worktree', 'list', '--porcelain'), registered);
  rmSync(r, { recursive: true, force: true });
});
