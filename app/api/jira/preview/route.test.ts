import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-jira-preview-')));
after(() => rmSync(base, { recursive: true, force: true }));
process.env.LAMPROOM_DATA_DIR = base;
const { GET } = await import('./route.ts');

test('a saved address that is not https://<site>.atlassian.net is refused with 400, as the import refuses it, and nothing is sent', async () => {
  writeFileSync(join(base, 'jira.json'), JSON.stringify({ credential: { kind: 'atlassian_api_token', baseUrl: 'https://evil.example', email: 'a@acme.com', token: 'tok-secret' }, defaultJql: 'project = A' }));
  const sent: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    sent.push(String(input));
    throw new Error('no network in tests');
  }) as typeof fetch;
  try {
    const r = await GET(new Request('http://localhost:5267/api/jira/preview', { headers: { host: 'localhost:5267' } }));
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'the saved Jira address is not https://<site>.atlassian.net; save the credentials again' });
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(sent, []);
});
