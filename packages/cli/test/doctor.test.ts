import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Sandbox } from '../src/flow-config.ts';
import { updateAppSettings } from '../src/app-settings.ts';
import { APP_DEFAULTS, type Knowledge, type Trust } from '../src/settings.ts';
import { doctorNeeds, readSetup, type FlowNeed, type Setup } from '../src/doctor-needs.ts';
import { type Check, CHECK_IDS, type DoctorReport, type Probes, realProbes, runDoctor } from '../src/doctor.ts';
import { OPENSANDBOX_DEFAULT_DOMAIN } from '@lamproom/adapters';
import { doctorCli, renderReport } from '../src/doctor-cli.ts';
import { summaryLine } from '../src/doctor-view.ts';
import { openDb } from '../src/db.ts';
import { pluginsTable } from '../src/schema.ts';

// --- needs --------------------------------------------------------------------------------------------------------

const KN: Knowledge = { serena: true, graphify: true, rebuild: 'push' };
const proj = (name: string, trust: Trust, knowledge = KN) => ({ id: name, name, trust, knowledge, draft: false });
const flow = (name: string, needs: FlowNeed[], sandbox?: Sandbox) => ({ name, needs, ...(sandbox && { sandbox }) });
const setup = (over: Partial<Setup> = {}): Setup => ({
  projects: [],
  newProject: { trust: 'normal', knowledge: KN },
  flows: [],
  unreadableFlows: [],
  localModelApproved: false,
  agents: { 'claude-code': { path: null }, opencode: { path: null } },
  dataDir: '/data',
  flowsDir: '/flows',
  ...over,
});

test('doctorNeeds: Trusted-only machine needs host CLIs, Docker only for new projects', () => {
  const n = doctorNeeds(setup({ projects: [proj('Scratch', 'trusted')], flows: [flow('a', ['claude'])] }), 'lamproom:cli');
  assert.equal(n.container, 'new');
  assert.equal(n.claude, 'yes');
  assert.equal(n.tokenClaude, 'new');
  assert.deepEqual(n.images, ['lamproom:cli']);
  assert.match(n.why.claude, /Scratch is Trusted/);
  assert.match(n.why.docker, /new projects \(Normal\)/);
});

test('doctorNeeds: Normal project needs Docker, image and token; Untrusted adds gVisor', () => {
  const n = doctorNeeds(setup({ projects: [proj('api', 'normal'), proj('x', 'untrusted')], flows: [flow('a', ['claude'])] }), 'lamproom:cli');
  assert.equal(n.container, 'yes');
  assert.equal(n.tokenClaude, 'yes');
  assert.equal(n.gvisor, 'yes');
  assert.equal(n.claude, 'no');
  assert.match(n.why.docker, /api, x/);
});

const py = [{ language: 'python' as const, version: '3.12', evidence: ['pyproject.toml'] }];
const node = [{ language: 'node' as const, version: '24', evidence: ['package.json'] }];

test('doctorNeeds: a Normal project the analysis found Python in needs its image and the kit, and Docker 28; a Node-only one needs neither', () => {
  const n = doctorNeeds(setup({ projects: [{ ...proj('api', 'normal'), toolchains: py }], flows: [flow('a', ['claude'])] }), 'lamproom:cli');
  assert.deepEqual(n.images, ['lamproom:cli', 'lamproom:kit', 'python:3.12-slim']);
  assert.equal(n.dockerVersion, 'yes');
  assert.match(n.why['docker.version'], /api/);
  const plain = doctorNeeds(setup({ projects: [{ ...proj('web', 'normal'), toolchains: node }], flows: [flow('a', ['claude'])] }), 'lamproom:cli');
  assert.deepEqual(plain.images, ['lamproom:cli']);
  assert.equal(plain.dockerVersion, 'no');
  // The repo's own image wins over the analysis, and Lamproom's own image is no project image.
  assert.deepEqual(doctorNeeds(setup({ projects: [{ ...proj('api', 'normal'), toolchains: py, image: 'rust:1-slim' }] }), 'lamproom:cli').images, ['lamproom:cli', 'lamproom:kit', 'rust:1-slim']);
  assert.deepEqual(doctorNeeds(setup({ projects: [{ ...proj('api', 'normal'), toolchains: py, image: 'lamproom:cli' }] }), 'lamproom:cli').images, ['lamproom:cli']);
  // Trusted runs on the host and Untrusted is refused with an image: neither asks for one.
  const other = doctorNeeds(setup({ projects: [{ ...proj('t', 'trusted'), toolchains: py }, { ...proj('u', 'untrusted'), toolchains: py }] }), 'lamproom:cli');
  assert.deepEqual(other.images, ['lamproom:cli']);
  assert.equal(other.dockerVersion, 'no');
  assert.deepEqual(doctorNeeds(setup({ projects: [{ ...proj('api', 'normal'), toolchains: py }] }), 'lamproom:cli', 'win32').images, []);
});

test('readSetup: a Normal project gets the repo file\'s image and the latest analysis\'s toolchains; a file or run that cannot be read means none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-repo-'));
  writeFileSync(join(dir, '.lamproom.yaml'), 'sandbox:\n  image: rust:1-slim\n');
  const bad = mkdtempSync(join(tmpdir(), 'lr-doctor-repo-'));
  writeFileSync(join(bad, '.lamproom.yaml'), 'sandbox:\n  image: bad image\n');
  const row = (name: string, repoPath: string, extra = {}) => ({ ...pj(name, 'normal'), repoPath, ...extra });
  const dataDir = data([row('a', dir, { analysis: { run: 'gone' } }), row('b', bad)]);
  const [a, b] = readSetup(dataDir, '/no/flows', 'linux', mkdtempSync(join(tmpdir(), 'lr-doctor-runs-'))).projects;
  assert.equal(a.image, 'rust:1-slim');
  assert.deepEqual(a.toolchains, []); // its analysis run is gone
  assert.equal(b.image, undefined); // a file that does not pass means no override
});

test('doctorNeeds: a flow docker sandbox makes Docker needed and adds its image', () => {
  const n = doctorNeeds(
    setup({ newProject: { trust: 'trusted', knowledge: KN }, projects: [proj('s', 'trusted')], flows: [flow('b', [], { runtime: 'docker', image: 'my:img', env: [], egress: [] })] }),
    'lamproom:cli',
  );
  assert.equal(n.container, 'yes');
  assert.deepEqual(n.images, ['my:img']);
  assert.match(n.why.docker, /flow b runs in my:img/);
});

test("doctorNeeds on Windows: no box starts there, so it asks for no token, gVisor, image or OpenSandbox", () => {
  const osb: Sandbox = { runtime: 'opensandbox', image: 'lamproom:sandbox', egress: [], credentials: [] };
  const n = doctorNeeds(setup({ projects: [proj('api', 'normal'), proj('x', 'untrusted')], flows: [flow('a', ['claude', 'openrouter']), flow('z', [], osb)] }), 'lamproom:cli', 'win32');
  assert.equal(n.container, 'yes'); // Docker's row says why those projects can't run there
  assert.match(n.why.docker, /api, x/);
  for (const k of ['gvisor', 'tokenClaude', 'opensandbox'] as const) assert.equal(n[k], 'no', k);
  assert.deepEqual([n.images, n.opensandboxImages, n.openrouterInBox], [[], [], false]);
  for (const id of ['docker.gvisor', 'token.claude', 'opensandbox']) assert.match(n.why[id], /sandboxes aren't available on Windows/, id);
  assert.equal(doctorNeeds(setup({ projects: [proj('api', 'normal')], flows: [flow('a', ['claude'])] }), 'lamproom:cli', 'darwin').tokenClaude, 'yes');
  // A flow in an OpenSandbox box is refused on Windows too, so Docker's row counts it.
  const only = doctorNeeds(setup({ newProject: { trust: 'trusted', knowledge: KN }, projects: [proj('s', 'trusted')], flows: [flow('z', [], osb)] }), 'lamproom:cli', 'win32');
  assert.equal(only.container, 'yes');
  assert.match(only.why.docker, /flow z runs in its own sandbox/);
});

test('doctorNeeds: opencode follows openrouter/ollama flows; ollama also by an approved local model', () => {
  const n = doctorNeeds(setup({ projects: [proj('s', 'trusted')], flows: [flow('o', ['openrouter'])], localModelApproved: true }));
  assert.equal(n.opencode, 'yes');
  assert.equal(n.openrouter, 'yes');
  assert.equal(n.ollama, 'yes');
  assert.equal(n.claude, 'no');
});

test('doctorNeeds: uv only for a Trusted project with graphify or Serena on', () => {
  assert.equal(doctorNeeds(setup({ projects: [proj('s', 'trusted', { serena: false, graphify: false, rebuild: 'manual' })] })).uv, 'no');
  assert.equal(doctorNeeds(setup({ projects: [proj('s', 'trusted')] })).uv, 'yes');
});

test('doctorNeeds: opensandbox only when a flow uses it, with its images', () => {
  assert.equal(doctorNeeds(setup()).opensandbox, 'no');
  const n = doctorNeeds(setup({ flows: [flow('z', [], { runtime: 'opensandbox', image: 'lamproom:sandbox', egress: [], credentials: [] })] }));
  assert.equal(n.opensandbox, 'yes');
  assert.deepEqual(n.opensandboxImages, ['lamproom:sandbox']);
});

test('readSetup: missing data and flows folders are empty, not errors', () => {
  const s = readSetup('/no/such/data', '/no/such/flows');
  assert.deepEqual(s.projects, []);
  assert.deepEqual(s.flows.map((f) => f.name), ['repo-analyst', 'backlog-importer']); // the internal steps, with no flows folder
  assert.deepEqual(s.unreadableFlows, []);
  assert.equal(readSetup('/no/such/data', '/no/such/flows', 'darwin').newProject.trust, 'normal');
  assert.equal(readSetup('/no/such/data', '/no/such/flows', 'win32').newProject.trust, 'trusted'); // a new project starts Trusted there
});

test('readSetup: a step naming a plugin the library lacks is a flow that does not load; one the library has loads', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-flows-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  const plugin = join(dataDir, 'skills', 'audit', 'a'.repeat(40));
  mkdirSync(join(plugin, 'skills', 'lint'), { recursive: true });
  writeFileSync(join(plugin, 'skills', 'lint', 'SKILL.md'), '---\nname: lint\ndescription: lint it.\n---\nLint.\n');
  openDb(join(dataDir, 'lamproom.db')).insert(pluginsTable).values({ name: 'audit', url: 'file:///x', commit: 'a'.repeat(40), installedAt: '' }).run();
  const step = (skill: string) => `budget_usd: 1\ndefaults: { adapter: claude-code, model: sonnet }\nsteps:\n  one: { skill: ${skill} }\n`;
  writeFileSync(join(dir, 'has.yaml'), step('/audit:lint'));
  writeFileSync(join(dir, 'lacks.yaml'), step('/nope:lint'));
  assert.deepEqual(readSetup(dataDir, dir).unreadableFlows, ['lacks']);
});

test('readSetup: a flow that does not load is listed, others still count', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-flows-'));
  writeFileSync(join(dir, 'do.md'), 'Do it.\n');
  writeFileSync(join(dir, 'good.yaml'), 'budget_usd: 1\ndefaults: { adapter: claude-code, model: sonnet }\nsteps:\n  one: { prompt: do.md }\n');
  writeFileSync(join(dir, 'bad.yaml'), 'steps: [\n');
  const s = readSetup('/no/such/data', dir);
  assert.deepEqual(s.unreadableFlows, ['bad']);
  assert.deepEqual(
    s.flows.filter((f) => f.name === 'good').map((f) => [f.name, f.needs]),
    [['good', ['claude']]],
  );
});

test('readSetup: projects come with their resolved trust', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  const base = { slug: 'x', repoPath: '/r', defaultFlow: null, baseBranch: null, createdAt: '2026-11-17T00:00:00Z', source: { kind: 'local' } };
  writeFileSync(join(dir, 'projects.json'), JSON.stringify([{ ...base, id: 'p1', name: 'api', type: 'software', overrides: {} }, { ...base, id: 'p2', name: 'Scratch', type: 'software', overrides: { trust: 'trusted' } }]));
  const s = readSetup(dir, '/no/such/flows');
  assert.deepEqual(
    s.projects.map((p) => [p.name, p.trust]),
    [['api', 'normal'], ['Scratch', 'trusted']],
  );
});

const writeProjects = (dir: string, ...overrides: object[]) => {
  const base = { slug: 'x', repoPath: '/r', defaultFlow: null, baseBranch: null, createdAt: '2026-11-17T00:00:00Z', source: { kind: 'local' }, type: 'software' };
  writeFileSync(join(dir, 'projects.json'), JSON.stringify(overrides.map((o, i) => ({ ...base, id: `p${i}`, name: `p${i}`, overrides: o }))));
};

test('a Normal project with no flows needs the Claude token: the analyst runs after every clone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  writeProjects(dir, {});
  const s = readSetup(dir, mkdtempSync(join(tmpdir(), 'lr-doctor-flows-')));
  assert.equal(doctorNeeds(s).tokenClaude, 'yes');
  assert.match(doctorNeeds(s).why['token.claude'], /repo-analyst/);
});

test('an internal step on OpenCode counts as what its class resolves to', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  const { modelClasses, internal } = APP_DEFAULTS;
  const profiles = structuredClone(modelClasses.profiles);
  profiles.balanced.standard.opencode = { model: 'openrouter/qwen/qwen3-coder', effort: null };
  assert.ok(updateAppSettings(dir, { modelClasses: { ...modelClasses, profiles }, internal: { ...internal, 'repo-analyst': { ...internal['repo-analyst'], adapter: 'opencode' } } }).ok);
  const s = readSetup(dir, mkdtempSync(join(tmpdir(), 'lr-doctor-flows-')));
  assert.deepEqual(s.flows.map((f) => [f.name, f.needs]), [['repo-analyst', ['openrouter']], ['backlog-importer', ['claude']]]);
});

test('the internal steps run in draft too: a draft project needs OpenRouter for them, one not in draft still needs claude', () => {
  const flows = mkdtempSync(join(tmpdir(), 'lr-doctor-flows-'));
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  writeProjects(dir, { draft: true }, { draft: true });
  const s = readSetup(dir, flows);
  assert.deepEqual(s.flows.map((f) => [f.name, f.needs, f.hasAi]), [['repo-analyst', ['claude'], true], ['backlog-importer', ['claude'], true]]);
  const n = doctorNeeds(s, 'lamproom:cli');
  assert.equal(n.claude, 'no');
  assert.equal(n.tokenClaude, 'no');
  assert.equal(n.openrouter, 'yes');
  const dir2 = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  writeProjects(dir2, { draft: true }, {});
  const m = doctorNeeds(readSetup(dir2, flows), 'lamproom:cli');
  assert.equal(m.tokenClaude, 'yes'); // the project not in draft is Normal, boxed
  assert.equal(m.openrouterInBox, true); // the draft project is Normal too: its steps run in a box with the key
});

test('a class flow with an empty or stale cell is counted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  mkdirSync(join(dir, 'agent-models'));
  writeFileSync(join(dir, 'agent-models', 'claude-code.json'), JSON.stringify({ fetchedAt: '2026-11-17T00:00:00Z', models: [{ id: 'opus', name: 'Opus', efforts: ['high'] }] }));
  const flows = mkdtempSync(join(tmpdir(), 'lr-doctor-flows-'));
  writeFileSync(join(flows, 'do.md'), 'Do it.\n');
  writeFileSync(join(flows, 'k.yaml'), 'budget_usd: 1\ndefaults: { adapter: claude-code }\nsteps:\n  one: { prompt: do.md }\n');
  const s = readSetup(dir, flows);
  assert.deepEqual(s.unreadableFlows, []);
  assert.deepEqual(s.flows.find((f) => f.name === 'k')?.needs, ['claude']);
  assert.equal(s.flows.find((f) => f.name === 'k')?.hasAi, true);
});

test('a draft project needs OpenCode and OpenRouter', () => {
  const n = doctorNeeds(setup({ projects: [{ ...proj('s', 'trusted'), draft: true }], flows: [flow('a', ['claude'])] }), 'lamproom:cli');
  assert.equal(n.openrouter, 'yes');
  assert.equal(n.opencode, 'yes');
  assert.equal(doctorNeeds(setup({ projects: [proj('s', 'trusted')], flows: [flow('a', ['claude'])] })).openrouter, 'no');
});

test("a draft project's flow with an OpenCode step and no model cell still needs OpenRouter", () => {
  const n = doctorNeeds(setup({ projects: [{ ...proj('s', 'trusted'), draft: true }], flows: [{ ...flow('a', []), hasAi: true }] }), 'lamproom:cli');
  assert.equal(n.openrouter, 'yes');
  assert.equal(n.opencode, 'yes');
  assert.equal(doctorNeeds(setup({ projects: [{ ...proj('s', 'trusted'), draft: true }], flows: [{ ...flow('a', []), hasAi: false }] })).openrouter, 'no');
});

test('with every project in draft, claude steps need neither claude nor its token', () => {
  const draft = (name: string, trust: Trust) => ({ ...proj(name, trust), draft: true });
  const n = doctorNeeds(setup({ projects: [draft('s', 'trusted'), draft('b', 'normal')], flows: [flow('a', ['claude'])] }), 'lamproom:cli');
  assert.equal(n.claude, 'no');
  assert.equal(n.tokenClaude, 'no');
  assert.equal(n.openrouter, 'yes');
});

test("a draft Trusted project beside a Normal boxed one doesn't need OpenRouter in a box", () => {
  const n = doctorNeeds(setup({ projects: [{ ...proj('s', 'trusted'), draft: true }, proj('b', 'normal')], flows: [flow('a', ['claude'])] }), 'lamproom:cli');
  assert.equal(n.openrouter, 'yes');
  assert.equal(n.openrouterInBox, false);
  assert.equal(n.tokenClaude, 'yes'); // the Normal project's claude step
});

// --- checks and the report ----------------------------------------------------------------------------------------

const pj = (name: string, trust: Trust) => ({
  id: name, name, slug: name, repoPath: `/r/${name}`, defaultFlow: null, baseBranch: null, createdAt: '2026-11-17T00:00:00Z',
  type: 'software', source: { kind: 'local' }, overrides: { trust },
});
/** A data folder holding these projects. */
const data = (projects: ReturnType<typeof pj>[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-data-'));
  writeFileSync(join(dir, 'projects.json'), JSON.stringify(projects));
  return dir;
};
/** A flows folder with one flow `f` whose steps use these agents. */
const flows = (needs: ('claude' | 'openrouter')[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-flows-'));
  if (!needs.length) return dir;
  writeFileSync(join(dir, 'do.md'), 'Do it.\n');
  const steps = needs.map((n, i) => `  s${i}: { prompt: do.md${n === 'openrouter' ? ', adapter: opencode, model: openrouter/qwen/qwen3-coder' : ''} }`);
  writeFileSync(join(dir, 'f.yaml'), `budget_usd: 1\ndefaults: { adapter: claude-code, model: sonnet }\nsteps:\n${steps.join('\n')}\n`);
  return dir;
};
const fakeProbes = (over: Partial<Probes> = {}): Probes => ({
  version: async (bin) => ({ ok: true, version: bin === 'git' ? '2.47.1' : '1.2.3' }),
  docker: async () => ({ up: true, memoryMb: 7800 }),
  image: async () => ({ created: '2026-11-16T10:00:00Z', sizeBytes: 2_110_000_000 }),
  dockerServer: async () => '28.0.1',
  gvisor: async () => true,
  harness: async (id) => ({ program: id === 'claude-code' ? 'claude' : 'opencode', installed: true, version: '2.3.1', signIn: { ok: true, text: 'logged in' } }),
  openrouter: async () => ({ ok: true, label: 'k', limitUsd: 10, usageUsd: 5.8, remainingUsd: 4.2 }),
  ollama: async () => ({ address: 'http://127.0.0.1:11434', version: '0.12.0', models: [] }),
  gh: async () => ({ state: 'connected', login: 'alex', accounts: ['alex'] }),
  slack: async () => ({ ok: true }),
  reach: async () => true,
  ...over,
});
const byId = (r: DoctorReport, id: string) => r.checks.find((c) => c.id === id)!;

test('runDoctor: every check id, in order, schema 1', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: flows(), env: {}, probes: fakeProbes() });
  assert.equal(r.schema, 1);
  assert.deepEqual(r.checks.map((c) => c.id), [...CHECK_IDS]);
  assert.equal(r.runner, 'terminal');
});

test('readSetup: a .lamproom.yaml that cannot be read means no override, not a thrown error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-repo-'));
  const file = join(dir, '.lamproom.yaml');
  writeFileSync(file, 'sandbox:\n  image: rust:1-slim\n');
  chmodSync(file, 0o000);
  try {
    if (process.getuid?.() === 0) return; // root reads it anyway
    const [a] = readSetup(data([{ ...pj('a', 'normal'), repoPath: dir }]), '/no/flows', 'linux', mkdtempSync(join(tmpdir(), 'lr-doctor-runs-'))).projects;
    assert.equal(a.image, undefined);
  } finally {
    chmodSync(file, 0o600);
  }
});

test('runDoctor: docker.version fails below 28 only when a project needs a project image, and the kit is built by its own command', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'lr-doctor-repo-'));
  writeFileSync(join(repo, '.lamproom.yaml'), 'sandbox:\n  image: python:3.12-slim\n');
  const withImage = (probes: Partial<Probes>) =>
    runDoctor({ runner: 'terminal', dataDir: data([{ ...pj('api', 'normal'), repoPath: repo }]), flowsDir: flows(), env: {}, probes: fakeProbes(probes) });
  const old = byId(await withImage({ dockerServer: async () => '27.5.1' }), 'docker.version');
  assert.equal(old.status, 'fail');
  assert.match(old.detail, /27\.5\.1/);
  assert.equal(old.fix, 'update Docker to 28 or later');
  assert.equal(byId(await withImage({}), 'docker.version').status, 'ok');
  const unknown = byId(await withImage({ dockerServer: async () => undefined }), 'docker.version');
  assert.equal(unknown.status, 'fail');
  const missing = byId(await withImage({ image: async (n) => (n === 'lamproom:kit' ? null : { created: '2026-11-16T10:00:00Z', sizeBytes: 1e9 }) }), 'docker.image');
  assert.equal(missing.status, 'fail');
  assert.equal(missing.fix, 'docker build -f docker/kit.Dockerfile -t lamproom:kit .');
  // a project image not here yet is no failure: the first run pulls it
  const unpulled = byId(await withImage({ image: async (n) => (n === 'python:3.12-slim' ? null : { created: '2026-11-16T10:00:00Z', sizeBytes: 1e9 }) }), 'docker.image');
  assert.equal(unpulled.status, 'ok');
  assert.match(unpulled.detail, /lamproom:kit, built 2026-11-16, 1\.00 GB; python:3\.12-slim not pulled yet; the first run pulls it$/);
  const none = await runDoctor({ runner: 'terminal', dataDir: data([pj('api', 'normal')]), flowsDir: flows(), env: {}, probes: fakeProbes({ dockerServer: async () => '27.5.1' }) });
  assert.equal(byId(none, 'docker.version').status, 'skip');
});

test('runDoctor: fresh machine is ready with warnings', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: '/no/such', flowsDir: '/no/such', env: {}, probes: fakeProbes({ docker: async () => ({ up: false, error: 'Docker is not running' }) }) });
  assert.equal(r.summary.ready, true);
  assert.equal(byId(r, 'docker').status, 'warn');
  assert.match(byId(r, 'docker').why, /new projects/);
  assert.equal(byId(r, 'data').status, 'warn');
});

test('runDoctor: needed and broken is fail, ready false', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data([pj('api', 'normal')]), flowsDir: flows(['claude']), env: {}, probes: fakeProbes({ image: async () => null }) });
  assert.equal(byId(r, 'docker.image').status, 'fail');
  assert.equal(byId(r, 'token.claude').status, 'fail');
  assert.match(byId(r, 'docker.image').fix!, /docker build -f docker\/Dockerfile -t lamproom:cli \./);
  assert.match(byId(r, 'token.claude').fix!, /claude setup-token/);
  assert.equal(byId(r, 'docker.image').needed, true);
  assert.equal(r.summary.ready, false);
  assert.equal(r.summary.fail, 2);
});

test('runDoctor: optional broken is warn, never fail', async () => {
  const r = await runDoctor({
    runner: 'terminal', dataDir: data(), flowsDir: flows(), env: {},
    probes: fakeProbes({ gh: async () => ({ state: 'missing' }), harness: async (id) => ({ program: id, installed: false }), ollama: async () => ({ address: 'x', version: null, models: null, error: 'Ollama does not answer' }) }),
  });
  assert.equal(byId(r, 'github').status, 'warn');
  assert.equal(byId(r, 'opencode').status, 'warn');
  assert.match(byId(r, 'opencode').detail, /optional/);
  assert.ok(r.checks.every((c) => c.status !== 'fail'));
});

test('runDoctor: skips with a reason when not needed', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: flows(), env: {}, probes: fakeProbes() });
  for (const id of ['docker.gvisor', 'opensandbox', 'slack', 'openrouter', 'ollama']) {
    assert.equal(byId(r, id).status, 'skip', id);
    assert.ok(byId(r, id).detail, id);
  }
  // The internal steps use claude, and a new project runs in a container: the token only warns (needed for new projects).
  assert.equal(byId(r, 'token.claude').status, 'warn');
});

test('runDoctor: docker down skips the image and gVisor checks that depend on it', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data([pj('api', 'normal'), pj('x', 'untrusted')]), flowsDir: flows(), env: {}, probes: fakeProbes({ docker: async () => ({ up: false, error: 'Docker is not running' }) }) });
  assert.equal(byId(r, 'docker').status, 'fail');
  assert.match(byId(r, 'docker').fix!, /Start Docker/);
  assert.equal(byId(r, 'docker.image').status, 'skip');
  assert.match(byId(r, 'docker.image').detail, /Docker is not running/);
  assert.equal(byId(r, 'docker.gvisor').status, 'skip');
});

test("runDoctor on Windows: Docker's row says sandboxes aren't available there, nothing probes Docker, and the rows that need a box skip", async () => {
  const probed: string[] = [];
  const probes = fakeProbes({
    version: async (b) => (b === 'docker' && probed.push(b), { ok: true, version: '2.47.1' }),
    docker: async () => (probed.push('docker up'), { up: true }),
    image: async (i) => (probed.push(i), null),
    gvisor: async () => (probed.push('gvisor'), false),
  });
  const r = await runDoctor({ runner: 'terminal', platform: 'win32', dataDir: data([pj('api', 'normal'), pj('x', 'untrusted')]), flowsDir: flows(['claude']), env: {}, probes });
  assert.equal(byId(r, 'docker').status, 'fail');
  assert.match(byId(r, 'docker').detail, /sandboxes aren't available on Windows/);
  assert.match(byId(r, 'docker').fix!, /Trusted.*WSL2/);
  for (const id of ['docker.image', 'docker.gvisor', 'token.claude', 'opensandbox']) {
    assert.equal(byId(r, id).status, 'skip', id);
    assert.match(byId(r, id).detail, /sandboxes aren't available on Windows/, id);
  }
  assert.deepEqual(probed, []);
  // With only Trusted projects, as new ones are on Windows, Docker is not needed at all.
  const t = await runDoctor({ runner: 'terminal', platform: 'win32', dataDir: data([pj('s', 'trusted')]), flowsDir: flows(['claude']), env: {}, probes });
  assert.equal(byId(t, 'docker').status, 'skip');
  assert.match(byId(t, 'docker').detail, /sandboxes aren't available on Windows/);
  assert.equal(t.summary.ready, true);
  assert.deepEqual(probed, []);
  // A flow's own sandbox: is refused on Windows at any trust, so the fix is WSL2 or taking it out, never Trusted.
  const boxed = flows();
  writeFileSync(join(boxed, 'boxed.yaml'), 'budget_usd: 1\nsandbox: { image: my:img }\nsteps:\n  a: { shell: "true" }\n');
  const f = byId(await runDoctor({ runner: 'terminal', platform: 'win32', dataDir: data([pj('s', 'trusted')]), flowsDir: boxed, env: {}, probes }), 'docker');
  assert.equal(f.status, 'fail');
  assert.equal(f.fix, 'run Lamproom inside WSL2, or take sandbox: out of flow boxed');
  const both = byId(await runDoctor({ runner: 'terminal', platform: 'win32', dataDir: data([pj('api', 'normal')]), flowsDir: boxed, env: {}, probes }), 'docker');
  assert.equal(both.fix, 'run Lamproom inside WSL2, or take sandbox: out of flow boxed and set the Normal and Untrusted projects to Trusted');
  assert.deepEqual(probed, []);
});

test('runDoctor: docker not installed says install it', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data([pj('api', 'normal')]), flowsDir: flows(), env: {}, probes: fakeProbes({ version: async (b) => (b === 'docker' ? { ok: false, missing: true, error: '' } : { ok: true, version: '1.2.3' }) }) });
  assert.equal(byId(r, 'docker').status, 'fail');
  assert.match(byId(r, 'docker').fix!, /install Docker/i);
});

test('runDoctor: node below 22.18 fails, below 24 warns', async () => {
  const at = async (v: string) => byId(await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: flows(), env: {}, nodeVersion: v, probes: fakeProbes() }), 'node').status;
  assert.equal(await at('v22.10.0'), 'fail');
  assert.equal(await at('v22.20.0'), 'warn');
  assert.equal(await at('v24.11.1'), 'ok');
});

test('runDoctor: git below 2.38 warns, as landing a workspace needs it, and says what to install', async () => {
  const at = async (v: string) => byId(await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: flows(), env: {}, probes: fakeProbes({ version: async (b) => ({ ok: true, version: b === 'git' ? v : '1.2.3' }) }) }), 'git');
  const old = await at('2.37.4');
  assert.deepEqual([old.status, old.detail, old.fix, old.version], ['warn', '2.37.4; landing a workspace needs git 2.38 or later', 'install git 2.38 or later', '2.37.4']);
  assert.equal((await at('1.9.5')).status, 'warn');
  for (const v of ['2.38.0', '2.39.5', '3.0']) assert.deepEqual([(await at(v)).status, (await at(v)).detail], ['ok', v], v);
  const gone = byId(await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: flows(), env: {}, probes: fakeProbes({ version: async (b) => (b === 'git' ? { ok: false, missing: true, error: '' } : { ok: true, version: '1.2.3' }) }) }), 'git');
  assert.deepEqual([gone.status, gone.detail, gone.fix], ['fail', 'not installed', 'install git']);
});

test('runDoctor: opencode ok when installed even without opencode auth', async () => {
  const r = await runDoctor({
    runner: 'terminal', dataDir: data([pj('s', 'trusted')]), flowsDir: flows(['openrouter']), env: {},
    probes: fakeProbes({ harness: async (id) => ({ program: id, installed: true, version: '1.0', signIn: { ok: false, text: 'no credentials: run opencode auth login in a terminal' } }) }),
  });
  assert.equal(byId(r, 'opencode').status, 'ok');
  assert.match(byId(r, 'opencode').detail, /no credentials/);
});

test('runDoctor: token check notes the terminal', async () => {
  const env = { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-abcdef' };
  const r = await runDoctor({ runner: 'terminal', dataDir: data([pj('api', 'normal')]), flowsDir: flows(['claude']), env, probes: fakeProbes() });
  assert.equal(byId(r, 'token.claude').status, 'ok');
  assert.match(byId(r, 'token.claude').detail, /this terminal/);
  assert.doesNotMatch(byId(r, 'token.claude').detail, /abcdef/);
});

test('runDoctor: a saved Claude token counts', async () => {
  const dir = data([pj('api', 'normal')]);
  writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ claudeToken: 'sk-ant-oat01-x' }));
  const r = await runDoctor({ runner: 'terminal', dataDir: dir, flowsDir: flows(['claude']), env: {}, probes: fakeProbes() });
  assert.equal(byId(r, 'token.claude').status, 'ok');
  assert.match(byId(r, 'token.claude').detail, /saved in Lamproom/);
  assert.doesNotMatch(byId(r, 'token.claude').detail, /oat01/);
});

test('runDoctor: openrouter shows source, last 4 and credit, never the key', async () => {
  const env = { OPENROUTER_API_KEY: 'sk-or-v1-SECRETSECRET9z9z' };
  const r = await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: flows(['openrouter']), env, probes: fakeProbes() });
  const c = byId(r, 'openrouter');
  assert.equal(c.status, 'ok');
  assert.match(c.detail, /env key …9z9z, \$4\.20 left/);
  assert.doesNotMatch(JSON.stringify(r), /SECRETSECRET/);
});

test('runDoctor: a corrupt projects.json fails the data check, the rest still report', async () => {
  const dir = data();
  writeFileSync(join(dir, 'projects.json'), '[{');
  const r = await runDoctor({ runner: 'terminal', dataDir: dir, flowsDir: flows(), env: {}, probes: fakeProbes() });
  assert.equal(byId(r, 'data').status, 'fail');
  assert.match(byId(r, 'data').detail, /projects\.json/);
  assert.equal(byId(r, 'git').status, 'ok');
});

test('runDoctor: a hung probe times out, the rest still report', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data([pj('api', 'normal')]), flowsDir: flows(), env: {}, timeoutMs: 50, probes: fakeProbes({ docker: () => new Promise(() => {}) }) });
  assert.equal(byId(r, 'docker').status, 'fail');
  assert.match(byId(r, 'docker').detail, /did not answer/);
  assert.match(byId(r, 'docker.image').detail, /did not answer/);
  assert.equal(byId(r, 'git').status, 'ok');
});

test('runDoctor: slack with a bot token but no app token warns', async () => {
  const dir = data();
  writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ slackBot: 'xoxb-1234567890' }));
  const r = await runDoctor({ runner: 'terminal', dataDir: dir, flowsDir: flows(), env: {}, probes: fakeProbes() });
  assert.equal(byId(r, 'slack').status, 'warn');
  assert.doesNotMatch(JSON.stringify(r), /xoxb-1234567890/);
});

// --- the CLI ------------------------------------------------------------------------------------------------------

const chk = (id: string, group: Check['group'], label: string, status: Check['status'], detail: string, fix?: string): Check =>
  ({ id, group, label, status, needed: status === 'fail', why: id === 'docker' ? 'api, web are Normal: their steps run in containers' : 'x', detail, ...(fix && { fix }), ms: 1 });
const sampleReport = (): DoctorReport => ({
  schema: 1, at: '2026-11-17T08:00:00Z', runner: 'terminal', host: { platform: 'darwin', arch: 'arm64' },
  context: { dataDir: '/d', flowsDir: '/f', defaultTrust: 'normal', projects: [{ id: 'a', name: 'api', trust: 'normal' }], flowNeeds: ['claude'], opensandboxFlows: [], unreadableFlows: [] },
  summary: { ok: 2, warn: 1, fail: 1, skip: 1, ready: false },
  checks: [
    chk('git', 'core', 'git', 'ok', '2.47.1'),
    { ...chk('docker', 'container', 'Docker', 'ok', '28.1.1, 7.6 GB memory'), needed: true },
    chk('docker.image', 'container', 'Image', 'fail', 'lamproom:cli is not built', 'docker build -f docker/Dockerfile -t lamproom:cli .'),
    chk('docker.gvisor', 'container', 'gVisor', 'skip', 'not needed: no Untrusted project'),
    chk('opencode', 'agents', 'opencode', 'warn', 'not installed (optional)', 'install OpenCode'),
  ],
});
const cap = () => {
  const c = { out: '', err: '', io: { out: (s: string) => void (c.out += s + '\n'), err: (s: string) => void (c.err += s + '\n') } };
  return c;
};

test('renderReport: groups, marks and summary as in the spec sample', () => {
  const t = renderReport(sampleReport(), false);
  assert.match(t, /^Lamproom doctor · macOS arm64 · data /m);
  assert.match(t, /^Projects: api \(Normal\) · new projects: Normal$/m);
  assert.match(t, /^Containers +needed: api, web are Normal/m);
  assert.match(t, /^ {2}✗ Image {8}lamproom:cli is not built$/m);
  assert.match(t, /^ {17}→ docker build/m);
  assert.match(t, /^ {2}– gVisor/m);
  assert.match(t, /^ {2}! opencode/m);
  assert.match(t, /^Not ready: 1 problem stops runs, 1 warning\.$/m);
});

test('renderReport: a data folder outside this one prints in full', () => {
  assert.match(renderReport(sampleReport(), false), /· data \/d$/m);
});

test('renderReport: ready summaries', () => {
  const r = sampleReport();
  r.summary = { ok: 5, warn: 0, fail: 0, skip: 0, ready: true };
  assert.match(renderReport(r, false), /^Ready\.$/m);
  r.summary.warn = 2;
  assert.match(renderReport(r, false), /^Ready: 2 warnings\.$/m);
});

test('renderReport: colour only when asked', () => {
  assert.doesNotMatch(renderReport(sampleReport(), false), /\x1b\[/);
  assert.match(renderReport(sampleReport(), true), /\x1b\[/);
});

test('doctorCli: exit 0 when ready, 1 on a fail, 2 on an unknown flag', async () => {
  const run = async (args: string[], projects: ReturnType<typeof pj>[], probes = fakeProbes()) => {
    const c = cap();
    const code = await doctorCli(args, { ...c.io, tty: false, env: {} }, { probes, dataDir: data(projects), flowsDir: flows() });
    return { code, ...c };
  };
  assert.equal((await run([], [])).code, 0);
  assert.equal((await run([], [pj('api', 'normal')], fakeProbes({ image: async () => null }))).code, 1);
  const bad = await run(['--nope'], []);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /usage: pnpm lr-doctor \[--json\]/);
  assert.equal(bad.out, '');
});

test('doctorCli --help or -h prints the usage and exits 0, before any other error, but not after --', async () => {
  const run = async (args: string[]) => {
    const c = cap();
    const code = await doctorCli(args, { ...c.io, tty: false, env: {} }, { probes: fakeProbes(), dataDir: data([]), flowsDir: flows() });
    return { code, ...c };
  };
  for (const args of [['--help'], ['-h'], ['--nope', '-h']]) {
    const help = await run(args);
    assert.deepEqual([help.code, help.out, help.err], [0, 'usage: pnpm lr-doctor [--json]\n', ''], args.join(' ')); // help wins over any other error
  }
  const text = await run(['--', '--help']); // the doctor takes no argument: after --, --help is one
  assert.deepEqual([text.code, text.out], [2, '']);
});

test('doctorCli --json: stdout is one JSON document, no ANSI', async () => {
  const c = cap();
  const code = await doctorCli(['--json'], { ...c.io, tty: true, env: {} }, { probes: fakeProbes(), dataDir: data(), flowsDir: flows() });
  assert.equal(code, 0);
  assert.equal(JSON.parse(c.out).schema, 1);
  assert.doesNotMatch(c.out, /\x1b\[/);
});

test('doctorCli: no secret appears in table or JSON', async () => {
  const env = { OPENROUTER_API_KEY: 'sk-or-v1-SECRETSECRETSECRET1234', CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-TOKENTOKENTOKEN' };
  for (const args of [[], ['--json']]) {
    const c = cap();
    await doctorCli(args, { ...c.io, tty: false, env }, { env, probes: fakeProbes(), dataDir: data([pj('api', 'normal')]), flowsDir: flows(['claude', 'openrouter']) });
    assert.doesNotMatch(c.out, /SECRETSECRET|TOKENTOKEN/);
    assert.match(c.out, /1234/); // the last 4 only
  }
});

test('doctorCli: a crash is exit 2 with the message', async () => {
  const c = cap();
  const opts = { probes: fakeProbes(), get dataDir(): string { throw new Error('boom'); } };
  assert.equal(await doctorCli([], { ...c.io, tty: false, env: {} }, opts), 2);
  assert.match(c.err, /boom/);
});

test("runDoctor: no OpenRouter key warns when OpenCode's own login carries host runs", async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data([pj('s', 'trusted')]), flowsDir: flows(['openrouter']), env: {}, probes: fakeProbes() });
  assert.equal(byId(r, 'openrouter').status, 'warn');
  assert.match(byId(r, 'openrouter').detail, /OpenCode's own login/);
});

test('runDoctor: no OpenRouter key fails when containers need it', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: data([pj('api', 'normal')]), flowsDir: flows(['openrouter']), env: {}, probes: fakeProbes() });
  assert.equal(byId(r, 'openrouter').status, 'fail');
});

test('renderReport: Core gets no needed line', () => {
  const r = sampleReport();
  r.checks[0] = { ...r.checks[0], needed: true, why: 'Lamproom and its CLIs run on it' };
  assert.match(renderReport(r, false), /^Core$/m);
});

// --- final review fixes -------------------------------------------------------------------------------------------

test('runDoctor: a blocking (spawnSync-like) probe does not time out the async ones', async () => {
  const busy = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end); };
  const r = await runDoctor({
    runner: 'terminal', dataDir: data(), flowsDir: flows(), env: {}, timeoutMs: 1000,
    probes: fakeProbes({
      version: realProbes.version, // a real child process: its answer is I/O, delivered after expired timers
      gh: async () => { busy(1500); return { state: 'connected', login: 'alex', accounts: ['alex'] }; },
    }),
  });
  assert.doesNotMatch(byId(r, 'git').detail, /did not answer/);
  assert.doesNotMatch(byId(r, 'node').detail, /did not answer/);
});

test('doctorNeeds: with no project yet, OpenRouter and Ollama are only needed for new projects', () => {
  const n = doctorNeeds(setup({ flows: [flow('o', ['openrouter', 'ollama'])] }));
  assert.equal(n.openrouter, 'new');
  assert.equal(n.ollama, 'new');
});

test('runDoctor: fresh clone with the bundled flows is ready', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: '/no/such', flowsDir: flows(['openrouter']), env: {},
    probes: fakeProbes({ harness: async (id) => ({ program: id, installed: false }), docker: async () => ({ up: false, error: 'Docker is not running' }) }) });
  assert.equal(r.summary.ready, true);
  assert.equal(byId(r, 'openrouter').status, 'warn');
});

test('runDoctor: a warning says why it is not a failure', async () => {
  const r = await runDoctor({ runner: 'terminal', dataDir: '/no/such', flowsDir: '/no/such', env: {},
    probes: fakeProbes({ docker: async () => ({ up: false, error: 'Docker is not running' }), harness: async (id) => ({ program: id, installed: false }) }) });
  assert.match(byId(r, 'docker').detail, /\(needed for new projects/);
  assert.match(byId(r, 'opencode').detail, /\(optional: no flow uses OpenCode\)/);
});

test('doctorNeeds: an unrelated docker-sandbox flow does not make the Claude token needed', () => {
  const n = doctorNeeds(setup({ newProject: { trust: 'trusted', knowledge: KN }, projects: [proj('s', 'trusted')],
    flows: [flow('a', ['claude']), flow('b', ['openrouter'], { runtime: 'docker', image: 'my:img', env: [], egress: [] })] }));
  assert.equal(n.container, 'yes');
  assert.equal(n.tokenClaude, 'no');
  assert.equal(n.openrouterInBox, true);
});

test('doctorNeeds: a docker-sandbox flow that uses claude needs the token', () => {
  const n = doctorNeeds(setup({ newProject: { trust: 'trusted', knowledge: KN }, projects: [proj('s', 'trusted')],
    flows: [flow('b', ['claude'], { runtime: 'docker', image: 'my:img', env: [], egress: [] })] }));
  assert.equal(n.tokenClaude, 'yes');
  assert.equal(n.openrouterInBox, false);
});

test('summaryLine: the CLI summary, shared with the page', () => {
  assert.equal(summaryLine({ ok: 5, warn: 0, fail: 0, skip: 0, ready: true }), 'Ready.');
  assert.equal(summaryLine({ ok: 5, warn: 1, fail: 0, skip: 0, ready: true }), 'Ready: 1 warning.');
  assert.equal(summaryLine({ ok: 1, warn: 2, fail: 2, skip: 0, ready: false }), 'Not ready: 2 problems stop runs, 2 warnings.');
});

/** A flows folder with one OpenSandbox flow that runs in `image`. */
const osbFlows = (image: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-doctor-flows-'));
  writeFileSync(join(dir, 'do.md'), 'Do it.\n');
  writeFileSync(join(dir, 'f.yaml'), `budget_usd: 1\ndefaults: { adapter: claude-code, model: sonnet }\nsandbox: { runtime: opensandbox, image: ${image} }\nsteps:\n  s0: { prompt: do.md }\n`);
  return dir;
};

test("runDoctor: OpenSandbox is probed at the box's default address", async () => {
  let seen = '';
  await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: osbFlows('my:osb'), env: {}, probes: fakeProbes({ reach: async (u) => ((seen = u), true) }) });
  assert.equal(seen, `http://${OPENSANDBOX_DEFAULT_DOMAIN}/`);
});

test('runDoctor: OpenSandbox names each missing image and skips while Docker is down', async () => {
  const missing = await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: osbFlows('my:osb'), env: {}, probes: fakeProbes({ image: async () => null }) });
  assert.equal(byId(missing, 'opensandbox').status, 'fail');
  assert.match(byId(missing, 'opensandbox').fix!, /build or pull my:osb/);
  assert.doesNotMatch(byId(missing, 'opensandbox').fix!, /lamproom:sandbox/);
  const down = await runDoctor({ runner: 'terminal', dataDir: data(), flowsDir: osbFlows('my:osb'), env: {}, probes: fakeProbes({ docker: async () => ({ up: false, error: 'Docker is not running' }) }) });
  assert.equal(byId(down, 'opensandbox').status, 'skip');
});
