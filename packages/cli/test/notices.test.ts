import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addNotice, dismissNotice, listNotices } from '../src/notices.ts';
import { openDb } from '../src/storage.ts';

test('notices: added, listed per project oldest first, dismissed only in their own project', async () => {
  const db = openDb(join(await mkdtemp(join(tmpdir(), 'lr-notices-')), 'lamproom.db'));
  const a = addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file: 'planning/q1-backlog.md', location: 'repo', tasks: 31 }, new Date('2026-12-14T10:00:00Z'));
  addNotice(db, { projectId: 'p2', kind: 'delete-backlog', file: 'ingest-q1-plan.md', location: 'machine', tasks: 22 }, new Date('2026-12-14T11:00:00Z'));
  assert.deepEqual(listNotices(db, 'p1').map((n) => n.file), ['planning/q1-backlog.md']);
  assert.equal(listNotices(db).length, 2);
  assert.equal(dismissNotice(db, 'p2', a.id), false);
  assert.equal(dismissNotice(db, 'p1', a.id), true);
  assert.equal(listNotices(db, 'p1').length, 0);
});
