import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// `connection()` throws outside a request, and plain Node can't resolve `next/server` (no `exports` map): the route gets a no-op one.
registerHooks({ resolve: (s, c, n) => (s === 'next/server' ? { url: 'data:text/javascript,export const connection = async () => {}', shortCircuit: true } : n(s, c)) });
const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-plan-usage-route-')));
process.env.LAMPROOM_DATA_DIR = data;
const { GET } = await import('./route.ts');
const get = (q = '', host = 'localhost:3000', headers: Record<string, string> = {}) => GET(new Request(`http://${host}/api/plan-usage${q}`, { headers: { host, ...headers } }));

test('GET /api/plan-usage: refused off localhost and from another site; the shape with no CLI installed', async () => {
  assert.equal((await get('', 'evil.example')).status, 403);
  assert.equal((await get('', 'localhost:3000', { 'sec-fetch-site': 'cross-site' })).status, 403);
  // no `claude` on this path: nothing is installed, so no agent, and nothing is started
  const none = join(data, 'missing-cli');
  const { updateAppSettings } = await import('../../../packages/cli/src/app-settings.ts');
  assert.ok(updateAppSettings(data, { agents: { 'claude-code': { path: none }, opencode: { path: none } } }).ok);
  const res = await get('?refresh=1');
  assert.deepEqual([res.status, await res.json()], [200, { agents: [] }]);
});

test('GET /api/plan-usage: an installed Claude whose probe fails still answers its entry, with the error', async () => {
  const claude = join(data, 'claude');
  writeFileSync(claude, '#!/bin/sh\necho 1.0.0\n'); // answers --version; the SDK query gets no protocol from it
  chmodSync(claude, 0o755);
  const { updateAppSettings } = await import('../../../packages/cli/src/app-settings.ts');
  assert.ok(updateAppSettings(data, { agents: { 'claude-code': { path: claude }, opencode: { path: join(data, 'missing-cli') } } }).ok);
  const v = await (await get('?refresh=1')).json();
  assert.equal(v.agents.length, 1);
  const [a] = v.agents;
  assert.deepEqual([a.id, a.name, a.plan, a.levels, a.windows], ['claude-code', 'Claude Code', null, { warning: 75, critical: 90 }, []]);
  assert.equal(typeof a.probe.at, 'string');
  assert.equal(typeof a.probe.error, 'string');
});
