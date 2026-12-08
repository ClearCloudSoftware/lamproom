import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-run-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { GET } = await import('./route.ts');

const repo = join(data, 'repo');
writeFileSync(join(data, 'projects.json'), JSON.stringify([
  { id: 'p1', slug: 'repo', name: 'repo', repoPath: repo },
  { id: 'p2', slug: 'lib', name: 'lib', repoPath: join(repo, 'vendor', 'lib') },
]));
const run = (name: string, folder: string) => {
  mkdirSync(join(data, 'runs', name), { recursive: true });
  writeFileSync(join(data, 'runs', name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir: join(data, 'none') }));
};
run('2026-12-01T10-00-00-delivery', repo);
run('2026-12-02T10-00-00-delivery', join(repo, 'vendor', 'lib')); // a project of its own, inside the repo
run('2026-12-03T10-00-00-delivery', join(data, 'elsewhere'));

const get = (name: string) => GET(new Request(`http://localhost:3000/api/runs/${name}`, { headers: { host: 'localhost:3000' } }), { params: Promise.resolve({ run: name }) });

test('a run names the slug of the project that owns it: the innermost one, none outside every project', async () => {
  assert.equal(((await (await get('2026-12-01T10-00-00-delivery')).json()) as { projectSlug?: string }).projectSlug, 'repo');
  assert.equal(((await (await get('2026-12-02T10-00-00-delivery')).json()) as { projectSlug?: string }).projectSlug, 'lib');
  const out = (await (await get('2026-12-03T10-00-00-delivery')).json()) as Record<string, unknown>;
  assert.equal('projectSlug' in out, false);
});

test('an unknown run is a 404', async () => {
  assert.equal((await get('nope')).status, 404);
});
