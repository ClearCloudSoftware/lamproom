import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../../../../packages/cli/src/db.ts';
import { readTaskSource } from '../../../../../packages/cli/src/task-sources.ts';
import { apiKey } from '../../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-task-source-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { PUT } = await import('./route.ts');

writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', slug: 'p1', name: 'p1', repoPath: join(data, 'repo') }]));
const db = openDb(join(data, 'lamproom.db'));

const put = (id: string, body: unknown) =>
  PUT(new Request(`http://localhost:3000/api/projects/${id}/task-source`, { method: 'PUT', body: JSON.stringify(body), headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }), { params: Promise.resolve({ id }) });

test('PUT a source: saved, and Define later clears it', async () => {
  const saved = await put('p1', { tasks: { kind: 'jira', jiraProject: 'ING', jql: 'project = ING', sync: 'manual', everyMin: 60, importNow: false } });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { lines: [] });
  assert.equal(readTaskSource(db, 'p1')?.kind, 'jira');
  assert.equal((await put('p1', { tasks: { kind: 'later' } })).status, 200);
  assert.equal(readTaskSource(db, 'p1'), undefined);
});

test('PUT refuses a bad choice and an unknown project', async () => {
  assert.equal((await put('p1', { tasks: { kind: 'markdown', path: '../x.md' } })).status, 400);
  assert.equal((await put('nope', { tasks: { kind: 'later' } })).status, 404);
});
