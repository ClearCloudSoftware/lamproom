import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-costs-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'Api', slug: 'api', repoPath: join(data, 'api'), defaultFlow: null, baseBranch: null, createdAt: '' }]));
const { GET } = await import('./route.ts');
const get = (q: string, host = 'localhost:3000') => GET(new Request(`http://${host}/api/costs${q}`, { headers: { host } }));

test('GET /api/costs: the view for a window and a project; 400, 404 and 403 with words', async () => {
  const v = await (await get('?days=7&project=api')).json();
  assert.equal(v.days.length, 7);
  assert.deepEqual(v.burn, { usdPerHour: 0, running: 0, unpriced: 0 });
  assert.deepEqual(v.projects, ['api']);
  assert.equal((await (await get('')).json()).days.length, 30);
  const bad = await get('?days=12');
  assert.deepEqual([bad.status, await bad.json()], [400, { error: 'days is 7, 30 or 90' }]);
  const gone = await get('?project=nope');
  assert.deepEqual([gone.status, await gone.json()], [404, { error: 'no project nope' }]);
  assert.equal((await get('', 'evil.example')).status, 403);
});
