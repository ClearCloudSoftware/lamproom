import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-artifacts-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { GET } = await import('./route.ts');

const repo = join(data, 'repo');
writeFileSync(join(data, 'projects.json'), JSON.stringify([
  { id: 'p1', slug: 'repo', name: 'repo', repoPath: repo },
  { id: 'p2', slug: 'lib', name: 'lib', repoPath: join(repo, 'vendor', 'lib') },
]));
const run = (name: string, folder: string) => {
  const artifactsDir = join(folder, '.lamproom', name);
  mkdirSync(artifactsDir, { recursive: true });
  writeFileSync(join(artifactsDir, 'plan.md'), '# Plan');
  mkdirSync(join(data, 'runs', name), { recursive: true });
  writeFileSync(join(data, 'runs', name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir }));
};
run('2026-12-01T10-00-00-delivery', repo);
run('2026-12-02T10-00-00-delivery', join(data, 'repo-2')); // shares the repo's name prefix
run('2026-12-03T10-00-00-delivery', join(repo, 'vendor', 'lib')); // a project of its own, inside the repo

type Body = { artifacts: { run: string; type: string }[]; gone: number };
const get = (id: string) => GET(new Request(`http://localhost:3000/api/projects/${id}/artifacts`, { headers: { host: 'localhost:3000' } }), { params: Promise.resolve({ id }) });

test("a project's artifacts are its own runs' only: not a sibling folder sharing its prefix, not a project inside its repo", async () => {
  const res = await get('p1');
  assert.equal(res.status, 200);
  const body = (await res.json()) as Body;
  assert.deepEqual(body.artifacts.map((a) => [a.run, a.type]), [['2026-12-01T10-00-00-delivery', 'plan']]);
  assert.equal(body.gone, 0);
  const inner = (await (await get('p2')).json()) as Body;
  assert.deepEqual(inner.artifacts.map((a) => a.run), ['2026-12-03T10-00-00-delivery']);
});

test('an unknown project is a 404', async () => {
  assert.equal((await get('nope')).status, 404);
});
