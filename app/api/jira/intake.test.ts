import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claimImport, getImport, openDb } from '../../../packages/cli/src/storage.ts';

const data = mkdtempSync(join(tmpdir(), 'lr-jira-intake-'));
after(() => rmSync(data, { recursive: true, force: true }));
process.env.LAMPROOM_DATA_DIR = data;
const { startJiraIntake } = await import('./intake.ts');

test('a token refresh that fails is said by a fixed text, without the tokens or the client secret', async () => {
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', slug: 'p1', name: 'p1', repoPath: data }]));
  const credential = { kind: 'atlassian_oauth', accessToken: 'old-access', refreshToken: 'secret-refresh', expiresAt: '2000-01-01T00:00:00Z', cloudId: 'c', siteName: 's' };
  writeFileSync(join(data, 'jira.json'), JSON.stringify({ credential }));
  const real = globalThis.fetch;
  writeFileSync(join(data, 'jira.json'), JSON.stringify({ credential, oauthClientSecret: 'client-secret-1' }));
  globalThis.fetch = async () => new Response('bad refresh_token secret-refresh for old-access with client-secret-1', { status: 400 });
  try {
    const r = await startJiraIntake('p1', 'project = ING');
    assert.equal(r.ok, false);
    // Atlassian's answer is never quoted: it can echo what was sent, the client secret included.
    assert.equal(!r.ok && r.error, 'the Jira sign-in could not be refreshed (status 400); connect Jira again');
  } finally {
    globalThis.fetch = real;
  }
});

test('a second start watches the import already running, and fails it once its process is gone', async () => {
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p2', slug: 'p2', name: 'p2', repoPath: data }]));
  writeFileSync(join(data, 'jira.json'), JSON.stringify({ credential: { kind: 'atlassian_api_token', baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com', token: 't' } }));
  const owner = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' });
  const db = openDb(join(data, 'lamproom.db'));
  const { row } = claimImport(db, 'p2', 'jira', new Date(), owner.pid);
  const r = await startJiraIntake('p2', 'project = ING');
  assert.deepEqual(r, { ok: true, importId: row.id, reused: true });
  owner.kill('SIGKILL');
  const until = Date.now() + 10_000;
  while (getImport(db, row.id)?.state === 'running' && Date.now() < until) await new Promise((res) => setTimeout(res, 100));
  assert.equal(getImport(db, row.id)?.state, 'failed');
  assert.equal(getImport(db, row.id)?.error, 'its process is gone');
});
