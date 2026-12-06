import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiKey } from '../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-claude-token-')));
process.env.LAMPROOM_DATA_DIR = data;
delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
const { DELETE, GET, PUT } = await import('./route.ts');

const TOKEN = `sk-ant-oat01-${'a'.repeat(40)}f00d`;
const call = (method: string, body: unknown, cookie = `lamproom_key=${apiKey()}`) =>
  new Request('http://localhost:3000/api/claude/token', { method, headers: { host: 'localhost:3000', 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

test('the token is saved, shown only by its last four, and forgotten; a write without the key or with a wrong token is refused', async () => {
  assert.equal((await PUT(call('PUT', { token: TOKEN }, ''))).status, 403);
  const bad = await PUT(call('PUT', { token: 'sk-or-v1-nope' }));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /sk-ant-oat01-/);
  const saved = await PUT(call('PUT', { token: TOKEN }));
  assert.deepEqual(await saved.json(), { source: 'saved', last4: 'f00d' });
  assert.equal(JSON.parse(readFileSync(join(data, 'secrets.json'), 'utf8')).claudeToken, TOKEN);
  const read = (host: string) => GET(new Request('http://localhost:3000/api/claude/token', { headers: { host } }));
  assert.deepEqual(await (await read('localhost:3000')).json(), { source: 'saved', last4: 'f00d' });
  assert.equal((await read('evil.example:3000')).status, 403); // a DNS-rebinding page may not read it
  assert.equal((await DELETE(call('DELETE', {}, ''))).status, 403);
  assert.deepEqual(await (await DELETE(call('DELETE', {}))).json(), { source: null, last4: null });
});
