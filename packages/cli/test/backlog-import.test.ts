import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentTasks, previewBacklog, startBacklogImport, type RunLook } from '../src/backlog-import.ts';
import { listNotices } from '../src/notices.ts';
import type { Project } from '../src/projects.ts';
import { getImport, listTasks, openDb } from '../src/storage.ts';

const BACKLOG = '## Backlog\n\n- **Filter list by status** — add a dropdown\n- **Export CSV**: from the table\n';

async function setup() {
  // The real path: a project's repoPath is one, and a path in the repo is checked against it.
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'lr-backlog-')));
  const repo = join(dir, 'repo');
  await mkdir(repo);
  const project = { id: 'p1', repoPath: repo } as Project;
  return { db: openDb(join(dir, 'data', 'lamproom.db')), dataDir: join(dir, 'data'), runsDir: join(dir, 'runs'), project, dir };
}

const started = async () => ({ ok: true as const, name: 'run-1' });
const lookDone = (output: string): RunLook => () => ({ status: 'done', output });

test('the importer agent’s tasks are saved, with no note', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const out = JSON.stringify([{ title: 'Log out everywhere', body: 'From the account page.', acceptance_criteria: ['every session ends'] }]);
  const r = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, { start: started, look: lookDone(out), pollMs: 1 });
  assert.ok(r.ok);
  await r.finished;
  const row = getImport(db, r.importId)!;
  assert.equal(row.state, 'done');
  assert.equal(row.created, 1);
  assert.equal(row.note, null);
  const [t] = listTasks(db, 'p1', {});
  assert.equal(t?.importKey, 'log-out-everywhere');
  assert.deepEqual(t?.acceptance, ['every session ends']);
});

test('the parser reads the backlog when the agent cannot start, and the note says why', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const r = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, { start: async () => ({ ok: false, error: 'the folder is locked' }), pollMs: 1 });
  assert.ok(r.ok);
  await r.finished;
  const row = getImport(db, r.importId)!;
  assert.equal(row.state, 'done');
  assert.equal(row.created, 2);
  assert.equal(row.note, 'read by the parser: the importer agent did not start: the folder is locked');
  assert.deepEqual(listTasks(db, 'p1', {}).map((t) => t.importKey).sort(), ['export-csv', 'filter-list-by-status']);
});

test('unreadable agent output falls back to the parser; a re-import creates nothing new', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  for (const expected of [{ created: 2, updated: 0 }, { created: 0, updated: 2 }]) {
    const r = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, { start: started, look: lookDone('no json here'), pollMs: 1 });
    assert.ok(r.ok);
    await r.finished;
    const row = getImport(db, r.importId)!;
    assert.deepEqual({ created: row.created, updated: row.updated }, expected);
    assert.match(row.note ?? '', /no task list Lamproom can read/);
  }
});

test('a failed run with a backlog the parser cannot read either fails the import', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const r = await startBacklogImport(db, dataDir, runsDir, project, { content: 'just prose' }, { start: started, look: () => ({ status: 'failed' }), pollMs: 1 });
  assert.ok(r.ok);
  await r.finished;
  const row = getImport(db, r.importId)!;
  assert.equal(row.state, 'failed');
  assert.match(row.error ?? '', /importer agent failed, and the parser found no task/);
});

test('a path outside the repo, both inputs, or an empty backlog are refused before anything runs', async () => {
  const { db, dataDir, runsDir, project, dir } = await setup();
  await writeFile(join(dir, 'outside.md'), BACKLOG);
  const no = async () => assert.fail('must not start a run');
  for (const input of [{ path: join(dir, 'outside.md') }, { content: BACKLOG, path: 'x.md' }, { content: '  \n' }]) {
    const r = await startBacklogImport(db, dataDir, runsDir, project, input, { start: no as never });
    assert.equal(r.ok, false);
  }
});

test('agentTasks keeps an import_key only when the backlog has it word for word', () => {
  const out = JSON.stringify([
    { import_key: 'AUTH-12', title: 'Log out everywhere' },
    { import_key: 'made-up', title: 'Export CSV' },
  ]);
  const r = agentTasks(out, 'AUTH-12: Log out everywhere\n- Export CSV');
  assert.ok(r.ok);
  assert.deepEqual(r.tasks.map((t) => t.importKey), ['AUTH-12', 'export-csv']);
  assert.equal(agentTasks('[]', 'x').ok, false);
});

test('agentTasks keeps type and parent; parent only when the backlog has it, type only when valid', () => {
  const out = JSON.stringify([
    { import_key: 'intl', title: 'Intl billing', type: 'epic' },
    { import_key: 'bic', title: 'Bill in currency', type: 'story', parent: 'intl' },
    { title: 'Minor units', type: 'feature', parent: 'made-up' },
  ]);
  const r = agentTasks(out, 'Intl billing {#intl}\nBill in currency {#bic parent=intl}\nMinor units');
  assert.ok(r.ok);
  assert.deepEqual(r.tasks.map((t) => [t.importKey, t.type, t.parentKey]), [
    ['intl', 'epic', undefined],
    ['bic', 'story', 'intl'],
    ['minor-units', undefined, undefined],
  ]);
});

const noAgent = { start: async () => ({ ok: false as const, error: 'locked' }), pollMs: 1 };
const notices = (db: ReturnType<typeof openDb>) => listNotices(db, 'p1').map(({ file, location, tasks }) => ({ file, location, tasks }));

test('an import from a repo path raises a delete-the-file notice once it is done', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  await writeFile(join(project.repoPath, 'BACKLOG.md'), BACKLOG);
  const r = await startBacklogImport(db, dataDir, runsDir, project, { path: 'BACKLOG.md' }, noAgent);
  assert.ok(r.ok);
  await r.finished;
  const row = getImport(db, r.importId)!;
  assert.deepEqual(notices(db), [{ file: 'BACKLOG.md', location: 'repo', tasks: row.created + row.updated }]);
});

test('content with a fileName raises a notice for a file on this machine', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const r = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG, fileName: 'ingest-q1-plan.md' }, noAgent);
  assert.ok(r.ok);
  await r.finished;
  assert.deepEqual(notices(db), [{ file: 'ingest-q1-plan.md', location: 'machine', tasks: 2 }]);
});

test('pasted content with no file name raises no notice', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const r = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, noAgent);
  assert.ok(r.ok);
  await r.finished;
  assert.deepEqual(notices(db), []);
});

test('a failed import raises no notice', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const r = await startBacklogImport(db, dataDir, runsDir, project, { content: 'just prose', fileName: 'notes.md' }, noAgent);
  assert.ok(r.ok);
  await r.finished;
  assert.equal(getImport(db, r.importId)!.state, 'failed');
  assert.deepEqual(notices(db), []);
});

test('fileName with a path is refused', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  await writeFile(join(project.repoPath, 'BACKLOG.md'), BACKLOG);
  const r = await startBacklogImport(db, dataDir, runsDir, project, { path: 'BACKLOG.md', fileName: 'x.md' }, noAgent);
  assert.ok(!r.ok);
  assert.equal(r.status, 400);
});

test('previewBacklog counts what the parser reads and gives the first three titles', () => {
  assert.deepEqual(previewBacklog('## Add OAuth login\n\n## Fix flaky test\n'), { tasks: 2, titles: ['Add OAuth login', 'Fix flaky test'] });
  assert.equal(previewBacklog('Some prose with no headings or lists.').tasks, 0);
});
