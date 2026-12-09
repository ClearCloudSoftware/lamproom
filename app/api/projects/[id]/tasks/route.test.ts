import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finishWorkspaceTask, getTask, linkTaskRun, openDb, upsertTask } from '../../../../../packages/cli/src/storage.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-tasks-settle-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { GET } = await import('./route.ts');

writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', slug: 'repo', name: 'repo', repoPath: join(data, 'repo') }]));
const db = openDb(join(data, 'lamproom.db'));
const run = (name: string, status?: string) => {
  const dir = join(data, 'runs', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), '{}');
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid })); // this process: a live host
  if (status) writeFileSync(join(dir, 'state.json'), JSON.stringify({ status, runs: [], steps: {} }));
};
run('live-run', 'running');
run('fresh-run'); // just started: no state yet
run('ended-run', 'done');
const add = (key: string) => upsertTask(db, 'p1', 's', { importKey: key, title: key, _hint: { titleSlug: key } }, new Date('2020-01-01T00:00:00Z'));
for (const [key, runName] of [['live', 'live-run'], ['fresh', 'fresh-run'], ['ended', 'ended-run'], ['gone', 'gone-run']]) {
  add(key);
  linkTaskRun(db, 'p1', 's', key, { workspace: `ws-${key}`, run: runName });
}
add('plain');
add('closed');
linkTaskRun(db, 'p1', 's', 'closed', { workspace: 'ws-closed', run: 'ended-run' });
finishWorkspaceTask(db, 'p1', 'ws-closed'); // landed: done, and its run folder is no longer read

test('the tasks list settles a card whose run ended, keeps one whose run is live, and says each run’s status', async () => {
  const res = await GET(new Request('http://localhost:3000/api/projects/p1/tasks', { headers: { host: 'localhost:3000' } }), { params: Promise.resolve({ id: 'p1' }) });
  const { tasks } = (await res.json()) as { tasks: { importKey: string; status: string; runStatus?: string }[] };
  const by = Object.fromEntries(tasks.map((t) => [t.importKey, t]));
  assert.deepEqual([by.live.status, by.live.runStatus], ['in progress', 'running']);
  assert.deepEqual([by.fresh.status, by.fresh.runStatus], ['in progress', 'starting']); // linked right after the start: still going
  assert.equal(by.ended.status, 'ready-for-human');
  assert.equal(by.gone.status, 'ready-for-human');
  assert.equal(by.plain.status, 'backlog');
  assert.equal('runStatus' in by.plain, false);
  assert.deepEqual([by.closed.status, 'runStatus' in by.closed], ['done', false]);
  assert.equal(getTask(db, 'p1', 's', 'ended')?.run, 'ended-run'); // the link stays
});
