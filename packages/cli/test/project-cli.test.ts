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
  assert.match(back.out, /^-- budget: no cap \(Lamproom settings\)$/m);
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

test('remove --purge says what it deletes, then deletes the run folders too', () => {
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
  assert.match(cli(['remove', p.slug, '--yes', '--purge'], d).out, /^-- removed .+ and deleted its 1 run; its repo and \.lamproom\.yaml stay$/m);
  assert.deepEqual([readProjects(d.dataDir), existsSync(run)], [[], false]);
});

test('usage errors exit 2', () => {
  const d = setup();
  for (const args of [[], ['nope'], ['list', '--yes'], ['add'], ['add', 'a', 'b'], ['add', '.', '--trust', 'inherit'], ['remove']]) assert.equal(cli(args, d).code, 2, args.join(' '));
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
