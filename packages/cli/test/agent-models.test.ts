import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderModel } from '@lamproom/core';
import { listAllAgentModels, modelsView, offeredModels, readAgentModels, refreshAgentModels, type ListFn } from '../src/agent-models.ts';
import { updateAppSettings } from '../src/app-settings.ts';
import { writeJsonFile } from '../src/config.ts';
import { readOllamaList } from '../src/ollama.ts';
import { saveKey } from '../src/openrouter.ts';
import type { ApprovedModel } from '../src/settings.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-agent-models-')));
const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }) => (r.ok ? r.value : assert.fail(r.error));
const m = (id: string, efforts: ProviderModel['efforts'] = ['low', 'high']): ProviderModel => ({ id, name: id, efforts });
const approved = (id: string, local?: true): ApprovedModel => ({ id, free: true, price: { in: 0, out: 0 }, approvedAt: '2026-11-27T00:00:00.000Z', ...(local && { local }) });
const KEY = `sk-or-v1-${'a'.repeat(60)}beef`;
const T0 = new Date('2026-11-27T10:00:00Z');

/** A stand-in for each CLI: answers `--version` and `auth status`, so `harnessStatus` finds it installed. */
function stubs(data: string) {
  const bin = (name: string) => {
    const file = join(data, name);
    writeFileSync(file, '#!/bin/sh\necho 1.0.0\n');
    chmodSync(file, 0o755);
    return file;
  };
  value(updateAppSettings(data, { agents: { 'claude-code': { path: bin('claude') }, opencode: { path: bin('opencode') } } }));
}

test('a refresh saves the list; a fresh one is not listed again, and maxAgeMs 0 lists anyway', async () => {
  const data = temp();
  let calls = 0;
  const list: ListFn = async () => (calls++, [m('sonnet')]);
  assert.equal(readAgentModels(data, 'claude-code'), null);
  const first = await refreshAgentModels(data, 'claude-code', undefined, list, T0);
  assert.deepEqual(first, { list: { fetchedAt: T0.toISOString(), models: [m('sonnet')] } });
  assert.deepEqual(readAgentModels(data, 'claude-code'), first.list);
  await refreshAgentModels(data, 'claude-code', undefined, list, new Date(T0.getTime() + 59 * 60_000));
  assert.equal(calls, 1);
  await refreshAgentModels(data, 'claude-code', 0, list, new Date(T0.getTime() + 60_000));
  assert.equal(calls, 2);
});

test('a list that throws, or never answers, keeps the old file and says why', async () => {
  const data = temp();
  const ok = await refreshAgentModels(data, 'claude-code', undefined, async () => [m('sonnet')], T0);
  const bad = await refreshAgentModels(data, 'claude-code', 0, async () => { throw new Error('not signed in'); }, T0);
  assert.deepEqual(bad, { list: ok.list, error: "could not list claude-code's models: not signed in" });
  const hung = await refreshAgentModels(data, 'claude-code', 0, (_c, _p, signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))), T0, 20);
  assert.deepEqual(hung, { list: ok.list, error: "could not list claude-code's models: no answer in 0.02 s" });
  assert.deepEqual(readAgentModels(data, 'claude-code'), ok.list);
});

test('one list per CLI at a time: concurrent refreshes share it, and a hung one is stopped by the timeout, so the next can start', async () => {
  const data = temp();
  let calls = 0;
  let answer!: (ms: ProviderModel[]) => void;
  const list: ListFn = () => (calls++, new Promise((r) => (answer = r)));
  const both = Promise.all([refreshAgentModels(data, 'claude-code', 0, list, T0), refreshAgentModels(data, 'claude-code', 0, list, T0)]);
  await new Promise((r) => setImmediate(r));
  answer([m('sonnet')]);
  const [a, b] = await both;
  assert.deepEqual([calls, a, b], [1, { list: { fetchedAt: T0.toISOString(), models: [m('sonnet')] } }, a]);
  // hung: the timeout aborts the listing, so the next caller starts a fresh one
  const hung: ListFn = (_cli, _path, signal) => (calls++, new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))));
  const late = await refreshAgentModels(data, 'opencode', 0, hung, T0, 10);
  const later = await refreshAgentModels(data, 'opencode', 0, hung, T0, 10);
  assert.deepEqual([calls, late.error, later.error], [3, "could not list opencode's models: no answer in 0.01 s", "could not list opencode's models: no answer in 0.01 s"]);
});

test("OpenCode's cell offers the approved ids of its list, and Ollama's approved models with no efforts; null before the first list", async () => {
  const data = temp();
  assert.equal(offeredModels(data, 'opencode'), null);
  writeJsonFile(join(data, 'agent-models', 'opencode.json'), { fetchedAt: T0.toISOString(), models: [m('openrouter/a/x'), m('openrouter/b/y')] });
  writeJsonFile(join(data, 'ollama-models.json'), { fetchedAt: T0.toISOString(), models: [{ id: 'ollama/q', name: 'q', free: true, price: { in: 0, out: 0 }, local: true, context: null, contextFrom: null, maxContext: null, size: 1 }, { id: 'ollama/r', name: 'r', free: true, price: { in: 0, out: 0 }, local: true, context: null, contextFrom: null, maxContext: null, size: 1 }] });
  value(updateAppSettings(data, { opencodeModels: [approved('openrouter/a/x'), approved('ollama/q', true)] }));
  assert.deepEqual(offeredModels(data, 'opencode'), [m('openrouter/a/x'), { id: 'ollama/q', name: 'q', efforts: [] }]);
  writeJsonFile(join(data, 'agent-models', 'claude-code.json'), { fetchedAt: T0.toISOString(), models: [m('sonnet')] });
  assert.deepEqual(offeredModels(data, 'claude-code'), [m('sonnet')]); // Claude: the whole list
});

test('app start: a CLI that fails does not stop the next, and one line names it', async () => {
  const data = temp();
  stubs(data);
  const lines: string[] = [];
  const list: ListFn = async (cli) => {
    if (cli === 'opencode') throw new Error('boom');
    return [m('sonnet')];
  };
  const never = (async () => assert.fail('Ollama asked with no local model approved')) as typeof fetch;
  await listAllAgentModels(data, list, (l) => lines.push(l), never);
  assert.deepEqual(readAgentModels(data, 'claude-code')?.models, [m('sonnet')]);
  assert.equal(readAgentModels(data, 'opencode'), null);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /opencode/);
});

test('app start: a CLI that is not installed is not listed', async () => {
  const data = temp();
  value(updateAppSettings(data, { agents: { 'claude-code': { path: '/nonexistent/claude' }, opencode: { path: '/nonexistent/opencode' } } }));
  await listAllAgentModels(data, async () => assert.fail('listed a CLI that is not there'), () => {});
});

/** A fetch that answers Ollama's endpoints from `routes`, path → JSON; a path not in it is refused like a closed port. */
const ollama = (routes: Record<string, unknown>) =>
  (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const key = path === '/api/show' ? `/api/show ${JSON.parse(String(init?.body)).model}` : path;
    if (!(key in routes)) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(routes[key]), { status: 200 });
  }) as typeof fetch;
const ROUTES = {
  '/api/version': { version: '0.40.16' },
  '/api/tags': { models: [{ name: 'q', size: 1, capabilities: ['completion', 'tools'], details: {} }] },
  '/api/show q': { parameters: 'num_ctx 65536' },
  '/api/ps': { models: [] },
};

test('app start: Ollama is listed when an approved model is local, and not otherwise', async () => {
  const data = temp();
  stubs(data);
  const list: ListFn = async () => [m('sonnet')];
  await listAllAgentModels(data, list, () => {}, (async () => assert.fail('Ollama asked with no local model approved')) as typeof fetch);
  value(updateAppSettings(data, { opencodeModels: [approved('ollama/q', true)] }));
  await listAllAgentModels(data, list, () => {}, ollama(ROUTES));
  assert.deepEqual(readOllamaList(data)?.map((o) => o.id), ['ollama/q']);
});

test('app start: Ollama not answering keeps its saved list and logs its error line', async () => {
  const data = temp();
  stubs(data);
  value(updateAppSettings(data, { opencodeModels: [approved('ollama/q', true)] }));
  const list: ListFn = async () => [m('sonnet')];
  await listAllAgentModels(data, list, () => {}, ollama(ROUTES));
  const lines: string[] = [];
  await listAllAgentModels(data, list, (l) => lines.push(l), ollama({}));
  assert.deepEqual(readOllamaList(data)?.map((o) => o.id), ['ollama/q']);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Ollama does not answer on http:\/\/127\.0\.0\.1:11434/);
});

test('app start: a settings.json that does not parse is logged, not thrown', async () => {
  const data = temp();
  writeFileSync(join(data, 'settings.json'), '{"agents": ');
  const lines: string[] = [];
  await listAllAgentModels(data, async () => assert.fail('listed with no settings'), (l) => lines.push(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /could not list the agent CLIs' models/);
});

test('app start: a settings key Lamproom does not know does not stop the listing', async () => {
  const data = temp();
  stubs(data);
  const file = join(data, 'settings.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), someNewKey: 1 }));
  let listed = 0;
  const lines: string[] = [];
  await listAllAgentModels(data, async () => (listed++, [m('sonnet')]), (l) => lines.push(l));
  assert.equal(listed, 2, lines.join('\n'));
});

test("app start: a settings key that falls back stops the listing only when it is agents or opencodeModels", async () => {
  const data = temp();
  stubs(data);
  const file = join(data, 'settings.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...saved, knowledge: 'oops' }));
  let listed = 0;
  const lines: string[] = [];
  await listAllAgentModels(data, async () => (listed++, [m('sonnet')]), (l) => lines.push(l));
  assert.equal(listed, 2, lines.join('\n'));
  writeFileSync(file, JSON.stringify({ ...saved, agents: 'oops' }));
  await listAllAgentModels(data, async () => assert.fail('listed with the agents fallen back'), (l) => lines.push(l));
  assert.match(lines.at(-1)!, /could not list the agent CLIs' models: .*agents: must be an object/);
});

test('the models route lists approved ids for OpenCode, falls back to the saved list with an error, and has no fetchedAt before the first list', async () => {
  const data = temp();
  const down: ListFn = async () => { throw new Error('not signed in'); };
  assert.deepEqual(await modelsView(data, 'opencode', false, down), { fetchedAt: null, models: [], error: "could not list opencode's models: not signed in" });
  const list: ListFn = async () => [m('openrouter/a/x'), m('openrouter/b/y')];
  value(updateAppSettings(data, { opencodeModels: [approved('openrouter/a/x')] }));
  assert.deepEqual(await modelsView(data, 'opencode', true, list), { fetchedAt: readAgentModels(data, 'opencode')!.fetchedAt, models: [m('openrouter/a/x')] });
  const view = await modelsView(data, 'opencode', true, down); // a failed refresh keeps the saved list
  assert.deepEqual([view.models, view.error], [[m('openrouter/a/x')], "could not list opencode's models: not signed in"]);
  assert.equal(view.fetchedAt, readAgentModels(data, 'opencode')!.fetchedAt);
});

test("OpenCode's default list asks the fake server, with the saved key applied", async () => {
  const data = temp();
  const fake = fileURLToPath(new URL('../../adapters/test/fixtures/fake-opencode.mjs', import.meta.url));
  writeFileSync(join(data, 'script.json'), '[]');
  value(updateAppSettings(data, { agents: { 'claude-code': { path: null }, opencode: { path: fake } } }));
  assert.ok(saveKey(data, KEY).ok);
  const names = ['OPENROUTER_API_KEY', 'FAKE_OPENCODE_SCRIPT', 'FAKE_OPENCODE_LOG'];
  const before = names.map((n) => process.env[n]);
  delete process.env.OPENROUTER_API_KEY;
  process.env.FAKE_OPENCODE_SCRIPT = join(data, 'script.json');
  process.env.FAKE_OPENCODE_LOG = join(data, 'log.jsonl');
  try {
    const { list, error } = await refreshAgentModels(data, 'opencode', 0);
    assert.equal(error, undefined);
    assert.deepEqual(list?.models, [{ id: 'fake/m1', name: undefined, efforts: ['high'] }]);
    assert.equal(process.env.OPENROUTER_API_KEY, KEY);
  } finally {
    names.forEach((n, i) => (before[i] === undefined ? delete process.env[n] : (process.env[n] = before[i])));
  }
});
