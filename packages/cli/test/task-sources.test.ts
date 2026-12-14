import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addNotice, listNotices } from '../src/notices.ts';
import { forgetProjectRows, openDb } from '../src/storage.ts';
import { dueSyncs, markSynced, readTaskSource, setTaskSource } from '../src/task-sources.ts';

async function setup() {
  return openDb(join(await mkdtemp(join(tmpdir(), 'lr-task-sources-')), 'lamproom.db'));
}

test('a project has one task source: setting another replaces it', async () => {
  const db = await setup();
  setTaskSource(db, 'p1', { kind: 'markdown', label: 'BACKLOG.md' }, new Date('2026-12-14T10:00:00Z'));
  assert.deepEqual(readTaskSource(db, 'p1'), { kind: 'markdown', label: 'BACKLOG.md', lastSyncAt: null });
  setTaskSource(db, 'p1', { kind: 'jira', label: 'ING', jql: 'project = ING AND statusCategory != Done', sync: 'auto', everyMin: 15 }, new Date('2026-12-14T11:00:00Z'));
  assert.deepEqual(readTaskSource(db, 'p1'), { kind: 'jira', label: 'ING', jql: 'project = ING AND statusCategory != Done', sync: 'auto', everyMin: 15, lastSyncAt: null });
  setTaskSource(db, 'p1', { kind: 'github', label: 'acme/shop', sync: 'manual', everyMin: 60 }, new Date('2026-12-14T12:00:00Z'));
  assert.deepEqual(readTaskSource(db, 'p1'), { kind: 'github', label: 'acme/shop', sync: 'manual', everyMin: 60, lastSyncAt: null });
  assert.equal(readTaskSource(db, 'nope'), undefined);
});

test('dueSyncs: automatic Jira and GitHub sources whose interval has passed, never manual or markdown', async () => {
  const db = await setup();
  const now = new Date('2026-12-14T12:00:00Z');
  setTaskSource(db, 'fresh', { kind: 'jira', label: 'A', jql: 'project = A', sync: 'auto', everyMin: 15 }, now); // never synced: due
  setTaskSource(db, 'recent', { kind: 'jira', label: 'B', jql: 'project = B', sync: 'auto', everyMin: 15 }, now);
  markSynced(db, 'recent', new Date('2026-12-14T11:50:00Z')); // 10 min ago: not due
  setTaskSource(db, 'old', { kind: 'jira', label: 'C', jql: 'project = C', sync: 'auto', everyMin: 15 }, now);
  markSynced(db, 'old', new Date('2026-12-14T11:44:00Z')); // 16 min ago: due
  setTaskSource(db, 'byhand', { kind: 'jira', label: 'D', jql: 'project = D', sync: 'manual', everyMin: 15 }, now);
  setTaskSource(db, 'md', { kind: 'markdown', label: 'BACKLOG.md' }, now);
  setTaskSource(db, 'gh', { kind: 'github', label: 'acme/shop', sync: 'auto', everyMin: 60 }, now);
  setTaskSource(db, 'gh-byhand', { kind: 'github', label: 'acme/web', sync: 'manual', everyMin: 60 }, now);
  const due = dueSyncs(db, now).sort((a, b) => a.projectId.localeCompare(b.projectId));
  assert.deepEqual(due, [
    { projectId: 'fresh', kind: 'jira', jql: 'project = A' },
    { projectId: 'gh', kind: 'github', repo: 'acme/shop' },
    { projectId: 'old', kind: 'jira', jql: 'project = C' },
  ]);
});

test('forgetProjectRows removes the project’s task source and notices', async () => {
  const db = await setup();
  const now = new Date('2026-12-14T10:00:00Z');
  setTaskSource(db, 'p1', { kind: 'markdown', label: 'BACKLOG.md' }, now);
  setTaskSource(db, 'p2', { kind: 'markdown', label: 'BACKLOG.md' }, now);
  addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file: 'BACKLOG.md', location: 'repo', tasks: 3 }, now);
  addNotice(db, { projectId: 'p2', kind: 'delete-backlog', file: 'BACKLOG.md', location: 'repo', tasks: 3 }, now);
  forgetProjectRows(db, 'p1');
  assert.equal(readTaskSource(db, 'p1'), undefined);
  assert.deepEqual(listNotices(db, 'p1'), []);
  assert.ok(readTaskSource(db, 'p2'));
  assert.equal(listNotices(db, 'p2').length, 1);
});
