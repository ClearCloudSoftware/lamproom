import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jiraSiteUrl, readJira, saveApiToken } from '../src/jira.ts';
import { buildJiraTransport, ensureFreshCredential, makeRefreshOAuthFn } from '../src/jira-import.ts';

const TOKEN = 'ATATT3x-the-secret-token';
const dir = () => mkdtempSync(join(tmpdir(), 'lr-jira-'));

test('the site address is exactly https://<site>.atlassian.net, whatever else it is dressed in', () => {
  assert.equal(jiraSiteUrl('https://acme.atlassian.net'), 'https://acme.atlassian.net');
  assert.equal(jiraSiteUrl('https://acme.atlassian.net/'), 'https://acme.atlassian.net'); // a trailing slash is normal
  assert.equal(jiraSiteUrl('https://ACME-2.Atlassian.net'), 'https://acme-2.atlassian.net');
  for (const bad of [
    'http://acme.atlassian.net', // plain http: the token would cross the network in the clear
    'https://evil.example',
    'https://evil.example/acme.atlassian.net',
    'https://acme.atlassian.net.evil.example',
    'https://x@evil.example', // userinfo
    'https://acme.atlassian.net@evil.example',
    'https://user:pw@acme.atlassian.net',
    'https://evil.example\\@acme.atlassian.net', // a backslash ends the host: the old transport sent the token to evil.example
    'https://acme.atlassian.net.', // a trailing dot is another name
    'https://acme.atlassian.net/path',
    'https://acme.atlassian.net/..//evil',
    'https://acme.atlassian.net:8443',
    'https://acme.atlassian.net?x=1',
    'https://acme.atlassian.net#x',
    'https://atlassian.net',
    'https://.atlassian.net',
    'acme.atlassian.net',
    '//acme.atlassian.net',
    'ftp://acme.atlassian.net',
    '',
  ]) {
    assert.equal(jiraSiteUrl(bad), undefined, bad);
  }
});

test('saveApiToken saves jira.json at mode 0600, keeps what else is there, and returns a status with no token', () => {
  const d = dir();
  writeFileSync(join(d, 'jira.json'), JSON.stringify({ oauthClientSecret: 'client-secret', defaultJql: 'old' }));
  const r = saveApiToken(d, { baseUrl: ' https://Acme.atlassian.net/ ', email: ' a@acme.com ', token: ` ${TOKEN} `, defaultJql: ' project = A ' });
  assert.ok(r.ok);
  assert.deepEqual(r.value, { connected: true, oauthSecretSaved: true, kind: 'atlassian_api_token', baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com', defaultJql: 'project = A' });
  assert.doesNotMatch(JSON.stringify(r), new RegExp(TOKEN));
  assert.deepEqual(readJira(d).credential, { kind: 'atlassian_api_token', baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com', token: TOKEN });
  assert.equal(readJira(d).oauthClientSecret, 'client-secret');
  if (process.platform !== 'win32') assert.equal(statSync(join(d, 'jira.json')).mode & 0o777, 0o600);
  // Without a default query, the saved one stays.
  assert.ok(saveApiToken(d, { baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com', token: TOKEN }).ok);
  assert.equal(readJira(d).defaultJql, 'project = A');
});

test('saveApiToken refuses what the route refused, with a text that never carries the token, and writes nothing', () => {
  const d = dir();
  const bads: unknown[] = [
    { baseUrl: 'http://acme.atlassian.net', email: 'a@acme.com', token: TOKEN },
    { baseUrl: 'https://x@evil.example', email: 'a@acme.com', token: TOKEN },
    { baseUrl: 'https://acme.atlassian.net', email: `not an email ${TOKEN}`, token: TOKEN },
    { baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com', token: '  ' },
    { baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com' },
    { baseUrl: TOKEN, email: TOKEN, token: TOKEN, defaultJql: 5 },
    { baseUrl: 7, email: 'a@acme.com', token: TOKEN },
    'a string',
    null,
  ];
  for (const bad of bads) {
    const r = saveApiToken(d, bad);
    assert.ok(!r.ok);
    assert.equal(r.status, 400);
    assert.ok(r.error.length > 0);
    assert.doesNotMatch(r.error, new RegExp(TOKEN), JSON.stringify(bad));
  }
  assert.throws(() => readFileSync(join(d, 'jira.json'))); // none of them wrote the file
});

test('a saved address that is not https://<site>.atlassian.net never gets the token: no transport is built', () => {
  const cred = (baseUrl: string) => ({ kind: 'atlassian_api_token' as const, baseUrl, email: 'a@acme.com', token: TOKEN });
  assert.ok(buildJiraTransport(cred('https://acme.atlassian.net')));
  assert.ok(buildJiraTransport(cred('https://acme.atlassian.net/'))); // saved with a slash before: still fine
  for (const bad of ['https://x@evil.example', 'http://acme.atlassian.net', 'evil.example']) {
    assert.throws(() => buildJiraTransport(cred(bad)), (e: Error) => !e.message.includes(TOKEN) && /atlassian\.net/.test(e.message), bad);
  }
});

const oauth = (over: Record<string, string> = {}) => ({ kind: 'atlassian_oauth' as const, accessToken: 'acc-1', refreshToken: 'ref-1', expiresAt: '2000-01-01T00:00:00Z', cloudId: '11111111-2222-3333-4444-555555555555', siteName: 'acme', ...over });

test('an OAuth credential whose cloudId is not a UUID is refused: the transport would take it for a host and send the access token there', () => {
  assert.ok(buildJiraTransport(oauth()));
  for (const bad of ['evil.example', 'https://evil.example', 'evil.example/11111111-2222-3333-4444-555555555555', '']) {
    assert.throws(() => buildJiraTransport(oauth({ cloudId: bad })), (e: Error) => !e.message.includes('acc-1') && /cloud id/i.test(e.message), bad);
  }
});

/** Runs `fn` with `fetch` answering one refresh (new tokens), after `during()` has run: a save that lands while the refresh is in flight. */
async function withRefresh<T>(during: () => void, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    during();
    return new Response(JSON.stringify({ access_token: 'acc-2', refresh_token: 'ref-2', expires_in: 3600 }), { status: 200 });
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test('a token refresh is saved, but never over a credential saved while it ran', async () => {
  for (const how of ['ensureFreshCredential', 'makeRefreshOAuthFn'] as const) {
    const run = async (during: (d: string) => void) => {
      const d = dir();
      const settings = { credential: oauth(), defaultJql: 'project = A' };
      writeFileSync(join(d, 'jira.json'), JSON.stringify(settings));
      const fresh = await withRefresh(
        () => during(d),
        () => (how === 'ensureFreshCredential' ? ensureFreshCredential(d, settings).then((r) => r.cred) : makeRefreshOAuthFn(d, settings)(oauth())),
      );
      return { d, fresh: fresh as { accessToken: string } };
    };
    // Nothing else saved: the refreshed credential is written, and the rest of the file is kept.
    const plain = await run(() => {});
    assert.equal(plain.fresh.accessToken, 'acc-2', how);
    const saved = readJira(plain.d);
    assert.deepEqual([(saved.credential as { accessToken: string }).accessToken, (saved.credential as { refreshToken: string }).refreshToken, saved.defaultJql], ['acc-2', 'ref-2', 'project = A'], how);
    // jira-login (an API token) lands meanwhile: it stays.
    const apiToken = { kind: 'atlassian_api_token', baseUrl: 'https://acme.atlassian.net', email: 'a@acme.com', token: TOKEN };
    const lost = await run((d) => writeFileSync(join(d, 'jira.json'), JSON.stringify({ credential: apiToken, defaultJql: 'project = NEW' })));
    assert.deepEqual(readJira(lost.d), { credential: apiToken, defaultJql: 'project = NEW' }, how);
    assert.equal(lost.fresh.accessToken, 'acc-2', how); // this import still uses what it refreshed
    // The same site connected again (a new refresh token) meanwhile: it stays too.
    const again = oauth({ accessToken: 'acc-9', refreshToken: 'ref-9' });
    const same = await run((d) => writeFileSync(join(d, 'jira.json'), JSON.stringify({ credential: again })));
    assert.deepEqual(readJira(same.d), { credential: again }, how);
    // Another site, holding the same refresh token (a hand-edited file): it stays, and never gets this site's tokens.
    const other = oauth({ cloudId: '99999999-8888-7777-6666-555555555555', siteName: 'other' });
    const site = await run((d) => writeFileSync(join(d, 'jira.json'), JSON.stringify({ credential: other })));
    assert.deepEqual(readJira(site.d), { credential: other }, how);
  }
});
