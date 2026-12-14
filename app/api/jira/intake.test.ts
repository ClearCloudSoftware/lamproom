import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const data = mkdtempSync(join(tmpdir(), 'lr-jira-intake-'));
process.env.LAMPROOM_DATA_DIR = data;
const { startJiraIntake } = await import('./intake.ts');

test('a token refresh that fails is said without the tokens', async () => {
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', slug: 'p1', name: 'p1', repoPath: data }]));
  const credential = { kind: 'atlassian_oauth', accessToken: 'old-access', refreshToken: 'secret-refresh', expiresAt: '2000-01-01T00:00:00Z', cloudId: 'c', siteName: 's' };
  writeFileSync(join(data, 'jira.json'), JSON.stringify({ credential }));
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('bad refresh_token secret-refresh for old-access', { status: 400 });
  try {
    const r = await startJiraIntake('p1', 'project = ING');
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.error, 'Jira token refresh failed: atlassian oauth: refresh failed with status 400: bad refresh_token [redacted] for [redacted]');
  } finally {
    globalThis.fetch = real;
  }
});
