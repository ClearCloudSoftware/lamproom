import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordVersion } from '../../../../../packages/cli/src/flow-versions.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-versions-')));
const flows = join(data, 'flows');
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_FLOWS_DIR = flows;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const list = (await import('./route.ts')).GET;
const one = (await import('./[version]/route.ts')).GET;

const path = join(flows, 'delivery.yaml');
recordVersion(data, path, 'one: 1\n', 'designer');
recordVersion(data, path, 'two: 2\n', 'designer');
const run = (name: string, flowPath: string, version: number | undefined, spent: number[]) => {
  const dir = join(data, 'runs', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: data, yamlPath: flowPath }, ...(version && { recipe: { version, hash: 'h' } }) }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'done', runs: spent.map((costUsd) => ({ costUsd })), steps: {} }));
};
run('2026-12-01T10-00-00-delivery', path, 1, [0.5]);
run('2026-12-02T10-00-00-delivery', path, 2, [1, 0.25]);
run('2026-12-03T10-00-00-delivery', path, 2, [2]);
run('2026-12-04T10-00-00-delivery', join(flows, 'other.yaml'), 2, [9]); // another recipe's run
run('2026-12-05T10-00-00-delivery', path, undefined, [9]); // a run that recorded no version

const headers = { host: 'localhost:3000' };
const getList = (name: string) => list(new Request(`http://localhost:3000/api/flows/${name}/versions`, { headers }), { params: Promise.resolve({ name }) });
const getOne = (name: string, version: string) => one(new Request(`http://localhost:3000/api/flows/${name}/versions/${version}`, { headers }), { params: Promise.resolve({ name, version }) });

test("the versions list counts each version's runs and spend from the run folders that name it", async () => {
  const { versions } = (await (await getList('delivery')).json()) as { versions: { version: number; runs: number; spentUsd: number }[] };
  assert.deepEqual(versions.map((v) => [v.version, v.runs, v.spentUsd]), [[2, 2, 3.25], [1, 1, 0.5]]);
});

test('one version: 400 for a version that is not a number, 404 for one never saved, 200 with its text', async () => {
  const bad = await getOne('delivery', 'x');
  assert.equal(bad.status, 400);
  const gone = await getOne('delivery', '9');
  assert.equal(gone.status, 404);
  assert.deepEqual(await gone.json(), { error: 'delivery.yaml has no version 9' });
  const found = await getOne('delivery', '2');
  assert.equal(found.status, 200);
  const body = await found.json();
  assert.equal(body.version, 2);
  assert.equal(body.text, 'two: 2\n');
});
