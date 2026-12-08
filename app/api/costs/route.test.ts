import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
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

test('GET /api/costs: 60 wasted runs answer the 50 costliest rows and wastedMore: 10', async () => {
  const d = new Date();
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); // a run folder is named by its local start
  const dir = join(data, 'runs', `${day}T00-00-01-delivery`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: '/nowhere', steps: {} } }));
  const runs = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, step: 'implement', attempt: 1, costUsd: (i + 1) / 100, wasted: true, error: 'x' }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs }));
  const v = await (await get('?days=7')).json();
  assert.equal(v.wasted.length, 50);
  assert.equal(v.wastedMore, 10);
});
