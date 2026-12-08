import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARTIFACT_MAX_BYTES } from '../../../../../packages/cli/src/flow-logs.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-artifact-')));
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { GET } = await import('./route.ts');

const RUN = '2026-12-09T10-00-00-delivery';
const arts = join(data, 'arts');
mkdirSync(arts);
mkdirSync(join(data, 'runs', RUN), { recursive: true });
writeFileSync(join(arts, 'small.md'), '# Small');
writeFileSync(join(arts, 'big.md'), 'x'.repeat(ARTIFACT_MAX_BYTES + 10));
writeFileSync(join(data, 'runs', RUN, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: data, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir: arts }));

const get = (type: string) => GET(new Request(`http://localhost:3000/api/runs/${RUN}/artifact?type=${type}`, { headers: { host: 'localhost:3000' } }), { params: Promise.resolve({ run: RUN }) });

test('an artifact answers its text and whether it was cut', async () => {
  assert.deepEqual(await (await get('small')).json(), { text: '# Small', cut: false });
  const big = (await (await get('big')).json()) as { text: string; cut: boolean };
  assert.equal(big.cut, true);
  assert.equal(big.text.length, ARTIFACT_MAX_BYTES);
});

test('an artifact the run did not pin is a 404', async () => {
  assert.equal((await get('nope')).status, 404);
});
