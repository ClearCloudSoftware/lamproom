import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentTasks, previewBacklog, startBacklogImport, type ImportInput, type RunLook } from '../src/backlog-import.ts';
import { listNotices } from '../src/notices.ts';
import type { Project } from '../src/projects.ts';
import { eq } from 'drizzle-orm';
import { importsTable } from '../src/schema.ts';
import { getImport, linkTaskRun, listImports, listTasks, openDb, recordImport } from '../src/storage.ts';

const BACKLOG = '## Backlog\n\n- **Filter list by status** — add a dropdown\n- **Export CSV**: from the table\n';

/** Every folder a test made, removed when the file's tests end. */
const made: string[] = [];
after(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))));

async function setup() {
  // The real path: a project's repoPath is one, and a path in the repo is checked against it.
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'lr-backlog-')));
  made.push(dir);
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

test('an importer run that waits on a question, or passes its time, is stopped so it lets go of the folder', async () => {
  const cases: [RunLook, number, string][] = [
    [() => ({ status: 'waiting' }), 60_000, 'read by the parser: the importer agent asked a question; its run was stopped'],
    [() => ({ status: 'running' }), 0, 'read by the parser: the importer agent took longer than 0 minutes; its run was stopped'],
  ];
  for (const [look, maxMs, note] of cases) {
    const { db, dataDir, runsDir, project } = await setup();
    const stopped: string[] = [];
    const r = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, { start: started, look, stop: (run) => stopped.push(run), pollMs: 1, maxMs });
    assert.ok(r.ok);
    await r.finished;
    assert.deepEqual(stopped, ['run-1']);
    assert.equal(getImport(db, r.importId)!.note, note);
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

test('a second import of the same project while one runs is the first, not a new row', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const out = JSON.stringify([{ title: 'Log out everywhere' }]);
  let release!: () => void;
  const gate = new Promise<void>((ok) => (release = ok));
  let polls = 0;
  const look: RunLook = () => (++polls < 3 ? { status: 'running' } : { status: 'done', output: out });
  const first = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, { start: started, look: (r) => (release(), look(r)), pollMs: 1 });
  assert.ok(first.ok && first.reused === false);
  await gate;
  const second = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, { start: started, look: lookDone(out), pollMs: 1 });
  assert.ok(second.ok);
  assert.equal(second.reused, true);
  assert.equal(second.importId, first.importId);
  await second.finished; // settles when the first import ends
  assert.equal(getImport(db, first.importId)?.state, 'done');
  assert.equal(listImports(db, 'p1').length, 1);
  await first.finished;
});

test('a reused import ends when the other import’s process dies, instead of waiting forever', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const other = recordImport(db, 'p1', 'markdown', new Date(), process.pid);
  const r = await startBacklogImport(db, dataDir, runsDir, project, { content: BACKLOG }, { start: started, look: lookDone('[]'), pollMs: 1 });
  assert.ok(r.ok && r.reused);
  assert.equal(r.importId, other.id);
  db.update(importsTable).set({ pid: 999999 }).where(eq(importsTable.id, other.id)).run(); // the owner dies
  await r.finished;
  assert.equal(getImport(db, other.id)?.state, 'failed');
  assert.equal(getImport(db, other.id)?.error, 'its process is gone');
});

const TICKS = '## MVP\n\n- [x] **Filter list by status** — add a dropdown\n- [ ] **Export CSV**: from the table\n';

test('a ticked box imports as done, by the parser and for the importer agent; an unticked one stays in the backlog', async () => {
  const agent = lookDone(JSON.stringify([{ title: 'Filter list by status' }, { title: 'Export CSV' }]));
  for (const look of [(() => ({ status: 'failed' })) as RunLook, agent]) {
    const { db, dataDir, runsDir, project } = await setup();
    const r = await startBacklogImport(db, dataDir, runsDir, project, { content: TICKS }, { start: started, look, pollMs: 1 });
    assert.ok(r.ok);
    await r.finished;
    assert.deepEqual(listTasks(db, 'p1', {}).map((t) => [t.importKey, t.status]).sort(), [['export-csv', 'backlog'], ['filter-list-by-status', 'done']]);
  }
});

test('a re-import never moves a card a person put somewhere else, whether its box is ticked or not', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  const imp = async (content: string) => {
    const r = await startBacklogImport(db, dataDir, runsDir, project, { content }, { start: started, look: () => ({ status: 'failed' }), pollMs: 1 });
    assert.ok(r.ok);
    await r.finished;
  };
  await imp(TICKS);
  linkTaskRun(db, 'p1', 'markdown', 'filter-list-by-status', { workspace: 'w1', run: 'r1' }); // started again: in progress
  await imp(TICKS);
  await imp(TICKS.replace('[ ] **Export', '[x] **Export'));
  assert.deepEqual(listTasks(db, 'p1', {}).map((t) => [t.importKey, t.status]).sort(), [['export-csv', 'backlog'], ['filter-list-by-status', 'in progress']]);
});

test('the file an import came from is stored on each task, relative to the repo when it is inside, absolute when it is not', async () => {
  const { db, dataDir, runsDir, project: made, dir } = await setup();
  const project = { ...made, repoPath: realpathSync.native(made.repoPath) }; // a project's repoPath is a real path
  await writeFile(join(project.repoPath, 'BACKLOG.md'), BACKLOG);
  await writeFile(join(dir, 'desktop.md'), BACKLOG);
  const imp = async (input: ImportInput) => {
    const r = await startBacklogImport(db, dataDir, runsDir, project, input, { start: started, look: () => ({ status: 'failed' }), pollMs: 1 });
    assert.ok(r.ok);
    await r.finished;
    return listTasks(db, 'p1', {}).map((t) => t.extras.path);
  };
  assert.deepEqual(await imp({ path: 'BACKLOG.md' }), ['BACKLOG.md', 'BACKLOG.md']);
  assert.deepEqual(await imp({ content: BACKLOG, from: join(project.repoPath, 'BACKLOG.md') }), ['BACKLOG.md', 'BACKLOG.md']);
  const desktop = realpathSync.native(join(dir, 'desktop.md'));
  assert.deepEqual(await imp({ content: BACKLOG, from: join(dir, 'desktop.md') }), [desktop, desktop]);
  assert.deepEqual(await imp({ content: BACKLOG }), [undefined, undefined]); // pasted: ticking looks for BACKLOG.md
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
