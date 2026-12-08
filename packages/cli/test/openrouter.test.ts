import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateAppSettings } from '../src/app-settings.ts';
import { loadFlow } from '../src/flow-config.ts';
import { modelRules } from '../src/models.ts';
import { keyView, readCatalogue, refreshCatalogue, removeKey, saveKey, savedKey, toCatalogue, applySavedKey, claudeTokenView, removeClaudeToken, saveClaudeToken } from '../src/openrouter.ts';
import { type ApprovedModel, type Catalogue, FREE_WARNING, modelProblem } from '../src/settings.ts';
import { DELIVERY, flowProject, RUN_IN } from './fixtures/flow.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-openrouter-')));
const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }) => (r.ok ? r.value : assert.fail(r.error));
const KEY = `sk-or-v1-${'a'.repeat(60)}beef`;
const FLASH = 'openrouter/deepseek/deepseek-v4.1-flash';
const approve = (id: string, free: boolean, price = { in: 0.1, out: 0.4 }): ApprovedModel => ({ id, free, price, approvedAt: '2026-11-13T00:00:00.000Z' });
const listed = (id: string, price: { in: number; out: number }) => ({ id, name: id, free: price.in === 0 && price.out === 0, price, context: null });

test("OpenRouter's /models: prices per token become dollars per million, free is 0 and 0, a router with no price is left out", () => {
  const c = toCatalogue({
    data: [
      { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek', context_length: 1000, pricing: { prompt: '0.0000001', completion: '0.0000004' } },
      { id: 'nvidia/nemotron:free', name: 'Nemotron', pricing: { prompt: '0', completion: '0' } },
      { id: 'openrouter/auto', name: 'Auto', pricing: { prompt: '-1', completion: '-1' } },
    ],
  }, new Date('2026-11-13T00:00:00Z'));
  assert.deepEqual(c, {
    fetchedAt: '2026-11-13T00:00:00.000Z',
    models: [
      { id: FLASH, name: 'DeepSeek', free: false, price: { in: 0.1, out: 0.4 }, context: 1000 },
      { id: 'openrouter/nvidia/nemotron:free', name: 'Nemotron', free: true, price: { in: 0, out: 0 }, context: null },
    ],
  });
  assert.throws(() => toCatalogue({ error: 'x' }), /no model list/);
});

test('a step may run on a model only when approved, still listed, and no dearer than when approved', () => {
  const approved = [approve(FLASH, false), approve('openrouter/gone/model', false)];
  const catalogue: Catalogue = { fetchedAt: '', models: [listed(FLASH, { in: 0.1, out: 0.4 })] };
  assert.equal(modelProblem(FLASH, approved, catalogue), undefined);
  assert.equal(modelProblem('openrouter/x/y', approved, catalogue), 'openrouter/x/y is not an approved model; approve it in Settings → Agents → OpenCode models');
  assert.equal(modelProblem('openrouter/gone/model', approved, catalogue), 'openrouter/gone/model is no longer listed by OpenRouter; pick another model');
  assert.equal(modelProblem('openrouter/gone/model', approved, null), undefined); // no list yet: the approval alone
  const dearer: Catalogue = { fetchedAt: '', models: [listed(FLASH, { in: 0.1, out: 0.6 })] };
  assert.equal(modelProblem(FLASH, approved, dearer), `${FLASH} costs more than when you approved it (output $0.4 → $0.6 per million tokens); approve it again in Settings → Agents → OpenCode models`);
  const cheaper: Catalogue = { fetchedAt: '', models: [listed(FLASH, { in: 0.05, out: 0.4 })] };
  assert.equal(modelProblem(FLASH, approved, cheaper), undefined);
});

test('the key: saved owner-only and never shown, an exported one wins, a bad one is refused', () => {
  const data = temp();
  assert.deepEqual(keyView(data, {}), { source: null, last4: null });
  assert.deepEqual(saveKey(data, 'hunter2'), { ok: false, error: 'not an OpenRouter key: they start with sk-or-' });
  assert.deepEqual(saveKey(data, `  ${KEY}\n`), { ok: true });
  assert.equal(savedKey(data), KEY);
  if (process.platform !== 'win32') assert.equal(statSync(join(data, 'secrets.json')).mode & 0o777, 0o600);
  assert.deepEqual(keyView(data, {}), { source: 'saved', last4: 'beef' });
  assert.deepEqual(keyView(data, { OPENROUTER_API_KEY: 'sk-or-exported1234' }), { source: 'env', last4: '1234' });
  assert.deepEqual(keyView(data, { OPENROUTER_API_KEY: KEY }), { source: 'saved', last4: 'beef' }); // copied into env by a run: still removable
  const env: NodeJS.ProcessEnv = {};
  applySavedKey(data, env);
  assert.equal(env.OPENROUTER_API_KEY, KEY);
  const exported: NodeJS.ProcessEnv = { OPENROUTER_API_KEY: 'mine' };
  applySavedKey(data, exported);
  assert.equal(exported.OPENROUTER_API_KEY, 'mine');
  // the settings file, which the pages read, never holds it
  value(updateAppSettings(data, { draft: true }));
  assert.ok(!readFileSync(join(data, 'settings.json'), 'utf8').includes('sk-or-'));
  removeKey(data);
  assert.equal(savedKey(data), undefined);
});
test('the Claude token: saved beside the key, copied to CLAUDE_CODE_OAUTH_TOKEN unless exported, a bad one refused', () => {
  const data = temp();
  const TOKEN = `sk-ant-oat01-${'b'.repeat(40)}cafe`;
  assert.deepEqual(claudeTokenView(data, {}), { source: null, last4: null });
  assert.deepEqual(saveClaudeToken(data, KEY), { ok: false, error: 'not a Claude token: claude setup-token makes one that starts with sk-ant-oat01-' });
  assert.deepEqual(saveKey(data, KEY), { ok: true });
  assert.deepEqual(saveClaudeToken(data, `  ${TOKEN}\n`), { ok: true });
  assert.equal(savedKey(data), KEY); // each keeps the other
  assert.deepEqual(claudeTokenView(data, {}), { source: 'saved', last4: 'cafe' });
  assert.deepEqual(claudeTokenView(data, { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-exported1234' }), { source: 'env', last4: '1234' });
  assert.deepEqual(claudeTokenView(data, { CLAUDE_CODE_OAUTH_TOKEN: TOKEN }), { source: 'saved', last4: 'cafe' }); // copied into env by a run: still removable
  const env: NodeJS.ProcessEnv = {};
  applySavedKey(data, env);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  assert.equal(env.OPENROUTER_API_KEY, KEY);
  const exported: NodeJS.ProcessEnv = { CLAUDE_CODE_OAUTH_TOKEN: 'mine' };
  applySavedKey(data, exported);
  assert.equal(exported.CLAUDE_CODE_OAUTH_TOKEN, 'mine');
  removeClaudeToken(data);
  assert.deepEqual(claudeTokenView(data, {}), { source: null, last4: null });
  assert.equal(savedKey(data), KEY);
});
test('a removed or replaced key or token leaves env at once, but only the copy Lamproom made', () => {
  const TOKEN = `sk-ant-oat01-${'b'.repeat(40)}cafe`;
  const NEW_KEY = `sk-or-v1-${'c'.repeat(60)}f00d`;
  const NEW_TOKEN = `sk-ant-oat01-${'d'.repeat(40)}f00d`;
  const data = temp();
  saveKey(data, KEY);
  saveClaudeToken(data, TOKEN);
  const env: NodeJS.ProcessEnv = {};
  applySavedKey(data, env);
  saveKey(data, NEW_KEY, env);
  saveClaudeToken(data, NEW_TOKEN, env);
  assert.equal(env.OPENROUTER_API_KEY, NEW_KEY);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, NEW_TOKEN);
  removeKey(data, env);
  removeClaudeToken(data, env);
  assert.ok(!('OPENROUTER_API_KEY' in env) && !('CLAUDE_CODE_OAUTH_TOKEN' in env));
  // an exported value that differs from the copy survives a replace and a remove
  saveKey(data, KEY);
  saveClaudeToken(data, TOKEN);
  const mine: NodeJS.ProcessEnv = { OPENROUTER_API_KEY: 'mine', CLAUDE_CODE_OAUTH_TOKEN: 'mine' };
  applySavedKey(data, mine);
  saveKey(data, NEW_KEY, mine);
  saveClaudeToken(data, NEW_TOKEN, mine);
  assert.deepEqual(mine, { OPENROUTER_API_KEY: 'mine', CLAUDE_CODE_OAUTH_TOKEN: 'mine' });
  removeKey(data, mine);
  removeClaudeToken(data, mine);
  assert.deepEqual(mine, { OPENROUTER_API_KEY: 'mine', CLAUDE_CODE_OAUTH_TOKEN: 'mine' });
  // a value exported later that happens to be changed after the copy is not the copy
  saveKey(data, KEY);
  const changed: NodeJS.ProcessEnv = {};
  applySavedKey(data, changed);
  changed.OPENROUTER_API_KEY = 'changed';
  removeKey(data, changed);
  assert.equal(changed.OPENROUTER_API_KEY, 'changed');
});
test('the model list is fetched when stale, kept when fresh, and the saved one serves when OpenRouter cannot be reached', async () => {
  const data = temp();
  let calls = 0;
  const answer = (body: unknown, status = 200) => (async () => (calls++, new Response(JSON.stringify(body), { status }))) as typeof fetch;
  const LIST = { data: [{ id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek', pricing: { prompt: '0.0000001', completion: '0.0000004' } }] };
  const t0 = new Date('2026-11-13T10:00:00Z');
  assert.equal((await refreshCatalogue(data, 3_600_000, answer(LIST), t0)).catalogue?.models.length, 1);
  assert.equal(readCatalogue(data)?.fetchedAt, t0.toISOString());
  await refreshCatalogue(data, 3_600_000, answer(LIST), new Date('2026-11-13T10:30:00Z'));
  assert.equal(calls, 1); // fresh: not fetched
  const down = await refreshCatalogue(data, 0, answer({}, 503), new Date('2026-11-13T12:00:00Z'));
  assert.equal(down.catalogue?.fetchedAt, t0.toISOString());
  assert.equal(down.error, "could not fetch OpenRouter's models: OpenRouter answered 503");
});

test("a flow's opencode step: refused on a model not approved, run with a warning on an approved free one", () => {
  const data = temp();
  const base = flowProject(DELIVERY.replace('model: sonnet', 'class: standard')); // its tests step runs on opencode, FLASH, named directly
  const errors = (r: ReturnType<typeof loadFlow>) => (r.ok ? [] : r.errors);
  assert.deepEqual(errors(loadFlow('flow.yaml', base, RUN_IN, undefined, modelRules(data))), [
    `flow.yaml: steps.tests.model: ${FLASH} is not an approved model; approve it in Settings → Agents → OpenCode models`,
  ]);
  value(updateAppSettings(data, { opencodeModels: [approve(FLASH, false)] }));
  const paid = loadFlow('flow.yaml', base, RUN_IN, undefined, modelRules(data));
  assert.ok(paid.ok, JSON.stringify(paid));
  assert.deepEqual(paid.config.warnings, ['steps.tests.model: names a model directly; class: lets the profile in use pick it']);
  value(updateAppSettings(data, { opencodeModels: [approve(FLASH, true, { in: 0, out: 0 })] }));
  const free = loadFlow('flow.yaml', base, RUN_IN, undefined, modelRules(data));
  assert.ok(free.ok, JSON.stringify(free));
  assert.deepEqual(free.config.warnings, ['steps.tests.model: names a model directly; class: lets the profile in use pick it', `steps.tests.model: ${FLASH} is ${FREE_WARNING}`]);
});
