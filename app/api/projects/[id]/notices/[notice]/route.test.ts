import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../../../../../packages/cli/src/db.ts';
import { addNotice, listNotices } from '../../../../../../packages/cli/src/notices.ts';
import { apiKey } from '../../../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-notice-delete-')));
process.env.LAMPROOM_DATA_DIR = data;
const { DELETE, POST } = await import('./route.ts');
const db = openDb(join(data, 'lamproom.db')); // the cached handle the route uses

const del = (id: string, notice: string) =>
  DELETE(new Request(`http://localhost:3000/api/projects/${id}/notices/${notice}`, { method: 'DELETE', headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }), {
    params: Promise.resolve({ id, notice }),
  });

test('DELETE dismisses the project’s notice, and 404s for another project’s', async () => {
  const n = addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file: 'BACKLOG.md', location: 'repo', tasks: 3 });
  assert.equal((await del('p2', n.id)).status, 404);
  const ok = await del('p1', n.id);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  assert.deepEqual(listNotices(db, 'p1'), []);
});

test('POST deletes the backlog from the project’s repo, commits that, and dismisses the notice; 404s for a project it doesn’t know', async () => {
  const repoPath = join(data, 'repo');
  mkdirSync(repoPath);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repoPath, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repoPath, 'BACKLOG.md'), '- [ ] one\n');
  git('add', '.');
  git('commit', '-qm', 'start');
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p3', name: 'r', slug: 'r', repoPath, baseBranch: 'main', defaultFlow: null, createdAt: '2026-12-16T00:00:00Z' }]));
  const n = addNotice(db, { projectId: 'p3', kind: 'delete-backlog', file: 'BACKLOG.md', location: 'repo', tasks: 1 });
  const post = (id: string) =>
    POST(new Request(`http://localhost:3000/api/projects/${id}/notices/${n.id}`, { method: 'POST', headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }), {
      params: Promise.resolve({ id, notice: n.id }),
    });
  assert.equal((await post('nope')).status, 404);
  const ok = await post('p3');
  assert.deepEqual(await ok.json(), { ok: true });
  assert.equal(existsSync(join(repoPath, 'BACKLOG.md')), false);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('log', '-1', '--format=%s'), 'Remove BACKLOG.md; its tasks are on the Lamproom board');
  assert.deepEqual(listNotices(db, 'p3'), []);
});
