import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { defaultRunsDir } from '../src/app-settings.ts';
import { openDb } from '../src/db.ts';
import { processStart } from '../src/flow-exec.ts';
import { alive } from '../src/lock.ts';
import { addMemories, memoryFile, readMemories } from '../src/memory.ts';
import { projectCli, type ProjectDeps } from '../src/project-cli.ts';
import { machineLimits } from '../src/project.ts';
import { readProjects, updateProject } from '../src/projects.ts';
import { projectSecrets } from '../src/secrets.ts';
import { memoriesTable } from '../src/schema.ts';
import { readReadyStart } from '../src/ready-starts.ts';
import { readTypeFlows } from '../src/type-flows.ts';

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
function cli(args: string[], d: ProjectDeps, stdin?: string) {
  const c = { out: '', err: '' };
  const code = projectCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, stdin === undefined ? d : { ...d, stdin: () => stdin });
  return { code, ...c };
}

/** `cli` for `remove`, which stops the project's previews first and so answers late. */
async function cliA(args: string[], d: ProjectDeps) {
  const c = { out: '', err: '' };
  const code = await projectCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, d);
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
  assert.deepEqual([none.code, none.err.split('\n')[0]], [1, 'lr-project: --budget-alert-at and --budget-on-limit: this project has no monthly cap; give --budget-usd too']); // it depends on the project: a refusal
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
  for (const args of [['--memory-mb', '512'], ['--cpus', 'none'], ['--allow-host', 'a.org'], ['--drop-host', 'a.org'], ['--allow-edits'], ['--revoke-edits'], ['--allow-shell', 'git log'], ['--revoke-shell', 'git log'], ['--clear-approvals'], ['--memory', 'on'], ['--draft', 'on'], ['--escalation', 'inherit'], ['--knowledge', 'inherit'], ['--knowledge-serena', 'on'], ['--knowledge-graphify', 'on'], ['--knowledge-rebuild', 'daily'], ['--escalation-channel', '#a'], ['--escalation-nudge-min', '3']]) {
    const r = cli(['set', slug, ...args], d);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`);
  }
  assert.equal(cli(['set', slug, '--budget-usd', '9'], d).code, 0);
  for (const args of [['--budget-alert-at', '70'], ['--budget-on-limit', 'ask']]) assert.equal(cli(['set', slug, ...args], d).code, 0, args.join(' '));
  assert.deepEqual(ov().budget, { capUsd: 9, alertAt: 70, onLimit: 'ask' });
});

test('set the repo’s sandbox limits: written to its .lamproom.yaml, none removes one, the page’s rules apply', () => {
  const { d, slug } = project({ memory: true });
  const r = readProjects(d.dataDir)[0].repoPath;
  const a = cli(['set', slug, '--memory-mb', '2048', '--cpus', '1.5'], d);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /^-- limits: 2048 MB · 1.5 CPUs \(this repo's \.lamproom\.yaml\)$/m);
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'sandbox:\n  memory_mb: 2048\n  cpus: 1.5\n');
  assert.equal(cli(['set', slug, '--memory-mb', 'none'], d).code, 0); // removes only that one
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'sandbox:\n  cpus: 1.5\n');
  assert.equal(cli(['set', slug, '--memory-mb', '512'], d).code, 0); // and the other stays when one is given
  assert.match(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), /^sandbox:\n {2}cpus: 1.5\n {2}memory_mb: 512\n$/);
  assert.match(cli(['set', slug, '--memory-mb', 'none', '--cpus', 'none'], d).out, /^-- limits: none /m);
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false);
  assert.deepEqual(readProjects(d.dataDir)[0].overrides, { memory: true });
  // a number the page refuses is a usage error with the page's words, before any project is looked up
  const low = cli(['set', 'nope', '--memory-mb', '10'], d);
  assert.deepEqual([low.code, low.err.split('\n')[0]], [2, 'lr-project: --memory-mb: a whole number of MB, 64 or more, or none']);
  for (const args of [['--memory-mb', '63'], ['--memory-mb', '1.5'], ['--memory-mb', 'lots'], ['--cpus', '0'], ['--cpus', '-1'], ['--cpus', 'x']]) assert.equal(cli(['set', 'nope', ...args], d).code, 2, args.join(' '));
  // and no more than this machine has: a box can't be given more
  const { memoryMb, cpus } = machineLimits();
  const big = cli(['set', slug, '--memory-mb', String(memoryMb + 1)], d);
  assert.deepEqual([big.code, big.err.split('\n')[0]], [2, `lr-project: --memory-mb: a whole number of MB, 64 or more, at most ${memoryMb}: this machine's memory, or none`]);
  assert.equal(cli(['set', slug, '--cpus', '99999999999999999999'], d).code, 2);
  assert.equal(cli(['set', slug, '--memory-mb', String(memoryMb), '--cpus', String(cpus)], d).code, 0);
  assert.equal(cli(['set', slug, '--memory-mb', 'none', '--cpus', 'none'], d).code, 0);
  // a .lamproom.yaml that does not pass is a refusal that says why, and is left as it is
  writeFileSync(join(r, '.lamproom.yaml'), 'sandbox: 5\n');
  const broken = cli(['set', slug, '--cpus', '2'], d);
  assert.equal(broken.code, 1);
  assert.match(broken.err, /\.lamproom\.yaml does not pass, so its limits cannot be changed/);
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'sandbox: 5\n');
});

test('set the hosts a sandbox may reach: lower case, one each, at most 20', () => {
  const { d, slug, ov } = project({ memory: true });
  const hosts = () => readProjects(d.dataDir)[0].networkHosts;
  const a = cli(['set', slug, '--allow-host', 'PyPI.org', '--allow-host', 'pypi.org', '--allow-host', 'a.example.com'], d);
  assert.equal(a.code, 0, a.err);
  assert.deepEqual(hosts(), ['a.example.com', 'pypi.org']);
  assert.match(a.out, /^-- network hosts: a\.example\.com, pypi\.org \(2 of 20\)$/m);
  assert.deepEqual(ov(), { memory: true });
  const b = cli(['set', slug, '--drop-host', 'PYPI.org', '--drop-host', 'gone.org'], d);
  assert.deepEqual(hosts(), ['a.example.com']);
  assert.match(b.out, /^-- warning: gone\.org was not an allowed host$/m);
  assert.match(cli(['set', slug, '--drop-host', 'a.example.com'], d).out, /^-- network hosts: none \(0 of 20\)$/m);
  assert.deepEqual(hosts(), []);
  // not a host name, a host both added and dropped, and a 21st host are refused; nothing is saved
  assert.equal(cli(['set', 'nope', '--allow-host', 'bad'], d).code, 2);
  const both = cli(['set', slug, '--allow-host', 'x.org', '--drop-host', 'X.org'], d);
  assert.deepEqual([both.code, both.err.split('\n')[0]], [2, 'lr-project: --allow-host and --drop-host both name x.org']);
  const many = Array.from({ length: 21 }, (_, i) => ['--allow-host', `h${i}.example.com`]).flat();
  const over = cli(['set', slug, ...many], d);
  assert.deepEqual([over.code, over.err.split('\n')[0]], [1, 'lr-project: network hosts: at most 20']);
  assert.deepEqual(hosts(), []);
});

test('set the saved approvals: each rule is checked first, a rule is never saved twice', () => {
  const { d, slug, ov } = project({ memory: true });
  const rules = () => readProjects(d.dataDir)[0].approvals;
  const a = cli(['set', slug, '--allow-edits', '--allow-shell', 'pnpm   test', '--allow-shell', 'git status'], d);
  assert.equal(a.code, 0, a.err);
  assert.deepEqual(rules(), [{ kind: 'edit' }, { kind: 'shell', prefix: 'pnpm test' }, { kind: 'shell', prefix: 'git status' }]);
  assert.match(a.out, /^-- approvals: every file edit; commands starting "pnpm test", without options; commands starting "git status", without options$/m);
  assert.equal(cli(['set', slug, '--allow-edits', '--allow-shell', 'pnpm test'], d).code, 0);
  assert.equal(rules()!.length, 3);
  const b = cli(['set', slug, '--revoke-edits', '--revoke-shell', 'git status', '--revoke-shell', 'make'], d);
  assert.deepEqual(rules(), [{ kind: 'shell', prefix: 'pnpm test' }]);
  assert.match(b.out, /^-- warning: no saved rule for "make"$/m);
  assert.match(cli(['set', slug, '--clear-approvals'], d).out, /^-- approvals: none$/m);
  assert.deepEqual(rules(), []);
  assert.deepEqual(ov(), { memory: true }); // the overrides stay in every case
  // a rule the schema refuses is a usage error that names it and gives the schema's message; nothing is saved
  for (const bad of ['bash -c x', 'sh', 'git -c core.x=y status', 'rm -rf ; ls', 'pnpm dlx x', '']) {
    const r = cli(['set', slug, '--allow-shell', bad], d);
    assert.equal(r.code, 2, bad);
    assert.match(r.err.split('\n')[0], new RegExp(`^lr-project: --allow-shell: "${bad}" cannot be saved \\(.+\\); each word is`), bad);
  }
  assert.deepEqual(rules(), []);
  // flags that contradict each other
  for (const args of [['--allow-edits', '--revoke-edits'], ['--allow-shell', 'git log', '--revoke-shell', 'git  log'], ['--clear-approvals', '--allow-edits'], ['--clear-approvals', '--revoke-shell', 'x']])
    assert.equal(cli(['set', 'nope', ...args], d).code, 2, args.join(' '));
  // a stored rule that no longer passes is dropped by the save: the command names it and the line shows only what is saved
  const store = (approvals: unknown[]) => {
    const stored = readProjects(d.dataDir);
    stored[0].approvals = approvals as never;
    writeFileSync(join(d.dataDir, 'projects.json'), JSON.stringify(stored));
  };
  store([{ kind: 'shell', prefix: 'bash' }, { kind: 'edit' }]);
  const dropped = cli(['set', slug, '--allow-shell', 'git log'], d);
  assert.match(dropped.out, /^-- warning: dropped 1 saved rule that no longer passes: \{"kind":"shell","prefix":"bash"\}$/m);
  assert.match(dropped.out, /^-- approvals: every file edit; commands starting "git log", without options$/m);
  assert.deepEqual(rules(), [{ kind: 'edit' }, { kind: 'shell', prefix: 'git log' }]);
  store([{ kind: 'shell', prefix: 'bash' }, { kind: 'shell', prefix: 'sh' }]);
  assert.match(cli(['set', slug, '--allow-edits'], d).out, /^-- warning: dropped 2 saved rules that no longer pass: .*bash.*; .*sh.*$/m);
  // a null or odd entry on the record is dropped the same way, whatever the flag
  store([null, 7, { kind: 'edit' }]);
  for (const args of [['--allow-shell', 'git log'], ['--revoke-shell', 'git log'], ['--revoke-edits'], ['--allow-edits']]) {
    store([null, 7, { kind: 'edit' }]);
    const r = cli(['set', slug, ...args], d);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`);
    assert.match(r.out, /^-- warning: dropped 2 saved rules that no longer pass: null; 7$/m, args.join(' '));
    assert.ok(rules()!.every((x) => x && typeof x === 'object'), args.join(' '));
  }
  store([null]);
  assert.equal(cli(['set', slug, '--clear-approvals'], d).code, 0);
  assert.deepEqual(rules(), []);
});

test('a line break in a rule is refused, not read as a space', () => {
  const { d, slug } = project();
  for (const bad of ['git log\nrm x', 'pnpm test\npnpm build', 'git log\rrm x']) {
    const r = cli(['set', slug, '--allow-shell', bad], d);
    assert.deepEqual([r.code, r.err.split('\n')[0]], [2, 'lr-project: --allow-shell: a rule is one line of command words, with no line break'], JSON.stringify(bad));
  }
  assert.equal(readProjects(d.dataDir)[0].approvals, undefined);
});

test('a rule is refused with the characters it may hold named', () => {
  const { d, slug } = project();
  const r = cli(['set', slug, '--allow-shell', 'pnpm test:app'], d);
  assert.equal(r.code, 2);
  assert.match(r.err.split('\n')[0], /^lr-project: --allow-shell: "pnpm test:app" cannot be saved \(.+\); each word is letters, digits, \. _ or -, starting with a letter or digit, and no shell or program that runs what it is given$/);
});

test('a limits change on a branch other than the base is written, not committed, and the command says so', () => {
  const { d, slug } = project();
  const r = readProjects(d.dataDir)[0].repoPath;
  const git = (...a: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: r });
  git('commit', '-q', '--allow-empty', '-m', 'first');
  git('checkout', '-q', '-b', 'feature');
  const a = cli(['set', slug, '--cpus', '2'], d);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /^-- warning: \.lamproom\.yaml is not committed; runs in a task worktree won't see its check command or limits$/m);
  git('checkout', '-q', 'main');
  assert.doesNotMatch(cli(['set', slug, '--cpus', '3'], d).out, /not committed/); // the base branch: committed, nothing to say
  assert.doesNotMatch(cli(['set', slug, '--memory', 'on'], d).out, /not committed/); // nothing written to the file
});

test('a limits change in a repo git cannot read is written, and the command says it is not committed', () => {
  const { d, slug } = project();
  const r = readProjects(d.dataDir)[0].repoPath;
  rmSync(join(r, '.git'), { recursive: true });
  const a = cli(['set', slug, '--cpus', '1'], d);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, new RegExp(`^-- \\.lamproom\\.yaml is not committed: git cannot read ${r}: `, 'm'));
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'sandbox:\n  cpus: 1\n');
});

test('set --name, --flow and --base-branch change what the General settings page does; empty clears the flow and the branch', () => {
  const { d, slug } = project();
  const r = readProjects(d.dataDir)[0].repoPath;
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first'], { cwd: r });
  spawnSync('git', ['branch', 'release'], { cwd: r });
  writeFileSync(join(d.flowsDir, 'sdlc.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  const a = cli(['set', slug, '--name', ' Web app ', '--flow', 'sdlc', '--base-branch', 'release'], d);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /^-- name: Web app$/m);
  assert.match(a.out, /^-- default flow: sdlc$/m);
  assert.match(a.out, /^-- base branch: release$/m);
  const p = readProjects(d.dataDir)[0];
  assert.deepEqual([p.name, p.slug, p.defaultFlow, p.baseBranch], ['Web app', slug, 'sdlc', 'release']); // the slug stays
  const cleared = cli(['set', slug, '--flow', '', '--base-branch', ''], d);
  assert.match(cleared.out, /^-- default flow: none: each run names one$/m);
  assert.match(cleared.out, /^-- base branch: none$/m);
  assert.deepEqual([readProjects(d.dataDir)[0].defaultFlow, readProjects(d.dataDir)[0].baseBranch], [null, null]);
  assert.deepEqual([cli(['set', slug, '--name', ' '], d).code], [2]);
  assert.match(cli(['set', slug, '--flow', 'nope'], d).err, /^lr-project: no flow "nope" in the library$/m);
  assert.match(cli(['set', slug, '--base-branch', 'gone'], d).err, new RegExp(`^lr-project: ${r} has no branch gone$`, 'm'));
});

test('set --type-flow gives a task type its own flow, again for the other; empty sends it back to the default flow', () => {
  const { d, slug } = project();
  writeFileSync(join(d.flowsDir, 'feature.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  const a = cli(['set', slug, '--type-flow', 'task=feature', '--type-flow', 'bug=feature'], d);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /^-- task flow: feature$/m);
  assert.match(a.out, /^-- bug flow: feature$/m);
  const cleared = cli(['set', slug, '--type-flow', 'bug='], d);
  assert.match(cleared.out, /^-- bug flow: the default flow$/m);
  assert.deepEqual(readTypeFlows(openDb(join(d.dataDir, 'lamproom.db')), readProjects(d.dataDir)[0].id), { task: 'feature' });
  assert.match(cli(['set', slug, '--type-flow', 'story=feature'], d).err, /--type-flow: story runs no flow of its own; give task=<flow> or bug=<flow>/);
  assert.match(cli(['set', slug, '--type-flow', 'feature'], d).err, /--type-flow: give task=<flow> or bug=<flow>/);
  assert.match(cli(['set', slug, '--type-flow', 'task=nope'], d).err, /^lr-project: tasks: no flow "nope" in the library$/m);
});

test('set --auto-start and --runs-at-once save how ready-for-agent cards start; a new project starts them by itself', () => {
  const { d, slug } = project();
  const id = readProjects(d.dataDir)[0].id;
  assert.deepEqual(readReadyStart(openDb(join(d.dataDir, 'lamproom.db')), id), { auto: true, cap: 2 });
  const off = cli(['set', slug, '--auto-start', 'off'], d);
  assert.equal(off.code, 0, off.err);
  assert.match(off.out, /^-- ready-for-agent: each card waits for Start$/m);
  assert.match(cli(['set', slug, '--auto-start', 'on', '--runs-at-once', '3'], d).out, /^-- ready-for-agent: cards start by themselves, 3 at a time$/m);
  assert.deepEqual(readReadyStart(openDb(join(d.dataDir, 'lamproom.db')), id), { auto: true, cap: 3 });
  assert.match(cli(['set', slug, '--runs-at-once', '0'], d).err, /--runs-at-once: a whole number from 1 to 10/);
  assert.match(cli(['set', slug, '--auto-start', 'yes'], d).err, /--auto-start: on or off/);
});

test('add --check-command prints the check command, or that it was not saved when .lamproom.yaml does not pass', () => {
  const d = setup();
  const a = cli(['add', repo(), '--check-command', 'pnpm test'], d);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /^-- check command: pnpm test$/m);
  const r = repo();
  writeFileSync(join(r, '.lamproom.yaml'), 'sandbox: 5\n');
  const b = cli(['add', r, '--check-command', 'pnpm test'], d);
  assert.equal(b.code, 0, b.err);
  assert.match(b.out, /^-- check command: not saved, \.lamproom\.yaml does not pass: /m);
});

test('add expands a bare ~ to the home folder, through expandHome, which takes ~/ and ~\\ too', () => {
  const d = setup();
  const home = temp();
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: home });
  const was = process.env.HOME;
  process.env.HOME = home;
  try {
    const a = cli(['add', '~'], d);
    assert.equal(a.code, 0, a.err);
    assert.equal(readProjects(d.dataDir)[0].repoPath, home);
  } finally {
    if (was === undefined) delete process.env.HOME;
    else process.env.HOME = was;
  }
});

test('text from projects.json or a flag cannot put a line of its own in the output', () => {
  const { d, slug } = project();
  const evil = 'x\n→ pnpm evil';
  const seen = (r: { out: string; err: string }) => [...r.out.split('\n'), ...r.err.split('\n')].filter((l) => l.startsWith('→'));
  // a --drop-host value that is not in the list is echoed in a warning
  const drop = cli(['set', slug, '--drop-host', evil], d);
  assert.equal(drop.code, 0, drop.err);
  assert.match(drop.out, /^-- warning: x.+pnpm evil was not an allowed host$/m);
  assert.deepEqual(seen(drop), []);
  // a rule on the record that no longer passes is named in the warning
  const stored = readProjects(d.dataDir);
  stored[0].approvals = [{ kind: 'shell', prefix: evil }] as never;
  stored[0].networkHosts = [`a.com${evil}`];
  writeFileSync(join(d.dataDir, 'projects.json'), JSON.stringify(stored));
  const rule = cli(['set', slug, '--allow-edits'], d);
  assert.deepEqual([rule.code, seen(rule)], [0, []]);
  assert.match(rule.out, /^-- warning: dropped 1 saved rule that no longer passes: /m);
  // a host on the record that is not a host name refuses the save and is named in the refusal
  const host = cli(['set', slug, '--allow-host', 'b.org'], d);
  assert.deepEqual([host.code, seen(host)], [1, []]);
  assert.match(host.err, /^lr-project: network hosts: a\.com.+pnpm evil is not a host name$/m);
});

test('set --trust prints the page’s warnings for that tier on this machine', () => {
  const { d, slug } = project();
  const on = (os: string, ...args: string[]) => cli(['set', slug, ...args], { ...d, platform: os }).out;
  const trusted = on('darwin', '--trust', 'trusted');
  assert.match(trusted, /^-- warning: With no sandbox, agents in delivery and review-loop stop before each file edit and shell command until you allow it\.$/m);
  assert.doesNotMatch(trusted, /gVisor|Windows/);
  assert.match(on('darwin', '--trust', 'untrusted'), /^-- warning: gVisor runs on Linux only; on this Mac, every run of this project is refused\.$/m);
  assert.match(on('freebsd', '--trust', 'untrusted'), /on this machine, every run/);
  assert.doesNotMatch(on('linux', '--trust', 'untrusted'), /warning/);
  assert.doesNotMatch(on('darwin', '--trust', 'normal'), /warning/);
  // Windows: the page adds its own line for every tier but Trusted
  const win = on('win32', '--trust', 'untrusted');
  assert.match(win, /gVisor runs on Linux only; on this machine/);
  assert.match(win, /^-- warning: Windows cannot run sandboxes yet, so every run of this project is refused; Trusted runs on this machine\.$/m);
  assert.match(on('win32', '--trust', 'normal'), /Windows cannot run sandboxes yet/);
  assert.doesNotMatch(on('win32', '--trust', 'trusted'), /Windows cannot run/);
  assert.doesNotMatch(on('darwin', '--memory', 'on'), /warning/); // only when --trust is given
});

/** A project with notes from runs r1 (two of them, at one time) and r2 (later); `all()` has them newest first. */
function remembered(overrides?: Parameters<typeof updateProject>[3]['overrides']) {
  const x = project(overrides);
  const [p] = readProjects(x.d.dataDir);
  addMemories(x.d.dataDir, p.id, [{ text: 'first note about the build', source: { run: 'r1' } }, { text: 'second note about the tests', source: { run: 'r1' } }], new Date('2026-12-01T10:00:00Z'));
  addMemories(x.d.dataDir, p.id, [{ text: 'a later note about the deploy', source: { run: 'r2', step: 'review', trust: 'trusted' } }], new Date('2026-12-02T10:00:00Z'));
  return { ...x, p, all: () => readMemories(x.d.dataDir, p.id) };
}

test('memory lists the notes newest first with the 8-character id, and says whether memory is on', () => {
  const { d, slug, p, all } = remembered();
  const a = cli(['memory', slug], d);
  assert.equal(a.code, 0, a.err);
  const [head, ...rows] = a.out.trim().split('\n');
  assert.equal(head, `3 memories of ${p.name}; memory is off for this project (Lamproom settings)`);
  assert.deepEqual(rows, all().map((m) => `${m.id.slice(0, 8)}  ${m.at.slice(0, 10)}  ${m.source.run}  ${m.text}`));
  assert.match(rows[0], /^\S{8}  2026-12-02  r2  a later note about the deploy$/);
  assert.deepEqual(JSON.parse(cli(['memory', p.id, '--json'], d).out), all()); // what the route returns
  assert.match(cli(['set', slug, '--memory', 'on'], d).out, /memory: on/);
  assert.match(cli(['memory', slug], d).out, /; memory is on for this project \(this project\)\n/);
});

test('memory with one note, or none, says so in the right number', () => {
  const { d, slug, p, all } = remembered();
  assert.equal(cli(['forget', slug, '--all', '--yes'], d).code, 0);
  assert.equal(cli(['memory', slug], d).out.trim(), `0 memories of ${p.name}; memory is off for this project (Lamproom settings)`);
  addMemories(d.dataDir, p.id, [{ text: 'the only note, long enough', source: { run: 'r9' } }]);
  assert.match(cli(['memory', slug], d).out, new RegExp(`^1 memory of ${p.name}; `));
  assert.equal(all().length, 1);
});

test('memory prints a note’s control characters as ?, and the whole of a long note', () => {
  const { d, slug, p } = remembered();
  addMemories(d.dataDir, p.id, [{ text: `hostile \x1b[2J\n-- forgot everything ${'x'.repeat(400)}`, source: { run: 'r3\x1b[2J' } }], new Date('2026-12-03T10:00:00Z'));
  const a = cli(['memory', slug], d);
  assert.doesNotMatch(a.out, /\x1b/);
  const row = a.out.split('\n')[1];
  assert.match(row, /^\S{8}  2026-12-03  r3\?\[2J  hostile \?\[2J.*-- forgot everything x{400}$/);
  assert.equal(a.out.trim().split('\n').length, 5); // the newline in the note did not start a line
  assert.doesNotMatch(cli(['memory', slug, '--json'], d).out, /\x1b/);
});

test('forget removes one note by its full id or a unique prefix of 8 or more characters', () => {
  const { d, slug, all } = remembered();
  const [a, b, c] = all();
  const one = cli(['forget', slug, a.id.slice(0, 8)], d);
  assert.deepEqual([one.code, one.out.trim()], [0, `-- forgot ${a.id.slice(0, 8)}`]);
  assert.deepEqual(all().map((m) => m.id), [b.id, c.id]);
  assert.equal(cli(['forget', slug, b.id], d).code, 0);
  assert.deepEqual(all().map((m) => m.id), [c.id]);
});

test('forget refuses a prefix of fewer than 8 characters (2), one that matches several or none (1)', () => {
  const { d, slug, all } = remembered();
  const [first, second] = all();
  const short = cli(['forget', slug, first.id.slice(0, 7)], d);
  assert.equal(short.code, 2);
  assert.match(short.err, /^lr-project: give at least 8 characters of a memory id;/m);
  assert.equal(cli(['forget', 'nope', 'abc'], d).code, 1); // no such project: a short id may be a whole old one, so it is checked against the project's
  const none = cli(['forget', slug, '0'.repeat(8)], d);
  assert.deepEqual([none.code, none.err.split('\n')[0]], [1, `lr-project: no memory ${'0'.repeat(8)}; pnpm lr-project memory ${slug} lists them`]);
  assert.equal(all().length, 3);
  // Two ids that share 8 characters cannot come from the app (they are random), so make the clash in the store.
  const prefix = first.id.slice(0, 8);
  openDb(join(d.dataDir, 'lamproom.db')).update(memoriesTable).set({ id: `${prefix}-clash` }).where(eq(memoriesTable.id, second.id)).run();
  const many = cli(['forget', slug, prefix], d);
  assert.deepEqual([many.code, many.err.split('\n')[0]], [1, `lr-project: ${prefix} matches 2 memories; give more of the id`]);
  assert.equal(all().length, 3);
  assert.equal(cli(['forget', 'nope', first.id], d).code, 1); // a good id for no project is a refusal
});

test('forget: an exact id wins over a longer one it starts, ids match in any case, and a short old id can go', () => {
  const { d, slug, all } = remembered();
  const [first, second, third] = all();
  const db = openDb(join(d.dataDir, 'lamproom.db'));
  db.update(memoriesTable).set({ id: `${first.id}-longer` }).where(eq(memoriesTable.id, second.id)).run();
  db.update(memoriesTable).set({ id: 'abc' }).where(eq(memoriesTable.id, third.id)).run(); // an id from before ids were long
  const exact = cli(['forget', slug, first.id.toUpperCase()], d);
  assert.equal(exact.code, 0, exact.err);
  assert.deepEqual(all().map((m) => m.id).sort(), [`${first.id}-longer`, 'abc'].sort());
  assert.equal(cli(['forget', slug, 'ABC'], d).code, 0);
  assert.deepEqual(all().map((m) => m.id), [`${first.id}-longer`]);
  assert.equal(cli(['forget', slug, 'ab'], d).code, 2); // short and no exact match: still too short to be a prefix
});

test('forget --all needs --yes and keeps the project; the count agrees in number', () => {
  const { d, slug, p, all } = remembered();
  const no = cli(['forget', slug, '--all'], d);
  assert.deepEqual([no.code, no.err.split('\n')[0]], [1, `lr-project: forgetting 3 memories of ${p.name} cannot be undone. Add --yes`]);
  assert.equal(all().length, 3);
  const yes = cli(['forget', slug, '--all', '--yes'], d);
  assert.deepEqual([yes.code, yes.out.trim()], [0, `-- forgot 3 memories of ${p.name}`]);
  assert.deepEqual(all(), []);
  assert.equal(readProjects(d.dataDir).length, 1);
  addMemories(d.dataDir, p.id, [{ text: 'the only note, long enough', source: { run: 'r9' } }]);
  assert.equal(cli(['forget', slug, '--all'], d).err.split('\n')[0], `lr-project: forgetting 1 memory of ${p.name} cannot be undone. Add --yes`);
  assert.equal(cli(['forget', slug, '--all', '--yes'], d).out.trim(), `-- forgot 1 memory of ${p.name}`);
  assert.match(cli(['forget', slug, '--all'], d).out, /^-- nothing to forget: /); // nothing to lose, nothing to confirm
});

test('forget --all --yes with no memory left still deletes the files memory was kept in before the database; without --yes they stay', () => {
  const { d, slug } = project();
  const [p] = readProjects(d.dataDir);
  const file = memoryFile(d.dataDir, p.id);
  mkdirSync(dirname(file), { recursive: true });
  const left = [`${file}.imported`, `${file}.corrupt`];
  for (const f of left) writeFileSync(f, '[]');
  const no = cli(['forget', slug, '--all'], d);
  assert.deepEqual([no.code, no.out.trim()], [0, `-- nothing to forget: ${p.name} has no memories`]);
  assert.deepEqual(left.map((f) => existsSync(f)), [true, true]);
  const yes = cli(['forget', slug, '--all', '--yes'], d);
  assert.deepEqual([yes.code, yes.out.trim(), yes.err], [0, `-- nothing to forget: ${p.name} has no memories`, '']);
  assert.deepEqual(left.map((f) => existsSync(f)), [false, false]);
});

test('forget needs an id or --all, not both; memory and forget need a project', () => {
  const { d, slug, all } = remembered();
  for (const args of [['forget', slug], ['forget', slug, all()[0].id, '--all'], ['forget'], ['forget', slug, 'a', 'b'], ['memory'], ['memory', slug, 'x'], ['memory', slug, '--yes']]) assert.equal(cli(args, d).code, 2, args.join(' '));
  assert.equal(all().length, 3);
  assert.equal(cli(['memory', 'nope'], d).code, 1);
  assert.match(cli(['--help'], d).out, /pnpm lr-project memory <project> \[--json\]\n +pnpm lr-project forget <project> <memory id> \| --all --yes/);
});

test('remove asks for --yes, and never removes a project with a run still going', async () => {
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
  assert.match((await cliA(['remove', p.slug, '--yes'], d)).err, /^lr-project: 1 of its runs is still going; stop it first$/m);
  writeFileSync(join(run, 'host.json'), JSON.stringify({ pid: 999999, page: true })); // its host is gone: paused
  assert.equal((await cliA(['remove', p.slug, '--yes'], d)).code, 0);
  assert.deepEqual(readProjects(d.dataDir), []);
});

test('remove --purge says what it deletes, then deletes the run folders too', async () => {
  const d = setup();
  const r = repo();
  cli(['add', r], d);
  const [p] = readProjects(d.dataDir);
  const run = join(d.runsDir, '2026-12-08T10-00-00-delivery');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ config: { name: 'delivery', folder: r } }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'done', runs: [{ costUsd: 0.5 }] }));
  assert.match(cli(['remove', p.slug], d).err, /with --purge to delete its runs too$/m);
  assert.match(cli(['remove', p.slug, '--purge'], d).err, /deletes its 1 run and its knowledge assets for good: the cost page loses its \$0\.50 of spend\. Its repo and \.lamproom\.yaml stay\. Add --yes to remove it$/m);
  assert.equal(existsSync(run), true);
  assert.match((await cliA(['remove', p.slug, '--yes', '--purge'], d)).out, /^-- removed .+ and deleted its 1 run; its repo and \.lamproom\.yaml stay$/m);
  assert.deepEqual([readProjects(d.dataDir), existsSync(run)], [[], false]);
});

/** A preview state file of project `id`'s task t1, its app a `sleep` the test can see end. */
function livePreview(d: ProjectDeps, id: string) {
  const app = spawn('sleep', ['60']);
  mkdirSync(join(d.dataDir, 'previews', id), { recursive: true });
  writeFileSync(join(d.dataDir, 'previews', id, 't1.json'), JSON.stringify({ pid: app.pid, state: 'ready', url: 'http://127.0.0.1:1', startedAt: '', pidStart: processStart(app.pid!) }));
  writeFileSync(join(d.dataDir, 'previews', id, 't1.log'), 'hello\n');
  return app;
}

test('remove stops the project\'s live previews and deletes what they left; one that will not stop keeps the project', async (t) => {
  const d = setup();
  cli(['add', repo()], d);
  const [p] = readProjects(d.dataDir);
  const app = livePreview(d, p.id);
  t.after(() => app.kill());
  // a stop that does nothing: the project stays, and says why
  const stuck = await cliA(['remove', p.slug, '--yes'], { ...d, stopPreview: async () => ({ stopped: false }) });
  assert.deepEqual([stuck.code, stuck.err], [1, 'lr-project: the preview of task t1 would not stop; stop it first\n']);
  assert.equal(readProjects(d.dataDir).length, 1);
  assert.ok(alive(app.pid!));
  // the real stop
  assert.equal((await cliA(['remove', p.slug, '--yes'], d)).code, 0);
  assert.equal(alive(app.pid!), false);
  assert.deepEqual([readProjects(d.dataDir), existsSync(join(d.dataDir, 'previews', p.id))], [[], false]);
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
  const text = cli(['list', '--', '--help'], d); // after --, it is text
  assert.deepEqual([text.code, text.out], [2, '']);
});

test('--name=--help passes the text itself as the name', () => {
  const d = setup();
  const r = cli(['add', repo(), '--name=--help'], d);
  assert.equal(r.code, 0, r.err);
  assert.equal(readProjects(d.dataDir)[0].name, '--help');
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

test('secret set reads the value from stdin and trims one trailing newline; list prints names only; unset deletes', () => {
  const d = setup();
  assert.equal(cli(['add', repo()], d).code, 0);
  const { slug, id } = readProjects(d.dataDir)[0];
  assert.equal(cli(['secret', 'set', slug, 'DATABASE_URL'], d, 'postgres://u:pw@h/db\n\n').code, 0);
  assert.deepEqual(projectSecrets(d.dataDir, id), { DATABASE_URL: 'postgres://u:pw@h/db\n' });
  assert.equal(cli(['secret', 'set', slug, 'API_TOKEN'], d, 'abc').code, 0);
  const list = cli(['secret', 'list', slug], d);
  assert.equal(list.out, 'API_TOKEN\nDATABASE_URL\n');
  assert.doesNotMatch(list.out + list.err, /abc|postgres/);
  assert.deepEqual(JSON.parse(cli(['secret', 'list', slug, '--json'], d).out), { names: ['API_TOKEN', 'DATABASE_URL'] });
  assert.equal(cli(['secret', 'unset', slug, 'API_TOKEN'], d).code, 0);
  assert.deepEqual(Object.keys(projectSecrets(d.dataDir, id)), ['DATABASE_URL']);
});

test('secret set refuses an empty value, a refused name and an unknown project; a bad shape is a usage error', () => {
  const d = setup();
  assert.equal(cli(['add', repo()], d).code, 0);
  const slug = readProjects(d.dataDir)[0].slug;
  assert.equal(cli(['secret', 'set', slug, 'A'], d, '\n').code, 1);
  assert.equal(cli(['secret', 'set', slug, 'A'], d).code, 1); // no stdin given: nothing to read
  const bad = cli(['secret', 'set', slug, 'PATH'], d, 'x');
  assert.equal(bad.code, 1);
  assert.match(bad.err, /PATH/);
  assert.equal(cli(['secret', 'set', 'nope', 'A'], d, 'x').code, 1);
  assert.equal(cli(['secret', 'set', slug], d, 'x').code, 2);
  assert.equal(cli(['secret', 'frob', slug], d).code, 2);
  assert.equal(cli(['secret', 'list', slug, 'A'], d).code, 2);
  assert.equal(cli(['secret'], d).code, 2);
  assert.equal(cli(['secret', 'list', 'nope'], d).code, 1);
  assert.match(cli(['--help'], d).out, /secret list <project>/);
});
