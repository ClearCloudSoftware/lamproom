import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiKey } from './key.ts';
import { refused, runsDir } from './local.ts';
import { OWN_RUNS } from '../../../packages/cli/src/run.ts';

process.env.LAMPROOM_DATA_DIR = mkdtempSync(join(tmpdir(), 'lamproom-local-'));
const key = apiKey();
const withKey = { cookie: `theme=light; lamproom_key=${key}` };

const req = (method: string, headers: Record<string, string>) => new Request('http://localhost:3001/api/projects/clone', { method, headers: { host: 'localhost:3001', ...headers } });
const status = (r: Request) => refused(r)?.status ?? 'ok';

test('the key is 32 random bytes in hex, written once to <data>/api-key and readable only by you', () => {
  const file = join(process.env.LAMPROOM_DATA_DIR!, 'api-key');
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(readFileSync(file, 'utf8'), key);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(apiKey(), key); // the second call reads, it does not make a new one
});

test('a write from another site is refused, even one a browser sends without asking first', () => {
  assert.equal(status(req('POST', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'content-type': 'text/plain', ...withKey })), 403);
  assert.equal(status(req('POST', { origin: 'http://localhost:3000', 'sec-fetch-site': 'same-site', ...withKey })), 403); // another app on this machine
  assert.equal(status(req('DELETE', { origin: 'null', ...withKey })), 403);
  assert.equal(status(req('PATCH', { 'sec-fetch-site': 'cross-site', ...withKey })), 403);
});

test('the app’s own pages and a typed URL still get through', () => {
  assert.equal(status(req('POST', { origin: 'http://localhost:3001', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...withKey })), 'ok');
  assert.equal(status(req('POST', withKey)), 'ok'); // curl with the key sends neither header
  assert.equal(status(new Request('http://x/api', { headers: { host: 'evil.example' } })), 403);
});

test('a read from another site is refused; a typed URL and curl still read', () => {
  assert.equal(status(req('GET', { 'sec-fetch-site': 'cross-site' })), 403);
  assert.equal(status(req('GET', { 'sec-fetch-site': 'same-site' })), 403);
  assert.equal(status(req('HEAD', { 'sec-fetch-site': 'cross-site' })), 403);
  assert.equal(status(req('GET', { origin: 'https://evil.example' })), 403);
  assert.equal(status(req('GET', { 'sec-fetch-site': 'none' })), 'ok');
  assert.equal(status(req('GET', { 'sec-fetch-site': 'same-origin' })), 'ok');
  assert.equal(status(req('GET', {})), 'ok'); // curl sends neither header
});

const box = (headers: Record<string, string>) => new Request('http://host.docker.internal:3210/api/projects/x', { method: 'PATCH', headers: { host: 'localhost:3210', ...headers } });

test('a write without the key is refused, even with a localhost Host', async () => {
  const r = refused(box({}));
  assert.equal(r?.status, 403);
  assert.deepEqual(await r?.json(), { error: "this request lacks Lamproom's key: open the link Lamproom printed when it started" });
  assert.equal(refused(box({ cookie: `lamproom_key=${'0'.repeat(64)}` }))?.status, 403);
  assert.equal(refused(box({ cookie: 'lamproom_key=' }))?.status, 403);
});

test('a write with the key passes', () => {
  assert.equal(refused(box({ cookie: `lamproom_key=${key}` })), undefined);
});

test('reads do not need the key', () => {
  assert.equal(refused(new Request('http://host.docker.internal:3210/api/projects/x', { headers: { host: 'localhost:3210' } })), undefined);
});

test('the runs folder is the one the commands read: Lamproom’s own runs/ wherever the server starts, else LAMPROOM_RUNS_DIR', () => {
  const was = [process.cwd(), process.env.LAMPROOM_RUNS_DIR] as const;
  delete process.env.LAMPROOM_RUNS_DIR;
  process.chdir(tmpdir());
  try {
    assert.equal(runsDir(), OWN_RUNS);
    process.env.LAMPROOM_RUNS_DIR = 'elsewhere';
    assert.equal(runsDir(), join(process.cwd(), 'elsewhere'));
  } finally {
    process.chdir(was[0]);
    if (was[1] === undefined) delete process.env.LAMPROOM_RUNS_DIR;
    else process.env.LAMPROOM_RUNS_DIR = was[1];
  }
});
