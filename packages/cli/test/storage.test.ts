import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { sql } from 'drizzle-orm';
import type { ParsedTask } from '@lamproom/core';
import type { RunStatus } from '../src/flow-logs.ts';
import {
  deleteTasks,
  failRunningImports,
  finishImport,
  finishWorkspaceTask,
  findLiveImport,
  IMPORT_MAX_AGE_MS,
  importEnded,
  linkTaskRun,
  getImport,
  getTask,
  listImports,
  listTasks,
  moveTask,
  openDb,
  claimImport,
  recordImport,
  settleTaskRuns,
  claimTask,
  releaseTask,
  releaseStarting,
  tasksIn,
  updateImportProgress,
  upsertTask,
  upsertTasks,
} from '../src/storage.ts';

function task(importKey: string, title: string, overrides: Partial<ParsedTask> = {}): ParsedTask {
  return { importKey, title, _hint: { titleSlug: importKey }, ...overrides };
}

async function freshDb() {
  const dir = await mkdtemp(join(tmpdir(), 'lr-'));
  return openDb(join(dir, 'test.db'));
}

test('upsertTask is idempotent on (project_id, source_id, import_key) (Review Focus #1)', async () => {
  const db = await freshDb();
  const t = task('kan-1', 'Original');

  const r1 = upsertTask(db, 'p', 'jira', t, new Date('2026-11-19T10:00:00Z'));
  const r2 = upsertTask(db, 'p', 'jira', t, new Date('2026-11-19T11:00:00Z'));
  const r3 = upsertTask(db, 'p', 'jira', { ...t, title: 'Edited' }, new Date('2026-11-19T12:00:00Z'));

  assert.equal(r1, 'created');
  assert.equal(r2, 'updated');
  assert.equal(r3, 'updated');

  const got = getTask(db, 'p', 'jira', 'kan-1');
  assert.equal(got?.title, 'Edited');
  assert.equal(got?.importedAt, '2026-11-19T10:00:00.000Z');
  assert.equal(got?.updatedAt, '2026-11-19T12:00:00.000Z');
  assert.equal(listTasks(db, 'p', {}).length, 1);
});

test('upsertTasks returns summed counts and persists all fields', async () => {
  const db = await freshDb();
  const now = new Date('2026-11-19T10:00:00Z');
  const r1 = upsertTasks(
    db,
    'p',
    'jira',
    [
      task('k1', 'A', { labels: ['bug'], assignees: ['alice'], acceptanceCriteria: ['does X'] }),
      task('k2', 'B', { body: 'hello', extras: { number: 2 } }),
    ],
    now,
  );
  assert.deepEqual(r1, { created: 2, updated: 0 });

  // Right after the first upsert, every field is persisted.
  const k1Before = getTask(db, 'p', 'jira', 'k1');
  assert.deepEqual(k1Before?.labels, ['bug']);
  assert.deepEqual(k1Before?.assignees, ['alice']);
  assert.deepEqual(k1Before?.acceptance, ['does X']);

  const k2 = getTask(db, 'p', 'jira', 'k2');
  assert.equal(k2?.body, 'hello');
  assert.deepEqual(k2?.extras, { number: 2 });

  // Re-import replaces fields with what the source now says. If Jira drops a
  // label from an issue, our stored row drops it too — same shape as the
  // acceptance test (re-import = upsert on the triple).
  const r2 = upsertTasks(db, 'p', 'jira', [task('k1', 'A-new'), task('k3', 'C')], now);
  assert.deepEqual(r2, { created: 1, updated: 1 });

  const k1After = getTask(db, 'p', 'jira', 'k1');
  assert.equal(k1After?.title, 'A-new');
  assert.deepEqual(k1After?.labels, []);
  assert.deepEqual(k1After?.assignees, []);
  assert.deepEqual(k1After?.acceptance, []);
});

test('listTasks filters by sourceId and paginates with limit/offset', async () => {
  const db = await freshDb();
  const now = new Date();
  upsertTasks(db, 'p', 'jira', [task('j1', 'J1'), task('j2', 'J2'), task('j3', 'J3')], now);
  upsertTasks(db, 'p', 'github', [task('g1', 'G1')], now);

  assert.equal(listTasks(db, 'p', {}).length, 4);
  assert.equal(listTasks(db, 'p', { sourceId: 'jira' }).length, 3);
  assert.equal(listTasks(db, 'p', { sourceId: 'github' }).length, 1);
  assert.equal(listTasks(db, 'p', { limit: 2 }).length, 2);
  assert.equal(listTasks(db, 'p', { limit: 2, offset: 2 }).length, 2);
});

test('listTasks orders by updatedAt descending', async () => {
  const db = await freshDb();
  upsertTask(db, 'p', 'jira', task('older', 'A'), new Date('2026-11-01T00:00:00Z'));
  upsertTask(db, 'p', 'jira', task('newer', 'B'), new Date('2026-11-02T00:00:00Z'));
  const rows = listTasks(db, 'p', {});
  assert.equal(rows[0]?.importKey, 'newer');
  assert.equal(rows[1]?.importKey, 'older');
});

test('listTasks pages through tasks of one import, which share updatedAt, each once and in a fixed order', async () => {
  const db = await freshDb();
  const now = new Date();
  upsertTasks(db, 'p', 'jira', [task('c', 'C'), task('a', 'A'), task('b', 'B')], now);
  upsertTasks(db, 'p', 'github', [task('a', 'GA')], now);
  const paged = [0, 1, 2, 3].map((offset) => listTasks(db, 'p', { limit: 1, offset })[0]).map((r) => `${r?.sourceId}/${r?.importKey}`);
  assert.deepEqual(paged, ['github/a', 'jira/a', 'jira/b', 'jira/c']);
});

test('deleteTasks clears a (project, source) pair but not others', async () => {
  const db = await freshDb();
  const now = new Date();
  upsertTasks(db, 'p', 'jira', [task('j1', 'J1'), task('j2', 'J2')], now);
  upsertTasks(db, 'p', 'github', [task('g1', 'G1')], now);
  const deleted = deleteTasks(db, 'p', 'jira');
  assert.equal(deleted, 2);
  assert.equal(listTasks(db, 'p', {}).length, 1);
  assert.equal(listTasks(db, 'p', { sourceId: 'github' })[0]?.title, 'G1');
});

test('recordImport and updateImportProgress tally counts', async () => {
  const db = await freshDb();
  const row = recordImport(db, 'p', 'jira', new Date('2026-11-19T10:00:00Z'), null);
  assert.equal(row.state, 'running');
  assert.equal(row.created, 0);

  updateImportProgress(db, row.id, { created: 3, updated: 1, pages: 1 });
  updateImportProgress(db, row.id, { created: 2, pages: 1, skipped: 1 });

  const after = getImport(db, row.id);
  assert.equal(after?.created, 5);
  assert.equal(after?.updated, 1);
  assert.equal(after?.skipped, 1);
  assert.equal(after?.pages, 2);
});

test('finishImport sets endedAt and state (done)', async () => {
  const db = await freshDb();
  const row = recordImport(db, 'p', 'jira', new Date('2026-11-19T10:00:00Z'), null);
  finishImport(db, row.id, 'done');
  const after = getImport(db, row.id);
  assert.equal(after?.state, 'done');
  assert.ok(after?.endedAt);
  assert.equal(after?.error, null);
});

test('finishImport state=failed carries the redacted error', async () => {
  const db = await freshDb();
  const row = recordImport(db, 'p', 'jira', new Date(), null);
  finishImport(db, row.id, 'failed', { error: 'boom [redacted]' });
  const after = getImport(db, row.id);
  assert.equal(after?.state, 'failed');
  assert.equal(after?.error, 'boom [redacted]');
});

test('finishImport ends a running import only: an owner finishing after its import was failed for it leaves the failure as it was', async () => {
  const db = await freshDb();
  const row = recordImport(db, 'p', 'markdown', new Date(), null);
  assert.equal(failRunningImports(db, 'Lamproom restarted during the import; import again'), 1);
  const failed = getImport(db, row.id);
  assert.equal(failed?.state, 'failed');
  finishImport(db, row.id, 'done', { note: 'late' });
  assert.deepEqual(getImport(db, row.id), failed);
  finishImport(db, row.id, 'failed', { error: 'late too' });
  assert.deepEqual(getImport(db, row.id), failed);
});

test('an import a restart cut off ends as failed with the reason; finished ones keep theirs', async () => {
  const db = await freshDb();
  const cut = recordImport(db, 'p', 'markdown', new Date(), null);
  const finished = recordImport(db, 'p', 'jira', new Date(), null);
  finishImport(db, finished.id, 'done');
  const why = 'Lamproom restarted during the import; import again';
  assert.equal(failRunningImports(db, why), 1);
  assert.equal(getImport(db, cut.id)?.state, 'failed');
  assert.equal(getImport(db, cut.id)?.error, why);
  assert.ok(getImport(db, cut.id)?.endedAt);
  assert.equal(getImport(db, finished.id)?.state, 'done');
  assert.equal(failRunningImports(db, why), 0);
});

test('claimImport reuses a running import whose owner is alive, and inserts nothing', async () => {
  const db = await freshDb();
  const first = claimImport(db, 'p', 'jira', new Date());
  assert.equal(first.reused, false);
  assert.equal(first.row.pid, process.pid);
  const second = claimImport(db, 'p', 'jira', new Date());
  assert.equal(second.reused, true);
  assert.equal(second.row.id, first.row.id);
  assert.equal(listImports(db, 'p').length, 1);
  // another source or project is its own claim
  assert.equal(claimImport(db, 'p', 'markdown', new Date()).reused, false);
  assert.equal(claimImport(db, 'q', 'jira', new Date()).reused, false);
});

test('claimImport fails a running import whose owner is gone (a dead pid, or none) and starts a new one', async () => {
  const db = await freshDb();
  for (const pid of [999999, null]) {
    const old = recordImport(db, 'p', 'jira', new Date(), pid);
    const r = claimImport(db, 'p', 'jira', new Date());
    assert.equal(r.reused, false);
    assert.notEqual(r.row.id, old.id);
    assert.equal(getImport(db, old.id)?.state, 'failed');
    assert.equal(getImport(db, old.id)?.error, 'its process is gone');
    assert.ok(getImport(db, old.id)?.endedAt);
    assert.equal(findLiveImport(db, 'p', 'jira')?.id, r.row.id);
    finishImport(db, r.row.id, 'done');
  }
});

test('failRunningImports leaves a live owner’s import alone and fails one whose owner is dead or unknown', async () => {
  const db = await freshDb();
  const live = recordImport(db, 'p', 'jira', new Date(), process.pid);
  const dead = recordImport(db, 'p', 'markdown', new Date(), 999999);
  const none = recordImport(db, 'q', 'markdown', new Date(), null);
  assert.equal(failRunningImports(db, 'gone'), 2);
  assert.equal(getImport(db, live.id)?.state, 'running');
  assert.equal(getImport(db, dead.id)?.state, 'failed');
  assert.equal(getImport(db, none.id)?.error, 'gone');
});

test('two processes on one database: a claim held by a live child is reused, and replaced once the child is gone', { timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lr-'));
  const path = join(dir, 'lamproom.db');
  const db = openDb(path);
  const code = `import { openDb } from ${JSON.stringify(new URL('../src/db.ts', import.meta.url).href)};
import { claimImport } from ${JSON.stringify(new URL('../src/storage.ts', import.meta.url).href)};
const r = claimImport(openDb(${JSON.stringify(path)}), 'p', 'jira', new Date());
console.log(r.row.id + ' ' + r.reused);
process.stdin.once('data', () => process.exit(0));`;
  const c = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  c.stderr.on('data', (b) => (err += b));
  const closed = new Promise<void>((ok) => c.on('close', () => ok()));
  const [childId, childReused] = (await new Promise<string>((ok) => c.stdout.once('data', (b) => ok(String(b).trim())))).split(' ');
  assert.equal(childReused, 'false', err);
  const mine = claimImport(db, 'p', 'jira', new Date());
  assert.equal(mine.reused, true);
  assert.equal(mine.row.id, childId);
  assert.equal(mine.row.pid, c.pid);
  assert.equal(listImports(db, 'p').length, 1);
  c.stdin.end('go');
  await closed;
  const after = claimImport(db, 'p', 'jira', new Date());
  assert.equal(after.reused, false);
  assert.equal(getImport(db, childId!)?.state, 'failed');
});

test('importEnded fails a running import whose owner is gone and returns it; one that ended on its own is left as it is', async () => {
  const db = await freshDb();
  const orphan = recordImport(db, 'p', 'jira', new Date(), 999999);
  const row = await importEnded(db, orphan.id, 1);
  assert.equal(row?.state, 'failed');
  assert.equal(row?.error, 'its process is gone');
  assert.equal(getImport(db, orphan.id)?.state, 'failed');
  const mine = recordImport(db, 'p', 'markdown', new Date(), process.pid);
  setTimeout(() => finishImport(db, mine.id, 'done'), 20);
  assert.equal((await importEnded(db, mine.id, 1))?.state, 'done');
  assert.equal(await importEnded(db, 'no-such-import', 1), undefined);
});

test('an import older than an hour is gone whatever its pid says (a recycled pid cannot hold a project)', async () => {
  const db = await freshDb();
  const old = new Date(Date.now() - IMPORT_MAX_AGE_MS - 60_000);
  const stale = recordImport(db, 'p', 'jira', old, process.pid);
  assert.equal(findLiveImport(db, 'p', 'jira'), undefined);
  const r = claimImport(db, 'p', 'jira', new Date());
  assert.equal(r.reused, false);
  assert.equal(getImport(db, stale.id)?.error, 'its process is gone');
  const young = recordImport(db, 'q', 'jira', new Date(Date.now() - IMPORT_MAX_AGE_MS + 60_000), process.pid);
  assert.equal(findLiveImport(db, 'q', 'jira')?.id, young.id);
  assert.equal(failRunningImports(db, 'gone'), 0);
  const stale2 = recordImport(db, 'r', 'jira', old, process.pid);
  assert.equal(failRunningImports(db, 'gone'), 1);
  assert.equal(getImport(db, stale2.id)?.state, 'failed');
  assert.equal(getImport(db, young.id)?.state, 'running');
});

test('findLiveImport finds only a running import whose owner is alive', async () => {
  const db = await freshDb();
  recordImport(db, 'p', 'jira', new Date(), 999999);
  recordImport(db, 'p', 'jira', new Date(), null);
  assert.equal(findLiveImport(db, 'p', 'jira'), undefined);
  const live = recordImport(db, 'p', 'jira', new Date(), process.pid);
  assert.equal(findLiveImport(db, 'p', 'jira')?.id, live.id);
});

test('old rows with several running imports for one source: claim reuses the live one and fails the dead ones', async () => {
  const db = await freshDb();
  const dead = recordImport(db, 'p', 'markdown', new Date(Date.now() - 2000), 999999);
  const live = recordImport(db, 'p', 'markdown', new Date(Date.now() - 1000), process.pid);
  const r = claimImport(db, 'p', 'markdown', new Date());
  assert.deepEqual([r.reused, r.row.id], [true, live.id]);
  assert.equal(getImport(db, dead.id)?.state, 'failed');
  assert.equal(getImport(db, live.id)?.state, 'running');
});

test('old rows with several dead running imports: claim fails them all and leaves exactly one running', async () => {
  const db = await freshDb();
  const a = recordImport(db, 'p', 'markdown', new Date(Date.now() - 2000), 999999);
  const b = recordImport(db, 'p', 'markdown', new Date(Date.now() - 1000), null);
  const r = claimImport(db, 'p', 'markdown', new Date());
  assert.equal(r.reused, false);
  assert.equal(getImport(db, a.id)?.state, 'failed');
  assert.equal(getImport(db, b.id)?.state, 'failed');
  assert.deepEqual(listImports(db, 'p').filter((i) => i.state === 'running').map((i) => i.id), [r.row.id]);
  assert.equal(claimImport(db, 'p', 'markdown', new Date()).reused, true);
});

/** A claimer in its own process: opens the database and says `ready`, claims at the moment it is sent, prints what it got, lives on until its stdin ends. */
const claimer = (path: string) => `import { openDb } from ${JSON.stringify(new URL('../src/db.ts', import.meta.url).href)};
import { claimImport } from ${JSON.stringify(new URL('../src/storage.ts', import.meta.url).href)};
const db = openDb(${JSON.stringify(path)});
console.log('ready');
process.stdin.once('data', (start) => {
  while (Date.now() < Number(start)); // all claim at the same moment
  try { console.log('reused=' + claimImport(db, 'p', 'jira', new Date()).reused); } catch (e) { console.log('error=' + e.message); }
});`;

test('processes claiming one import at the same moment: exactly one starts it, the rest reuse it, none fails', { timeout: 60_000 }, async () => {
  for (let round = 1; round <= 3; round++) {
    const dir = await mkdtemp(join(tmpdir(), 'lr-'));
    const path = join(dir, 'lamproom.db');
    const db = openDb(path); // the database exists before any claim, as the app made it: the round races the claim, not the first open
    const kids = Array.from({ length: 8 }, () => {
      const c = spawn(process.execPath, ['--input-type=module', '-e', claimer(path)], { stdio: ['pipe', 'pipe', 'inherit'] });
      const lines = createInterface({ input: c.stdout })[Symbol.asyncIterator]();
      return { c, closed: new Promise((r) => c.on('close', r)), line: async () => (await lines.next()).value as string | undefined };
    });
    try {
      assert.deepEqual(await Promise.all(kids.map((k) => k.line())), Array(8).fill('ready'), `round ${round}`);
      const start = Date.now() + 100;
      for (const k of kids) k.c.stdin.write(`${start}\n`);
      const got = (await Promise.all(kids.map((k) => k.line()))).sort();
      assert.deepEqual(got, ['reused=false', ...Array(7).fill('reused=true')], `round ${round}`);
      assert.equal(listImports(db, 'p').filter((i) => i.state === 'running').length, 1, `round ${round}`);
    } finally {
      for (const k of kids) k.c.stdin.end(); // the winner holds the claim until every claimer has answered
      await Promise.all(kids.map((k) => k.closed));
    }
  }
});

test('findLiveImport returns the running row of a live owner for a (project, source) pair', async () => {
  const db = await freshDb();
  assert.equal(findLiveImport(db, 'p', 'jira'), undefined);
  const r1 = recordImport(db, 'p', 'jira', new Date(), process.pid);
  assert.equal(findLiveImport(db, 'p', 'jira')?.id, r1.id);
  // other project / source do not collide
  assert.equal(findLiveImport(db, 'p', 'github'), undefined);
  assert.equal(findLiveImport(db, 'q', 'jira'), undefined);
  finishImport(db, r1.id, 'done');
  assert.equal(findLiveImport(db, 'p', 'jira'), undefined);
});

test('upsert refuses empty or whitespace importKey', async () => {
  const db = await freshDb();
  assert.throws(() => upsertTask(db, 'p', 'jira', task('', 'x'), new Date()), /importKey/);
  assert.throws(() => upsertTask(db, 'p', 'jira', task('   ', 'x'), new Date()), /importKey/);
});

test('openDb is idempotent for the same path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lr-'));
  const p = join(dir, 'idemp.db');
  const a = openDb(p);
  const b = openDb(p);
  assert.equal(a, b);
});

test('two processes opening a db one migration behind at the same moment both open it', { timeout: 30_000 }, async () => {
  for (let round = 0; round < 4; round++) {
    const dir = await mkdtemp(join(tmpdir(), 'lr-'));
    const path = join(dir, 'lamproom.db');
    // Every migration but the newest, as a db from the release before has them.
    const behind = join(dir, 'drizzle');
    cpSync(fileURLToPath(new URL('../drizzle', import.meta.url)), behind, { recursive: true });
    const journal = join(behind, 'meta', '_journal.json');
    const j = JSON.parse(readFileSync(journal, 'utf8'));
    j.entries.pop();
    writeFileSync(journal, JSON.stringify(j));
    const raw = new Database(path);
    raw.pragma('journal_mode = WAL');
    migrate(drizzle(raw), { migrationsFolder: behind });
    raw.close();
    // Both children load first, then are released together.
    const children = [0, 1].map(() => {
      const code = `import { openDb } from ${JSON.stringify(new URL('../src/db.ts', import.meta.url).href)};
process.stdin.once('data', () => { openDb(${JSON.stringify(path)}); process.exit(0); });
console.log('ready');`;
      const c = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
      let err = '';
      c.stderr.on('data', (b) => (err += b));
      const ready = new Promise<void>((ok) => c.stdout.once('data', () => ok()));
      const done = new Promise<string>((ok) => c.on('close', (status) => ok(status === 0 ? '' : err || `exit ${status}`)));
      return { c, ready, done };
    });
    await Promise.all(children.map((k) => k.ready));
    for (const k of children) k.c.stdin.end('go');
    assert.deepEqual(await Promise.all(children.map((k) => k.done)), ['', ''], `round ${round}`);
  }
});

const base = (key: string): ParsedTask => task(key.toLowerCase(), key, { _hint: { upstream: key, titleSlug: key.toLowerCase() } });
const now = new Date('2026-11-27T10:00:00Z');

test('a new task stores its type and parent; status starts at backlog, or done when the source says done', async () => {
  const db = await freshDb();
  upsertTask(db, 'p', 'jira', { ...base('KAN-2'), type: 'story', parentKey: 'kan-1' }, now);
  upsertTask(db, 'p', 'jira', { ...base('KAN-3'), extras: { statusCategory: 'done' } }, now);
  const a = getTask(db, 'p', 'jira', 'kan-2')!;
  assert.equal(a.type, 'story'); assert.equal(a.parentKey, 'kan-1'); assert.equal(a.status, 'backlog');
  assert.equal(getTask(db, 'p', 'jira', 'kan-3')!.status, 'done');
  assert.equal(getTask(db, 'p', 'jira', 'kan-3')!.type, 'task'); // no type from the source → task
});

test('re-importing updates type and parent but never the status you set', async () => {
  const db = await freshDb();
  upsertTask(db, 'p', 'jira', base('KAN-4'), now);
  assert.deepEqual(moveTask(db, 'p', 'jira', 'kan-4', 'ready-for-human'), { ok: true, task: getTask(db, 'p', 'jira', 'kan-4'), moved: true });
  assert.equal((moveTask(db, 'p', 'jira', 'kan-4', 'ready-for-human') as { moved?: boolean }).moved, false, 'already there: nothing moved');
  upsertTask(db, 'p', 'jira', { ...base('KAN-4'), type: 'bug', extras: { statusCategory: 'done' } }, now);
  const t = getTask(db, 'p', 'jira', 'kan-4')!;
  assert.equal(t.status, 'ready-for-human'); assert.equal(t.type, 'bug');
});

test('moveTask: refuses with the rule’s reason, a gone task with 404, a container by its children’s column', async () => {
  const db = await freshDb();
  assert.deepEqual(moveTask(db, 'p', 'jira', 'nope', 'done'), { ok: false, code: 404, error: 'task not found: nope' });
  upsertTask(db, 'p', 'jira', base('KAN-5'), now);
  const r = moveTask(db, 'p', 'jira', 'kan-5', 'needs-info');
  assert.equal(r.ok, false); assert.equal(!r.ok && r.code, 409); assert.match(!r.ok ? r.error : '', /^Agents set/);
  upsertTask(db, 'p', 'jira', { ...base('KAN-6'), type: 'story' }, now);
  upsertTask(db, 'p', 'jira', { ...base('KAN-7'), parentKey: 'kan-6' }, now);
  assert.equal(moveTask(db, 'p', 'jira', 'kan-6', 'done').ok, false); // the story is "in tasks" while kan-7 is open
});

test('moveTask: a self-parented or nested epic does not loop; an epic is in tasks while a grandchild is open', async () => {
  const db = await freshDb();
  upsertTask(db, 'p', 'jira', { ...base('KAN-8'), type: 'epic', parentKey: 'kan-8' }, now);
  assert.equal(moveTask(db, 'p', 'jira', 'kan-8', 'done').ok, true);
  upsertTask(db, 'p', 'jira', { ...base('KAN-9'), type: 'epic', parentKey: 'kan-8' }, now);
  assert.equal(typeof moveTask(db, 'p', 'jira', 'kan-8', 'backlog').ok, 'boolean');
  upsertTask(db, 'p', 'jira', { ...base('KAN-10'), type: 'epic' }, now);
  upsertTask(db, 'p', 'jira', { ...base('KAN-11'), type: 'story', parentKey: 'kan-10' }, now);
  upsertTask(db, 'p', 'jira', { ...base('KAN-12'), parentKey: 'kan-11' }, now);
  assert.equal(moveTask(db, 'p', 'jira', 'kan-10', 'done').ok, false);
});

async function linked(run = 'r1', key = 'k1') {
  const db = await freshDb();
  upsertTask(db, 'p', 's', task(key, 'T'), new Date('2026-12-09T10:00:00Z'));
  linkTaskRun(db, 'p', 's', key, { workspace: `ws-${key}`, run });
  return db;
}

test('linkTaskRun sets the workspace and run and puts the task in progress', async () => {
  const db = await linked();
  const t = getTask(db, 'p', 's', 'k1');
  assert.deepEqual([t?.status, t?.workspace, t?.run, t?.pr], ['in progress', 'ws-k1', 'r1', null]);
});

test('settleTaskRuns moves a task whose run ended to ready-for-human, and leaves a live one alone', async () => {
  const all: (RunStatus | 'dismissed' | undefined)[] = ['starting', 'running', 'queued', 'waiting', 'paused', 'done', 'failed', 'dismissed', undefined];
  const ended = new Set<unknown>(['done', 'failed', 'dismissed', undefined]);
  for (const status of all) {
    const db = await linked();
    const asked: string[] = [];
    const settled = settleTaskRuns(db, 'p', (run) => (asked.push(run), status));
    assert.deepEqual(asked, ['r1']);
    assert.deepEqual(settled.map((t) => [t.importKey, t.status]), ended.has(status) ? [['k1', 'ready-for-human']] : [], 'it returns the cards it moved');
    assert.equal(getTask(db, 'p', 's', 'k1')?.status, ended.has(status) ? 'ready-for-human' : 'in progress', String(status));
    assert.equal(getTask(db, 'p', 's', 'k1')?.run, 'r1'); // the link stays
  }
});

test('settleTaskRuns skips a row someone moved, or linked to a newer run, in the meantime', async () => {
  const db = await linked();
  upsertTask(db, 'p', 's', task('k2', 'Two'), new Date('2026-12-09T10:00:00Z'));
  linkTaskRun(db, 'p', 's', 'k2', { workspace: 'ws-k2', run: 'old' });
  // while the status is read, k1 is moved by hand and k2 gets a newer run
  const settled = settleTaskRuns(db, 'p', (run) => {
    if (run === 'r1') db.run(sql`UPDATE tasks SET status = 'done' WHERE import_key = 'k1'`);
    if (run === 'old') linkTaskRun(db, 'p', 's', 'k2', { workspace: 'ws-k2', run: 'new' });
    return 'done';
  });
  assert.equal(getTask(db, 'p', 's', 'k1')?.status, 'done');
  const k2 = getTask(db, 'p', 's', 'k2');
  assert.deepEqual([k2?.status, k2?.run], ['in progress', 'new']);
  assert.deepEqual(settled, [], 'neither moved, so neither is returned');
});

test('settleTaskRuns sends a card to needs-context, saying why, when its run failed at its first step', async () => {
  const db = await linked();
  const settled = settleTaskRuns(db, 'p', () => 'failed', (run) => (run === 'r1' ? 'triage' : undefined));
  assert.deepEqual(settled.map((t) => [t.status, t.held]), [['needs-context', 'triage turned it away: its run says why']]);
  assert.equal(getTask(db, 'p', 's', 'k1')?.status, 'needs-context');
  const done = await linked();
  assert.equal(settleTaskRuns(done, 'p', () => 'done', () => 'triage')[0].status, 'ready-for-human', 'only a failed run is turned away');
});

test('claimTask takes a card once; releaseTask puts it back as it was, saying why', async () => {
  const db = await linked();
  db.run(sql`UPDATE tasks SET status = 'ready-for-agent'`);
  const t = getTask(db, 'p', 's', 'k1')!;
  assert.equal(claimTask(db, t), true);
  assert.equal(claimTask(db, t), false, 'the second start finds it taken');
  assert.deepEqual([getTask(db, 'p', 's', 'k1')?.status, getTask(db, 'p', 's', 'k1')?.run], ['in progress', null]);
  releaseTask(db, t, 'Docker is not running');
  const back = getTask(db, 'p', 's', 'k1');
  assert.deepEqual([back?.status, back?.run, back?.held], ['ready-for-agent', 'r1', 'Docker is not running']);
  assert.equal(claimTask(db, back!), true);
  assert.equal(getTask(db, 'p', 's', 'k1')?.held, null, 'a claim clears why it was held');
});

test('releaseStarting sends a card a restart left starting to backlog; moveTask clears held', async () => {
  const db = await linked();
  db.run(sql`UPDATE tasks SET run = NULL`);
  assert.equal(releaseStarting(db), 1);
  assert.equal(getTask(db, 'p', 's', 'k1')?.status, 'backlog');
  assert.match(getTask(db, 'p', 's', 'k1')?.held ?? '', /restarted/);
  moveTask(db, 'p', 's', 'k1', 'ready-for-agent');
  assert.equal(getTask(db, 'p', 's', 'k1')?.held, null);
  assert.deepEqual(tasksIn(db, 'p', 'ready-for-agent').map((t) => t.importKey), ['k1']);
});

test('settleTaskRuns settles only its own project', async () => {
  const db = await linked();
  upsertTask(db, 'q', 's', task('k1', 'Other'), new Date('2026-12-09T10:00:00Z'));
  linkTaskRun(db, 'q', 's', 'k1', { workspace: 'w', run: 'r1' });
  settleTaskRuns(db, 'p', () => 'done');
  assert.equal(getTask(db, 'q', 's', 'k1')?.status, 'in progress');
});

test('finishWorkspaceTask marks the workspace’s task done, with its pull request when given, and reports how many changed', async () => {
  const db = await linked();
  upsertTask(db, 'q', 's', task('k1', 'Other'), new Date('2026-12-09T10:00:00Z'));
  linkTaskRun(db, 'q', 's', 'k1', { workspace: 'ws-k1', run: 'r9' });
  assert.equal(finishWorkspaceTask(db, 'p', 'nowhere'), 0);
  assert.equal(finishWorkspaceTask(db, 'p', 'ws-k1'), 1);
  let t = getTask(db, 'p', 's', 'k1');
  assert.deepEqual([t?.status, t?.pr], ['done', null]);
  assert.equal(finishWorkspaceTask(db, 'p', 'ws-k1', 'https://github.com/o/r/pull/3'), 1);
  t = getTask(db, 'p', 's', 'k1');
  assert.deepEqual([t?.status, t?.pr, t?.run], ['done', 'https://github.com/o/r/pull/3', 'r1']);
  assert.equal(getTask(db, 'q', 's', 'k1')?.status, 'in progress'); // another project's, same workspace id
});

test('a re-import keeps the workspace, run and pull request, and the status of a task in progress', async () => {
  const db = await linked();
  finishWorkspaceTask(db, 'p', 'ws-k1', 'https://github.com/o/r/pull/3');
  upsertTask(db, 'p', 's', task('k1', 'Edited'), new Date('2026-12-09T12:00:00Z'));
  const t = getTask(db, 'p', 's', 'k1');
  assert.deepEqual([t?.title, t?.workspace, t?.run, t?.pr, t?.status], ['Edited', 'ws-k1', 'r1', 'https://github.com/o/r/pull/3', 'done']);
  const db2 = await linked();
  upsertTask(db2, 'p', 's', task('k1', 'Edited'), new Date('2026-12-09T12:00:00Z'));
  assert.equal(getTask(db2, 'p', 's', 'k1')?.status, 'in progress');
});

test('linkTaskRun, settleTaskRuns and finishWorkspaceTask stamp updatedAt, and linkTaskRun counts the rows it changed', async () => {
  const db = await freshDb();
  const old = '2020-01-01T00:00:00.000Z';
  upsertTask(db, 'p', 's', task('k1', 'T'), new Date(old));
  assert.equal(linkTaskRun(db, 'p', 's', 'nope', { workspace: 'w', run: 'r' }), 0);
  assert.equal(getTask(db, 'p', 's', 'k1')?.updatedAt, old);
  assert.equal(linkTaskRun(db, 'p', 's', 'k1', { workspace: 'w', run: 'r' }), 1);
  assert.notEqual(getTask(db, 'p', 's', 'k1')?.updatedAt, old);
  db.run(sql`UPDATE tasks SET updated_at = ${old}`);
  settleTaskRuns(db, 'p', () => 'done');
  assert.notEqual(getTask(db, 'p', 's', 'k1')?.updatedAt, old);
  db.run(sql`UPDATE tasks SET updated_at = ${old}`);
  finishWorkspaceTask(db, 'p', 'w');
  assert.notEqual(getTask(db, 'p', 's', 'k1')?.updatedAt, old);
});

test('finishWorkspaceTask moves a wontfix card linked to the workspace to done: landing finishes every card linked to it', async () => {
  const db = await linked();
  db.run(sql`UPDATE tasks SET status = 'wontfix' WHERE import_key = 'k1'`);
  assert.equal(finishWorkspaceTask(db, 'p', 'ws-k1'), 1);
  assert.equal(getTask(db, 'p', 's', 'k1')?.status, 'done');
});
