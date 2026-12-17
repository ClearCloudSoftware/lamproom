import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../../../packages/cli/src/db.ts';
import { addMemories } from '../../../../packages/cli/src/memory.ts';
import { processStart } from '../../../../packages/cli/src/flow-exec.ts';
import { alive } from '../../../../packages/cli/src/lock.ts';
import { apiKey } from '../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-project-delete-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { DELETE } = await import('./route.ts');

const repo = join(data, 'repo');
const projects = () => (JSON.parse(readFileSync(join(data, 'projects.json'), 'utf8')) as { id: string }[]).map((p) => p.id);
writeFileSync(join(data, 'projects.json'), JSON.stringify([
  { id: 'busy', slug: 'busy', name: 'busy', repoPath: repo },
  { id: 'idle', slug: 'idle', name: 'idle', repoPath: join(data, 'idle') },
  { id: 'noted', slug: 'noted', name: 'noted', repoPath: join(data, 'noted') },
]));
// A run in the busy project's repo whose host (this process) is alive and whose state is not final: going.
const runDir = join(data, 'runs', '2026-12-09T10-00-00-delivery');
mkdirSync(runDir, { recursive: true });
writeFileSync(join(runDir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: repo } }));
writeFileSync(join(runDir, 'state.json'), JSON.stringify({ status: 'running', runs: [], steps: {} }));
writeFileSync(join(runDir, 'host.json'), JSON.stringify({ pid: process.pid }));

const del = (id: string, cookie = `lamproom_key=${apiKey()}`) =>
  DELETE(new Request(`http://localhost:3000/api/projects/${id}`, { method: 'DELETE', headers: { host: 'localhost:3000', cookie } }), { params: Promise.resolve({ id }) });

test('removing a project: refused without the key, 404 for an unknown one, 409 while a run is going, 200 once it is gone', async () => {
  assert.equal((await del('idle', '')).status, 403);
  assert.deepEqual(projects(), ['busy', 'idle', 'noted']);

  const none = await del('nope');
  assert.equal(none.status, 404);
  assert.deepEqual(await none.json(), { error: 'no such project' });

  const busy = await del('busy');
  assert.equal(busy.status, 409);
  assert.match((await busy.json()).error, /1 of its runs is still going/);
  assert.ok(projects().includes('busy'));

  const ok = await del('idle');
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  assert.deepEqual(projects(), ['busy', 'noted']);
});

test("a project whose memory can't be forgotten answers 500 with the reason, and stays listed", async () => {
  addMemories(data, 'noted', [{ text: 'Tests use vitest', source: { run: 'r1' } }]);
  // The handle is the cached one the route uses, so the trigger is seen there and the handle stays open.
  const db = (openDb(join(data, 'lamproom.db')) as unknown as { $client: { exec(sql: string): void } }).$client;
  db.exec("CREATE TRIGGER refuse BEFORE DELETE ON memories BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  try {
    const res = await del('noted');
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /disk full/);
    assert.ok(projects().includes('noted'));
  } finally {
    db.exec('DROP TRIGGER refuse');
  }
});

test('removing a project stops its live previews and deletes their files', async (t) => {
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'shown', slug: 'shown', name: 'shown', repoPath: join(data, 'shown') }]));
  const app = spawn('sleep', ['60']);
  t.after(() => app.kill());
  mkdirSync(join(data, 'previews', 'shown'), { recursive: true });
  writeFileSync(join(data, 'previews', 'shown', 't1.json'), JSON.stringify({ pid: app.pid, state: 'ready', url: 'http://127.0.0.1:1', startedAt: '', pidStart: processStart(app.pid!) }));
  writeFileSync(join(data, 'previews', 'shown', 't1.log'), 'hello\n');
  assert.equal((await del('shown')).status, 200);
  assert.equal(alive(app.pid!), false);
  assert.deepEqual([projects(), existsSync(join(data, 'previews', 'shown'))], [[], false]);
});
