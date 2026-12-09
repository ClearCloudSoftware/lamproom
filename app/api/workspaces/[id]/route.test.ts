import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeWorkspace } from '../../../../packages/adapters/src/workspace/worktree.ts';
import { getTask, linkTaskRun, openDb, upsertTask } from '../../../../packages/cli/src/storage.ts';
import { apiKey } from '../../flows/key.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-land-')));
const data = join(base, 'data');
mkdirSync(data);
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(base, 'runs');
const home = process.env.HOME;
const { POST } = await import('./route.ts');

const root = join(base, 'repo');
mkdirSync(root);
git(root, 'init', '-q', '-b', 'main');
git(root, 'config', 'user.name', 't'); // land() runs git without -c
git(root, 'config', 'user.email', 't@t');
git(root, 'config', 'commit.gpgsign', 'false');
writeFileSync(join(root, 'a.txt'), 'one\n');
git(root, 'add', '.');
git(root, 'commit', '-qm', 'start');
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'repo', slug: 'repo', repoPath: root, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} }]));

test('landing a workspace from a ~/ folder marks the card linked to it done', async (t) => {
  t.after(() => {
    process.env.HOME = home;
  });
  await worktreeWorkspace(root).create({ id: 't1' });
  const wt = join(root, '.lamproom', 'worktrees', 'task-t1');
  writeFileSync(join(wt, 'b.txt'), 'two\n');
  git(wt, 'add', 'b.txt');
  git(wt, 'commit', '-qm', 'branch edit');

  const db = openDb(join(data, 'lamproom.db'));
  upsertTask(db, 'p', 's', { importKey: 'k1', title: 'k1', _hint: { titleSlug: 'k1' } }, new Date('2020-01-01T00:00:00Z'));
  linkTaskRun(db, 'p', 's', 'k1', { workspace: 't1', run: 'r1' });

  process.env.HOME = base; // `~/repo` is the project's repo
  const res = await POST(
    new Request('http://localhost:3000/api/workspaces/t1', {
      method: 'POST',
      body: JSON.stringify({ action: 'land', folder: '~/repo', strategy: 'merge', message: 'Land t1' }),
      headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` },
    }),
    { params: Promise.resolve({ id: 't1' }) },
  );
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(getTask(db, 'p', 's', 'k1')?.status, 'done');
});
