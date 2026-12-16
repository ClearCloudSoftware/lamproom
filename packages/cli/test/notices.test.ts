import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addNotice, deleteBacklog, dismissNotice, listNotices } from '../src/notices.ts';
import { openDb } from '../src/storage.ts';

test('notices: added, listed per project oldest first, dismissed only in their own project', async () => {
  const db = openDb(join(await mkdtemp(join(tmpdir(), 'lr-notices-')), 'lamproom.db'));
  const a = addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file: 'planning/q1-backlog.md', location: 'repo', tasks: 31 }, new Date('2026-12-14T10:00:00Z'));
  addNotice(db, { projectId: 'p2', kind: 'delete-backlog', file: 'ingest-q1-plan.md', location: 'machine', tasks: 22 }, new Date('2026-12-14T11:00:00Z'));
  assert.deepEqual(listNotices(db, 'p1').map((n) => n.file), ['planning/q1-backlog.md']);
  assert.equal(listNotices(db).length, 2);
  assert.equal(dismissNotice(db, 'p2', a.id), false);
  assert.equal(dismissNotice(db, 'p1', a.id), true);
  assert.equal(listNotices(db, 'p1').length, 0);
});

test('notices: importing the same file again replaces its notice with the new count; another file or location adds one', async () => {
  const db = openDb(join(await mkdtemp(join(tmpdir(), 'lr-notices-')), 'lamproom.db'));
  const note = (file: string, location: 'repo' | 'machine', tasks: number) => addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file, location, tasks });
  note('BACKLOG.md', 'repo', 2);
  const again = note('BACKLOG.md', 'repo', 3);
  assert.deepEqual(listNotices(db, 'p1').map((n) => [n.id, n.tasks]), [[again.id, 3]]);
  note('docs/plan.md', 'repo', 1);
  note('BACKLOG.md', 'machine', 4);
  assert.deepEqual(listNotices(db, 'p1').map((n) => `${n.file} ${n.location} ${n.tasks}`).sort(), ['BACKLOG.md machine 4', 'BACKLOG.md repo 3', 'docs/plan.md repo 1']);
});

/** A repo on main with a committed BACKLOG.md, as a project, and a db holding its delete-backlog notice. */
async function backlogRepo(file = 'BACKLOG.md') {
  const base = realpathSync(await mkdtemp(join(tmpdir(), 'lr-notices-')));
  const repoPath = join(base, 'repo');
  mkdirSync(repoPath);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repoPath, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repoPath, 'BACKLOG.md'), '- [ ] one\n');
  writeFileSync(join(repoPath, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-qm', 'start');
  const db = openDb(join(base, 'lamproom.db'));
  const project = { id: 'p1', repoPath, baseBranch: 'main' };
  const n = addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file, location: 'repo', tasks: 1 });
  return { base, repoPath, git, db, project, n };
}

test('deleteBacklog deletes the file, commits that deletion alone on the base, and dismisses the notice', async () => {
  const r = await backlogRepo();
  writeFileSync(join(r.repoPath, 'a.txt'), 'edited\n'); // someone's own change, never in Lamproom's commit
  assert.deepEqual(deleteBacklog(r.db, r.project, r.n.id), { ok: true });
  assert.equal(existsSync(join(r.repoPath, 'BACKLOG.md')), false);
  assert.equal(r.git('show', '--format=%s', '--name-status', 'HEAD'), 'Remove BACKLOG.md; its tasks are on the Lamproom board\n\nD\tBACKLOG.md');
  assert.equal(r.git('status', '--porcelain'), 'M a.txt');
  assert.equal(listNotices(r.db, 'p1').length, 0);
});

test('deleteBacklog commits a deletion made by hand, and only dismisses when the file was never tracked or is already committed', async () => {
  const r = await backlogRepo();
  rmSync(join(r.repoPath, 'BACKLOG.md'));
  assert.deepEqual(deleteBacklog(r.db, r.project, r.n.id), { ok: true });
  assert.equal(r.git('status', '--porcelain'), '');
  assert.match(r.git('log', '-1', '--format=%s'), /^Remove BACKLOG\.md/);
  const head = r.git('rev-parse', 'HEAD');
  writeFileSync(join(r.repoPath, 'notes.md'), 'untracked\n');
  const again = addNotice(r.db, { projectId: 'p1', kind: 'delete-backlog', file: join(r.repoPath, 'notes.md'), location: 'repo', tasks: 1 });
  assert.deepEqual(deleteBacklog(r.db, r.project, again.id), { ok: true });
  assert.equal(existsSync(join(r.repoPath, 'notes.md')), false);
  assert.equal(r.git('rev-parse', 'HEAD'), head);
});

test('deleteBacklog changes nothing off the base branch, outside the repo, in .git, or for a file on this machine', async () => {
  const r = await backlogRepo();
  r.git('checkout', '-q', '-b', 'other');
  const off = deleteBacklog(r.db, r.project, r.n.id);
  assert.equal(off.ok, false);
  assert.match(!off.ok ? off.error : '', /on other, not main/);
  assert.equal(existsSync(join(r.repoPath, 'BACKLOG.md')), true);
  r.git('checkout', '-q', 'main');
  writeFileSync(join(r.base, 'outside.md'), 'x\n');
  for (const file of ['../outside.md', join(r.base, 'outside.md'), '.git/HEAD']) {
    const n = addNotice(r.db, { projectId: 'p1', kind: 'delete-backlog', file, location: 'repo', tasks: 1 });
    const out = deleteBacklog(r.db, r.project, n.id);
    assert.equal(out.ok, false, file);
  }
  assert.equal(existsSync(join(r.base, 'outside.md')), true);
  assert.equal(existsSync(join(r.repoPath, '.git', 'HEAD')), true);
  const m = addNotice(r.db, { projectId: 'p1', kind: 'delete-backlog', file: 'plan.md', location: 'machine', tasks: 1 });
  assert.equal(deleteBacklog(r.db, r.project, m.id).ok, false);
  assert.deepEqual(deleteBacklog(r.db, r.project, 'nope'), { ok: false, status: 404, error: 'no such notice; it may be dismissed already' });
  assert.equal(listNotices(r.db, 'p1').length, 5);
});
