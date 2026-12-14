import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appSettingsFallback, appSettingsForRun, appSettingsProblem, readAppSettings, updateAppSettings } from '../src/app-settings.ts';
import type { ProviderModel } from '@lamproom/core';
import { APP_DEFAULTS, APP_PORT, AppSettingsSchema, cellProblem, freeAnalystModel, MODELS_PAGE, OverridesSchema, platformOverrides, type ProjectTypeId, resolveSettings } from '../src/settings.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-settings-')));
const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }) => (r.ok ? r.value : assert.fail(r.error));

test('app settings: defaults with no file, an edit is kept, a bad value is refused with why', () => {
  const data = temp();
  assert.deepEqual(readAppSettings(data), APP_DEFAULTS);
  value(updateAppSettings(data, { projectsFolder: '~/code', budget: { capUsd: 200, alertAt: 75, onLimit: 'ask' } }));
  assert.equal(readAppSettings(data).projectsFolder, '~/code');
  assert.equal(readAppSettings(data).budget.capUsd, 200);
  assert.equal(readAppSettings(data).trust, 'normal'); // untouched keys keep their defaults
  assert.deepEqual(updateAppSettings(data, { escalation: { channel: 'billing', nudgeMin: 5 } }), { ok: false, status: 400, error: 'a Slack channel, like #billing-alerts' });
  assert.deepEqual(updateAppSettings(data, { projectsFolder: 'code' }), { ok: false, status: 400, error: 'a folder path: absolute, or starting with ~/' });
  value(updateAppSettings(data, { projectsFolder: null }));
  assert.equal(readAppSettings(data).projectsFolder, null);
});

test('a settings.json that does not parse reads as the defaults and is named', () => {
  const data = temp();
  writeFileSync(join(data, 'settings.json'), '{ "trust": ');
  assert.deepEqual(readAppSettings(data), APP_DEFAULTS);
  assert.match(appSettingsProblem(data)!, /does not parse/);
});

test('a save never overwrites a settings.json that does not parse; one with an unknown key saves and keeps it', () => {
  const data = temp();
  const file = join(data, 'settings.json');
  writeFileSync(file, '{');
  const r = updateAppSettings(data, { draft: true });
  assert.ok(!r.ok && r.status === 409);
  assert.equal(readFileSync(file, 'utf8'), '{');
  writeFileSync(file, '{ "trust": "trusted", "projectsFolder": "~/code", "someOldKey": 1 }');
  assert.equal(updateAppSettings(data, { draft: true }).ok, true);
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(raw.someOldKey, 1);
  assert.equal(raw.draft, true);
});

test('one bad key falls back alone: the rest of the file still applies', () => {
  const data = temp();
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ budget: { ...APP_DEFAULTS.budget, capUsd: 50 }, knowledge: { ...APP_DEFAULTS.knowledge, extra: 1 } }));
  const s = readAppSettings(data);
  assert.equal(s.budget.capUsd, 50);
  assert.deepEqual(s.knowledge, APP_DEFAULTS.knowledge);
  assert.match(appSettingsProblem(data)!, /knowledge/);
  assert.match(appSettingsFallback(data)!, /knowledge/);
});

test('a key Lamproom does not know is ignored and named, for the page and for a run', () => {
  const data = temp();
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ budjet: { capUsd: 10, alertAt: 80, onLimit: 'pause' }, draft: true }));
  const s = readAppSettings(data);
  assert.equal(s.draft, true);
  assert.equal(s.budget.capUsd, null);
  assert.match(appSettingsProblem(data)!, /budjet: unknown setting/);
  assert.match(appSettingsForRun(data).invalid!, /budjet: unknown setting/);
  assert.equal(appSettingsFallback(data), undefined); // nothing reads as a default, so nothing keeps a last good value
});

test('a save keeps what it did not set: the cap and an unknown key survive a save of the address', () => {
  const data = temp();
  const file = join(data, 'settings.json');
  writeFileSync(file, JSON.stringify({ budget: { ...APP_DEFAULTS.budget, capUsd: 50 }, someNewKey: 1 }));
  assert.equal(updateAppSettings(data, { address: 'http://mac.local:3000' }).ok, true);
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(raw.budget.capUsd, 50);
  assert.equal(raw.someNewKey, 1);
});

test('a file holding only the address gains only memory after a save of memory', () => {
  const data = temp();
  const file = join(data, 'settings.json');
  writeFileSync(file, JSON.stringify({ address: 'http://localhost:3000' }));
  assert.equal(updateAppSettings(data, { memory: APP_DEFAULTS.memory }).ok, true);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort(), ['address', 'memory']);
});

test('an internal step this version does not know is ignored, and a bad one falls back alone', () => {
  const data = temp();
  writeFileSync(
    join(data, 'settings.json'),
    JSON.stringify({
      internal: {
        'repo-analyst': { adapter: 'nope', class: 'standard', budgetUsd: 0.5 },
        'backlog-importer': { adapter: 'opencode', class: 'deep', budgetUsd: 1 },
        'future-step': { adapter: 'claude-code', class: 'fast', budgetUsd: 0.1 },
      },
    }),
  );
  assert.deepEqual(readAppSettings(data).internal, { 'repo-analyst': APP_DEFAULTS.internal['repo-analyst'], 'backlog-importer': { adapter: 'opencode', class: 'deep', budgetUsd: 1 } });
  assert.match(appSettingsProblem(data)!, /internal\.repo-analyst/);
});

test('agents or internal that is no object, or an entry that is none, falls back to the defaults and is named', () => {
  const data = temp();
  const file = join(data, 'settings.json');
  writeFileSync(file, JSON.stringify({ agents: 'oops', internal: [1] }));
  assert.deepEqual([readAppSettings(data).agents, readAppSettings(data).internal], [APP_DEFAULTS.agents, APP_DEFAULTS.internal]);
  assert.match(appSettingsFallback(data)!, /agents: must be an object; internal: must be an object; Lamproom uses the default for each$/);
  writeFileSync(file, JSON.stringify({ agents: { 'claude-code': 5, opencode: { path: '/bin/opencode' } } }));
  assert.deepEqual(readAppSettings(data).agents, { 'claude-code': APP_DEFAULTS.agents['claude-code'], opencode: { path: '/bin/opencode' } });
  assert.match(appSettingsFallback(data)!, /agents\.claude-code: /);
  // a file from before model classes still upgrades unsaid: an agent's model goes, its path stays
  writeFileSync(file, JSON.stringify({ agents: { 'claude-code': { path: '/bin/claude', model: 'opus' }, opencode: { model: 'x' } } }));
  assert.deepEqual(readAppSettings(data).agents, { 'claude-code': { path: '/bin/claude' }, opencode: APP_DEFAULTS.agents.opencode });
  assert.equal(appSettingsFallback(data), undefined);
});

test('precedence: app, then the type, then the project; each value says where it came from', () => {
  const app = { ...APP_DEFAULTS, draft: true };
  const r = resolveSettings(app, 'software', { budget: { capUsd: 150, alertAt: 80, onLimit: 'pause' } });
  assert.deepEqual(r.trust, { value: 'normal', from: 'type' });
  assert.deepEqual(r.knowledge, { value: { serena: true, graphify: true, rebuild: 'push' }, from: 'type' });
  assert.deepEqual(r.budget, { value: { capUsd: 150, alertAt: 80, onLimit: 'pause' }, from: 'project' });
  assert.deepEqual(r.draft, { value: true, from: 'app' });
  assert.deepEqual(resolveSettings(app, 'software', { trust: 'untrusted' }).trust, { value: 'untrusted', from: 'project' });
});

test('overrides: every rule the wizard checks, with its message', () => {
  const bad = (ov: unknown) => OverridesSchema.safeParse(ov).error?.issues[0].message;
  assert.equal(bad({ budget: { capUsd: 0, alertAt: 80, onLimit: 'pause' } }), 'a dollar amount above 0');
  assert.equal(bad({ budget: { capUsd: null, alertAt: 80, onLimit: 'pause' } }), 'a dollar amount above 0');
  assert.equal(bad({ budget: { capUsd: 5, alertAt: 101, onLimit: 'pause' } }), 'alert at 1 to 100 percent');
  assert.equal(bad({ budget: { capUsd: 5, alertAt: 2.5, onLimit: 'pause' } }), 'alert at 1 to 100 percent');
  assert.equal(bad({ escalation: { channel: '#Billing', nudgeMin: 5 } }), 'a Slack channel, like #billing-alerts');
  assert.equal(bad({ escalation: { channel: '#ok', nudgeMin: 121 } }), '1 to 120 minutes');
  assert.ok(bad({ network: ['x'] })); // strict: nothing outside Settings
  assert.ok(bad({ trust: 'root' }));
  assert.equal(OverridesSchema.safeParse({ memory: true, draft: false }).success, true);
});

test('agents: only the program path is kept; a path the OS would refuse is refused', () => {
  const data = temp();
  assert.deepEqual(readAppSettings(data).agents, { 'claude-code': { path: null }, opencode: { path: null } });
  const agents = { 'claude-code': { path: '~/bin/claude' }, opencode: { path: null } };
  value(updateAppSettings(data, { agents }));
  assert.deepEqual(readAppSettings(data).agents, agents);
  const bad = (a: unknown) => updateAppSettings(data, { agents: a as typeof agents });
  assert.deepEqual(bad({ ...agents, 'claude-code': { path: 'claude' } }), { ok: false, status: 400, error: 'a program path: absolute, or starting with ~/' });
  assert.equal(bad({ ...agents, 'claude-code': { path: null, model: 'opus' } }).ok, false); // strict: no model any more
});

const opus: ProviderModel = { id: 'opus', name: 'Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
const flash: ProviderModel = { id: 'openrouter/deepseek/deepseek-v4.1-flash', name: 'DeepSeek flash', efforts: ['low', 'high', 'max'] };
const q: ProviderModel = { id: 'ollama/q', name: 'q', efforts: [] };

test('cellProblem: the model must be offered, and the effort one it lists', () => {
  assert.equal(cellProblem('claude-code', { model: 'opus', effort: null }, [opus]), 'opus needs an effort level: low, medium, high, xhigh, max');
  assert.equal(cellProblem('opencode', { model: flash.id, effort: 'medium' }, [flash]), `${flash.id} has no medium effort; it takes low, high, max`);
  assert.equal(cellProblem('opencode', { model: 'ollama/q', effort: 'low' }, [q]), 'ollama/q has no low effort; it takes none');
  assert.equal(cellProblem('opencode', { model: 'ollama/q', effort: null }, [q]), undefined);
  assert.equal(cellProblem('claude-code', { model: 'opus', effort: 'max' }, [opus]), undefined);
  assert.equal(cellProblem('claude-code', { model: 'gpt', effort: 'low' }, [opus]), 'gpt is not a claude-code model on this machine');
  assert.equal(cellProblem('opencode', { model: 'openrouter/x/y', effort: 'low' }, [flash]), `openrouter/x/y is not an approved model; approve it in ${MODELS_PAGE}`);
  // approved, but the CLI's list lacks it (no OpenRouter key when it listed, say): not called unapproved
  assert.equal(cellProblem('opencode', { model: 'openrouter/x/y', effort: 'low' }, [flash], ['openrouter/x/y']), 'openrouter/x/y is approved, but opencode does not list it on this machine');
  assert.equal(cellProblem('opencode', { model: 'openrouter/x/z', effort: 'low' }, [flash], ['openrouter/x/y']), `openrouter/x/z is not an approved model; approve it in ${MODELS_PAGE}`);
  // never listed: only the shape is checked
  assert.equal(cellProblem('claude-code', { model: 'opus', effort: null }, null), undefined);
  assert.equal(cellProblem('opencode', { model: 'anything/x', effort: null }, null), undefined);
});

test('model classes: the defaults pass the schema, and a fresh install saves them', () => {
  assert.equal(AppSettingsSchema.safeParse(APP_DEFAULTS).success, true);
  const d = APP_DEFAULTS.modelClasses;
  assert.equal(d.inUse, 'balanced');
  assert.deepEqual(d.profiles.balanced.fast['claude-code'], { model: 'haiku', effort: 'medium' });
  assert.deepEqual(d.profiles.quality.deep['claude-code'], { model: 'opus', effort: 'xhigh' });
  assert.equal(d.profiles.budget.standard.opencode, null);
  const data = temp();
  const saved = value(updateAppSettings(data, { modelClasses: d }));
  assert.deepEqual(saved.modelClasses, d);
  assert.deepEqual(readAppSettings(data).modelClasses, d);
});

test('model classes: a cell is checked against the CLI’s saved list on save; the message says where', () => {
  const data = temp();
  mkdirSync(join(data, 'agent-models'));
  writeFileSync(join(data, 'agent-models', 'claude-code.json'), JSON.stringify({ fetchedAt: '2026-11-27T00:00:00.000Z', models: [{ id: 'opus', name: 'Opus', efforts: ['low', 'high'] }, { id: 'sonnet', name: 'Sonnet', efforts: ['low', 'high'] }, { id: 'haiku', name: 'Haiku', efforts: ['low', 'high'] }] }));
  const mc = structuredClone(APP_DEFAULTS.modelClasses);
  // the defaults use medium and xhigh, which this list lacks
  assert.deepEqual(updateAppSettings(data, { modelClasses: mc }), { ok: false, status: 400, error: 'quality › deep › claude-code: opus has no xhigh effort; it takes low, high' });
  for (const p of Object.values(mc.profiles)) for (const c of Object.values(p)) c['claude-code'] = { model: 'sonnet', effort: 'low' };
  value(updateAppSettings(data, { modelClasses: mc }));
  mc.profiles.budget.fast['claude-code'] = { model: 'gpt', effort: 'low' };
  assert.deepEqual(updateAppSettings(data, { modelClasses: mc }), { ok: false, status: 400, error: 'budget › fast › claude-code: gpt is not a claude-code model on this machine' });
  mc.profiles.budget.fast['claude-code'] = { model: 'sonnet', effort: null }; // the shape lets it through; the list does not
  assert.deepEqual(updateAppSettings(data, { modelClasses: mc }), { ok: false, status: 400, error: 'budget › fast › claude-code: sonnet needs an effort level: low, high' });
});

test('old settings files: agents keep their path, an old internal entry falls back to its default, the rest is kept', () => {
  const data = temp();
  writeFileSync(join(data, 'settings.json'), JSON.stringify({
    trust: 'untrusted',
    agents: { 'claude-code': { path: null, model: 'opus', effort: 'high' }, opencode: { path: '/x/opencode', model: null, effort: null } },
    internal: { 'repo-analyst': { adapter: 'claude-code', model: 'sonnet', effort: null, budgetUsd: 0.5 } },
  }));
  const s = readAppSettings(data);
  assert.equal(s.trust, 'untrusted');
  assert.deepEqual(s.agents, { 'claude-code': { path: null }, opencode: { path: '/x/opencode' } });
  assert.deepEqual(s.internal, APP_DEFAULTS.internal);
  assert.deepEqual(s.modelClasses, APP_DEFAULTS.modelClasses);
});

test('the Lamproom address is an app setting, for the links in Slack', () => {
  const data = mkdtempSync(join(tmpdir(), 'lr-address-'));
  assert.equal(readAppSettings(data).address, 'http://127.0.0.1:5267');
  assert.deepEqual(updateAppSettings(data, { address: 'ftp://x' }), { ok: false, status: 400, error: 'a web address, like http://127.0.0.1:5267' });
  assert.deepEqual(updateAppSettings(data, { address: 'localhost:3000' }), { ok: false, status: 400, error: 'a web address, like http://127.0.0.1:5267' });
  assert.equal(updateAppSettings(data, { address: ' http://mac.local:3000/ ' }).ok, true);
  assert.equal(readAppSettings(data).address, 'http://mac.local:3000');
});

test('a saved old default address reads as the new default; any other saved address stays', () => {
  const data = temp();
  const file = join(data, 'settings.json');
  for (const old of ['http://localhost:3000', 'http://127.0.0.1:3000/']) {
    writeFileSync(file, JSON.stringify({ address: old }));
    assert.equal(readAppSettings(data).address, 'http://127.0.0.1:5267');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).address, old); // reading does not rewrite the file
  }
  writeFileSync(file, JSON.stringify({ address: 'http://mac.local:3000' }));
  assert.equal(readAppSettings(data).address, 'http://mac.local:3000');
});

test('the port is written in three places; they all agree', () => {
  const root = join(import.meta.dirname, '..', '..', '..');
  const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
  assert.match(scripts.dev, new RegExp(`-p ${APP_PORT}\\b`));
  assert.match(scripts.start, new RegExp(`-p ${APP_PORT}\\b`));
  assert.ok(readFileSync(join(root, 'electron', 'main.js'), 'utf8').includes(`?? ${APP_PORT}`));
});

test('a settings.json holding null, or a list, falls back to the defaults', () => {
  for (const raw of ['null', '[1]']) {
    const data = temp();
    writeFileSync(join(data, 'settings.json'), raw);
    assert.deepEqual(readAppSettings(data), APP_DEFAULTS);
    const r = updateAppSettings(data, { draft: true });
    assert.ok(!r.ok && r.status === 409);
    assert.equal(readFileSync(join(data, 'settings.json'), 'utf8'), raw);
  }
});

test("settings resolve on the app's values with no type, or one PROJECT_TYPES does not own", () => {
  assert.ok(Object.values(resolveSettings(APP_DEFAULTS, null, {})).every((s) => s.from === 'app'));
  assert.ok(Object.values(resolveSettings(APP_DEFAULTS, 'bogus' as ProjectTypeId, {})).every((s) => s.from === 'app'));
  assert.ok(Object.values(resolveSettings(APP_DEFAULTS, 'toString' as ProjectTypeId, {})).every((s) => s.from === 'app')); // an inherited key is not a type
});

test('maxRuns defaults to 4 and takes 0 to 64', () => {
  const data = temp();
  assert.equal(readAppSettings(data).maxRuns, 4);
  value(updateAppSettings(data, { maxRuns: 0 }));
  assert.equal(readAppSettings(data).maxRuns, 0);
  value(updateAppSettings(data, { maxRuns: 64 }));
  for (const bad of [65, -1, 1.5, '2']) {
    assert.deepEqual(updateAppSettings(data, { maxRuns: bad as number }), { ok: false, status: 400, error: 'a whole number from 0 to 64; 0 for no limit' });
  }
  assert.equal(readAppSettings(data).maxRuns, 64);
});

test('platformOverrides: a new project is Trusted on Windows, which has no sandbox yet, and sets nothing elsewhere', () => {
  assert.deepEqual(platformOverrides('win32'), { trust: 'trusted' });
  assert.deepEqual(platformOverrides('darwin'), {});
  assert.deepEqual(platformOverrides('linux'), {});
});

test('the analyst model: an approved local model first, then a free OpenRouter one, never a paid one', () => {
  const m = (id: string, free: boolean, local?: true) => ({ id, free, price: { in: 0, out: 0 }, approvedAt: '2026-12-09T00:00:00.000Z', ...(local ? { local } : {}) });
  assert.equal(freeAnalystModel([]), null);
  assert.equal(freeAnalystModel([m('openrouter/a/paid', false)]), null);
  assert.equal(freeAnalystModel([m('openrouter/a/free:free', true), m('ollama/q', true, true)])?.id, 'ollama/q');
  assert.equal(freeAnalystModel([m('openrouter/a/paid', false), m('openrouter/a/free:free', true)])?.id, 'openrouter/a/free:free');
});
