import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTask, linkTaskRun, openDb, upsertTask } from '../../../../../../../packages/cli/src/storage.ts';
import { apiKey } from '../../../../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-task-move-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { PATCH } = await import('./route.ts');

writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', slug: 'repo', name: 'repo', repoPath: join(data, 'repo') }]));
const db = openDb(join(data, 'lamproom.db'));
mkdirSync(join(data, 'runs', 'ended-run'), { recursive: true });
writeFileSync(join(data, 'runs', 'ended-run', 'flow.json'), '{}');
writeFileSync(join(data, 'runs', 'ended-run', 'state.json'), JSON.stringify({ status: 'done', runs: [], steps: {} }));
upsertTask(db, 'p1', 's', { importKey: 'k', title: 'k', _hint: { titleSlug: 'k' } }, new Date('2020-01-01T00:00:00Z'));
linkTaskRun(db, 'p1', 's', 'k', { workspace: 'ws-k', run: 'ended-run' });

test('a move settles a card whose run ended first, so it is not refused as owned by a run', async () => {
  const res = await PATCH(
    new Request('http://localhost:3000/api/projects/p1/tasks/s/k', { method: 'PATCH', body: JSON.stringify({ status: 'done' }), headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }),
    { params: Promise.resolve({ id: 'p1', source: 's', key: 'k' }) },
  );
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(getTask(db, 'p1', 's', 'k')?.status, 'done');
});
