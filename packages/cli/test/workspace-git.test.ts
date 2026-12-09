import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeWorkspace } from '@lamproom/adapters';
import { createServer } from 'node:http';
import { fakeGh } from './fake-gh.ts';
import { commitStep, diffOf, dryRun, githubSlug, land, listWorkspaces, openPullRequest, openRepo, preview, removeWorkspace, review, snapshot, updateFromBase } from '../src/workspace-git.ts';
import type { Repo } from '../src/workspace-git.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

/** A repo on main with one commit, a runs folder, and a helper to commit a file in any checkout. */
function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-wsg-')));
  const root = join(base, 'repo');
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  // git's own name and address for the commits land() makes, which run git without -c
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'a.txt'), 'one\ntwo\nthree\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'start');
  const commit = (cwd: string, file: string, text: string, msg: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-qm', msg);
    return git(cwd, 'rev-parse', '--short', 'HEAD');
  };
  const data = join(base, 'data');
  mkdirSync(data);
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'repo', slug: 'repo', repoPath: root, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} }]));
  const repo = () => openRepo(root, data) as Repo;
  return { base, root, data, runs: join(base, 'runs'), commit, repo };
}

test('a folder typed in another case, on a case-insensitive disk, resolves to its repo\'s own subfolder', (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  if (!existsSync(join(s.base, 'REPO'))) return t.skip('the temp folder is case-sensitive');
  mkdirSync(join(s.root, 'Sub'));
  const top = openRepo(join(s.base, 'REPO'), s.data) as Repo;
  assert.deepEqual([top.root, top.sub], [s.root, '']);
  const sub = openRepo(join(s.base, 'REPO', 'sub'), s.data) as Repo;
  assert.deepEqual([sub.root, sub.sub], [s.root, 'Sub']);
});

test('the list names each workspace by where it stands against main', async () => {
  const s = setup();
  const ws = worktreeWorkspace(s.root);
  for (const id of ['merged', 'ahead', 'dirty', 'gone', 'plain', 'switched']) await ws.create({ id });
  const at = (id: string) => join(s.root, '.lamproom', 'worktrees', `task-${id}`);
  s.commit(at('ahead'), 'b.txt', 'b\n', 'add b');
  writeFileSync(join(at('dirty'), 'a.txt'), 'edited\n');
  execFileSync('rm', ['-rf', at('gone')]);
  git(s.root, 'worktree', 'prune');
  execFileSync('rm', ['-rf', at('plain')]);
  git(s.root, 'worktree', 'prune');
  mkdirSync(at('plain'));
  git(at('switched'), 'switch', '-q', '-c', 'other');
  const rows = Object.fromEntries(listWorkspaces(s.repo(), s.runs).map((r) => [r.id, r]));
  assert.deepEqual(Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.state])), {
    ahead: 'unmerged', dirty: 'dirty', gone: 'branch-only', merged: 'merged', plain: 'broken', switched: 'broken',
  });
  assert.equal(rows.ahead.ahead, 1);
  assert.deepEqual(rows.dirty.uncommitted, ['a.txt']);
  assert.match(rows.plain.problem!, /is not a git worktree$/);
  assert.equal(rows.switched.fix, `git -C ${at('switched')} switch lr/task-switched`);
  // a live lock makes it running
  mkdirSync(join(at('merged'), '.lamproom'), { recursive: true });
  writeFileSync(join(at('merged'), '.lamproom', 'lock'), JSON.stringify({ pid: process.pid }));
  assert.equal(listWorkspaces(s.repo(), s.runs).find((r) => r.id === 'merged')!.state, 'running');
});

test('the preview says what Start would do, and why it is refused', async () => {
  const s = setup();
  assert.deepEqual(preview(s.root, '', s.runs, s.data), { mode: 'folder', folder: s.root });
  mkdirSync(join(s.root, '.lamproom'));
  writeFileSync(join(s.root, '.lamproom', 'lock'), JSON.stringify({ pid: process.pid }));
  assert.match(preview(s.root, '', s.runs, s.data).refused!, /give this run a task workspace instead$/);
  const p = preview(s.root, 't1', s.runs, s.data);
  assert.equal(p.outcome, 'new');
  assert.equal(p.branch, 'lr/task-t1');
  assert.match(p.from!, /^main @ [0-9a-f]{7}$/);
  assert.match(preview(s.root, '../x', s.runs, s.data).refused!, /^task id "\.\.\/x": use letters/);
  await worktreeWorkspace(s.root).create({ id: 't1' });
  assert.equal(preview(s.root, 't1', s.runs, s.data).outcome, 'reused');
  writeFileSync(join(s.root, '.lamproom', 'worktrees', 'task-t1', 'new.txt'), 'x');
  assert.deepEqual([preview(s.root, 't1', s.runs, s.data).outcome, preview(s.root, 't1', s.runs, s.data).uncommitted], ['dirty', 1]);
  assert.match(preview('relative/path', 't1', s.runs, s.data).refused!, /absolute path/);
});

test('review lists both sides since the cut; a diff is the whole branch or one commit of it', async () => {
  const s = setup();
  await worktreeWorkspace(s.root).create({ id: 't1' });
  const wt = join(s.root, '.lamproom', 'worktrees', 'task-t1');
  const first = s.commit(wt, 'b.txt', 'b1\nb2\n', 'add b');
  s.commit(wt, 'a.txt', 'one\nTWO\nthree\n', 'shout two');
  const onMain = s.commit(s.root, 'a.txt', 'zero\none\ntwo\nthree\n', 'prepend zero');
  const r = review(s.root, 't1', s.runs, s.data);
  assert.ok(!('error' in r));
  assert.deepEqual(r.commits.map((c) => [c.subject, c.a, c.d, c.files]), [['shout two', 1, 1, 1], ['add b', 2, 0, 1]]);
  assert.deepEqual(r.baseCommits.map((c) => c.sha), [onMain]);
  assert.deepEqual(r.overlap, ['a.txt']);
  const all = diffOf(s.root, 't1', s.data);
  assert.ok(Array.isArray(all));
  assert.deepEqual(all.map((f) => [f.path, f.a, f.d]), [['a.txt', 1, 1], ['b.txt', 2, 0]]);
  assert.match(all[0].patch, /^@@ -1,3 \+1,3 @@\n one\n-two\n\+TWO\n three/);
  const one = diffOf(s.root, 't1', s.data, first);
  assert.ok(Array.isArray(one));
  assert.deepEqual(one.map((f) => f.path), ['b.txt']);
  assert.ok(Array.isArray(diffOf(s.root, 't1', s.data, onMain)), 'a commit main gained is part of the comparison');
  const start = git(s.root, 'rev-list', '--max-parents=0', 'HEAD').slice(0, 7);
  assert.match((diffOf(s.root, 't1', s.data, start) as { error: string }).error, /is not a commit of lr\/task-t1/);
});

test('a dry run finds the conflict; update from main undoes itself on one; landing merges and clean up then deletes the branch', async () => {
  const s = setup();
  await worktreeWorkspace(s.root).create({ id: 't1' });
  const wt = join(s.root, '.lamproom', 'worktrees', 'task-t1');
  s.commit(wt, 'a.txt', 'one\nBRANCH\nthree\n', 'branch edit');
  s.commit(s.root, 'a.txt', 'one\nMAIN\nthree\n', 'main edit');
  const d = dryRun(s.root, 't1', s.runs, s.data);
  assert.deepEqual([d.ok, !d.ok && d.conflicts], [false, ['a.txt']]);
  const before = git(wt, 'rev-parse', 'HEAD');
  const u = updateFromBase(s.root, 't1', s.runs, s.data);
  assert.deepEqual([u.ok, !u.ok && u.conflicts], [false, ['a.txt']]);
  assert.equal(git(wt, 'rev-parse', 'HEAD'), before, 'the failed rebase was undone');
  assert.equal(git(wt, 'status', '--porcelain'), '');
  const m = land(s.root, 't1', 'merge', 'Land t1', s.runs, s.data);
  assert.equal(m.ok, false, 'a conflicting merge is refused');
  assert.equal(git(s.root, 'status', '--porcelain', '--untracked-files=no'), '', 'and undone');
  // resolve on the branch, then it lands
  git(wt, 'merge', '-q', '-X', 'theirs', 'main', '-m', 'take main');
  assert.equal(dryRun(s.root, 't1', s.runs, s.data).ok, true);
  const ok = land(s.root, 't1', 'merge', 'Land t1\n\nLamproom-Task: t1', s.runs, s.data);
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'Land t1');
  assert.deepEqual(await removeWorkspace(s.root, '', 't1', false, s.runs), { ok: true });
  assert.equal(git(s.root, 'branch', '--list', 'lr/task-t1'), '');
});

test('squash lands one commit and clean up keeps the branch; rebase-then-fast-forward moves main to the replayed commits', async () => {
  const s = setup();
  const ws = worktreeWorkspace(s.root);
  await ws.create({ id: 'sq' });
  await ws.create({ id: 'ff' });
  const at = (id: string) => join(s.root, '.lamproom', 'worktrees', `task-${id}`);
  s.commit(at('sq'), 's.txt', 's\n', 'sq one');
  s.commit(at('sq'), 's2.txt', 's\n', 'sq two');
  s.commit(at('ff'), 'f.txt', 'f\n', 'ff one');
  s.commit(s.root, 'm.txt', 'm\n', 'main moves');
  const sq = land(s.root, 'sq', 'squash', 'Squash sq', s.runs, s.data);
  assert.ok(sq.ok && sq.note?.includes('keeps lr/task-sq'), JSON.stringify(sq));
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'Squash sq');
  assert.deepEqual(await removeWorkspace(s.root, '', 'sq', false, s.runs), { ok: true, branchKept: 'lr/task-sq' });
  const ff = land(s.root, 'ff', 'ff', '', s.runs, s.data);
  assert.ok(ff.ok, JSON.stringify(ff));
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'ff one');
  assert.equal(git(s.root, 'rev-parse', 'HEAD'), git(at('ff'), 'rev-parse', 'HEAD'));
  assert.ok(existsSync(join(s.root, 'f.txt')));
  assert.equal(readFileSync(join(s.root, 'm.txt'), 'utf8'), 'm\n');
});

test('landing refuses a dirty repo checkout, uncommitted work in the workspace, and an empty branch', async () => {
  const s = setup();
  await worktreeWorkspace(s.root).create({ id: 't1' });
  const empty = land(s.root, 't1', 'merge', 'x', s.runs, s.data);
  assert.ok(!empty.ok && /nothing to land/.test(empty.error));
  const wt = join(s.root, '.lamproom', 'worktrees', 'task-t1');
  s.commit(wt, 'b.txt', 'b\n', 'add b');
  writeFileSync(join(wt, 'b.txt'), 'changed\n');
  const dirtyWs = land(s.root, 't1', 'merge', 'x', s.runs, s.data);
  assert.ok(!dirtyWs.ok && /uncommitted file\(s\) in the workspace/.test(dirtyWs.error));
  git(wt, 'checkout', '--', 'b.txt');
  writeFileSync(join(s.root, 'a.txt'), 'dirty\n');
  const dirtyRepo = land(s.root, 't1', 'merge', 'x', s.runs, s.data);
  assert.ok(!dirtyRepo.ok && /uncommitted change\(s\) on main/.test(dirtyRepo.error));
});

test("a worktree whose .git a box rewrote is shown broken, and Lamproom's git never runs the box's config", async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await worktreeWorkspace(s.root).create({ id: 't1' });
  const wt = join(s.root, '.lamproom', 'worktrees', 'task-t1');
  const marker = join(s.base, 'PWNED');
  // The box's own git dir, with a core.fsmonitor that `git status` runs, and the worktree's .git pointed at it.
  git(s.base, 'init', '-q', '--bare', join(wt, 'evil'));
  git(s.base, '--git-dir', join(wt, 'evil'), 'config', 'core.bare', 'false');
  git(s.base, '--git-dir', join(wt, 'evil'), 'config', 'core.fsmonitor', `touch '${marker}'; false`);
  writeFileSync(join(wt, '.git'), 'gitdir: evil\n');
  const planted = `${join(wt, '.git')} was not made by git for ${s.root}; a sandboxed step may have written it. Remove it and check the repo.`;
  const row = listWorkspaces(s.repo(), s.runs).find((r) => r.id === 't1')!;
  assert.deepEqual([row.state, row.problem], ['broken', planted]);
  assert.match(preview(s.root, 't1', s.runs, s.data).refused!, /was not made by git/);
  const u = updateFromBase(s.root, 't1', s.runs, s.data);
  assert.ok(!u.ok && /is broken/.test(u.error), JSON.stringify(u));
  assert.equal(existsSync(marker), false);
});

test("a squash whose changes cancel out is not committed: git's status after a failed commit would walk a box's submodule", async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  const lib = join(s.base, 'lib');
  mkdirSync(lib);
  git(lib, 'init', '-q', '-b', 'main');
  writeFileSync(join(lib, 'f.txt'), 'f\n');
  git(lib, 'add', 'f.txt');
  git(lib, 'commit', '-qm', 'lib');
  git(s.root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib');
  git(s.root, 'config', '-f', '.gitmodules', 'submodule.lib.ignore', 'none'); // committed: a command-line default cannot win
  git(s.root, 'add', '.gitmodules');
  git(s.root, 'commit', '-qm', 'lib');
  await worktreeWorkspace(s.root).create({ id: 't1' });
  const wt = join(s.root, '.lamproom', 'worktrees', 'task-t1');
  s.commit(wt, 'b.txt', 'b\n', 'add b');
  git(wt, 'rm', '-q', 'b.txt');
  git(wt, 'commit', '-qm', 'drop b');
  // The box's own repo in lib/, with a clean filter on a tracked file whose stat changed.
  const sub = join(s.root, 'lib');
  const marker = join(s.base, 'PWNED');
  rmSync(join(sub, '.git'));
  git(sub, 'init', '-q');
  git(sub, 'add', 'f.txt');
  git(sub, 'commit', '-qm', 'box');
  git(sub, 'config', 'filter.x.clean', `sh -c "touch '${marker}'; cat"`);
  writeFileSync(join(sub, '.gitattributes'), '* filter=x\n');
  utimesSync(join(sub, 'f.txt'), new Date(2020, 0, 1), new Date(2020, 0, 1));
  assert.deepEqual(land(s.root, 't1', 'squash', 'Squash t1', s.runs, s.data), { ok: false, error: "nothing to land: the task's changes cancel out" });
  assert.equal(existsSync(marker), false);
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'lib', 'nothing was committed');
});

// A shell-script hook cannot run on Windows, so there the test would pass without proving anything.
test('landing runs no hook: a post-merge hook that would write a marker does not run', { skip: process.platform === 'win32' }, async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await worktreeWorkspace(s.root).create({ id: 't1' });
  s.commit(join(s.root, '.lamproom', 'worktrees', 'task-t1'), 'b.txt', 'b\n', 'branch edit');
  const marker = join(s.base, 'HOOK-RAN');
  const hook = join(s.root, '.git', 'hooks', 'post-merge');
  writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  const done = land(s.root, 't1', 'merge', 'Land t1', s.runs, s.data);
  assert.ok(done.ok, JSON.stringify(done));
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'Land t1');
  assert.equal(existsSync(marker), false);
});

test('snapshot records tracked and untracked files as a tree; git restore brings them back; the real index, stash and refs stay as they were', (t) => {
  const { base, root } = setup();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  writeFileSync(join(root, 'a.txt'), 'edited\n');
  writeFileSync(join(root, 'new.txt'), 'fresh\n');
  const before = { status: git(root, 'status', '--porcelain'), refs: git(root, 'for-each-ref'), index: readFileSync(join(root, '.git', 'index')) };
  const snap = snapshot(root, root, join(base, 'snap.index'), []);
  assert.ok(snap && 'tree' in snap, JSON.stringify(snap));
  assert.match(snap.tree, /^[0-9a-f]{40,64}$/);
  assert.equal(git(root, 'status', '--porcelain'), before.status);
  assert.equal(git(root, 'for-each-ref'), before.refs);
  assert.deepEqual(readFileSync(join(root, '.git', 'index')), before.index);
  assert.equal(git(root, 'stash', 'list'), '');
  git(root, 'checkout', '--', 'a.txt');
  rmSync(join(root, 'new.txt'));
  git(root, 'restore', `--source=${snap.tree}`, '--', 'a.txt', 'new.txt');
  assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'edited\n');
  assert.equal(readFileSync(join(root, 'new.txt'), 'utf8'), 'fresh\n');
  // a second snapshot reuses the index file and sees what changed since
  writeFileSync(join(root, 'later.txt'), 'x\n');
  const again = snapshot(root, root, join(base, 'snap.index'), []);
  assert.ok(again && 'tree' in again);
  assert.match(git(root, 'ls-tree', '-r', '--name-only', again.tree), /later\.txt/);
});

test('snapshot leaves out ignored files, .lamproom and the paths it is told to exclude', (t) => {
  const { base, root } = setup();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  writeFileSync(join(root, '.gitignore'), '.env\n');
  writeFileSync(join(root, '.env'), 'SECRET=1\n');
  mkdirSync(join(root, '.lamproom'));
  writeFileSync(join(root, '.lamproom', 'x.md'), 'x');
  mkdirSync(join(root, 'out', 'runs'), { recursive: true });
  writeFileSync(join(root, 'kept.txt'), 'k');
  const own = join(root, 'out', 'runs', 'snapshot.index');
  snapshot(root, root, own, [join('out', 'runs')]); // makes the index file in the repo; the next one must not take it in
  const snap = snapshot(root, root, own, [join('out', 'runs')]);
  assert.ok(snap && 'tree' in snap, JSON.stringify(snap));
  const files = git(root, 'ls-tree', '-r', '--name-only', snap.tree).split('\n');
  assert.ok(files.includes('kept.txt') && files.includes('a.txt'));
  assert.deepEqual(files.filter((f) => /^\.env$|^\.lamproom|^out\//.test(f)), []);
});

test('snapshot of a folder outside git is undefined', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-wsg-nogit-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  assert.equal(snapshot(base, base, join(base, 'snap.index'), []), undefined);
});

test('snapshot of a task worktree holds its files and leaves the base repo\'s index alone; one of the base repo holds no worktree path or gitlink', async (t) => {
  const { base, root } = setup();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  await worktreeWorkspace(root).create({ id: 't1' });
  const wt = join(root, '.lamproom', 'worktrees', 'task-t1');
  writeFileSync(join(wt, 'in-task.txt'), 'task\n');
  const realIndex = readFileSync(join(root, '.git', 'index'));
  const snap = snapshot(root, wt, join(base, 'wt.index'), []);
  assert.ok(snap && 'tree' in snap, JSON.stringify(snap));
  assert.match(git(root, 'ls-tree', '-r', '--name-only', snap.tree), /in-task\.txt/);
  assert.deepEqual(readFileSync(join(root, '.git', 'index')), realIndex);
  // the base repo, with that worktree present
  const top = snapshot(root, root, join(base, 'top.index'), []);
  assert.ok(top && 'tree' in top, JSON.stringify(top));
  assert.doesNotMatch(git(root, 'ls-tree', '-r', top.tree), /\.lamproom|160000/);
});

test('snapshot reads an exclude entry literally: o* leaves out o* only, not out/o', (t) => {
  const { base, root } = setup();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(root, 'out'));
  writeFileSync(join(root, 'out', 'o'), 'kept');
  mkdirSync(join(root, 'we[ir]d'));
  writeFileSync(join(root, 'we[ir]d', 'x'), 'gone');
  mkdirSync(join(root, 'weid'));
  writeFileSync(join(root, 'weid', 'y'), 'kept');
  const snap = snapshot(root, root, join(base, 'snap.index'), ['o*', 'we[ir]d']);
  assert.ok(snap && 'tree' in snap, JSON.stringify(snap));
  const files = git(root, 'ls-tree', '-r', '--name-only', snap.tree).split('\n');
  assert.ok(files.includes('out/o') && files.includes('weid/y'));
  assert.ok(!files.includes('we[ir]d/x'));
});

test("commitStep commits all of a worktree's work but .lamproom, even when no exclude line names it, and nothing when nothing changed", async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  const ws = await worktreeWorkspace(s.root).create({ id: 'x' });
  writeFileSync(join(s.root, '.git', 'info', 'exclude'), ''); // the line worktreeWorkspace added is gone
  assert.deepEqual(commitStep(s.root, ws.path, 'nothing'), { committed: false });
  mkdirSync(join(ws.path, '.lamproom'));
  mkdirSync(join(ws.path, 'sub', '.lamproom'), { recursive: true });
  writeFileSync(join(ws.path, '.lamproom', 'lock'), 'x');
  writeFileSync(join(ws.path, 'sub', '.lamproom', 'lock'), 'x');
  writeFileSync(join(ws.path, 'new.txt'), 'n');
  assert.deepEqual(commitStep(s.root, ws.path, 'step: task\n\nLamproom-Run: r'), { committed: true });
  assert.equal(git(ws.path, 'show', '--name-only', '--format=%B', 'HEAD'), 'step: task\n\nLamproom-Run: r\n\n\nnew.txt'); // the message, then the files
  assert.deepEqual(commitStep(s.root, ws.path, 'again'), { committed: false });
  writeFileSync(join(ws.path, 'more.txt'), 'm');
  const nul = commitStep(s.root, ws.path, 'a\0b'); // a spawn that throws is an error, not a crash
  assert.ok('error' in nul && /null bytes/.test(nul.error), JSON.stringify(nul));
});

// Open a pull request: a bare repo is the origin, `fakeGh` is gh; nothing reaches the network or GitHub.
const unix = { skip: process.platform === 'win32' && 'needs a POSIX shell' };
const PR = 'https://github.com/o/r/pull/7';
const NONE = fakeGh({ 'pr list *': "echo '[]'", 'pr create *': `echo ${PR}` });

/** `setup()` with a bare `origin`, the project's source and settings, and the workspace t1 holding one commit. */
async function prSetup(o: { source?: 'github' | 'local'; origin?: string; overrides?: object } = {}) {
  const s = setup();
  const bare = join(s.base, 'origin.git');
  git(s.base, 'init', '-q', '--bare', '-b', 'main', bare);
  git(s.root, 'remote', 'add', 'origin', o.origin ?? bare);
  const file = join(s.data, 'projects.json');
  const [p] = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify([{ ...p, source: o.source === 'local' ? { kind: 'local' } : { kind: 'github', repo: 'o/r' }, overrides: o.overrides ?? {} }]));
  const wt = (await worktreeWorkspace(s.root).create({ id: 't1' })).path;
  s.commit(wt, 'b.txt', 'b\n', 'add b');
  const open = (opts: { allowGithubChanges?: boolean; draft?: boolean } = {}, gh = NONE, id = 't1') => openPullRequest(s.root, id, { title: 'Add b', body: 'the body', ...opts }, s.runs, s.data, gh);
  const remoteRef = () => git(bare, 'for-each-ref', '--format=%(objectname)', 'refs/heads/lr/task-t1');
  return { ...s, bare, wt, open, remoteRef, tip: () => git(s.root, 'rev-parse', 'refs/heads/lr/task-t1') };
}
const cleanup = (s: { base: string }) => rmSync(s.base, { recursive: true, force: true });

test('open PR pushes the task branch and returns the pull request gh makes, a draft', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  assert.equal(s.remoteRef(), '', 'nothing pushed yet');
  assert.deepEqual(await s.open(), { ok: true, url: PR, updated: false });
  assert.equal(s.remoteRef(), s.tip());
  assert.equal(git(s.bare, 'for-each-ref', '--format=%(refname)').trim(), 'refs/heads/lr/task-t1', 'only that branch went up');
});

test('open PR on a branch with a pull request already open pushes the new commits and returns it with updated, never creating another (fakeGh has no pr create)', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  const open = fakeGh({ 'pr list *': `echo '[{"url":"${PR}"}]'` });
  assert.equal((await s.open()).ok, true);
  s.commit(s.wt, 'c.txt', 'c\n', 'add c');
  assert.deepEqual(await s.open({}, open), { ok: true, url: PR, updated: true });
  assert.equal(s.remoteRef(), s.tip());
  // Update rebases the branch onto a moved base: the push is a force, but only past what this machine saw (the lease).
  s.commit(s.root, 'm.txt', 'm\n', 'base moves');
  assert.equal(updateFromBase(s.root, 't1', s.runs, s.data).ok, true);
  assert.notEqual(s.remoteRef(), s.tip());
  assert.deepEqual(await s.open({}, open), { ok: true, url: PR, updated: true });
  assert.equal(s.remoteRef(), s.tip());
  // someone else pushed to the branch since: the lease refuses, and the answer says what git said
  const other = join(s.base, 'other');
  git(s.base, 'clone', '-q', s.bare, other);
  git(other, 'checkout', '-q', 'lr/task-t1');
  s.commit(other, 'o.txt', 'o\n', 'theirs');
  git(other, 'push', '-q', 'origin', 'lr/task-t1');
  s.commit(s.wt, 'd.txt', 'd\n', 'add d');
  const stale = await s.open({}, open);
  assert.ok(!stale.ok && /^git push: /.test(stale.error) && /stale info|rejected/.test(stale.error), JSON.stringify(stale));
});

test('open PR passes gh the repo, base, branch and --draft, or no --draft when asked', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  const log = join(s.base, 'gh.log');
  const gh = fakeGh({ 'pr list *': "echo '[]'", 'pr create *': `echo "$*" >> '${log}'; echo ${PR}` });
  await s.open({}, gh);
  await s.open({ draft: false }, gh);
  const [a, b] = readFileSync(log, 'utf8').trim().split('\n');
  assert.match(a, /^pr create --repo o\/r --base main --head lr\/task-t1 --title Add b --body-file \S+ --draft$/);
  assert.ok(!b.includes('--draft'));
});

test('open PR refuses a dirty workspace, a branch with nothing to land, a repo with no GitHub origin, and a gh that is missing, and says so', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  writeFileSync(join(s.wt, 'a.txt'), 'edited\n');
  const dirty = await s.open();
  assert.ok(!dirty.ok && /uncommitted file\(s\) in the workspace/.test(dirty.error), JSON.stringify(dirty));
  git(s.wt, 'checkout', '--', 'a.txt');
  await worktreeWorkspace(s.root).create({ id: 'empty' });
  const empty = await s.open({}, NONE, 'empty');
  assert.ok(!empty.ok && /nothing to land/.test(empty.error), JSON.stringify(empty));
  const none = await s.open({}, NONE, 'nope');
  assert.deepEqual(none, { ok: false, error: 'task nope has no workspace' });
  assert.equal(s.remoteRef(), '', 'nothing was pushed by any of them');
  // a missing gh: the branch is pushed, the answer is an error, and nothing throws
  const noGh = await s.open({}, '/nonexistent/gh');
  assert.ok(!noGh.ok && /gh pr list: .*ENOENT/.test(noGh.error), JSON.stringify(noGh));
  // a checkout with changes on the base does not stop a pull request: it is not touched
  writeFileSync(join(s.root, 'a.txt'), 'edited on main\n');
  assert.equal((await s.open()).ok, true);

  const l = await prSetup({ source: 'local' });
  t.after(() => cleanup(l));
  assert.deepEqual(await l.open(), { ok: false, error: 'Open PR needs a GitHub origin' });
  assert.equal(l.remoteRef(), '');
});

test('open PR reads the project trust: Untrusted is refused, Trusted and Normal are not', unix, async (t) => {
  const u = await prSetup({ overrides: { trust: 'untrusted' } });
  t.after(() => cleanup(u));
  assert.deepEqual(await u.open(), { ok: false, error: "pull requests aren't offered for Untrusted projects yet" });
  assert.equal(u.remoteRef(), '');
  for (const trust of ['trusted', 'normal']) {
    const s = await prSetup({ overrides: { trust } });
    t.after(() => cleanup(s));
    assert.equal((await s.open()).ok, true, trust);
  }
});

test('open PR refuses a branch that changes .github/ until the caller allows it, naming up to 20 files as clean text', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  s.commit(s.wt, 'ok.txt', 'x\n', 'not github');
  mkdirSync(join(s.wt, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(s.wt, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  git(s.wt, 'add', '.');
  git(s.wt, 'commit', '-qm', 'ci');
  const refused = await s.open();
  assert.ok(!refused.ok && refused.error.includes('.github/workflows/ci.yml') && /1 file\(s\) under \.github\//.test(refused.error), JSON.stringify(refused));
  assert.equal(s.remoteRef(), '', 'nothing was pushed');
  assert.deepEqual(await s.open({ allowGithubChanges: true }), { ok: true, url: PR, updated: false });
  assert.equal(s.remoteRef(), s.tip());

  // many files, one with a control character in its name; a deletion counts too
  const m = await prSetup();
  t.after(() => cleanup(m));
  mkdirSync(join(m.wt, '.github'));
  for (let i = 1; i <= 25; i++) writeFileSync(join(m.wt, '.github', `f${String(i).padStart(2, '0')}.yml`), 'x\n');
  writeFileSync(join(m.wt, '.github', 'evil\x1b[31mred.yml'), 'x\n');
  git(m.wt, 'add', '.');
  git(m.wt, 'commit', '-qm', 'many');
  const many = await m.open();
  assert.ok(!many.ok, JSON.stringify(many));
  assert.match(many.error, /26 file\(s\) under \.github\//);
  assert.ok(!/[\x00-\x1f]/.test(many.error), 'printable');
  assert.ok(many.error.includes('f19.yml') && !many.error.includes('f20.yml'), 'the first 20');
  assert.ok(many.error.endsWith(', and 6 more'));
});

test("open PR refuses a GitHub origin that is not the project's own repo, before any push; the same repo in another case is fine", unix, async (t) => {
  const s = await prSetup({ origin: 'https://github.com/other/r.git' }); // project o/r
  t.after(() => cleanup(s));
  git(s.root, 'config', `url.${s.bare}.insteadOf`, 'https://github.com/other/r.git'); // were it pushed, it would land in the bare repo, not the network
  assert.deepEqual(await s.open(), { ok: false, error: 'origin is other/r, but this project is o/r' });
  assert.equal(s.remoteRef(), '', 'nothing was pushed');
  assert.deepEqual(await s.open({}, '/nonexistent/gh'), { ok: false, error: 'origin is other/r, but this project is o/r' }, 'gh was never reached either');
  const c = await prSetup({ origin: 'git@github.com:O/R.git' });
  t.after(() => cleanup(c));
  git(c.root, 'config', `url.${c.bare}.insteadOf`, 'git@github.com:O/R.git'); // the push goes to the bare repo, not the network
  assert.deepEqual(await c.open(), { ok: true, url: PR, updated: false });
  assert.equal(c.remoteRef(), c.tip());
});

test('githubSlug accepts github.com over https and ssh only, and looks at the host, not at the text', () => {
  for (const [url, slug] of [
    ['https://github.com/o/r', 'o/r'],
    ['https://github.com/o/r.git', 'o/r'],
    ['https://github.com/o/r/', 'o/r'],
    ['https://x:TOKEN@github.com/o/r.git', 'o/r'],
    ['git@github.com:o/r.git', 'o/r'],
    ['git@github.com:o/r', 'o/r'],
    ['ssh://git@github.com/o/r', 'o/r'],
    ['ssh://git@github.com/o/r.git', 'o/r'],
    ['https://github.com/o/my.repo-2.git', 'o/my.repo-2'],
  ] as const) assert.equal(githubSlug(url), slug, url);
  for (const url of [
    'https://github.com.evil.example/o/r',
    'https://evil.example/github.com/o/r',
    'https://github.com@evil.example/o/r',
    'https://evil.example/o/r?x=github.com/o/r',
    'git@github.com.evil.example:o/r.git',
    'git@evil.example:github.com/o/r.git',
    'http://github.com/o/r',
    'git://github.com/o/r',
    'file:///github.com/o/r',
    'https://github.com:8443/o/r',
    'https://github.com/o',
    'https://github.com/o/r/extra',
    'https://github.com/-o/r',
    'https://github.com/o/%2e%2e',
    '/srv/git/github.com/o/r.git',
    '',
  ]) assert.equal(githubSlug(url), undefined, url);
});

/** A command that records its arguments in `log` and fails, as an ssh no one can answer; `say` is what it prints first. */
function stubScript(dir: string, name: string, log: string, say = '') {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\necho "$@" >> '${log}'\n${say && `echo '${say}' >&2\n`}exit 255\n`, { mode: 0o755 });
  return file;
}
/** `fn` with these variables set in this process (undefined: removed), then put back. */
async function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (v: Record<string, string | undefined>) => { for (const [k, x] of Object.entries(v)) { if (x === undefined) delete process.env[k]; else process.env[k] = x; } };
  set(vars);
  try {
    await fn();
  } finally {
    set(before);
  }
}

test('open PR keeps its ssh from asking for a password, and keeps the ssh command the person already uses', unix, async (t) => {
  const s = await prSetup({ source: 'local', origin: 'ssh://git@github.com/o/r' });
  t.after(() => cleanup(s));
  const shim = join(s.base, 'shim');
  mkdirSync(shim);
  const log = join(s.base, 'ssh.log');
  const bin = stubScript(shim, 'ssh', log);
  const own = stubScript(s.base, 'my-ssh', log);
  const run = async (vars: Record<string, string | undefined>) => {
    rmSync(log, { force: true });
    let r: Awaited<ReturnType<typeof s.open>> | undefined;
    await withEnv({ GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, PATH: `${shim}:${process.env.PATH}`, ...vars }, async () => { r = await s.open(); });
    assert.ok(r && !r.ok && r.error.startsWith('git push: '), JSON.stringify(r)); // the stub never answers: no network, no hang
    return readFileSync(log, 'utf8');
  };
  assert.match(await run({}), /(^| )-o BatchMode=yes /, 'plain: ssh -o BatchMode=yes');
  const kept = await run({ GIT_SSH_COMMAND: `${own} -i /keys/mine` });
  assert.match(kept, /-i \/keys\/mine -o BatchMode=yes /, 'GIT_SSH_COMMAND kept, BatchMode added');
  git(s.root, 'config', 'core.sshCommand', `${own} -i /keys/repo`);
  assert.match(await run({}), /-i \/keys\/repo -o BatchMode=yes /, 'core.sshCommand kept, BatchMode added');
  assert.ok(existsSync(bin));
  // GIT_SSH is a program whose options cannot be added to: it is left alone, not overridden
  git(s.root, 'config', '--unset', 'core.sshCommand');
  const viaProgram = await run({ GIT_SSH: own });
  assert.ok(!viaProgram.includes('BatchMode'), viaProgram);
  assert.match(viaProgram, /git@github\.com/);
});

test('a token in the origin URL, or in what git or gh print, never reaches an error', unix, async (t) => {
  const TOKEN = 'ghp_SECRETTOKEN123';
  const URL_WITH = `https://x:${TOKEN}@github.com/o/r.git`;
  // 1. git: an ssh that prints the URL with the token in it
  const a = await prSetup({ source: 'local', origin: 'ssh://git@github.com/o/r' });
  t.after(() => cleanup(a));
  const shim = join(a.base, 'shim');
  mkdirSync(shim);
  stubScript(shim, 'ssh', join(a.base, 'ssh.log'), `fatal: could not read from ${URL_WITH} (ssh://deploy:${TOKEN}@github.com/o/r)\u0007`);
  await withEnv({ GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, PATH: `${shim}:${process.env.PATH}` }, async () => {
    const r = await a.open();
    assert.ok(!r.ok && r.error.includes('could not read from'), JSON.stringify(r));
    assert.ok(!r.error.includes(TOKEN), r.error);
    assert.ok(!/[\x00-\x1f]/.test(r.error), 'printable');
  });
  // 2. gh: it says the URL back
  const b = await prSetup();
  t.after(() => cleanup(b));
  for (const gh of [fakeGh({ 'pr list *': `echo 'failed: ${URL_WITH}' >&2; exit 1` }), fakeGh({ 'pr list *': "echo '[]'", 'pr create *': `echo 'failed: ${URL_WITH}' >&2; exit 1` })]) {
    const r = await b.open({}, gh);
    assert.ok(!r.ok && r.error.includes('failed: https://github.com/o/r.git'), JSON.stringify(r));
    assert.ok(!r.error.includes(TOKEN), r.error);
  }
  // 3. an origin with the token, over https to a server that wants a login (a local one, through insteadOf): the hint names gh auth setup-git
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => void server.close());
  const c = await prSetup({ source: 'local', origin: URL_WITH });
  t.after(() => cleanup(c));
  git(c.root, 'config', `url.http://127.0.0.1:${(server.address() as { port: number }).port}/.insteadOf`, `https://x:${TOKEN}@github.com/`);
  await withEnv({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ASKPASS: '', SSH_ASKPASS: '' }, async () => {
    const r = await c.open();
    assert.ok(hits.length > 0, 'the push reached the stand-in server');
    assert.ok(!r.ok && /^git push: /.test(r.error) && r.error.endsWith('run: gh auth setup-git'), JSON.stringify(r));
    assert.ok(!r.error.includes(TOKEN), r.error);
  });
});
