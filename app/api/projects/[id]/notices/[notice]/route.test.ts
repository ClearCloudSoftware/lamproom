import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../../../../../packages/cli/src/db.ts';
import { addNotice, listNotices } from '../../../../../../packages/cli/src/notices.ts';
import { apiKey } from '../../../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-notice-delete-')));
process.env.LAMPROOM_DATA_DIR = data;
const { DELETE } = await import('./route.ts');
const db = openDb(join(data, 'lamproom.db')); // the cached handle the route uses

const del = (id: string, notice: string) =>
  DELETE(new Request(`http://localhost:3000/api/projects/${id}/notices/${notice}`, { method: 'DELETE', headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }), {
    params: Promise.resolve({ id, notice }),
  });

test('DELETE dismisses the project’s notice, and 404s for another project’s', async () => {
  const n = addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file: 'BACKLOG.md', location: 'repo', tasks: 3 });
  assert.equal((await del('p2', n.id)).status, 404);
  const ok = await del('p1', n.id);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  assert.deepEqual(listNotices(db, 'p1'), []);
});
