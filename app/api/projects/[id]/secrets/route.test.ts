import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { secretNameProblem } from '../../../../../packages/cli/src/secrets.ts';
import { apiKey } from '../../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-secrets-route-')));
process.env.LAMPROOM_DATA_DIR = data;
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', slug: 'p1', name: 'p1', repoPath: join(data, 'repo') }]));
// `connection()` throws outside a request and `next/server` does not resolve in plain Node: stand in a no-op for it.
registerHooks({ resolve: (s, c, n) => (s === 'next/server' ? { url: 'data:text/javascript,export const connection = async () => {}', shortCircuit: true } : n(s, c)) });
const { GET, PUT, DELETE } = await import('./route.ts');

const cookie = `lamproom_key=${apiKey()}`;
const req = (method: string, id: string, init: { body?: unknown; query?: string; cookie?: string } = {}) =>
  new Request(`http://localhost:3000/api/projects/${id}/secrets${init.query ?? ''}`, {
    method,
    headers: { host: 'localhost:3000', cookie: init.cookie ?? cookie, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

test('PUT sets a secret and answers with names only; GET lists them; no response carries the value', async () => {
  const value = 'hunter2-s3cret-value';
  const put = await PUT(req('PUT', 'p1', { body: { name: 'STRIPE_KEY', value } }), params('p1'));
  assert.equal(put.status, 200);
  const putText = await put.text();
  assert.deepEqual(JSON.parse(putText), { names: ['STRIPE_KEY'] });
  assert.ok(!putText.includes(value));

  const get = await GET(req('GET', 'p1'), params('p1'));
  const getText = await get.text();
  assert.deepEqual(JSON.parse(getText), { names: ['STRIPE_KEY'] });
  assert.ok(!getText.includes(value));
  assert.ok(readFileSync(join(data, 'secrets.json'), 'utf8').includes(value)); // it is stored, just never sent back
});

test('PUT refuses a name Lamproom owns with the same line as secretNameProblem, and a bad value', async () => {
  const bad = await PUT(req('PUT', 'p1', { body: { name: 'PATH', value: 'x' } }), params('p1'));
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: secretNameProblem('PATH') });

  const empty = await PUT(req('PUT', 'p1', { body: { name: 'OK_NAME', value: '' } }), params('p1'));
  assert.equal(empty.status, 400);
  assert.match((await empty.json()).error, /1 to 8192/);

  const shape = await PUT(req('PUT', 'p1', { body: { name: 5 } }), params('p1'));
  assert.equal(shape.status, 400);
  assert.deepEqual((await (await GET(req('GET', 'p1'), params('p1'))).json()).names, ['STRIPE_KEY']);
});

test('DELETE ?name= removes a secret and answers with the names left', async () => {
  await PUT(req('PUT', 'p1', { body: { name: 'OTHER', value: 'v' } }), params('p1'));
  const del = await DELETE(req('DELETE', 'p1', { query: '?name=STRIPE_KEY' }), params('p1'));
  assert.equal(del.status, 200);
  assert.deepEqual(await del.json(), { names: ['OTHER'] });
  assert.equal((await DELETE(req('DELETE', 'p1'), params('p1'))).status, 400); // no name
});

test('an unknown project is 404, and a write without the key is 403', async () => {
  assert.equal((await GET(req('GET', 'nope'), params('nope'))).status, 404);
  assert.equal((await PUT(req('PUT', 'nope', { body: { name: 'A', value: 'b' } }), params('nope'))).status, 404);
  assert.equal((await DELETE(req('DELETE', 'nope', { query: '?name=A' }), params('nope'))).status, 404);
  assert.equal((await PUT(req('PUT', 'p1', { body: { name: 'A', value: 'b' }, cookie: '' }), params('p1'))).status, 403);
});

test('a disk error is a 500 that says why, not an empty answer', async () => {
  rmSync(join(data, 'secrets.json'), { force: true });
  mkdirSync(join(data, 'secrets.json')); // a folder where the file goes: the write fails
  try {
    const put = await PUT(req('PUT', 'p1', { body: { name: 'A_B', value: 'v' } }), params('p1'));
    assert.equal(put.status, 500);
    assert.match((await put.json()).error, /\w/);
  } finally {
    rmSync(join(data, 'secrets.json'), { recursive: true, force: true });
  }
});
