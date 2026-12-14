import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, request } from './api.ts';

test('a reply with no reason: only a 404 suggests another app on the port', async (t) => {
  let reply = new Response('<html>Not Found</html>', { status: 404 });
  t.mock.method(globalThis, 'fetch', async () => reply);
  await assert.rejects(call('/api/x'), { message: 'GET /api/x answered HTTP 404 with no reason: is another app on this port?' });
  reply = new Response(null, { status: 500 });
  await assert.rejects(call('/api/x', { method: 'POST', body: '{}' }), { message: 'POST /api/x answered HTTP 500 with no reason' });
  reply = Response.json({ error: 'no run x' }, { status: 404 });
  await assert.rejects(call('/api/x'), { message: 'no run x' });
});

test('a request has a deadline, and a server that never answers is named', async (t) => {
  let signal: AbortSignal | undefined;
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    throw new DOMException('The operation timed out.', 'TimeoutError');
  });
  await assert.rejects(call('/api/x', { method: 'POST', body: '{}' }), { message: "POST /api/x: the server didn't answer in 5 minutes. It may still be doing it: check before you try again" });
  assert.ok(signal, 'a deadline signal goes with the request');
  await assert.rejects(request('/api/y'), { message: "GET /api/y: the server didn't answer in 5 minutes" });
});
