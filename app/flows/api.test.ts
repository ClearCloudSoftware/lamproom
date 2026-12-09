import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call } from './api.ts';

test('a reply with no reason: only a 404 suggests another app on the port', async (t) => {
  let reply = new Response('<html>Not Found</html>', { status: 404 });
  t.mock.method(globalThis, 'fetch', async () => reply);
  await assert.rejects(call('/api/x'), { message: 'GET /api/x answered HTTP 404 with no reason: is another app on this port?' });
  reply = new Response(null, { status: 500 });
  await assert.rejects(call('/api/x', { method: 'POST', body: '{}' }), { message: 'POST /api/x answered HTTP 500 with no reason' });
  reply = Response.json({ error: 'no run x' }, { status: 404 });
  await assert.rejects(call('/api/x'), { message: 'no run x' });
});
