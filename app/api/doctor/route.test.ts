import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// `next` has no `exports` map, so plain Node can't resolve `next/server`; the file Next itself loads is `next/server.js`.
registerHooks({ resolve: (s, c, n) => n(s === 'next/server' ? 'next/server.js' : s, c) });
// Dynamic: a static import would resolve before the hook is registered.
const { GET } = await import('./route.ts');

test('GET answers only on localhost', async () => {
  // `connection()` throws outside a request, so only the refusal before it is testable here.
  const res = await GET(new Request('http://evil.example/api/doctor', { headers: { host: 'evil.example' } }));
  assert.equal(res.status, 403);
});
