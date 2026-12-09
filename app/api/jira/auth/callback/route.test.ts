import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiKey } from '../../../flows/key.ts';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-jira-cb-')));
after(() => rmSync(base, { recursive: true, force: true }));
process.env.LAMPROOM_DATA_DIR = base;
const { GET } = await import('./route.ts');
const start = await import('../start/route.ts');

const call = async (query: string) => {
  const res = await GET(new Request(`http://localhost:3000/api/jira/auth/callback${query}`));
  return { status: res.status, to: new URL(res.headers.get('location') ?? '', 'http://localhost:3000') };
};

test("Atlassian's own refusal reaches the settings page as a short code", async () => {
  const r = await call('?error=invalid_scope&state=x');
  assert.equal(r.status, 302);
  assert.equal(r.to.pathname, '/settings/connections/tasks/jira');
  assert.deepEqual([r.to.searchParams.get('auth'), r.to.searchParams.get('auth_error')], ['missing', 'invalid_scope']);
  assert.equal((await call('?error=access_denied')).to.searchParams.get('auth_error'), 'access_denied');
});

test('anything but a short lowercase code is dropped, and a code with a real answer is not a refusal', async () => {
  for (const bad of ['Invalid-Scope', 'x'.repeat(41), '<script>', 'a b', '']) {
    const r = await call(`?error=${encodeURIComponent(bad)}&state=x`);
    assert.deepEqual([r.to.searchParams.get('auth'), r.to.searchParams.has('auth_error')], ['missing', false], bad);
  }
  const withCode = await call('?error=invalid_scope&code=c&state=nope');
  assert.deepEqual([withCode.to.searchParams.get('auth'), withCode.to.searchParams.has('auth_error')], ['state', false]);
});

test('Sign in with Atlassian asks for write:jira-work, so a comment is allowed', async () => {
  const res = await start.POST(new Request('http://localhost:3000/api/jira/auth/start', { method: 'POST', headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }));
  const { authUrl } = (await res.json()) as { authUrl: string };
  assert.ok(new URL(authUrl).searchParams.get('scope')?.split(' ').includes('write:jira-work'), authUrl);
});
