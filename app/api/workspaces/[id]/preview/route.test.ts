import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeWorkspace } from '../../../../../packages/adapters/src/workspace/worktree.ts';
import { alive } from '../../../../../packages/cli/src/lock.ts';
import { apiKey } from '../../../flows/key.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-wspreview-')));
after(() => rmSync(base, { recursive: true, force: true }));
const data = join(base, 'data');
mkdirSync(data);
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(base, 'runs');
const { POST, DELETE, GET } = await import('./route.ts');

const root = join(base, 'repo');
mkdirSync(root);
git(root, 'init', '-q', '-b', 'main');
writeFileSync(join(root, 'a.txt'), 'one\n');
git(root, 'add', '.');
git(root, 'commit', '-qm', 'start');
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'repo', slug: 'repo', repoPath: root, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: { trust: 'trusted' } }]));
await worktreeWorkspace(root).create({ id: 't1' });
const ws = join(root, '.lamproom', 'worktrees', 'task-t1');

const headers = { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` };
const url = (query = '') => `http://localhost:3000/api/workspaces/t1/preview${query}`;
const ctx = { params: Promise.resolve({ id: 't1' }) };
const folder = `?folder=${encodeURIComponent(root)}`;
const post = (payload: unknown, h: Record<string, string> = headers) => POST(new Request(url(), { method: 'POST', body: JSON.stringify(payload), headers: h }), ctx);

const sh = process.platform === 'win32' && { skip: 'the app runs under sh' };

test('starting needs the key and a folder, and says why when there is no app command', async () => {
  assert.equal((await post({ folder: root }, { host: 'localhost:3000' })).status, 403);
  assert.equal((await post({})).status, 400);
  const no = await post({ folder: root });
  assert.deepEqual([no.status, await no.json()], [400, { error: 'Set the app command in Settings → General' }]);
});

test('POST starts the preview (starting, no pid check in the answer), GET ?log=1 gives plain text, DELETE stops it', { ...sh, timeout: 60_000 }, async () => {
  writeFileSync(join(ws, '.lamproom.yaml'), 'app:\n  command: "printf \'\\\\033[31mred\\\\033[0m\\\\n\'; sleep 60"\n');
  const res = await post({ folder: root });
  const state = await res.json();
  assert.equal(res.status, 200, JSON.stringify(state));
  assert.equal(state.state, 'starting');
  assert.ok(!('pidStart' in state), 'the process check stays on this machine');
  assert.ok(alive(state.pid));
  // the app's own colours are not sent on
  let log = '';
  for (const end = Date.now() + 20_000; !log.includes('red') && Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    log = ((await (await GET(new Request(url(`${folder}&log=1`), { headers }), ctx)).json()) as { log: string }).log;
  }
  assert.ok(log.split('\n').includes('red'), JSON.stringify(log));
  assert.ok(!log.includes('\x1b'));
  const stop = await DELETE(new Request(url(folder), { method: 'DELETE', headers }), ctx);
  const stopped = await stop.json();
  assert.deepEqual([stop.status, stopped.stopped], [200, true]);
  assert.equal(alive(state.pid), false);
  assert.deepEqual(await (await DELETE(new Request(url(folder), { method: 'DELETE', headers }), ctx)).json(), { stopped: false });
});

test('GET without ?log=1, and a folder that is no project, are refused', async () => {
  assert.equal((await GET(new Request(url(folder), { headers }), ctx)).status, 400);
  assert.equal((await GET(new Request(url('?log=1'), { headers }), ctx)).status, 422);
  assert.equal((await DELETE(new Request(url(`?folder=${encodeURIComponent(base)}`), { method: 'DELETE', headers }), ctx)).status, 422);
  assert.equal((await DELETE(new Request(url(folder), { method: 'DELETE', headers: { host: 'localhost:3000' } }), ctx)).status, 403);
});

test('a log with control characters is sent as plain text', async () => {
  const dir = join(data, 'previews', 'p');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 't1.log'), '\x1b[2K\x1b[1Gready \x1b]0;title\x07on 3000\r\nbell\x07 tab\there\n');
  const log = ((await (await GET(new Request(url(`${folder}&log=1`), { headers }), ctx)).json()) as { log: string }).log;
  assert.equal(log, 'ready on 3000\nbell tab\there');
  assert.equal(existsSync(join(dir, 't1.log')), true);
});
