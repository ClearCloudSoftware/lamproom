import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultRunsDir } from '../src/app-settings.ts';
import { projectCli, type ProjectDeps } from '../src/project-cli.ts';
import { readProjects, updateProject } from '../src/projects.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-project-cli-'))); // macOS's temp folder is a link
const repo = () => {
  const dir = temp();
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  return dir;
};
/** Data, flows (holding delivery.yaml) and runs folders, and a cwd that isn't the repo root. */
function setup(): ProjectDeps {
  const base = temp();
  mkdirSync(join(base, 'flows'));
  writeFileSync(join(base, 'flows', 'delivery.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  return { cwd: base, dataDir: join(base, 'data'), flowsDir: join(base, 'flows'), runsDir: join(base, 'runs') };
}
function cli(args: string[], d: ProjectDeps) {
  const c = { out: '', err: '' };
  const code = projectCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, d);
  return { code, ...c };
}

test('add registers the repo a relative folder is in, from where pnpm ran; list shows it', () => {
  const d = setup();
  const r = repo();
  mkdirSync(join(r, 'src'));
  const added = cli(['add', relative(d.cwd, join(r, 'src')), '--trust', 'trusted'], d);
  assert.equal(added.code, 0, added.err);
  const [p] = readProjects(d.dataDir);
  assert.deepEqual([p.repoPath, p.name, p.overrides], [r, basename(r), { trust: 'trusted' }]);
  assert.match(added.out, /^-- trust: Trusted, on this machine \(this project\)$/m);
  assert.match(cli(['list'], d).out, new RegExp(`^${p.slug}  Trusted  ${r}  ${p.name}$`, 'm'));
  assert.deepEqual(JSON.parse(cli(['list', '--json'], d).out)[0].settings.trust, { value: 'trusted', from: 'project' });
  const twice = cli(['add', r], d);
  assert.deepEqual([twice.code, twice.err.trim()], [1, `lr-project: ${r} is already the project ${p.name}`]);
});

test('set changes only what it names: the other overrides stay, and inherit drops the project’s own value', () => {
  const d = setup();
  const r = repo();
  cli(['add', r], d);
  const [p] = readProjects(d.dataDir);
  assert.ok(updateProject(d.dataDir, d.flowsDir, p.id, { overrides: { memory: true, escalation: { channel: '#web', nudgeMin: 10 } } }).ok);
  assert.equal(cli(['set', p.slug, '--trust', 'trusted', '--budget-usd', '50'], d).code, 0);
  assert.deepEqual(readProjects(d.dataDir)[0].overrides, { memory: true, escalation: { channel: '#web', nudgeMin: 10 }, trust: 'trusted', budget: { capUsd: 50, alertAt: 80, onLimit: 'pause' } });
  const back = cli(['set', p.id, '--trust', 'inherit', '--budget-usd', 'inherit'], d);
  assert.match(back.out, /^-- trust: Normal, container \(its type\)$/m);
  assert.match(back.out, /^-- budget: no cap: only each flow’s own budget \(Lamproom settings\)$/m);
  assert.deepEqual(readProjects(d.dataDir)[0].overrides, { memory: true, escalation: { channel: '#web', nudgeMin: 10 } });
  assert.equal(cli(['set', p.slug, '--check-command', 'pnpm test'], d).code, 0);
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'check_command: pnpm test\n');
  assert.equal(cli(['set', p.slug, '--check-command', ''], d).code, 0);
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false);
  assert.equal(cli(['set', p.slug, '--budget-usd', '0'], d).code, 2);
  assert.equal(cli(['set', p.slug, '--budget-usd', '0x10'], d).code, 2);
  assert.equal(cli(['set', p.slug], d).code, 2); // nothing to set
  assert.match(cli(['set', 'nope', '--trust', 'trusted'], d).err, /^lr-project: no project nope; pnpm lr-project list names them$/m);
});

/** A registered project, for the `set` tests: its slug and the overrides it has now. */
function project(overrides?: Parameters<typeof updateProject>[3]['overrides']) {
  const d = setup();
  cli(['add', repo()], d);
  const [p] = readProjects(d.dataDir);
  if (overrides) assert.ok(updateProject(d.dataDir, d.flowsDir, p.id, { overrides }).ok);
  return { d, slug: p.slug, ov: () => readProjects(d.dataDir)[0].overrides };
}

test('set escalation: a field not given keeps the value it resolves to, and inherit drops the group', () => {
  const { d, slug, ov } = project({ memory: true });
  const a = cli(['set', slug, '--escalation-channel', ' #web '], d);
  assert.equal(a.code, 0, a.err);
  assert.deepEqual(ov(), { memory: true, escalation: { channel: '#web', nudgeMin: 5 } });
  assert.match(a.out, /^-- escalation: #web, after 5 min \(this project\)$/m);
  assert.equal(cli(['set', slug, '--escalation-nudge-min', '10'], d).code, 0);
  assert.deepEqual(ov().escalation, { channel: '#web', nudgeMin: 10 });
  const back = cli(['set', slug, '--escalation', 'inherit'], d);
  assert.match(back.out, /^-- escalation: #lamproom, after 5 min \(Lamproom settings\)$/m);
  assert.deepEqual(ov(), { memory: true });
  // a schema refusal is exit 1 and says the schema's words; a bad number or a mix is a usage error
  const bad = cli(['set', slug, '--escalation-channel', 'web'], d);
  assert.deepEqual([bad.code, bad.err.trim()], [1, 'lr-project: a Slack channel, like #billing-alerts']);
  for (const args of [['--escalation-nudge-min', 'soon'], ['--escalation-nudge-min', '0'], ['--escalation-nudge-min', '121'], ['--escalation-nudge-min', '1.5'], ['--escalation', 'on'], ['--escalation', 'inherit', '--escalation-channel', '#x']])
    assert.equal(cli(['set', slug, ...args], d).code, 2, args.join(' '));
  assert.deepEqual(ov(), { memory: true });
});

test('set knowledge keeps the other two fields at their resolved values', () => {
  const { d, slug, ov } = project();
  const a = cli(['set', slug, '--knowledge-serena', 'off'], d);
  assert.equal(a.code, 0, a.err);
  assert.deepEqual(ov().knowledge, { serena: false, graphify: true, rebuild: 'push' }); // the software type's defaults
  assert.match(a.out, /^-- knowledge: graphify, rebuilt when the base branch moves \(this project\)$/m);
  const both = cli(['set', slug, '--knowledge-graphify', 'off', '--knowledge-rebuild', 'daily'], d);
  assert.deepEqual(ov().knowledge, { serena: false, graphify: false, rebuild: 'daily' });
  assert.match(both.out, /^-- warning: With no maps, agents find their way by reading files, which costs more tokens on a large repo\.$/m);
  // a project that already has both maps off hears nothing about it when something else is set
  assert.doesNotMatch(cli(['set', slug, '--memory', 'on'], d).out, /warning/);
  assert.doesNotMatch(cli(['set', slug, '--budget-usd', '20'], d).out, /warning/);
  assert.equal(cli(['set', slug, '--knowledge', 'inherit'], d).code, 0);
  assert.equal(cli(['set', slug, '--budget-usd', 'inherit', '--memory', 'inherit'], d).code, 0);
  assert.deepEqual(ov(), {});
  for (const args of [['--knowledge-serena', 'maybe'], ['--knowledge-rebuild', 'hourly'], ['--knowledge', 'inherit', '--knowledge-rebuild', 'push'], ['--knowledge', 'off']])
    assert.equal(cli(['set', slug, ...args], d).code, 2, args.join(' '));
});

test('set memory and draft take on, off or inherit; the other overrides stay', () => {
  const { d, slug, ov } = project({ escalation: { channel: '#web', nudgeMin: 10 } });
  const a = cli(['set', slug, '--memory', 'on', '--draft', 'off'], d);
  assert.equal(a.code, 0, a.err);
  assert.deepEqual(ov(), { escalation: { channel: '#web', nudgeMin: 10 }, memory: true, draft: false });
  assert.match(a.out, /^-- memory: on \(this project\)$/m);
  assert.match(a.out, /^-- draft: off \(this project\)$/m);
  const back = cli(['set', slug, '--memory', 'inherit'], d);
  assert.match(back.out, /^-- memory: off \(Lamproom settings\)$/m);
  assert.deepEqual(ov(), { escalation: { channel: '#web', nudgeMin: 10 }, draft: false });
  for (const bad of ['yes', 'ON', '']) assert.equal(cli(['set', slug, '--memory', bad], d).code, 2, bad);
});

test('set the budget alert and what happens at the limit; they need a cap', () => {
  const { d, slug, ov } = project();
  const none = cli(['set', slug, '--budget-alert-at', '50'], d);
  assert.deepEqual([none.code, none.err.split('\n')[0]], [2, 'lr-project: --budget-alert-at and --budget-on-limit: this project has no monthly cap; give --budget-usd too']);
  const capped = cli(['set', slug, '--budget-usd', '20', '--budget-alert-at', '50', '--budget-on-limit', 'ask'], d);
  assert.equal(capped.code, 0);
  assert.match(capped.out, /^-- budget: \$20 a month · alert at 50% · then ask me first \(this project\)$/m); // the page's wording
  assert.deepEqual(ov().budget, { capUsd: 20, alertAt: 50, onLimit: 'ask' });
  assert.equal(cli(['set', slug, '--budget-alert-at', '90'], d).code, 0);
  assert.deepEqual(ov().budget, { capUsd: 20, alertAt: 90, onLimit: 'ask' });
  for (const args of [['--budget-alert-at', '0'], ['--budget-alert-at', '101'], ['--budget-alert-at', '2.5'], ['--budget-alert-at', 'x'], ['--budget-on-limit', 'stop'], ['--budget-usd', 'inherit', '--budget-on-limit', 'pause']])
    assert.equal(cli(['set', slug, ...args], d).code, 2, args.join(' '));
  assert.equal(cli(['set', slug, '--budget-usd', 'inherit'], d).code, 0);
  assert.deepEqual(ov(), {});
});

test('a bad value is a usage error (exit 2) even for a project that does not exist', () => {
  const { d } = project();
  for (const args of [['--budget-usd', '0'], ['--budget-alert-at', '101'], ['--budget-on-limit', 'stop'], ['--memory', 'yes'], ['--escalation-nudge-min', 'soon'], ['--escalation', 'on'], ['--knowledge-rebuild', 'hourly'], ['--budget-usd', 'inherit', '--budget-on-limit', 'ask']])
    assert.equal(cli(['set', 'nope', ...args], d).code, 2, args.join(' '));
  assert.equal(cli(['set', 'nope', '--memory', 'on'], d).code, 1); // a good value for no project is a refusal
});

test('set with none of its flags is "nothing to set"; each new flag alone is enough to set something', () => {
  const { d, slug, ov } = project();
  assert.equal(cli(['set', slug], d).err.split('\n')[0], 'lr-project: nothing to set');
  for (const args of [['--memory', 'on'], ['--draft', 'on'], ['--escalation', 'inherit'], ['--knowledge', 'inherit'], ['--knowledge-serena', 'on'], ['--knowledge-graphify', 'on'], ['--knowledge-rebuild', 'daily'], ['--escalation-channel', '#a'], ['--escalation-nudge-min', '3']]) {
    const r = cli(['set', slug, ...args], d);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`);
  }
  assert.equal(cli(['set', slug, '--budget-usd', '9'], d).code, 0);
  for (const args of [['--budget-alert-at', '70'], ['--budget-on-limit', 'ask']]) assert.equal(cli(['set', slug, ...args], d).code, 0, args.join(' '));
  assert.deepEqual(ov().budget, { capUsd: 9, alertAt: 70, onLimit: 'ask' });
});

test('remove asks for --yes, and never removes a project with a run still going', () => {
  const d = setup();
  const r = repo();
  cli(['add', r], d);
  const [p] = readProjects(d.dataDir);
  assert.match(cli(['remove', p.slug], d).err, /forgets its memory, imported tasks and import history; its repo, runs and \.lamproom\.yaml stay\. Add --yes to remove it/);
  const run = join(d.runsDir, '2026-12-08T10-00-00-delivery');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: r, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir: join(d.runsDir, 'none') }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(run, 'host.json'), JSON.stringify({ pid: process.pid, page: true })); // this process: its host is alive
  assert.match(cli(['remove', p.slug, '--yes'], d).err, /^lr-project: 1 of its runs is still going; stop it first$/m);
  writeFileSync(join(run, 'host.json'), JSON.stringify({ pid: 999999, page: true })); // its host is gone: paused
  assert.equal(cli(['remove', p.slug, '--yes'], d).code, 0);
  assert.deepEqual(readProjects(d.dataDir), []);
});

test('usage errors exit 2', () => {
  const d = setup();
  for (const args of [[], ['nope'], ['list', '--yes'], ['add'], ['add', 'a', 'b'], ['add', '.', '--trust', 'inherit'], ['remove']]) assert.equal(cli(args, d).code, 2, args.join(' '));
});

test('--help or -h anywhere prints the usage on stdout and exits 0, before any other error', () => {
  const d = setup();
  for (const args of [['--help'], ['-h'], ['list', '-h'], ['add', '--help'], ['nope', '--help'], ['set', '--trust', '--help'], ['list', '--yes', '--help']]) {
    const r = cli(args, d);
    assert.deepEqual([r.code, r.err], [0, ''], args.join(' '));
    assert.match(r.out, /^usage: pnpm lr-project list \[--json\]$/m, args.join(' '));
  }
  assert.equal(cli(['list', '--', '--help'], d).code, 2); // after --, it is text
});

test('the runs folder: LAMPROOM_RUNS_DIR from where pnpm ran, else the app’s runs/', () => {
  const saved = process.env.LAMPROOM_RUNS_DIR;
  try {
    process.env.LAMPROOM_RUNS_DIR = 'elsewhere/runs';
    assert.equal(defaultRunsDir('/home/me/code'), resolve('/home/me/code', 'elsewhere/runs'));
    delete process.env.LAMPROOM_RUNS_DIR;
    assert.equal(defaultRunsDir('/home/me/code'), fileURLToPath(new URL('../../../runs', import.meta.url)));
  } finally {
    if (saved === undefined) delete process.env.LAMPROOM_RUNS_DIR;
    else process.env.LAMPROOM_RUNS_DIR = saved;
  }
});

test('a newline in a project name cannot start a line of its own', () => {
  const d = setup();
  const r = repo();
  cli(['add', r], d);
  const [p] = readProjects(d.dataDir);
  assert.ok(updateProject(d.dataDir, d.flowsDir, p.id, { name: 'Web\n-- removed Web; its repo, runs and .lamproom.yaml stay' }).ok); // projects.json: a Trusted agent can write it
  assert.doesNotMatch(cli(['list'], d).out, /^-- removed/m);
});
