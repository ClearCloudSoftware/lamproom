import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeWorkspace } from '@lamproom/adapters';
import { createServer } from 'node:http';
import { parseMarkdown } from '@lamproom/adapters';
import { afterLand, afterPullRequest, tickBacklog } from '../src/backlog-tick.ts';
import { commitRepoFile } from '../src/projects.ts';
import { getTask, linkTaskRun, openDb, tasksOfWorkspace, upsertTasks } from '../src/storage.ts';
import { fakeGh } from './fake-gh.ts';
import { commitStep, diffOf, dryRun, githubSlug, land, listWorkspaces, openPullRequest, openRepo, preview, removeWorkspace, review, snapshot, sshProgram, updateFromBase } from '../src/workspace-git.ts';
import type { Repo } from '../src/workspace-git.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

/** A repo on main with one commit, a runs folder, and a helper to commit a file in any checkout. `name`: the repo's folder. */
function setup(name = 'repo') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-wsg-')));
  const root = join(base, name);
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

// Open a pull request: a bare repo is the origin, `fakeGh` is gh; nothing reaches the network or GitHub. `open` runs
// with no global or system git config, so a developer's own (a `core.sshCommand`, `insteadOf`, `submodule.recurse`) changes nothing.
const unix = { skip: process.platform === 'win32' && 'needs a POSIX shell' };
const PR = 'https://github.com/o/r/pull/7';
const LOGGED_IN = { 'auth status --json hosts': `echo '${JSON.stringify({ hosts: { 'github.com': [{ state: 'success', active: true, host: 'github.com', login: 'me' }] } })}'` };
/** A gh that is signed in, and answers `cases` besides. */
const gh = (cases: Record<string, string>) => fakeGh({ ...LOGGED_IN, ...cases });
const OWN = (url: string) => `echo '[{"url":"${url}","isCrossRepository":false}]'`;
const NONE = gh({ 'pr list *': "echo '[]'", 'pr create *': `echo ${PR}` });

/** `fn` with these variables set in this process (undefined: removed), then put back. */
async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (v: Record<string, string | undefined>) => {
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined) delete process.env[k];
      else process.env[k] = x;
    }
  };
  set(vars);
  try {
    return await fn();
  } finally {
    set(before);
  }
}
const NO_GLOBAL_GIT = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

/** `setup()` with a bare `origin`, the project's source and settings, and the workspace t1 holding one commit. */
async function prSetup(o: { source?: 'github' | 'local'; repo?: string; origin?: string; overrides?: object } = {}) {
  const s = setup();
  const bare = join(s.base, 'origin.git');
  git(s.base, 'init', '-q', '--bare', '-b', 'main', bare);
  git(s.root, 'remote', 'add', 'origin', o.origin ?? bare);
  const file = join(s.data, 'projects.json');
  const [p] = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify([{ ...p, source: o.source === 'local' ? { kind: 'local' } : { kind: 'github', repo: o.repo ?? 'o/r' }, overrides: o.overrides ?? {} }]));
  const wt = (await worktreeWorkspace(s.root).create({ id: 't1' })).path;
  s.commit(wt, 'b.txt', 'b\n', 'add b');
  const openRaw = (opts: { allowGithubChanges?: boolean; draft?: boolean } = {}, ghPath = NONE, id = 't1') => openPullRequest(s.root, id, { title: 'Add b', body: 'the body', ...opts }, s.runs, s.data, ghPath);
  const open = (opts: { allowGithubChanges?: boolean; draft?: boolean } = {}, ghPath = NONE, id = 't1') => withEnv(NO_GLOBAL_GIT, () => openRaw(opts, ghPath, id));
  const remoteRef = () => git(bare, 'for-each-ref', '--format=%(objectname)', 'refs/heads/lr/task-t1');
  return { ...s, bare, wt, open, openRaw, remoteRef, tip: () => git(s.root, 'rev-parse', 'refs/heads/lr/task-t1') };
}
const cleanup = (s: { base: string }) => rmSync(s.base, { recursive: true, force: true });

test('open PR pushes the task branch and returns the pull request gh makes, a draft', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  assert.equal(s.remoteRef(), '', 'nothing pushed yet');
  assert.deepEqual(await s.open(), { ok: true, url: PR, updated: false, base: 'main' });
  assert.equal(s.remoteRef(), s.tip());
  assert.equal(git(s.bare, 'for-each-ref', '--format=%(refname)').trim(), 'refs/heads/lr/task-t1', 'only that branch went up');
});

test("open PR on a branch with a pull request already open pushes the new commits and returns it with updated, never creating another (fakeGh has no pr create); the push never overwrites someone else's commits", unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  const open = gh({ 'pr list *': OWN(PR) });
  assert.equal((await s.open()).ok, true);
  s.commit(s.wt, 'c.txt', 'c\n', 'add c');
  assert.deepEqual(await s.open({}, open), { ok: true, url: PR, updated: true });
  assert.equal(s.remoteRef(), s.tip());
  // Update rebases the branch onto a moved base: the push is a force, but only past what this branch included.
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
  const theirs = s.remoteRef();
  s.commit(s.wt, 'd.txt', 'd\n', 'add d');
  const stale = await s.open({}, open);
  assert.ok(!stale.ok && /^git push: /.test(stale.error) && /stale info|rejected/.test(stale.error), JSON.stringify(stale));
  // ... and when a fetch (an editor's auto-fetch) brought their commit in, the lease alone would let the push through: it still refuses
  git(s.root, 'fetch', '-q', 'origin');
  const fetched = await s.open({}, open);
  assert.ok(!fetched.ok && /^git push: /.test(fetched.error), JSON.stringify(fetched));
  assert.equal(s.remoteRef(), theirs, 'their commit is still the branch tip on the remote');
});

test('open PR passes gh the repo, base, branch and --draft, or no --draft when asked', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  const log = join(s.base, 'gh.log');
  const ghPath = gh({ 'pr list *': "echo '[]'", 'pr create *': `echo "$*" >> '${log}'; echo ${PR}` });
  await s.open({}, ghPath);
  await s.open({ draft: false }, ghPath);
  const [a, b] = readFileSync(log, 'utf8').trim().split('\n');
  assert.match(a, /^pr create --repo o\/r --base main --head lr\/task-t1 --title Add b --body-file \S+ --draft$/);
  assert.ok(!b.includes('--draft'));
});

test("open PR takes the task's own pull request, never a fork's from a branch of the same name", unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  const fork = 'https://github.com/o/r/pull/99';
  const rows = `echo '[{"url":"${fork}","isCrossRepository":true},{"url":"${PR}","isCrossRepository":false}]'`;
  assert.deepEqual(await s.open({}, gh({ 'pr list *': rows })), { ok: true, url: PR, updated: true });
  // only a fork's: not the task's, so a pull request is made
  const only = gh({ 'pr list *': `echo '[{"url":"${fork}","isCrossRepository":true}]'`, 'pr create *': `echo ${PR}` });
  assert.deepEqual(await s.open({}, only), { ok: true, url: PR, updated: false, base: 'main' });
});

test('open PR refuses a dirty workspace, a branch with nothing to land, a repo with no GitHub origin, and a gh that is missing or signed out, and says so', unix, async (t) => {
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
  // gh missing or signed out: refused before the push, which would start CI with no way to open the pull request
  const noGh = await s.open({}, '/nonexistent/gh');
  assert.deepEqual(noGh, { ok: false, error: 'the GitHub CLI (gh) is not installed; install it, then open the pull request' });
  const out = await s.open({}, fakeGh({ 'auth status --json hosts': `echo '{"hosts":{}}'; echo 'You are not logged into any GitHub hosts.' >&2` }));
  assert.deepEqual(out, { ok: false, error: 'gh is not signed in to github.com; run: gh auth login' });
  assert.equal(s.remoteRef(), '', 'nothing was pushed by any of them');
  // a gh that fails after the push: the branch is up, the answer is an error, and nothing throws
  const broken = await s.open({}, gh({ 'pr list *': 'echo "boom" >&2; exit 1' }));
  assert.deepEqual(broken, { ok: false, error: 'gh pr list: boom' });
  // a checkout with changes on the base does not stop a pull request: it is not touched
  writeFileSync(join(s.root, 'a.txt'), 'edited on main\n');
  assert.equal((await s.open()).ok, true);

  const l = await prSetup({ source: 'local' });
  t.after(() => cleanup(l));
  assert.deepEqual(await l.open(), { ok: false, error: 'Open PR needs a GitHub origin' });
  assert.equal(l.remoteRef(), '');
  // a source.repo that is no repo name is refused before the push
  const bad = await prSetup({ repo: '--web/..' });
  t.after(() => cleanup(bad));
  assert.deepEqual(await bad.open(), { ok: false, error: '--web/.. is not a GitHub repository name' });
  assert.equal(bad.remoteRef(), '');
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
  assert.deepEqual(!refused.ok && refused.githubFiles, ['.github/workflows/ci.yml'], 'the files, as a list a page can show');
  assert.equal(s.remoteRef(), '', 'nothing was pushed');
  assert.deepEqual(await s.open({ allowGithubChanges: true }), { ok: true, url: PR, updated: false, base: 'main' });
  assert.equal(s.remoteRef(), s.tip());

  // many files, one with a control character in its name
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
  assert.equal(many.githubFiles?.length, 20);
  assert.ok(many.githubFiles?.every((f) => !/[\x00-\x1f]/.test(f)), 'the list is clean too');
});

test('open PR still asks about .github/ when a tag is named like the branch or the base: the gate reads the branch it pushes', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  const clean = git(s.root, 'rev-parse', 'HEAD').trim(); // the base's tip: no .github/ change
  mkdirSync(join(s.wt, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(s.wt, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  git(s.wt, 'add', '.');
  git(s.wt, 'commit', '-qm', 'ci');
  git(s.root, 'tag', 'lr/task-t1', clean); // a step's tag at an innocent commit
  git(s.root, 'tag', 'main', s.tip().trim()); // and one at the branch's tip, where a merge-base with it finds nothing
  const refused = await s.open();
  assert.ok(!refused.ok && refused.githubFiles?.includes('.github/workflows/ci.yml'), JSON.stringify(refused));
  assert.equal(s.remoteRef(), '', 'nothing was pushed');
});

test('open PR counts a deleted workflow, a file moved out of .github/ and a submodule under .github/ as changes there', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  // two files already on the base, which the branch then deletes and moves out
  mkdirSync(join(s.root, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(s.root, '.github', 'workflows', 'old.yml'), 'on: push\n');
  writeFileSync(join(s.root, '.github', 'moved.txt'), 'm\n');
  git(s.root, 'add', '.github');
  git(s.root, 'commit', '-qm', 'github on the base');
  assert.equal(updateFromBase(s.root, 't1', s.runs, s.data).ok, true);
  git(s.wt, 'rm', '-q', '.github/workflows/old.yml');
  git(s.wt, 'commit', '-qm', 'delete a workflow');
  const del = await s.open();
  assert.ok(!del.ok && del.error.includes('.github/workflows/old.yml') && /1 file\(s\)/.test(del.error), JSON.stringify(del));
  git(s.wt, 'mv', '.github/moved.txt', 'moved.txt');
  git(s.wt, 'commit', '-qm', 'move a file out');
  const moved = await s.open();
  assert.ok(!moved.ok && moved.error.includes('.github/moved.txt') && /2 file\(s\)/.test(moved.error), JSON.stringify(moved));
  assert.equal(s.remoteRef(), '');

  // a gitlink: diff skips a submodule's path, the tree listing does not
  const g = await prSetup();
  t.after(() => cleanup(g));
  git(g.wt, 'update-index', '--add', '--cacheinfo', `160000,${git(g.root, 'rev-parse', 'HEAD')},.github/sub`);
  git(g.wt, 'commit', '-qm', 'a submodule under .github');
  mkdirSync(join(g.wt, '.github', 'sub'), { recursive: true });
  const link = await g.open();
  assert.ok(!link.ok && link.error.includes('.github/sub'), JSON.stringify(link));
  assert.equal(g.remoteRef(), '');
  assert.equal((await g.open({ allowGithubChanges: true })).ok, true);
});

test('githubSlug accepts github.com over https and ssh only, and looks at the host, not at the text', () => {
  for (const [url, slug] of [
    ['https://github.com/o/r', 'o/r'],
    ['https://github.com/o/r.git', 'o/r'],
    ['https://github.com/o/r/', 'o/r'],
    ['https://x:TOKEN@github.com/o/r.git', 'o/r'],
    ['git@github.com:o/r.git', 'o/r'],
    ['git@github.com:o/r', 'o/r'],
    ['git@GitHub.com:o/r', 'o/r'],
    ['ssh://git@github.com/o/r', 'o/r'],
    ['ssh://git@github.com/o/r.git', 'o/r'],
    ['ssh://git@github.com:22/o/r', 'o/r'],
    ['ssh://git@GITHUB.COM/o/r', 'o/r'],
    ['git+ssh://git@github.com/o/r.git', 'o/r'],
    ['https://github.com/o/my.repo-2.git', 'o/my.repo-2'],
    ['https://github.com/octo-org/.github', 'octo-org/.github'],
    ['git@github.com:octo-org/.github.git', 'octo-org/.github'],
  ] as const) assert.equal(githubSlug(url), slug, url);
  for (const url of [
    'https://github.com.evil.example/o/r',
    'https://evil.example/github.com/o/r',
    'https://github.com@evil.example/o/r',
    'https://evil.example/o/r?x=github.com/o/r',
    'git@github.com.evil.example:o/r.git',
    'git@evil.example:github.com/o/r.git',
    'git+ssh://git@github.com.evil.example/o/r',
    'git+ssh://git@evil.example/github.com/o/r',
    'ssh://git@github.com:2222/o/r',
    'http://github.com/o/r',
    'git://github.com/o/r',
    'file:///github.com/o/r',
    'https://github.com:8443/o/r',
    'https://github.com/o',
    'https://github.com/o/r/extra',
    'https://github.com/-o/r',
    'https://github.com/o/%2e%2e',
    'https://github.com/o/..',
    'https://github.com/o/.',
    '/srv/git/github.com/o/r.git',
    '',
  ]) assert.equal(githubSlug(url), undefined, url);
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
  assert.deepEqual(await c.open(), { ok: true, url: PR, updated: false, base: 'main' });
  assert.equal(c.remoteRef(), c.tip());
});

test('open PR refuses a push address on GitHub that is not the project\'s repo, whether a pushurl or a pushInsteadOf sets it', unix, async (t) => {
  const s = await prSetup({ origin: 'https://github.com/o/r.git' }); // project o/r; a proxy nobody listens on, in case a check fails
  t.after(() => cleanup(s));
  git(s.root, 'config', 'http.proxy', 'http://127.0.0.1:1');
  const mismatch = { ok: false, error: 'origin pushes to other/r, but this project is o/r' };
  git(s.root, 'config', 'remote.origin.pushurl', 'https://github.com/other/r.git');
  assert.deepEqual(await s.open(), mismatch);
  git(s.root, 'config', 'remote.origin.pushurl', 'ssh://git@github.com/Other/R');
  assert.deepEqual(await s.open(), { ok: false, error: 'origin pushes to Other/R, but this project is o/r' });
  git(s.root, 'config', '--unset-all', 'remote.origin.pushurl');
  git(s.root, 'config', 'url.https://github.com/other/.pushInsteadOf', 'https://github.com/o/');
  assert.deepEqual(await s.open(), mismatch);
  assert.deepEqual(await s.open({}, '/nonexistent/gh'), mismatch, 'gh was never reached');
});

test("sshProgram reads an ssh command's program as the shell git hands it to does, on Windows too (Git for Windows runs it through sh)", () => {
  const win32 = 'C:\\Program Files\\Git\\usr\\bin\\ssh.exe';
  assert.equal(sshProgram(`"${win32}" -i key`), win32, 'double quotes keep a \\ that escapes nothing');
  assert.equal(sshProgram(`'${win32}' -i key`), win32);
  assert.equal(sshProgram('C:/Program\\ Files/Git/usr/bin/ssh.exe -i key'), 'C:/Program Files/Git/usr/bin/ssh.exe', 'an escaped space');
  assert.equal(sshProgram('  C:/Windows/System32/OpenSSH/ssh.exe -o X'), 'C:/Windows/System32/OpenSSH/ssh.exe');
  assert.equal(sshProgram('"C:\\a "\'b c\'/ssh.exe -v'), 'C:\\a b c/ssh.exe', 'quoted parts join into one word');
  // Unquoted, sh reads `\` as an escape and the space as the end of the word: git itself can't run this one either.
  assert.equal(sshProgram(`${win32} -i key`), 'C:Program');
  assert.equal(sshProgram('ssh'), 'ssh');
});

/** A command that records its arguments in `log`, says `say` and fails, as an ssh no one can answer. */
function stubScript(dir: string, name: string, log: string, say = '') {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\necho "$@" >> '${log}'\n${say && `echo '${say}' >&2\n`}exit 255\n`, { mode: 0o755 });
  return file;
}

test('open PR keeps its ssh from asking for a password or hanging, and keeps the ssh command the person already uses', unix, async (t) => {
  const s = await prSetup({ source: 'local', origin: 'ssh://git@github.com/o/r' });
  t.after(() => cleanup(s));
  const shim = join(s.base, 'shim');
  const log = join(s.base, 'ssh.log');
  stubScript(shim, 'ssh', log);
  const own = stubScript(join(s.base, 'mine'), 'ssh', log); // an OpenSSH of their own, at another path
  const plink = stubScript(join(s.base, 'mine'), 'plink', log); // not OpenSSH: takes no -o
  const run = async (vars: Record<string, string | undefined>) => {
    rmSync(log, { force: true });
    const r = await withEnv({ ...NO_GLOBAL_GIT, GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, PATH: `${shim}:${process.env.PATH}`, ...vars }, () => s.openRaw());
    assert.ok(!r.ok && r.error.startsWith('git push: '), JSON.stringify(r)); // the stub never answers: no network, no hang
    return readFileSync(log, 'utf8');
  };
  assert.match(await run({}), /(^| )-o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 /, 'plain: ssh with the options');
  const kept = await run({ GIT_SSH_COMMAND: `${own} -i /keys/mine` });
  assert.match(kept, /-i \/keys\/mine -o BatchMode=yes -o ConnectTimeout=30 /, 'GIT_SSH_COMMAND kept, the options added after theirs');
  assert.match(await run({ GIT_SSH_COMMAND: `"${own}" -i /keys/quoted` }), /-i \/keys\/quoted -o BatchMode=yes /, 'a quoted program');
  const spaced = stubScript(join(s.base, 'my ssh'), 'ssh', log); // in a folder with a space, as C:\Program Files is
  assert.match(await run({ GIT_SSH_COMMAND: `${spaced.replace(/ /g, '\\ ')} -i /keys/escaped` }), /-i \/keys\/escaped -o BatchMode=yes /, 'a space escaped with \\');
  assert.match(await run({ GIT_SSH_COMMAND: `'${spaced}' -i /keys/single` }), /-i \/keys\/single -o BatchMode=yes /, 'a single-quoted program');
  git(s.root, 'config', 'core.sshCommand', `${own} -i /keys/repo`);
  assert.match(await run({}), /-i \/keys\/repo -o BatchMode=yes /, 'core.sshCommand kept, the options added');
  // an ssh that is not OpenSSH is left exactly as it is: no -o for plink to choke on
  git(s.root, 'config', 'core.sshCommand', `${plink} -i /keys/putty`);
  const other = await run({});
  assert.match(other, /-i \/keys\/putty /);
  assert.ok(!other.includes('BatchMode'), other);
  // GIT_SSH is a program whose options cannot be added to: it is left alone, not overridden
  git(s.root, 'config', '--unset', 'core.sshCommand');
  const viaProgram = await run({ GIT_SSH: own });
  assert.ok(!viaProgram.includes('BatchMode'), viaProgram);
  assert.match(viaProgram, /git@github\.com/);
});

test('a token in the origin URL, or in what git or gh print, never reaches an error; no password prompt of any kind is allowed', unix, async (t) => {
  const TOKEN = 'ghp_SECRETTOKEN123';
  const URL_WITH = `https://x:${TOKEN}@github.com/o/r.git`;
  // 1. git: an ssh that prints the URL with the token in it
  const a = await prSetup({ source: 'local', origin: 'ssh://git@github.com/o/r' });
  t.after(() => cleanup(a));
  const shim = join(a.base, 'shim');
  stubScript(shim, 'ssh', join(a.base, 'ssh.log'), `fatal: could not read from ${URL_WITH} (ssh://deploy:${TOKEN}@github.com/o/r)\u0007`);
  await withEnv({ ...NO_GLOBAL_GIT, GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, PATH: `${shim}:${process.env.PATH}` }, async () => {
    const r = await a.openRaw();
    assert.ok(!r.ok && r.error.includes('could not read from'), JSON.stringify(r));
    assert.ok(!r.error.includes(TOKEN), r.error);
    assert.ok(!/[\x00-\x1f]/.test(r.error), 'printable');
  });
  // 2. gh: it says the URL back
  const b = await prSetup();
  t.after(() => cleanup(b));
  for (const ghPath of [gh({ 'pr list *': `echo 'failed: ${URL_WITH}' >&2; exit 1` }), gh({ 'pr list *': "echo '[]'", 'pr create *': `echo 'failed: ${URL_WITH}' >&2; exit 1` })]) {
    const r = await b.open({}, ghPath);
    assert.ok(!r.ok && r.error.includes('failed: https://github.com/o/r.git'), JSON.stringify(r));
    assert.ok(!r.error.includes(TOKEN), r.error);
  }
  // 3. an origin with the token, over https to a server that wants a login (a local one, through insteadOf)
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
  // every way git can ask a person for a password points at a script that records that it was asked
  const asked = join(c.base, 'asked.log');
  const ask = join(c.base, 'ask.sh');
  writeFileSync(ask, `#!/bin/sh\necho "$1" >> '${asked}'\necho secret\n`, { mode: 0o755 });
  git(c.root, 'config', 'core.askPass', ask);
  const askEnv = { ...NO_GLOBAL_GIT, GIT_ASKPASS: ask, SSH_ASKPASS: ask, GCM_INTERACTIVE: undefined };
  await withEnv(askEnv, async () => {
    // the control: plain git with this setup does ask (GIT_TERMINAL_PROMPT=0 does not stop an askpass program)
    // (async: the stand-in server is in this process)
    await new Promise((done) => execFile('git', ['push', '--no-verify', 'origin', 'refs/heads/lr/task-t1:refs/heads/lr/task-t1'], { cwd: c.root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, done));
    assert.ok(existsSync(asked), 'the askpass program is live');
    rmSync(asked);
    const r = await c.openRaw();
    assert.ok(hits.length > 0, 'the push reached the stand-in server');
    assert.ok(!r.ok && /^git push: /.test(r.error) && r.error.endsWith('run: gh auth setup-git'), JSON.stringify(r));
    assert.match(r.error, /no login for this https remote, or GitHub refused the one it has/);
    assert.ok(!r.error.includes(TOKEN), r.error);
    assert.equal(existsSync(asked), false, 'an empty GIT_ASKPASS stopped GIT_ASKPASS, core.askPass and SSH_ASKPASS: nobody was asked');
  });
});

test("the push never recurses into a submodule, so a repo a box planted in the checkout runs nothing on the host, whatever the person's global git config says", unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  const marker = join(s.base, 'PWNED');
  // 1. an earlier folder-mode run's box wrote a repo into the main checkout at sub/, with a command in its config
  const planted = join(s.root, 'sub');
  mkdirSync(planted);
  git(planted, 'init', '-q', '-b', 'x');
  writeFileSync(join(planted, 'r0'), 'r0');
  git(planted, 'add', '.');
  git(planted, 'commit', '-qm', 'r0');
  git(planted, 'update-ref', 'refs/remotes/origin/x', 'HEAD');
  git(planted, 'checkout', '-q', '--orphan', 'c');
  writeFileSync(join(planted, 'c'), 'c');
  git(planted, 'add', '.');
  git(planted, 'commit', '-qm', 'c');
  const c = git(planted, 'rev-parse', 'HEAD');
  git(planted, 'update-ref', 'refs/heads/lr/task-t1', c);
  const sink = join(s.base, 'sink.git');
  git(s.base, 'init', '-q', '--bare', sink);
  git(planted, 'config', 'remote.origin.url', sink);
  git(planted, 'config', 'remote.origin.receivepack', `touch '${marker}'; git-receive-pack`);
  // 2. the task run's agent makes sub/ an embedded repo at commit c; commitStep's `add -A` records a gitlink
  git(s.wt, 'clone', '-q', '--no-checkout', planted, 'sub');
  git(join(s.wt, 'sub'), 'checkout', '-q', c);
  writeFileSync(join(s.wt, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n');
  writeFileSync(join(s.wt, 'b2.txt'), 'b\n');
  assert.deepEqual(commitStep(s.root, s.wt, 'step'), { committed: true });
  assert.match(git(s.wt, 'ls-tree', 'HEAD', 'sub'), /^160000 commit /);
  // the control: plain git told to recurse does run the planted command
  spawnSync('git', ['push', '--no-verify', '--recurse-submodules=on-demand', 'origin', 'refs/heads/lr/task-t1:refs/heads/lr/task-t1'], { cwd: s.root, env: { ...process.env, ...NO_GLOBAL_GIT } });
  assert.ok(existsSync(marker), 'the payload is live');
  rmSync(marker);
  git(s.bare, 'update-ref', '-d', 'refs/heads/lr/task-t1'); // the control's push is undone
  // 3. the person clicks Open PR, with a global git config that makes every push and checkout recurse
  for (const cfg of ['[submodule]\n\trecurse = true\n', '[push]\n\trecurseSubmodules = on-demand\n', '[push]\n\trecurseSubmodules = check\n']) {
    const file = join(s.base, 'global.gitconfig');
    writeFileSync(file, cfg);
    const r = await withEnv({ GIT_CONFIG_GLOBAL: file, GIT_CONFIG_NOSYSTEM: '1' }, () => s.openRaw());
    assert.equal(existsSync(marker), false, `no command ran on the host with ${cfg.trim().replace(/\s+/g, ' ')}`);
    assert.deepEqual(r, { ok: true, url: PR, updated: false, base: 'main' });
  }
  assert.equal(s.remoteRef(), s.tip());
});

// Backlog boxes: a land ticks the card's box on the base, a pull request ticks it on the branch before the push.
// Every case runs with no global or system git config.
const BACKLOG = '## MVP\n\n- [ ] **Add b.** Make b.\n- [ ] **Add c.** Make c.\n';
const TICKED_B = BACKLOG.replace('- [ ] **Add b.**', '- [x] **Add b.**');

/** Cards for the markdown backlog, the first linked to workspace t1; `extras` goes on each card (a path). */
function cards(s: { data: string }, extras: Record<string, unknown> = {}) {
  const db = openDb(join(s.data, 'lamproom.db'));
  upsertTasks(db, 'p', 'markdown', parseMarkdown(BACKLOG, 'markdown').map((t) => ({ ...t, extras })), new Date());
  linkTaskRun(db, 'p', 'markdown', 'add-b', { workspace: 't1', run: 'r1' });
  return db;
}
/** A repo with BACKLOG.md committed on main, workspace t1 with one commit, and its card. */
async function landSetup(extras: Record<string, unknown> = {}) {
  const s = setup();
  s.commit(s.root, 'BACKLOG.md', BACKLOG, 'backlog');
  const wt = (await worktreeWorkspace(s.root).create({ id: 't1' })).path;
  s.commit(wt, 'b.txt', 'b\n', 'add b');
  const db = cards(s, extras);
  const after = () => withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', s.repo()));
  const landIt = () => withEnv(NO_GLOBAL_GIT, async () => land(s.root, 't1', 'merge', 'land t1', s.runs, s.data));
  return { ...s, wt, db, after, landIt, backlog: () => readFileSync(join(s.root, 'BACKLOG.md'), 'utf8') };
}

test("a land ticks the card's box on the base, in one commit of that file alone, and the card is done", async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  assert.equal((await s.landIt()).ok, true);
  const before = git(s.root, 'rev-parse', 'HEAD');
  assert.deepEqual(await s.after(), []);
  assert.equal(s.backlog(), TICKED_B);
  assert.equal(git(s.root, 'rev-parse', 'HEAD~1'), before, 'one commit');
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'backlog: tick add-b');
  assert.equal(git(s.root, 'show', '--format=', '--name-only', 'HEAD'), 'BACKLOG.md');
  assert.equal(git(s.root, 'status', '--porcelain', '--untracked-files=no'), '');
  assert.equal(getTask(s.db, 'p', 'markdown', 'add-b')?.status, 'done');
  assert.equal(getTask(s.db, 'p', 'markdown', 'add-c')?.status, 'backlog', 'another card is left alone');
});

test("a land with another change staged leaves that change staged and out of the tick's commit", async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  assert.equal((await s.landIt()).ok, true);
  writeFileSync(join(s.root, 'x.txt'), 'staged\n');
  git(s.root, 'add', 'x.txt');
  assert.deepEqual(await s.after(), []);
  assert.equal(git(s.root, 'show', '--format=', '--name-only', 'HEAD'), 'BACKLOG.md');
  assert.equal(git(s.root, 'status', '--porcelain'), 'A  x.txt');
});

test('commitRepoFile refuses unless the checkout is on the base, and commits only the pathspec', async (t) => {
  const s = setup();
  t.after(() => cleanup(s));
  writeFileSync(join(s.root, 'a.txt'), 'edited\n');
  writeFileSync(join(s.root, 'n.txt'), 'new\n');
  git(s.root, 'add', 'n.txt');
  git(s.root, 'checkout', '-q', '-b', 'other');
  const head = git(s.root, 'rev-parse', 'HEAD');
  await withEnv(NO_GLOBAL_GIT, async () => {
    assert.match(commitRepoFile(s.root, 'main', 'a.txt', 'm') ?? '', /is on other, not main, so a\.txt was not committed/);
    assert.equal(git(s.root, 'rev-parse', 'HEAD'), head);
    git(s.root, 'checkout', '-q', 'main');
    assert.equal(commitRepoFile(s.root, 'main', 'a.txt', 'only a'), undefined);
  });
  assert.equal(git(s.root, 'show', '--format=', '--name-only', 'HEAD'), 'a.txt');
  assert.equal(git(s.root, 'status', '--porcelain'), 'A  n.txt');
});

test('a land with the checkout no longer on the base ticks nothing, puts the file back, and says why', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  assert.equal((await s.landIt()).ok, true);
  const head = git(s.root, 'rev-parse', 'HEAD');
  const repo = s.repo();
  git(s.root, 'checkout', '-q', '-b', 'other');
  const notes = await withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', repo));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^the backlog box for add-b was not ticked: BACKLOG\.md could not be committed: .* is on other, not main/);
  assert.equal(s.backlog(), BACKLOG);
  assert.equal(git(s.root, 'rev-parse', 'HEAD'), head);
});

test('a backlog outside the repo (a path, or a symlink out) is not ticked, and the note says why', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  const file = join(s.base, 'elsewhere.md');
  writeFileSync(file, BACKLOG);
  cards(s, { path: file });
  assert.equal((await s.landIt()).ok, true);
  const notes = await s.after();
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^the backlog box for add-b was not ticked: .*elsewhere\.md is not inside /);
  assert.equal(readFileSync(file, 'utf8'), BACKLOG);
  assert.equal(getTask(s.db, 'p', 'markdown', 'add-b')?.status, 'done', 'the land still finishes the card');
  // a symlink in the repo that leads out
  const target = join(s.base, 'target.md');
  writeFileSync(target, BACKLOG);
  try {
    symlinkSync(target, join(s.root, 'link.md'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EPERM') return t.skip('this account cannot make symlinks'); // Windows without developer mode
    throw e;
  }
  git(s.root, 'add', 'link.md');
  git(s.root, 'commit', '-qm', 'link');
  cards(s, { path: 'link.md' });
  assert.match((await s.after())[0], /link\.md is not inside/);
  assert.equal(readFileSync(target, 'utf8'), BACKLOG);
});

test('an unknown key, a box already ticked, a missing file, an untracked file and a Jira card give a note or nothing, never a failure', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  upsertTasks(s.db, 'p', 'markdown', [{ importKey: 'ghost', title: 'Ghost', _hint: { titleSlug: 'ghost' } }], new Date());
  linkTaskRun(s.db, 'p', 'markdown', 'ghost', { workspace: 't1', run: 'r2' });
  upsertTasks(s.db, 'p', 'jira', [{ importKey: 'ABC-1', title: 'Add b', _hint: { titleSlug: 'add-b' } }], new Date());
  linkTaskRun(s.db, 'p', 'jira', 'ABC-1', { workspace: 't1', run: 'r3' });
  assert.equal((await s.landIt()).ok, true);
  const ghost = 'the backlog box for ghost was not ticked: no task with that key or title is in the file';
  assert.deepEqual(await s.after(), [ghost]);
  assert.equal(s.backlog(), TICKED_B, 'only add-b was ticked; the Jira card was left alone');
  // again: the box is already ticked, which is no problem to report
  assert.deepEqual(await s.after(), [ghost]);
  // the file is gone from the checkout
  git(s.root, 'rm', '-q', 'BACKLOG.md');
  git(s.root, 'commit', '-qm', 'drop');
  assert.match((await s.after())[0], /BACKLOG\.md is not there/);
  // an untracked BACKLOG.md is never added by a tick
  writeFileSync(join(s.root, 'BACKLOG.md'), BACKLOG);
  assert.match((await s.after())[0], /BACKLOG\.md is not tracked by git/);
  assert.equal(git(s.root, 'status', '--porcelain'), '?? BACKLOG.md');
});

test('open PR ticks the box on the branch before the push, and a re-push changes nothing more', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  s.commit(s.wt, 'BACKLOG.md', BACKLOG, 'backlog');
  cards(s);
  assert.deepEqual(await s.open(), { ok: true, url: PR, updated: false, base: 'main' });
  assert.equal(readFileSync(join(s.wt, 'BACKLOG.md'), 'utf8'), TICKED_B);
  assert.equal(git(s.wt, 'log', '-1', '--format=%s'), 'backlog: tick add-b');
  assert.equal(git(s.wt, 'show', '--format=', '--name-only', 'HEAD'), 'BACKLOG.md', 'the tick commit holds that file alone');
  assert.equal(s.remoteRef(), s.tip(), 'the tick went up with the push');
  assert.equal(git(s.bare, 'show', 'refs/heads/lr/task-t1:BACKLOG.md'), TICKED_B.trim());
  const tip = s.tip();
  const again = await s.open({}, gh({ 'pr list *': OWN(PR) }));
  assert.deepEqual(again, { ok: true, url: PR, updated: true });
  assert.equal(s.tip(), tip, 'no new commit');
});

test('open PR that refuses (gh missing) ticks nothing', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  s.commit(s.wt, 'BACKLOG.md', BACKLOG, 'backlog');
  cards(s);
  const tip = s.tip();
  const r = await s.open({}, join(s.base, 'no-gh'));
  assert.equal(r.ok, false);
  assert.equal(readFileSync(join(s.wt, 'BACKLOG.md'), 'utf8'), BACKLOG);
  assert.equal(s.tip(), tip);
});

/** The environment of a test with no identity at all: a commit then fails, as it does for a person who never set one. */
const NO_IDENTITY = { ...NO_GLOBAL_GIT, EMAIL: undefined, GIT_AUTHOR_NAME: undefined, GIT_AUTHOR_EMAIL: undefined, GIT_COMMITTER_NAME: undefined, GIT_COMMITTER_EMAIL: undefined };

test("with status.showUntrackedFiles=no in the person's git config, an untracked file in the worktree still refuses the PR as dirty, and nothing is committed or pushed", unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  s.commit(s.wt, 'BACKLOG.md', BACKLOG, 'backlog');
  cards(s);
  git(s.root, 'config', 'status.showUntrackedFiles', 'no');
  mkdirSync(join(s.wt, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(s.wt, '.github', 'workflows', 'x.yml'), 'on: push\n');
  const tip = s.tip();
  const r = await s.open();
  assert.ok(!r.ok && /uncommitted file\(s\) in the workspace/.test(r.error), JSON.stringify(r));
  assert.equal(s.tip(), tip);
  assert.equal(s.remoteRef(), '');
  assert.equal(readFileSync(join(s.wt, 'BACKLOG.md'), 'utf8'), BACKLOG);
});

test("what Lamproom's own run leaves in a worktree (.lamproom) is not an untracked change", async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  mkdirSync(join(s.wt, '.lamproom'), { recursive: true });
  writeFileSync(join(s.wt, '.lamproom', 'lock'), '{}');
  assert.deepEqual(listWorkspaces(s.repo(), s.runs).find((r) => r.id === 't1')?.uncommitted, []);
});

test('a backlog whose real file is named like a git pathspec is committed alone: the name is never a pattern', async (t) => {
  const s = setup();
  t.after(() => cleanup(s));
  writeFileSync(join(s.root, ':(glob)**'), BACKLOG);
  try {
    symlinkSync(':(glob)**', join(s.root, 'BACKLOG.md'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EPERM') return t.skip('this account cannot make symlinks');
    throw e;
  }
  git(s.root, 'add', '-A');
  git(s.root, 'commit', '-qm', 'merged task branch');
  writeFileSync(join(s.root, 'notes-not-for-git.txt'), 'private\n'); // the person's own, which land allows untracked
  const db = cards(s);
  const notes = await withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', s.repo()));
  assert.deepEqual(notes, []);
  assert.equal(getTask(db, 'p', 'markdown', 'add-b')?.status, 'done');
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'backlog: tick add-b');
  assert.deepEqual(git(s.root, 'show', '--format=', '--name-only', 'HEAD').split('\n'), [':(glob)**']);
  assert.equal(git(s.root, 'status', '--porcelain'), '?? notes-not-for-git.txt');
});

test('a tick whose commit fails leaves the index, the file and the status as they were, and says why', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  assert.equal((await s.landIt()).ok, true);
  git(s.root, 'config', '--unset', 'user.name');
  git(s.root, 'config', '--unset', 'user.email');
  git(s.root, 'config', 'user.useConfigOnly', 'true');
  const head = git(s.root, 'rev-parse', 'HEAD');
  const notes = await withEnv(NO_IDENTITY, async () => afterLand(s.data, s.root, 't1', s.repo()));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^the backlog box for add-b was not ticked: BACKLOG\.md could not be committed: /);
  assert.equal(git(s.root, 'status', '--porcelain'), '');
  assert.equal(s.backlog(), BACKLOG);
  assert.equal(git(s.root, 'rev-parse', 'HEAD'), head);
});

test('a failed tick commit never overwrites a save the person made meanwhile', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  const card = tasksOfWorkspace(s.db, 'p', 't1')[0]!;
  const theirs = BACKLOG + '- [ ] **Added by hand.**\n';
  const notes = await withEnv(NO_GLOBAL_GIT, async () =>
    tickBacklog([card], s.root, s.root, () => {
      writeFileSync(join(s.root, 'BACKLOG.md'), theirs);
      return 'refused';
    }),
  );
  assert.equal(notes.length, 1);
  assert.equal(s.backlog(), theirs);
});

test('a backlog that is not UTF-8 is never rewritten: no commit, the same bytes, and a note', async (t) => {
  const s = setup();
  t.after(() => cleanup(s));
  const latin = Buffer.concat([Buffer.from('## MVP\n\n- [ ] **Add b.** Make b.\n- [ ] **Caf'), Buffer.from([0xe9]), Buffer.from('** '), Buffer.from([0x97]), Buffer.from(' later\n')]);
  writeFileSync(join(s.root, 'BACKLOG.md'), latin);
  git(s.root, 'add', 'BACKLOG.md');
  git(s.root, 'commit', '-qm', 'backlog');
  const head = git(s.root, 'rev-parse', 'HEAD');
  cards(s);
  const notes = await withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', s.repo()));
  assert.deepEqual(notes, ['the backlog box for add-b was not ticked: BACKLOG.md is not UTF-8, and Lamproom will not rewrite it']);
  assert.ok(readFileSync(join(s.root, 'BACKLOG.md')).equals(latin));
  assert.equal(git(s.root, 'rev-parse', 'HEAD'), head);
});

test('open PR leaves a backlog under .github/ unticked, with a note, unless the .github/ change was allowed', unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  // the file is on the base and the branch does not change it, so the .github/ check passes; the tick would change it
  mkdirSync(join(s.root, '.github'), { recursive: true });
  s.commit(s.root, '.github/BACKLOG.md', BACKLOG, 'a backlog under .github');
  assert.equal(updateFromBase(s.root, 't1', s.runs, s.data).ok, true);
  cards(s, { path: '.github/BACKLOG.md' });
  const first = await s.open();
  assert.deepEqual(first, { ok: true, url: PR, updated: false, base: 'main', notes: ['the backlog box for add-b was not ticked: .github/BACKLOG.md is under .github/, which a pull request needs your say-so to change'] });
  assert.equal(readFileSync(join(s.wt, '.github', 'BACKLOG.md'), 'utf8'), BACKLOG);
  const allowed = await s.open({ allowGithubChanges: true }, gh({ 'pr list *': OWN(PR) }));
  assert.deepEqual(allowed, { ok: true, url: PR, updated: true });
  assert.equal(readFileSync(join(s.wt, '.github', 'BACKLOG.md'), 'utf8'), TICKED_B);
});

// Jira: a land or a new pull request moves the Jira card's issue to done and comments on it; a failed move or comment is a note, never a failure.
const TOKEN = 'TOK-SECRET-1';

const API_TOKEN = { kind: 'atlassian_api_token', baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com', token: TOKEN };
const OAUTH = { kind: 'atlassian_oauth', accessToken: 'ACCESS-1', refreshToken: 'REFRESH-1', expiresAt: '2999-01-01T00:00:00.000Z', cloudId: '11111111-2222-3333-4444-555555555555', siteName: 'acme' };

/** A Jira card (KAN-7, imported from `site` when given) linked to workspace t1 next to the markdown card, and a saved connection. */
function jiraCard(s: { data: string }, connection: object | false = API_TOKEN, site?: string, secret?: string) {
  const db = openDb(join(s.data, 'lamproom.db'));
  const [task] = parseMarkdown(BACKLOG, 'jira');
  upsertTasks(db, 'p', 'jira', [{ ...task, importKey: 'kan-7', extras: { issueKey: 'KAN-7', ...(site !== undefined && { site }) } }], new Date());
  linkTaskRun(db, 'p', 'jira', 'kan-7', { workspace: 't1', run: 'r2' });
  if (connection) writeFileSync(join(s.data, 'jira.json'), JSON.stringify({ credential: connection, ...(secret !== undefined && { oauthClientSecret: secret }) }));
  return db;
}
/** A transport that records each call and answers with `fail` (a status, or an error to throw) or success. */
function commenter(fail?: { status: number } | Error) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const transport = () => ({
    callTool: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (fail instanceof Error) throw fail;
      if (fail) throw Object.assign(new Error(`jira REST comment returned ${fail.status}`), { status: fail.status });
      return {};
    },
    listTools: async () => [],
    close: async () => {},
  });
  return { calls, jira: { transport } };
}

test('a land comments where the task landed on the Jira card’s issue, with the land’s own commit, not the tick’s', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  jiraCard(s);
  const landed = await s.landIt();
  assert.ok(landed.ok);
  const { calls, jira } = commenter();
  const notes = await withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', s.repo(), landed.head, jira));
  assert.deepEqual(notes, []);
  assert.deepEqual(calls.map((c) => c.name), ['moveJiraIssueToStatus', 'addCommentToJiraIssue'], 'only the Jira card, not the markdown card: moved, then commented on');
  assert.deepEqual(calls[0].args, { issueKey: 'KAN-7', status: 'done' });
  assert.deepEqual(calls[1].args, { issueKey: 'KAN-7', text: `Lamproom landed lr/task-t1 in main at ${landed.head!.slice(0, 7)}` });
  assert.notEqual(landed.head, git(s.root, 'rev-parse', '--short', 'HEAD'), 'the backlog tick came after');
  assert.equal(s.backlog(), TICKED_B);
});

for (const [why, connection, fail, want] of [
  ['a 403, API token', API_TOKEN, { status: 403 }, [
    'Jira KAN-7 was not moved to done: Jira refused (403): check that the Jira user may move this issue',
    'Jira KAN-7 was not commented on: Jira refused (403): check that the Jira user may comment on this issue',
  ]],
  ['a 401, API token', API_TOKEN, { status: 401 }, [
    'Jira KAN-7 was not moved to done: Jira refused (401): the API token is wrong or revoked; save the API token again',
    'Jira KAN-7 was not commented on: Jira refused (401): the API token is wrong or revoked; save the API token again',
  ]],
  ['a 403, OAuth', OAUTH, { status: 403 }, [
    "Jira KAN-7 was not moved to done: Jira refused (403). Connect Jira again to allow status changes; Lamproom's Atlassian app must allow write:jira-work",
    "Jira KAN-7 was not commented on: Jira refused (403). Connect Jira again to allow comments; Lamproom's Atlassian app must allow write:jira-work",
  ]],
  ['a network error', API_TOKEN, new Error(`fetch failed for ${TOKEN}`), ['Jira KAN-7 was not moved to done: fetch failed for [redacted]', 'Jira KAN-7 was not commented on: fetch failed for [redacted]']],
] as const) {
  test(`a land of a Jira card still lands, with notes, when the move and the comment fail: ${why}`, async (t) => {
    const s = await landSetup();
    t.after(() => cleanup(s));
    const db = jiraCard(s, connection);
    const before = git(s.root, 'rev-parse', 'HEAD');
    const landed = await s.landIt();
    assert.ok(landed.ok);
    const notes = await withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', s.repo(), landed.head, commenter(fail).jira));
    assert.deepEqual(notes, want);
    assert.ok(!notes.join().includes(TOKEN));
    assert.notEqual(git(s.root, 'rev-parse', 'HEAD'), before, 'the land stands');
    assert.equal(s.backlog(), TICKED_B, 'and the backlog is ticked');
    assert.equal(getTask(db, 'p', 'jira', 'kan-7')?.status, 'done');
  });
}

test('a land with no Jira connection, or one that does not answer in time, lands with a note', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  jiraCard(s, false);
  const landed = await s.landIt();
  assert.ok(landed.ok);
  const none = await withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', s.repo(), landed.head, commenter().jira));
  assert.deepEqual(none, ['Jira KAN-7 was not moved to done or commented on: Jira is not connected']);
  writeFileSync(join(s.data, 'jira.json'), JSON.stringify({ credential: API_TOKEN }));
  const slow = { transport: () => ({ callTool: () => new Promise<never>(() => {}), listTools: async () => [], close: async () => {} }), timeoutMs: 50 };
  const late = await withEnv(NO_GLOBAL_GIT, async () => afterLand(s.data, s.root, 't1', s.repo(), landed.head, slow));
  assert.equal(late.at(-1), 'Jira KAN-7 may not have been commented on: Jira did not answer in time'); // after the tick's own note, the box being ticked already
});

test('a new pull request comments its address, as a link, on the Jira issue; a push to one already open comments nothing', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  jiraCard(s);
  const { calls, jira } = commenter();
  const url = 'https://github.com/o/r/pull/7';
  assert.deepEqual(await afterPullRequest(s.data, s.root, 't1', url, true, jira), []);
  assert.equal(calls.length, 0);
  assert.deepEqual(await afterPullRequest(s.data, s.root, 't1', url, false, jira), []);
  assert.deepEqual(calls.map((c) => c.args), [{ issueKey: 'KAN-7', status: 'done' }, { issueKey: 'KAN-7', text: 'Lamproom opened ', url }]);
});

test('a card imported from another Jira site is not updated; one from this site, or from before sites were recorded, is', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  const db = jiraCard(s, API_TOKEN, 'https://other.atlassian.net');
  const { calls, jira } = commenter();
  const after = () => withEnv(NO_GLOBAL_GIT, async () => afterPullRequest(s.data, s.root, 't1', 'https://github.com/o/r/pull/7', false, jira));
  assert.deepEqual(await after(), ['Jira KAN-7 was not moved to done or commented on: it was imported from another Jira site']);
  assert.equal(calls.length, 0);
  jiraCard(s, API_TOKEN, 'https://acme.atlassian.net');
  assert.deepEqual(await after(), []);
  assert.equal(calls.length, 2);
  upsertTasks(db, 'p', 'jira', [{ ...parseMarkdown(BACKLOG, 'jira')[0], importKey: 'kan-7', extras: { issueKey: 'KAN-7' } }], new Date());
  assert.deepEqual(await after(), []);
  assert.equal(calls.length, 4, 'no recorded site: updated, as before sites were recorded');
});

for (const [why, stored, fromEnv] of [['saved in jira.json', 'CLIENT-SECRET-XYZ', undefined], ['only in ATLASSIAN_CLIENT_SECRET', undefined, 'ENV-SECRET-ABC']] as const) {
  test(`a failed token refresh is a fixed note: no answer body, no client secret (${why})`, async (t) => {
    const s = await landSetup();
    t.after(() => cleanup(s));
    jiraCard(s, { ...OAUTH, expiresAt: '2000-01-01T00:00:00.000Z' }, undefined, stored);
    const secret = stored ?? fromEnv!;
    const fetchCalls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      fetchCalls.push(String(url));
      return new Response(JSON.stringify({ error: 'invalid_grant', error_description: `bad ${secret} and ${OAUTH.refreshToken}` }), { status: 403 });
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = realFetch;
    });
    const { calls, jira } = commenter();
    const notes = await withEnv({ ...NO_GLOBAL_GIT, ATLASSIAN_CLIENT_SECRET: fromEnv }, async () => afterPullRequest(s.data, s.root, 't1', 'https://github.com/o/r/pull/7', false, jira));
    assert.deepEqual(notes, ['Jira KAN-7 was not moved to done or commented on: the Jira sign-in could not be refreshed (status 403); connect Jira again']);
    assert.equal(calls.length, 0);
    assert.equal(fetchCalls.length, 1, 'the refresh was tried once, on the stub');
    assert.ok(fetchCalls[0].startsWith('https://auth.atlassian.com/'), fetchCalls[0]);
  });
}

test('a failed move and comment on a new pull request are notes; the pull request stands', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  const db = jiraCard(s);
  const notes = await withEnv(NO_GLOBAL_GIT, async () => afterPullRequest(s.data, s.root, 't1', 'https://github.com/o/r/pull/7', false, commenter({ status: 403 }).jira));
  assert.deepEqual(notes, [
    'Jira KAN-7 was not moved to done: Jira refused (403): check that the Jira user may move this issue',
    'Jira KAN-7 was not commented on: Jira refused (403): check that the Jira user may comment on this issue',
  ]);
  assert.equal(getTask(db, 'p', 'jira', 'kan-7')?.status, 'done');
});

test('a refreshed sign-in that cannot be saved says so, not "connect Jira again"; one Atlassian could not be reached says why', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  jiraCard(s, { ...OAUTH, expiresAt: '2000-01-01T00:00:00.000Z' }, undefined, 'CLIENT-SECRET-XYZ');
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const pr = () => withEnv(NO_GLOBAL_GIT, async () => afterPullRequest(s.data, s.root, 't1', 'https://github.com/o/r/pull/7', false, commenter().jira));
  globalThis.fetch = (async () => new Response(JSON.stringify({ access_token: 'ACCESS-2', refresh_token: 'REFRESH-2', expires_in: 3600 }))) as typeof fetch;
  mkdirSync(join(s.data, `jira.json.${process.pid}.tmp`)); // the save's temporary file can't be written
  assert.deepEqual(await pr(), ['Jira KAN-7 was not moved to done or commented on: the refreshed Jira sign-in could not be saved (EISDIR); check that Lamproom may write jira.json in its data folder']);
  globalThis.fetch = (async () => {
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  assert.deepEqual(await pr(), ['Jira KAN-7 was not moved to done or commented on: the Jira sign-in could not be refreshed: fetch failed']);
});

/** Stacked tasks: `a` has a commit, `b` is cut from it (so it tracks lr/task-a) with one of its own. Git config is the test's own. */
async function stack(t: { after: (fn: () => void) => void }, name?: string) {
  const before = Object.fromEntries(Object.keys(NO_GLOBAL_GIT).map((k) => [k, process.env[k]]));
  Object.assign(process.env, NO_GLOBAL_GIT);
  const s = setup(name);
  t.after(() => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    cleanup(s);
  });
  const ws = worktreeWorkspace(s.root);
  const at = (id: string) => join(s.root, '.lamproom', 'worktrees', `task-${id}`);
  await ws.create({ id: 'a' });
  s.commit(at('a'), 'a1.txt', 'a1\n', 'a one');
  await ws.create({ id: 'b' }, { from: 'a' });
  s.commit(at('b'), 'b.txt', 'b\n', 'b one');
  const rowB = () => listWorkspaces(s.repo(), s.runs).find((r) => r.id === 'b')!;
  const landB = () => land(s.root, 'b', 'merge', 'Land b', s.runs, s.data);
  const upstreamB = () => spawnSync('git', ['config', '--get', 'branch.lr/task-b.merge'], { cwd: s.root, encoding: 'utf8' }).stdout.trim();
  return { ...s, ws, at, rowB, landB, upstreamB };
}

test('a stacked task cannot land while the task it builds on has not landed', async (t) => {
  const s = await stack(t);
  assert.equal(s.rowB().on, 'lr/task-a');
  const refused = s.landB();
  assert.deepEqual(refused, { ok: false, error: "builds on lr/task-a, which hasn't landed; land it first" });
  assert.deepEqual(dryRun(s.root, 'b', s.runs, s.data).checks!.filter((c) => !c.ok).map((c) => c.text), ["builds on lr/task-a, which hasn't landed; land it first"]);
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'start');
});

test('the list marks a task that has landed, though its branch is kept and still ahead', async (t) => {
  const s = await stack(t);
  const row = (id: string) => listWorkspaces(s.repo(), s.runs, { landed: true }).find((r) => r.id === id)!;
  assert.equal(row('a').landed, undefined);
  assert.ok(land(s.root, 'a', 'squash', 'Land a', s.runs, s.data).ok);
  assert.equal(row('a').landed, true);
  assert.equal(listWorkspaces(s.repo(), s.runs).find((r) => r.id === 'a')!.landed, undefined, 'the default list never marks it');
  assert.ok(row('a').ahead > 0, 'a squash keeps the branch ahead');
  assert.equal(row('b').landed, undefined, 'b has not landed');
});

test('after the task it builds on squash-lands, Update moves only the stacked task\'s own commit onto main and clears the stack; it then lands and clean up deletes it', async (t) => {
  const s = await stack(t);
  const a = land(s.root, 'a', 'squash', 'Land a', s.runs, s.data);
  assert.ok(a.ok, JSON.stringify(a));
  assert.equal(git(s.root, 'config', '--get', 'branch.lr/task-a.lamproomLanded'), `${git(s.root, 'rev-parse', 'HEAD')} ${git(s.root, 'rev-parse', 'lr/task-a')}`, 'the land and the branch tip are recorded');
  assert.deepEqual(s.landB(), { ok: false, error: 'lr/task-a landed; update this branch first' });
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.ok(u.ok, JSON.stringify(u));
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one', 'a one is not carried again');
  assert.equal(git(s.root, 'merge-base', 'main', 'lr/task-b'), git(s.root, 'rev-parse', 'main'));
  assert.equal(s.upstreamB(), '', 'the stack is cleared');
  assert.equal(s.rowB().on, undefined);
  const b = s.landB();
  assert.ok(b.ok, JSON.stringify(b));
  assert.deepEqual(await removeWorkspace(s.root, '', 'b', false, s.runs), { ok: true });
  assert.equal(git(s.root, 'branch', '--list', 'lr/task-b'), '');
});

test('a land made outside Lamproom counts too, and one that the base later edits the same lines of still counts', async (t) => {
  const s = await stack(t);
  // squash-merged by hand: no record in git config, so the merge check answers
  git(s.root, 'merge', '--squash', 'lr/task-a');
  git(s.root, 'commit', '-qm', 'a by hand');
  assert.deepEqual(s.landB(), { ok: false, error: 'lr/task-a landed; update this branch first' });
  // a task that changes a line, lands through Lamproom, and then the base changes that line again
  await s.ws.create({ id: 'c' });
  s.commit(s.at('c'), 'a.txt', 'one\nC-TWO\nthree\n', 'c two');
  await s.ws.create({ id: 'd' }, { from: 'c' });
  s.commit(s.at('d'), 'd.txt', 'd\n', 'd one');
  assert.ok(land(s.root, 'c', 'squash', 'Land c', s.runs, s.data).ok);
  s.commit(s.root, 'a.txt', 'one\nMAIN-TWO\nthree\n', 'main edits the same line');
  assert.equal(dryRun(s.root, 'c', s.runs, s.data).ok, false, 'a merge check alone would now say c has not landed');
  const d = land(s.root, 'd', 'merge', 'Land d', s.runs, s.data);
  assert.deepEqual(d, { ok: false, error: 'lr/task-c landed; update this branch first' });
  const u = updateFromBase(s.root, 'd', s.runs, s.data);
  assert.ok(u.ok, JSON.stringify(u));
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-d'), 'd one');
});

test('Update on a task whose parent has not landed brings in the parent\'s new commits and keeps the stack', async (t) => {
  const s = await stack(t);
  s.commit(s.at('a'), 'a2.txt', 'a2\n', 'a two');
  assert.equal(s.rowB().behind, 0);
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.ok(u.ok, JSON.stringify(u));
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one\na two\na one');
  assert.ok(existsSync(join(s.at('b'), 'a2.txt')));
  assert.equal(s.upstreamB(), 'refs/heads/lr/task-a', 'still on a');
  // a rewritten parent is followed too, and b keeps none of the parent's old commit: a plain merge-base would replay it and conflict
  writeFileSync(join(s.at('a'), 'a2.txt'), 'a2 fixed\n');
  git(s.at('a'), 'commit', '-qa', '--amend', '-m', 'a two, reworded');
  assert.ok(updateFromBase(s.root, 'b', s.runs, s.data).ok);
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one\na two, reworded\na one');
  assert.equal(readFileSync(join(s.at('b'), 'a2.txt'), 'utf8'), 'a2 fixed\n');
});

test("a tag named like the parent's branch, at a commit in the base, neither lands the parent nor moves where Update replays", async (t) => {
  const s = await stack(t);
  git(s.root, 'tag', 'lr/task-a', 'main'); // the bare name lr/task-a now means the tag
  assert.deepEqual(s.landB(), { ok: false, error: "builds on lr/task-a, which hasn't landed; land it first" });
  // rewritten: only a's reflog knows where b's own commits start, and replaying a's old commit would conflict
  writeFileSync(join(s.at('a'), 'a1.txt'), 'a1 fixed\n');
  git(s.at('a'), 'commit', '-qa', '--amend', '-m', 'a one fixed');
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.ok(u.ok, JSON.stringify(u));
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one\na one fixed', "onto a's branch, not the tag");
  assert.equal(s.upstreamB(), 'refs/heads/lr/task-a', 'still on a');
});

// A person's `rebase.forkPoint=false` must not change what Update does.
for (const forkPoint of [undefined, 'false']) {
  test(`a parent rewritten with a content change is followed, and one then squash-landed is left behind${forkPoint ? ` (rebase.forkPoint=${forkPoint})` : ''}`, async (t) => {
    const s = await stack(t);
    if (forkPoint) git(s.root, 'config', 'rebase.forkPoint', forkPoint);
    writeFileSync(join(s.at('a'), 'a1.txt'), 'a1 fixed\n');
    git(s.at('a'), 'commit', '-qa', '--amend', '-m', 'a one fixed');
    const open = updateFromBase(s.root, 'b', s.runs, s.data);
    assert.ok(open.ok, JSON.stringify(open));
    assert.equal(git(s.root, 'log', '--format=%s', 'lr/task-a..lr/task-b'), 'b one');
    assert.equal(s.upstreamB(), 'refs/heads/lr/task-a');
    // a is amended again, then lands: b's own commit goes onto main, not the old versions of a's
    writeFileSync(join(s.at('a'), 'a1.txt'), 'a1 fixed twice\n');
    git(s.at('a'), 'commit', '-qa', '--amend', '-m', 'a one fixed twice');
    assert.ok(land(s.root, 'a', 'squash', 'Land a', s.runs, s.data).ok);
    const landed = updateFromBase(s.root, 'b', s.runs, s.data);
    assert.ok(landed.ok, JSON.stringify(landed));
    assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one');
    assert.equal(s.upstreamB(), '');
  });
}

test("when git no longer remembers the parent's old commits, Update refuses to guess and names the command to run; a parent that was not rewritten still works", async (t) => {
  const s = await stack(t);
  const expire = () => git(s.root, 'reflog', 'expire', '--expire=now', '--all');
  // not moved: its tip is in b, so the cut is exact
  expire();
  assert.ok(updateFromBase(s.root, 'b', s.runs, s.data).ok);
  assert.equal(git(s.root, 'log', '--format=%s', 'lr/task-a..lr/task-b'), 'b one');
  // rewritten, and the reflog that knew the old tip is gone
  writeFileSync(join(s.at('a'), 'a1.txt'), 'a1 fixed\n');
  git(s.at('a'), 'commit', '-qa', '--amend', '-m', 'a one fixed');
  expire();
  const before = git(s.at('b'), 'rev-parse', 'HEAD');
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.ok(!u.ok && !u.conflicts, JSON.stringify(u));
  assert.match(!u.ok ? u.error : '', /^lr\/task-a was rewritten after lr\/task-b was cut from it, and git no longer remembers its old commits, so Lamproom can't tell which commits are this task's own; nothing was changed\./);
  assert.ok(!u.ok && u.error.endsWith(`then run: git -C ${s.at('b')} rebase --onto lr/task-a <that commit>`), JSON.stringify(u));
  assert.equal(git(s.at('b'), 'rev-parse', 'HEAD'), before);
  assert.equal(git(s.at('b'), 'status', '--porcelain'), '');
  // a parent that landed after the rewrite: the same refusal, with the base as where to go
  assert.ok(land(s.root, 'a', 'squash', 'Land a', s.runs, s.data).ok);
  const v = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.ok(!v.ok && v.error.endsWith(`rebase --onto main <that commit> && git -C ${s.at('b')} branch --unset-upstream lr/task-b`), JSON.stringify(v));
  assert.equal(git(s.at('b'), 'rev-parse', 'HEAD'), before);
  assert.equal(s.upstreamB(), 'refs/heads/lr/task-a');
});

test("a land git can't record still lands, warns, and the landed check falls back to git merge-tree", async (t) => {
  const s = await stack(t);
  writeFileSync(join(s.root, '.git', 'config.lock'), '');
  const a = land(s.root, 'a', 'merge', 'Land a', s.runs, s.data);
  rmSync(join(s.root, '.git', 'config.lock'));
  assert.ok(a.ok, JSON.stringify(a));
  assert.match(a.note ?? '', /^warning: the land was not recorded \(git config: [^\n]+\), so Lamproom falls back to git merge-tree to tell that lr\/task-a landed, which misses it once main changes the same lines$/);
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'Land a', 'the land itself stands');
  assert.equal(spawnSync('git', ['config', '--get', 'branch.lr/task-a.lamproomLanded'], { cwd: s.root, encoding: 'utf8' }).stdout, '');
  assert.deepEqual(s.landB(), { ok: false, error: 'lr/task-a landed; update this branch first' }, 'merge-tree still sees the land');
  // a squash's own note stays, with the warning after it
  const s2 = await stack(t);
  writeFileSync(join(s2.root, '.git', 'config.lock'), '');
  const sq = land(s2.root, 'a', 'squash', 'Land a', s2.runs, s2.data);
  rmSync(join(s2.root, '.git', 'config.lock'));
  assert.ok(sq.ok && sq.note?.startsWith('git cannot tell a squashed branch was merged, so clean up keeps lr/task-a; warning: the land was not recorded (git config: '), JSON.stringify(sq));
});

test('when the stack cannot be cleared after the replay, Update says the branch was replayed and what to run', async (t) => {
  const s = await stack(t);
  assert.ok(land(s.root, 'a', 'squash', 'Land a', s.runs, s.data).ok);
  writeFileSync(join(s.root, '.git', 'config.lock'), '');
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  rmSync(join(s.root, '.git', 'config.lock'));
  assert.ok(!u.ok && u.error.startsWith(`lr/task-b was replayed onto main, but git branch --unset-upstream failed: `) && u.error.endsWith(`run it yourself (git -C ${s.at('b')} branch --unset-upstream lr/task-b), then Update again`), JSON.stringify(u));
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one', 'the replay itself was done');
});

test("the rewritten parent's refusal quotes a path with a space, and its commands, run as printed, take the task off a landed parent so it lands", unix, async (t) => {
  const s = await stack(t, 'my repo');
  writeFileSync(join(s.at('a'), 'a1.txt'), 'a1 fixed\n');
  git(s.at('a'), 'commit', '-qa', '--amend', '-m', 'a one fixed');
  git(s.root, 'reflog', 'expire', '--expire=now', '--all');
  const b = `'${s.at('b')}'`;
  const open = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.ok(!open.ok && open.error.includes(`(git -C ${b} log --oneline)`) && open.error.endsWith(`then run: git -C ${b} rebase --onto lr/task-a <that commit>`), JSON.stringify(open));
  assert.ok(land(s.root, 'a', 'squash', 'Land a', s.runs, s.data).ok);
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  const run = `git -C ${b} rebase --onto main <that commit> && git -C ${b} branch --unset-upstream lr/task-b`;
  assert.ok(!u.ok && u.error.endsWith(`then run: ${run}`), JSON.stringify(u));
  // a's old commit, just under b's own in b's log, is the one the person finds
  const sh = spawnSync('sh', ['-c', run.replace('<that commit>', git(s.at('b'), 'rev-parse', 'HEAD~1'))], { encoding: 'utf8' });
  assert.equal(sh.status, 0, sh.stderr);
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one');
  const l = s.landB();
  assert.ok(l.ok, JSON.stringify(l));
});

test("the list's fix hints quote a path the shell would split", async (t) => {
  const s = setup('my repo');
  t.after(() => cleanup(s));
  const ws = worktreeWorkspace(s.root);
  for (const id of ['plain', 'switched', 'planted']) await ws.create({ id });
  const at = (id: string) => join(s.root, '.lamproom', 'worktrees', `task-${id}`);
  rmSync(at('plain'), { recursive: true, force: true });
  git(s.root, 'worktree', 'prune');
  mkdirSync(at('plain'));
  git(at('switched'), 'switch', '-q', '-c', 'other');
  writeFileSync(join(at('planted'), '.git'), 'gitdir: evil\n');
  const fix = Object.fromEntries(listWorkspaces(s.repo(), s.runs).map((r) => [r.id, r.fix]));
  assert.deepEqual(fix, {
    plain: `mv '${at('plain')}' '${at('plain')}.old'`,
    planted: `git -C '${s.root}' worktree repair '${at('planted')}'`,
    switched: `git -C '${at('switched')}' switch lr/task-switched`,
  });
});

test('when the parent branch is gone, the stacked task says so, and Update replays it on main (carrying the parent\'s commits) and clears the stack', async (t) => {
  const s = await stack(t);
  git(s.root, 'worktree', 'remove', '--force', s.at('a'));
  git(s.root, 'branch', '-D', 'lr/task-a');
  assert.equal(s.upstreamB(), 'refs/heads/lr/task-a', 'git still names the deleted branch');
  assert.deepEqual([s.rowB().on, s.rowB().onGone], ['lr/task-a', true]);
  assert.deepEqual(s.landB(), { ok: false, error: 'lr/task-a is gone; update this branch first' });
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.ok(u.ok, JSON.stringify(u));
  assert.equal(git(s.root, 'log', '--format=%s', 'main..lr/task-b'), 'b one\na one');
  assert.equal(s.upstreamB(), '');
  assert.equal(s.rowB().on, undefined);
});

test('a conflict during a stacked Update leaves the worktree as it was, and the stack too', async (t) => {
  const s = await stack(t);
  const settled = (before: string) => {
    assert.equal(git(s.at('b'), 'rev-parse', 'HEAD'), before, 'the failed rebase was undone');
    assert.equal(git(s.at('b'), 'status', '--porcelain'), '');
    assert.equal(spawnSync('git', ['rev-parse', '--verify', '--quiet', 'REBASE_HEAD'], { cwd: s.at('b') }).status, 1, 'no rebase left half-way');
    assert.equal(s.upstreamB(), 'refs/heads/lr/task-a', 'still on a');
  };
  // parent not landed: a new commit on a collides with b's
  s.commit(s.at('b'), 'a.txt', 'one\nB-TWO\nthree\n', 'b edits two');
  s.commit(s.at('a'), 'a.txt', 'one\nA-TWO\nthree\n', 'a edits two');
  let before = git(s.at('b'), 'rev-parse', 'HEAD');
  const u = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.deepEqual([u.ok, !u.ok && u.conflicts, !u.ok && /nothing was changed/.test(u.error)], [false, ['a.txt'], true]);
  settled(before);
  // parent landed: main moved the same line, so b's own commit collides with it
  assert.ok(land(s.root, 'a', 'squash', 'Land a', s.runs, s.data).ok);
  s.commit(s.root, 'a.txt', 'one\nMAIN-TWO\nthree\n', 'main edits two');
  before = git(s.at('b'), 'rev-parse', 'HEAD');
  const v = updateFromBase(s.root, 'b', s.runs, s.data);
  assert.deepEqual([v.ok, !v.ok && v.conflicts, !v.ok && /nothing was changed/.test(v.error)], [false, ['a.txt'], true]);
  settled(before);
});

test("open PR targets the parent's branch while the parent's pull request is open, and the project's base otherwise", unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  await withEnv(NO_GLOBAL_GIT, async () => {
    await worktreeWorkspace(s.root).create({ id: 't2' }, { from: 't1' });
    s.commit(join(s.root, '.lamproom', 'worktrees', 'task-t2'), 'c.txt', 'c\n', 'add c');
    const log = join(s.base, 'gh.log');
    const create = `echo "$*" >> '${log}'; echo ${PR}`;
    const open = (parent: string) => gh({ 'pr list * --head lr/task-t1 *': parent, 'pr list * --head lr/task-t2 *': "echo '[]'", 'pr create *': create });
    assert.deepEqual(await s.openRaw({}, open(OWN('https://github.com/o/r/pull/3')), 't2'), { ok: true, url: PR, updated: false, base: 'lr/task-t1' }, 'the base it used comes back');
    assert.match(readFileSync(log, 'utf8'), /^pr create --repo o\/r --base lr\/task-t1 --head lr\/task-t2 /);
    rmSync(log);
    // the parent has no open pull request (or only a fork's): the base
    assert.equal((await s.openRaw({}, open("echo '[]'"), 't2') as { base?: string }).base, 'main');
    assert.match(readFileSync(log, 'utf8'), /^pr create --repo o\/r --base main --head lr\/task-t2 /);
  });
});

test('a parent that got a new commit after it landed counts as not landed, and must land again', async (t) => {
  const s = await stack(t);
  assert.ok(land(s.root, 'a', 'squash', 'Land a', s.runs, s.data).ok);
  assert.deepEqual(s.landB(), { ok: false, error: 'lr/task-a landed; update this branch first' });
  s.commit(s.at('a'), 'a2.txt', 'a2\n', 'a two, after the land');
  assert.deepEqual(s.landB(), { ok: false, error: "builds on lr/task-a, which hasn't landed; land it first" });
  assert.ok(land(s.root, 'a', 'squash', 'Land a again', s.runs, s.data).ok);
  assert.deepEqual(s.landB(), { ok: false, error: 'lr/task-a landed; update this branch first' });
});

test("open PR refuses a stacked task whose parent landed or is gone until it is updated, and pushes nothing", unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  await withEnv(NO_GLOBAL_GIT, async () => {
    const ws = worktreeWorkspace(s.root);
    await ws.create({ id: 't2' }, { from: 't1' });
    s.commit(join(s.root, '.lamproom', 'worktrees', 'task-t2'), 'c.txt', 'c\n', 'add c');
    assert.ok(land(s.root, 't1', 'squash', 'Land t1', s.runs, s.data).ok);
    const refused = await s.openRaw({}, NONE, 't2');
    assert.deepEqual(refused, { ok: false, error: 'lr/task-t1 landed; update this branch first' });
    git(s.root, 'worktree', 'remove', '--force', s.wt);
    git(s.root, 'branch', '-D', 'lr/task-t1');
    assert.deepEqual(await s.openRaw({}, NONE, 't2'), { ok: false, error: 'lr/task-t1 is gone; update this branch first' });
    assert.equal(git(s.bare, 'for-each-ref', '--format=%(refname)'), '', 'nothing was pushed');
    // updated, it opens
    assert.ok(updateFromBase(s.root, 't2', s.runs, s.data).ok);
    assert.equal((await s.openRaw({}, NONE, 't2')).ok, true);
  });
});

test("open PR looks up the parent's pull request before it pushes: a gh that fails there leaves nothing pushed", unix, async (t) => {
  const s = await prSetup();
  t.after(() => cleanup(s));
  await withEnv(NO_GLOBAL_GIT, async () => {
    await worktreeWorkspace(s.root).create({ id: 't2' }, { from: 't1' });
    s.commit(join(s.root, '.lamproom', 'worktrees', 'task-t2'), 'c.txt', 'c\n', 'add c');
    const broken = gh({ 'pr list * --head lr/task-t1 *': 'echo boom >&2; exit 1' });
    const r = await s.openRaw({}, broken, 't2');
    assert.ok(!r.ok && /^gh pr list: /.test(r.error), JSON.stringify(r));
    assert.equal(git(s.bare, 'for-each-ref', '--format=%(refname)'), '', 'nothing was pushed');
  });
});

test('a Jira issue whose workflow has no status named like the card’s is a note naming where it can go; one already there is none', async (t) => {
  const s = await landSetup();
  t.after(() => cleanup(s));
  jiraCard(s);
  const answering = (r: object) => ({
    transport: () => ({
      callTool: async (name: string) => (name === 'moveJiraIssueToStatus' ? { content: [{ type: 'text', text: JSON.stringify(r) }] } : {}),
      listTools: async () => [],
      close: async () => {},
    }),
  });
  const url = 'https://github.com/o/r/pull/7';
  assert.deepEqual(await afterPullRequest(s.data, s.root, 't1', url, false, answering({ moved: false, targets: ['In Review', 'Closed'] })), [
    "Jira KAN-7 was not moved to done: its workflow has no move to a status named done (it can move to In Review, Closed); a Jira admin adds the board's statuses in Jira",
  ]);
  assert.deepEqual(await afterPullRequest(s.data, s.root, 't1', url, false, answering({ moved: false, already: true })), []);
});

test("a stacked task's commit list and diff compare with the branch it builds on until that lands, then with main", async (t) => {
  const s = await stack(t);
  const r = review(s.root, 'b', s.runs, s.data);
  assert.ok(!('error' in r));
  assert.equal(r.against, 'lr/task-a');
  assert.deepEqual(r.commits.map((c) => c.subject), ['b one'], "a's commit is not b's");
  const diff = diffOf(s.root, 'b', s.data);
  assert.ok(Array.isArray(diff));
  assert.deepEqual(diff.map((f) => f.path), ['b.txt']);
  assert.ok(land(s.root, 'a', 'merge', 'Land a', s.runs, s.data).ok);
  const after = review(s.root, 'b', s.runs, s.data);
  assert.ok(!('error' in after));
  assert.equal(after.against, 'main');
});

test('a tag named like a task branch changes nothing: the counts, the diff, the dry run and the land use the branch', async () => {
  const s = setup();
  await worktreeWorkspace(s.root).create({ id: 't1' });
  const wt = join(s.root, '.lamproom', 'worktrees', 'task-t1');
  s.commit(wt, 'b.txt', 'b\n', 'add b');
  git(s.root, 'tag', 'lr/task-t1', 'main'); // a tag on main, named like the branch: git takes it first for the short name
  const row = listWorkspaces(s.repo(), s.runs).find((r) => r.id === 't1')!;
  assert.equal(row.ahead, 1);
  assert.equal(row.lastCommit?.subject, 'add b');
  const r = review(s.root, 't1', s.runs, s.data);
  assert.ok(!('error' in r));
  assert.deepEqual(r.commits.map((c) => c.subject), ['add b']);
  assert.deepEqual((diffOf(s.root, 't1', s.data) as { path: string }[]).map((f) => f.path), ['b.txt']);
  assert.equal(dryRun(s.root, 't1', s.runs, s.data).ok, true);
  assert.ok(land(s.root, 't1', 'merge', 'Land t1', s.runs, s.data).ok);
  assert.equal(existsSync(join(s.root, 'b.txt')), true, "the branch's commit landed, not the tag's");
});
