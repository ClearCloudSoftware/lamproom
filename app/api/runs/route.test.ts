import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deleteTasks, getTask, linkTaskRun, moveTask, openDb, upsertTask } from '../../../packages/cli/src/storage.ts';
import type { StartInput } from '../../../packages/cli/src/flow-start.ts';
import { apiKey } from '../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-runs-start-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
process.env.LAMPROOM_FLOWS_DIR = join(data, 'no-flows'); // an empty folder: a start that got past a guard would find no recipe, not the repo's real ones
const { GET, POST } = await import('./route.ts');
const { startLinked } = await import('./linked.ts');

// A project whose repo is a real git folder, and another folder that is no project's.
const repo = join(data, 'repo');
const elsewhere = join(data, 'elsewhere');
for (const d of [repo, elsewhere]) mkdirSync(join(d, '.git'), { recursive: true });
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', slug: 'repo', name: 'repo', repoPath: repo }]));

const db = openDb(join(data, 'lamproom.db'));
const add = (key: string, type: 'task' | 'bug' | 'story', source = 's') =>
  upsertTask(db, 'p1', source, { importKey: key, title: key, type, _hint: { titleSlug: key } }, new Date('2020-01-01T00:00:00Z'));
add('a-task', 'task');
moveTask(db, 'p1', 's', 'a-task', 'ready-for-agent');
add('a-story', 'story');
// a run that is going: this process is its host
const live = (name: string) => {
  mkdirSync(join(data, 'runs', name), { recursive: true });
  writeFileSync(join(data, 'runs', name, 'flow.json'), '{}');
  writeFileSync(join(data, 'runs', name, 'host.json'), JSON.stringify({ pid: process.pid }));
  writeFileSync(join(data, 'runs', name, 'state.json'), JSON.stringify({ status: 'running', runs: [], steps: {} }));
};
live('busy-run'); // Start settles a card first, so a card stays in progress only while its run is going
live('run-1');
live('run-a');
add('busy', 'task');
linkTaskRun(db, 'p1', 's', 'busy', { workspace: 'ws-busy', run: 'busy-run' });
add('a-bug', 'bug');

const link = (key: string, project = 'p1', source = 's') => ({ project, source, key });
const post = (body: unknown) =>
  POST(new Request('http://localhost:3000/api/runs', { method: 'POST', body: JSON.stringify(body), headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }));
const start = (key: string, extra: Record<string, unknown> = {}) => post({ flow: 'delivery', folder: repo, task: 'do it', workspace: 'ws-1', link: link(key), ...extra });
// nothing reached startRun: it writes its task file under <runs>/.started before it spawns anything
const startedNothing = () => assert.equal(existsSync(join(data, 'runs', '.started')), false);

test('a link to a card that can’t be started is a 409 and starts no run', async () => {
  for (const key of ['a-story', 'busy']) {
    const r = await start(key);
    assert.equal(r.status, 409, key);
    assert.match(((await r.json()) as { error: string }).error, /can't be started/);
  }
  startedNothing();
});

test('a link to a card that is not there is a 409; an unknown project is a 404; a missing workspace is a 400', async () => {
  const gone = await start('nope');
  assert.equal(gone.status, 409);
  assert.match(((await gone.json()) as { error: string }).error, /no card nope/);
  assert.equal((await post({ flow: 'delivery', folder: repo, task: 't', workspace: 'w', link: link('a-task', 'nobody') })).status, 404);
  assert.equal((await post({ flow: 'delivery', folder: repo, task: 't', link: link('a-task') })).status, 400);
  startedNothing();
});

test('the card’s own type and status decide, not what the request says; a folder outside the project is a 409', async () => {
  const lying = await start('a-story', { link: { ...link('a-story'), type: 'task', status: 'backlog' } });
  assert.equal(lying.status, 409);
  const out = await start('a-task', { folder: elsewhere });
  assert.equal(out.status, 409);
  assert.match(((await out.json()) as { error: string }).error, /isn't this project's/);
  const dotdot = await start('a-task', { folder: `${repo}/../elsewhere` });
  assert.equal(dotdot.status, 409);
  startedNothing();
  assert.equal(getTask(db, 'p1', 's', 'a-task')?.status, 'ready-for-agent');
});

test('a good link starts the run and links the card to it; a refused start links nothing', async () => {
  const seen: StartInput[] = [];
  const input = { flow: 'delivery', folder: repo, task: 't', workspace: 'ws-1' };
  const ok = await startLinked(link('a-task'), input, async (i) => (seen.push(i), { ok: true, name: 'run-1' }));
  assert.deepEqual(await ok.json(), { name: 'run-1', linked: true });
  assert.equal(seen.length, 1);
  const t = getTask(db, 'p1', 's', 'a-task');
  assert.deepEqual([t?.status, t?.workspace, t?.run], ['in progress', 'ws-1', 'run-1']);

  // the same card again: it is in progress now, so a double click starts nothing
  const again = await startLinked(link('a-task'), input, async (i) => (seen.push(i), { ok: true, name: 'run-2' }));
  assert.equal(again.status, 409);
  assert.equal(seen.length, 1);

  // lr-run-flow refuses (the workspace is locked): 422 with its words, askOver kept, the card untouched
  const refused = await startLinked(link('a-bug'), { ...input, workspace: 'ws-2' }, async () => ({ ok: false, error: 'workspace ws-2 is in use', askOver: true }));
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), { error: 'workspace ws-2 is in use', askOver: true });
  const bug = getTask(db, 'p1', 's', 'a-bug');
  assert.deepEqual([bug?.status, bug?.workspace, bug?.run], ['backlog', null, null]);
});

test('a card deleted while its run starts: the run is still answered, with linked: false', async () => {
  add('fleeting', 'bug', 'x');
  const r = await startLinked(link('fleeting', 'p1', 'x'), { flow: 'delivery', folder: repo, task: 't', workspace: 'ws-3' }, async () => {
    deleteTasks(db, 'p1', 'x');
    return { ok: true, name: 'run-3' };
  });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { name: 'run-3', linked: false });
});

test('two Starts for one card at once: the second is refused while the first is still starting, and the card can start again once it has', async () => {
  add('twice', 'task');
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const input = { flow: 'delivery', folder: repo, task: 't', workspace: 'ws-a' };
  const first = startLinked(link('twice'), input, async () => (await gate, { ok: true, name: 'run-a' }));
  const second = await startLinked(link('twice'), { ...input, workspace: 'ws-b' }, async () => ({ ok: true, name: 'run-b' }));
  assert.equal(second.status, 409);
  assert.deepEqual(await second.json(), { error: 'This card is starting already.' });
  release();
  assert.deepEqual(await (await first).json(), { name: 'run-a', linked: true });
  assert.equal(getTask(db, 'p1', 's', 'twice')?.run, 'run-a');
  // a refused start frees the card for the next try
  add('retry', 'task');
  await startLinked(link('retry'), input, async () => ({ ok: false, error: 'no' }));
  assert.equal((await startLinked(link('retry'), input, async () => ({ ok: true, name: 'run-r' }))).status, 200);
});

test('a card whose run has ended can be started again: Start settles first', async () => {
  add('again', 'task');
  linkTaskRun(db, 'p1', 's', 'again', { workspace: 'ws-again', run: 'dead-run' }); // no such run folder: gone
  const r = await startLinked(link('again'), { flow: 'delivery', folder: repo, task: 't', workspace: 'ws-again' }, async () => ({ ok: true, name: 'run-again' }));
  assert.equal(r.status, 200);
  assert.equal(getTask(db, 'p1', 's', 'again')?.run, 'run-again');
});

test('`from` is only for workspace mode and must be a task id: a 400 otherwise, and no run starts', async () => {
  for (const extra of [{ from: 'a' }, { workspace: 'b', from: '../a' }, { workspace: 'b', from: '' }, { workspace: 'b', from: '--x' }]) {
    const r = await post({ flow: 'delivery', folder: repo, task: 't', ...extra });
    assert.equal(r.status, 400, JSON.stringify(extra));
  }
  assert.equal((await start('a-task', { workspace: undefined, from: 'a' })).status, 400); // a card's Start, no workspace
  startedNothing();
});

test('`from` with a workspace reaches the start: lr-run-flow runs, and refuses the flow that is not there (422, in its words)', async () => {
  const r = await post({ flow: 'delivery', folder: repo, task: 't', workspace: 'b', from: 'a' });
  assert.equal(r.status, 422);
  const { error } = (await r.json()) as { error: string };
  assert.ok(error.endsWith(`${join(data, 'no-flows', 'delivery.yaml')}: file: not found`), error);
  assert.ok(existsSync(join(data, 'runs', '.started')), 'startRun wrote the task file');
});

test('GET lists the runs with their owner, and still lists them, with none, when the projects list can’t be read', async () => {
  const get = () => GET(new Request('http://localhost:3000/api/runs', { headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }));
  mkdirSync(join(data, 'runs', 'owned'), { recursive: true });
  writeFileSync(join(data, 'runs', 'owned', 'flow.json'), JSON.stringify({ config: { name: 'f', folder: repo } }));
  writeFileSync(join(data, 'runs', 'owned', 'state.json'), JSON.stringify({ status: 'done', runs: [], steps: {} }));
  const owned = async () => ((await (await get()).json()) as Array<{ name: string; project?: string }>).find((r) => r.name === 'owned');
  assert.equal((await owned())?.project, 'p1');
  const file = join(data, 'projects.json');
  const kept = readFileSync(file, 'utf8');
  writeFileSync(file, '{ not json');
  try {
    const r = await get();
    assert.equal(r.status, 200);
    const run = ((await r.json()) as Array<{ name: string; project?: string }>).find((x) => x.name === 'owned');
    assert.ok(run, 'the run is still listed');
    assert.equal(run.project, undefined);
  } finally {
    writeFileSync(file, kept);
  }
});
