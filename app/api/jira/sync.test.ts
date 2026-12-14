import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../../packages/cli/src/storage.ts';
import { markSynced, readTaskSource, setTaskSource } from '../../../packages/cli/src/task-sources.ts';
import { jiraSyncPass, type SyncStarts } from './sync.ts';

const JQL = 'project = ING AND statusCategory != Done';
const now = new Date('2026-12-14T12:00:00Z');

async function setup(everyMin: 15 | 60 = 15) {
  const db = openDb(join(await mkdtemp(join(tmpdir(), 'lr-jira-sync-')), 'lamproom.db'));
  setTaskSource(db, 'p1', { kind: 'jira', label: 'ING', jql: JQL, sync: 'auto', everyMin }, now);
  return db;
}

/** Both starts answer `result`; `calls` records the kind, project and query or repo of each. */
function stub(result: Awaited<ReturnType<SyncStarts['github']>> | Error) {
  const calls: string[][] = [];
  const answer = async (...call: string[]) => {
    calls.push(call);
    if (result instanceof Error) throw result;
    return result;
  };
  const start: SyncStarts = { jira: (projectId, jql) => answer(projectId, jql), github: (projectId, repo) => answer('github', projectId, repo) };
  return { calls, start };
}

test('a due source is marked synced, then imported', async () => {
  const db = await setup();
  const { calls, start } = stub({ ok: true, importId: 'i1', reused: false });
  const lines: string[] = [];
  await jiraSyncPass(db, now, start, (l) => lines.push(l));
  assert.deepEqual(calls, [['p1', JQL]]);
  assert.equal(readTaskSource(db, 'p1')!.lastSyncAt, now.toISOString());
  assert.deepEqual(lines, ['-- jira sync: p1: import i1']);
});

test('a source whose import cannot start is still marked, so it waits its interval', async () => {
  const db = await setup();
  const { calls, start } = stub({ ok: false, status: 400, error: 'no Jira credentials configured' });
  const lines: string[] = [];
  await jiraSyncPass(db, now, start, (l) => lines.push(l));
  assert.equal(readTaskSource(db, 'p1')!.lastSyncAt, now.toISOString());
  assert.deepEqual(lines, ['-- jira sync: p1: not started: no Jira credentials configured']);
  await jiraSyncPass(db, new Date(now.getTime() + 60_000), start, () => {});
  assert.equal(calls.length, 1);
});

test('a start that throws is logged and the pass moves on', async () => {
  const db = await setup();
  setTaskSource(db, 'p2', { kind: 'jira', label: 'B', jql: 'project = B', sync: 'auto', everyMin: 15 }, now);
  const { calls, start } = stub(new Error('boom'));
  const lines: string[] = [];
  await jiraSyncPass(db, now, start, (l) => lines.push(l));
  assert.equal(calls.length, 2);
  assert.deepEqual(lines.sort(), ['-- jira sync: p1: not started: boom', '-- jira sync: p2: not started: boom']);
});

test('a source that is not due is left alone', async () => {
  const db = await setup();
  markSynced(db, 'p1', new Date(now.getTime() - 5 * 60_000));
  const { calls, start } = stub({ ok: true, importId: 'i1', reused: false });
  await jiraSyncPass(db, now, start, () => {});
  assert.equal(calls.length, 0);
});

test('a due GitHub source imports its repo’s issues, said as a github sync', async () => {
  const db = await setup();
  markSynced(db, 'p1', now); // the Jira source is not due
  setTaskSource(db, 'p2', { kind: 'github', label: 'acme/shop', sync: 'auto', everyMin: 60 }, now);
  const { calls, start } = stub({ ok: true, importId: 'i2', reused: false });
  const lines: string[] = [];
  await jiraSyncPass(db, now, start, (l) => lines.push(l));
  assert.deepEqual(calls, [['github', 'p2', 'acme/shop']]);
  assert.equal(readTaskSource(db, 'p2')!.lastSyncAt, now.toISOString());
  assert.deepEqual(lines, ['-- github sync: p2: import i2']);
});
