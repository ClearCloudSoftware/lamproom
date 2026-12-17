import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeWorkspace } from '../../../packages/adapters/src/workspace/worktree.ts';
import { processStart } from '../../../packages/cli/src/flow-exec.ts';
import { apiKey } from '../flows/key.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-wslist-')));
after(() => rmSync(base, { recursive: true, force: true }));
const data = join(base, 'data');
mkdirSync(data);
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(base, 'runs');
const { GET } = await import('./route.ts');

const root = join(base, 'repo');
mkdirSync(root);
git(root, 'init', '-q', '-b', 'main');
writeFileSync(join(root, 'a.txt'), 'one\n');
git(root, 'add', '.');
git(root, 'commit', '-qm', 'start');
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'repo', slug: 'repo', repoPath: root, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} }]));

const list = async (query: string) => {
  const res = await GET(new Request(`http://localhost:3000/api/workspaces?folder=${encodeURIComponent(root)}${query}`, { headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }));
  assert.equal(res.status, 200);
  return ((await res.json()) as { rows: Array<{ id: string; landed?: true }> }).rows;
};

test('the list marks the tasks whose work is in the base only when asked with ?landed=1', async () => {
  const wt = join(root, '.lamproom', 'worktrees', 'task-t1');
  await worktreeWorkspace(root).create({ id: 't1' });
  writeFileSync(join(wt, 'b.txt'), 'b\n');
  git(wt, 'add', '.');
  git(wt, 'commit', '-qm', 'b');
  assert.deepEqual((await list('&landed=1')).map((r) => r.landed), [undefined], 'not landed yet');
  git(root, 'merge', '--squash', 'lr/task-t1');
  git(root, 'commit', '-qm', 'land t1');
  assert.deepEqual((await list('&landed=1')).map((r) => r.landed), [true]);
  assert.deepEqual((await list('')).map((r) => r.landed), [undefined], 'the plain list, which the Workspaces page polls, never marks it');
  assert.deepEqual((await list('&landed=0')).map((r) => r.landed), [undefined]);
});

test('a row carries its preview (without the pid check), and the list says whether the base branch has an app command', async (t) => {
  const get = async () => (await (await GET(new Request(`http://localhost:3000/api/workspaces?folder=${encodeURIComponent(root)}`, { headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }))).json()) as { appCommand: string | null; rows: Array<{ id: string; preview?: Record<string, unknown> }> };
  assert.deepEqual(await get().then((r) => [r.appCommand, r.rows.map((x) => x.preview)]), [null, [undefined]]);
  const app = spawn('sleep', ['60']);
  t.after(() => app.kill());
  mkdirSync(join(data, 'previews', 'p'), { recursive: true });
  writeFileSync(join(data, 'previews', 'p', 't1.json'), JSON.stringify({ pid: app.pid, state: 'ready', url: 'http://127.0.0.1:4321', startedAt: 'now', filesAtStart: 1, pidStart: processStart(app.pid!) }));
  writeFileSync(join(root, '.lamproom.yaml'), 'app:\n  command: "npm run dev"\n');
  git(root, 'add', '.lamproom.yaml');
  git(root, 'commit', '-qm', 'app');
  const r = await get();
  assert.equal(r.appCommand, 'npm run dev');
  assert.deepEqual(r.rows[0].preview, { pid: app.pid, state: 'ready', url: 'http://127.0.0.1:4321', startedAt: 'now', filesAtStart: 1 });
});
