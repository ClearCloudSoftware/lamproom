import { test } from 'node:test';
import type { Proposal } from '../src/analysis.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { homeOf } from '../src/project-image.ts';
import { dayOf, startOf } from '../src/budget.ts';
import { listRuns, type RunSummary } from '../src/flow-logs.ts';
import { projectLimits, projectSettings, setAppCommand, setCheckCommand, setImage, setLimits } from '../src/project.ts';
import { APP_DEFAULTS, type ProjectTypeId } from '../src/settings.ts';
import Database from 'better-sqlite3';
import { addMemories, readMemories } from '../src/memory.ts';
import { getImport, listTasks, openDb, recordImport, upsertTasks } from '../src/storage.ts';
import { readTypeFlows } from '../src/type-flows.ts';
import { projectSecrets, setProjectSecret } from '../src/secrets.ts';
import { addApproval, createProject, ownerOf, type Project, projectByRef, projectSlug, projectSpendUsd, readProjects, removeProject, repoProblems, repoRoot, slugify, updateProject, viewProjects } from '../src/projects.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-projects-'))); // macOS's temp folder is a link
const git = (cwd: string, ...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
/** A repo on `main` with one commit, or none when `bare`. */
const repo = (bare = false) => {
  const dir = temp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 't'); // Lamproom's own commits use the repo's identity, as landing does
  git(dir, 'config', 'user.email', 't@t');
  if (!bare) git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
};
const flows = () => {
  const dir = temp();
  writeFileSync(join(dir, 'delivery.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  return dir;
};
const NOT_COMMITTED = ".lamproom.yaml is not committed; runs in a task worktree won't see its check command or limits";
const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }) => (r.ok ? r.value : assert.fail(r.error));

/** A run's spend as booked before costs carried a time: all on its start day. */
const onStart = (name: string, usd: number) => (usd > 0 ? { [dayOf(startOf(name))]: usd } : {});

test('a project is a git repo: its top folder is stored, and a path that is not one is refused with why', () => {
  const r = repo();
  mkdirSync(join(r, 'src'));
  assert.equal(value(repoRoot(join(r, 'src'))), r);
  assert.deepEqual(repoRoot('code/x'), { ok: false, status: 400, error: 'the repo folder must be an absolute path, or start with ~/' });
  assert.deepEqual(repoRoot(join(r, 'nope')), { ok: false, status: 400, error: `${join(r, 'nope')}: no such folder` });
  const plain = temp();
  assert.deepEqual(repoRoot(plain), { ok: false, status: 400, error: `${plain}: not in a git repository; run git init there first` });
});

test('naming a folder a box may have written runs the real git, not a `git` planted where a relative PATH entry finds it', { skip: process.platform === 'win32' && 'no box writes a folder on Windows' }, (t) => {
  const r = repo();
  const marker = join(r, 'PWNED');
  writeFileSync(join(r, 'git'), `#!/bin/sh\ntouch '${marker}'\necho /tmp\necho /tmp/.git\n`, { mode: 0o755 });
  const saved = process.env.PATH;
  t.after(() => void (process.env.PATH = saved));
  process.env.PATH = `.:${saved}`;
  assert.equal(value(repoRoot(r)), r);
  assert.equal(existsSync(marker), false);
});

test('creating: the slug comes from the name, numbered past one in use; a repo or a slug already taken is a 409', () => {
  const data = temp();
  const lib = flows();
  assert.equal(slugify('  Billing Service (v2)! '), 'billing-service-v2');
  assert.equal(slugify('Café'), 'cafe');
  assert.equal(slugify('!!!'), 'project');

  const a = value(createProject(data, lib, { type: 'software', name: 'Billing', repoPath: repo() }));
  assert.deepEqual([a.slug, a.defaultFlow], ['billing', 'delivery']);
  const b = value(createProject(data, lib, { type: 'software', name: 'billing', repoPath: repo() }));
  assert.equal(b.slug, 'billing-2');
  assert.deepEqual(createProject(data, lib, { type: 'software', name: 'Again', repoPath: a.repoPath }), { ok: false, status: 409, error: `${a.repoPath} is already the project Billing` });
  assert.deepEqual(createProject(data, lib, { type: 'software', name: 'X', repoPath: repo(), slug: 'billing' }), { ok: false, status: 409, error: 'the slug billing is taken' });
  assert.deepEqual(createProject(data, lib, { type: 'software', name: 'X', repoPath: repo(), slug: 'Bad Slug' }), { ok: false, status: 400, error: 'a slug may only use lowercase letters, digits and -' });
  assert.deepEqual(createProject(data, lib, { type: 'software', name: ' ', repoPath: repo() }), { ok: false, status: 400, error: 'name the project' });
  assert.deepEqual(readProjects(data).map((p) => p.slug), ['billing', 'billing-2']);
});

test('projectByRef finds a project by its slug or its id, not by its name or its folder', () => {
  const data = temp();
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'Billing', slug: 'billing', repoPath: '/r/billing' }]));
  assert.equal(projectByRef(data, 'billing')?.id, 'p1');
  assert.equal(projectByRef(data, 'p1')?.slug, 'billing');
  for (const ref of ['Billing', '/r/billing', 'nope']) assert.equal(projectByRef(data, ref), undefined, ref);
});

test("the check command lives in the repo's .lamproom.yaml, beside what is there, and goes when emptied", () => {
  const data = temp();
  const lib = flows();
  const r = repo();
  writeFileSync(join(r, '.lamproom.yaml'), '# limits for this machine\nsandbox: { cpus: 2 }\n');
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r, checkCommand: 'pnpm test' }));
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), '# limits for this machine\nsandbox: { cpus: 2 }\ncheck_command: pnpm test\n');
  assert.equal(viewProjects(readProjects(data), [], lib, APP_DEFAULTS)[0].checkCommand, 'pnpm test');

  const renamed = value(updateProject(data, lib, p.id, { name: 'API', defaultFlow: 'delivery', checkCommand: null }));
  assert.deepEqual([renamed.name, renamed.slug, renamed.defaultFlow], ['API', 'api', 'delivery']); // the slug stays
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), '# limits for this machine\nsandbox: { cpus: 2 }\n');
  assert.deepEqual(updateProject(data, lib, 'nope', { name: 'x' }), { ok: false, status: 404, error: 'no such project' });

  writeFileSync(join(r, '.lamproom.yaml'), 'check: oops\n');
  const bad = updateProject(data, lib, p.id, { checkCommand: 'pnpm lint' });
  assert.ok(!bad.ok && bad.status === 400 && bad.error.includes('check'), JSON.stringify(bad));
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'check: oops\n'); // a broken file is not written over
  // Lamproom committed the file, so a hand edit is a change to commit; the file's error comes first.
  assert.deepEqual(viewProjects(readProjects(data), [], lib, APP_DEFAULTS)[0].problems.slice(1), ['1 uncommitted change; a run will not start until they are committed or stashed', NOT_COMMITTED]);

  const fresh = repo();
  const q = value(createProject(data, lib, { type: 'software', name: 'Web', repoPath: fresh, checkCommand: 'pnpm test' }));
  assert.equal(readFileSync(join(fresh, '.lamproom.yaml'), 'utf8'), 'check_command: pnpm test\n');
  value(updateProject(data, lib, q.id, { checkCommand: '' }));
  assert.equal(existsSync(join(fresh, '.lamproom.yaml')), false); // made for the command, gone with it

  addMemories(data, p.id, [{ text: 'Tests use vitest, run with pnpm test', source: { run: 'r1' } }]);
  // A memory store that cannot be written: the project stays, with its notes, rather than leave them orphaned.
  const db = new Database(join(data, 'lamproom.db'));
  db.exec("CREATE TRIGGER refuse BEFORE DELETE ON memories BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  assert.throws(() => removeProject(data, p.id, []), /disk full/);
  assert.ok(readProjects(data).some((x) => x.id === p.id));
  db.exec('DROP TRIGGER refuse');
  db.close();
  assert.equal(removeProject(data, p.id, []).ok, true);
  assert.deepEqual(readMemories(data, p.id), []); // a re-added repo is a new project: its memory would be an orphan
  assert.deepEqual(removeProject(data, p.id, []), { ok: false, status: 404, error: 'no such project' });
});

test("a commit git refuses is answered with git's reason, and the file stays uncommitted", () => {
  const data = temp();
  const lib = flows();
  // Git's refusal is provoked by signing: a signing program that prints `says` and fails. Hooks no longer run.
  const refuse = (r: string, says: string) => {
    const program = join(r, '.git', 'signer.sh');
    writeFileSync(program, `#!/bin/sh\n${says}\nexit 1\n`);
    chmodSync(program, 0o755);
    git(r, 'config', 'commit.gpgsign', 'true');
    git(r, 'config', 'gpg.program', program);
  };
  const r = repo();
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r }));
  refuse(r, 'echo signer says no >&2');
  const saved = value(updateProject(data, lib, p.id, { checkCommand: 'pnpm test' }));
  assert.match(saved.notCommitted ?? '', /signer says no/);
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'check_command: pnpm test\n'); // saved, not committed
  assert.ok(repoProblems({ repoPath: r, baseBranch: 'main' }).includes(NOT_COMMITTED));
  // Creating says it too.
  const r2 = repo();
  refuse(r2, 'echo signer says no >&2');
  assert.match(value(createProject(data, lib, { type: 'software', name: 'Web', repoPath: r2, checkCommand: 'make' })).notCommitted ?? '', /signer says no/);
  // A chatty signer: git's last 2000 characters, marked as cut.
  refuse(r, `echo ${'x'.repeat(3000)} >&2`);
  const chatty = value(updateProject(data, lib, p.id, { checkCommand: 'pnpm build' })).notCommitted ?? '';
  assert.ok(chatty.startsWith('…x') && chatty.length <= 2001, `${chatty.length}: ${chatty.slice(0, 40)}`); // how many lines git prints after the signer's is git's business
  // Once git accepts it, there is nothing to say.
  git(r, 'config', 'commit.gpgsign', 'false');
  assert.equal('notCommitted' in value(updateProject(data, lib, p.id, { checkCommand: 'pnpm lint' })), false);
  assert.equal('notCommitted' in value(updateProject(data, lib, p.id, { name: 'Api 2' })), false); // nothing to commit
});

test("a failing pre-commit hook does not stop a save: Lamproom's own commits run no hooks", () => {
  const data = temp();
  const lib = flows();
  const r = repo();
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r }));
  const marker = join(r, '..', `HOOK-RAN-${Date.now()}`);
  const hook = join(r, '.git', 'hooks', 'pre-commit');
  writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  chmodSync(hook, 0o755);
  const saved = value(updateProject(data, lib, p.id, { checkCommand: 'pnpm test' }));
  assert.equal('notCommitted' in saved, false);
  assert.equal(existsSync(marker), false);
  assert.equal(git(r, 'status', '--porcelain', '--', '.lamproom.yaml').stdout, ''); // committed
});

test("removing a project removes its imported tasks and import history, not another project's", () => {
  const data = temp();
  const lib = flows();
  const a = value(createProject(data, lib, { type: 'software', name: 'A', repoPath: repo() }));
  const b = value(createProject(data, lib, { type: 'software', name: 'B', repoPath: repo() }));
  const db = openDb(join(data, 'lamproom.db'));
  const now = new Date();
  const seed = (id: string) => {
    upsertTasks(db, id, 'src', [{ importKey: 'T-1', title: 'one', _hint: { titleSlug: 't-1' } }], now);
    return recordImport(db, id, 'src', now, null).id;
  };
  const [importA, importB] = [seed(a.id), seed(b.id)];
  assert.equal(removeProject(data, a.id, []).ok, true);
  assert.deepEqual([listTasks(db, a.id, {}).length, getImport(db, importA)], [0, undefined]);
  assert.deepEqual([listTasks(db, b.id, {}).length, getImport(db, importB)?.id], [1, importB]);
});

test("purging a project deletes its run folders and knowledge assets, not a nested project's or another repo's", () => {
  const data = temp();
  const lib = flows();
  const outer = repo();
  const inner = join(outer, 'inner');
  mkdirSync(inner);
  git(inner, 'init', '-q', '-b', 'main');
  git(inner, 'commit', '-q', '--allow-empty', '-m', 'init');
  value(createProject(data, lib, { type: 'software', name: 'B', repoPath: inner })); // inner first: an outer project refuses a new nested repo
  const a = value(createProject(data, lib, { type: 'software', name: 'A', repoPath: outer }));
  const runs = temp();
  const run = (name: string, folder: string) => {
    mkdirSync(join(runs, name));
    writeFileSync(join(runs, name, 'flow.json'), JSON.stringify({ config: { name: 'delivery', folder } }));
    writeFileSync(join(runs, name, 'state.json'), JSON.stringify({ status: 'done', runs: [{ costUsd: 1 }] }));
  };
  run('2026-12-08T10-00-00-a', outer);
  run('2026-12-08T10-00-01-a', join(outer, 'src'));
  run('2026-12-08T10-00-02-b', inner);
  run('2026-12-08T10-00-03-c', repo());
  mkdirSync(join(data, 'internal', 'knowledge', a.id), { recursive: true });
  const listed = listRuns(runs);
  assert.equal(removeProject(data, a.id, listed).ok, true); // without purge: every run stays
  assert.equal(listRuns(runs).length, 4);
  const again = value(createProject(data, lib, { type: 'software', name: 'A', repoPath: outer }));
  mkdirSync(join(data, 'internal', 'knowledge', again.id), { recursive: true });
  assert.equal(removeProject(data, again.id, listed, { runsDir: runs }).ok, true);
  assert.deepEqual(listRuns(runs).map((r) => r.name), ['2026-12-08T10-00-03-c', '2026-12-08T10-00-02-b']);
  assert.equal(existsSync(join(data, 'internal', 'knowledge', again.id)), false);
});

test("purging a project deletes its home folder; without purge it stays, and a link in its place is removed, not followed", () => {
  const data = temp();
  const a = value(createProject(data, flows(), { type: 'software', name: 'A', repoPath: repo() }));
  const home = homeOf(data, a.id);
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', 'login'), 'x');
  assert.equal(removeProject(data, a.id, []).ok, true);
  assert.equal(existsSync(join(home, '.claude', 'login')), true); // without purge: the home stays
  const b = value(createProject(data, flows(), { type: 'software', name: 'B', repoPath: repo() }));
  const away = temp();
  writeFileSync(join(away, 'keep'), 'x');
  mkdirSync(join(data, 'homes'), { recursive: true });
  symlinkSync(away, homeOf(data, b.id));
  assert.equal(removeProject(data, b.id, [], { runsDir: temp() }).ok, true);
  assert.equal(existsSync(homeOf(data, b.id)), false);
  assert.equal(existsSync(join(away, 'keep')), true); // the link went, not what it names
  const c = value(createProject(data, flows(), { type: 'software', name: 'C', repoPath: repo() }));
  mkdirSync(homeOf(data, c.id), { recursive: true });
  assert.equal(removeProject(data, c.id, [], { runsDir: temp() }).ok, true);
  assert.equal(existsSync(homeOf(data, c.id)), false);
});

test('a committed .lamproom.yaml with a bad sandbox.image reads as not ok, naming what an image reference looks like', () => {
  const r = repo();
  writeFileSync(join(r, '.lamproom.yaml'), 'sandbox:\n  image: bad image\n');
  const got = projectSettings(r);
  assert.equal(got.ok, false);
  if (!got.ok) assert.match(got.errors.join('\n'), /an image reference such as python:3\.12-slim/);
});

test('a project whose tasks cannot be deleted stays, with its memories and tasks', () => {
  const data = temp();
  const p = value(createProject(data, flows(), { type: 'software', name: 'A', repoPath: repo() }));
  const db = openDb(join(data, 'lamproom.db'));
  upsertTasks(db, p.id, 'src', [{ importKey: 'T-1', title: 'one', _hint: { titleSlug: 't-1' } }], new Date());
  addMemories(data, p.id, [{ text: 'Tests use vitest, run with pnpm test', source: { run: 'r1' } }]);
  const raw = new Database(join(data, 'lamproom.db'));
  raw.exec("CREATE TRIGGER refuse BEFORE DELETE ON tasks BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  assert.throws(() => removeProject(data, p.id, []), /disk full/);
  raw.exec('DROP TRIGGER refuse');
  raw.close();
  assert.ok(readProjects(data).some((x) => x.id === p.id));
  assert.equal(readMemories(data, p.id).length, 1);
  assert.equal(listTasks(db, p.id, {}).length, 1);
});

test('a project with a run still going is not removed; paused, ended and other repos’ runs do not stop it', () => {
  const data = temp();
  const r = repo();
  const p = value(createProject(data, flows(), { type: 'software', name: 'Web', repoPath: r }));
  const run = (status: RunSummary['status'], folder = r): RunSummary => ({ name: `2026-12-08T10-00-00-${status}`, flow: 'delivery', status, folder, spentUsd: 0, spentByDay: {}, inbox: 0 });
  assert.deepEqual(removeProject(data, p.id, [run('running'), run('waiting', join(r, 'sub'))]), { ok: false, status: 409, error: '2 of its runs are still going; stop them first' });
  assert.deepEqual(removeProject(data, p.id, [run('queued')]), { ok: false, status: 409, error: '1 of its runs is still going; stop it first' });
  assert.ok(readProjects(data).some((x) => x.id === p.id));
  assert.equal(removeProject(data, p.id, [run('paused'), run('done'), run('running', temp())]).ok, true);
  assert.deepEqual(readProjects(data), []);
});

test("a record with an unknown type is listed with a problem, on the app's settings", () => {
  const p = value(createProject(temp(), flows(), { type: 'software', name: 'Api', repoPath: repo() }));
  const [view] = viewProjects([{ ...p, type: 'bogus' as ProjectTypeId }], [], temp(), APP_DEFAULTS);
  assert.equal(view.settings.trust.from, 'app');
  assert.ok(view.problems.some((x) => x.includes('bogus')));
});

test("a card counts the runs in the project's repo by status, and what the last seven days' runs cost", () => {
  const data = temp();
  const r = repo();
  const p = value(createProject(data, flows(), { type: 'software', name: 'Api', repoPath: r }));
  const now = new Date(2026, 10, 12, 12, 0, 0).getTime();
  const run = (name: string, folder: string, status: RunSummary['status'], spentUsd: number): RunSummary => ({ name, flow: 'delivery', folder, status, spentUsd, spentByDay: onStart(name, spentUsd), inbox: 0 });
  const [view] = viewProjects([p], [
    run('2026-11-12T09-00-00-delivery', r, 'running', 1.5),
    run('2026-11-10T09-00-00-delivery', join(r, 'packages/web'), 'done', 2), // a folder inside the repo is the project's
    run('2026-11-01T09-00-00-delivery', r, 'done', 40), // older than seven days: counted, not spent this week
    run('2026-11-12T10-00-00-delivery', `${r}-other`, 'failed', 9), // a sibling folder whose name starts the same is not
  ], temp(), APP_DEFAULTS, now);
  assert.deepEqual(view.runs, { running: 1, done: 2 });
  assert.equal(view.weekSpendUsd, 3.5);
});

test("the last seven days are the same seven calendar days as the Cost page's", () => {
  const r = repo();
  const p = value(createProject(temp(), flows(), { type: 'software', name: 'Api', repoPath: r }));
  const now = new Date(2026, 10, 12, 12, 0, 0).getTime();
  const run = (name: string, spentUsd: number): RunSummary => ({ name, flow: 'delivery', folder: r, status: 'done', spentUsd, spentByDay: onStart(name, spentUsd), inbox: 0 });
  const [view] = viewProjects([p], [
    run('2026-11-06T00-30-00-delivery', 1), // six calendar days ago, early: inside, though more than 6 x 24 h + 11 h ago
    run('2026-11-05T23-30-00-delivery', 10), // seven calendar days ago, late: outside, though under 168 h ago
  ], temp(), APP_DEFAULTS, now);
  assert.equal(view.weekSpendUsd, 1);
});

test("a nested project's runs count only for it", () => {
  const fake = (id: string, repoPath: string): Project => ({ id, name: id, slug: id, repoPath, defaultFlow: null, baseBranch: null, createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} });
  const outer = fake('outer', join(tmpdir(), 'lr-no-such', 'outer'));
  const inner = fake('inner', join(outer.repoPath, 'vendor', 'lib')); // neither folder exists
  const now = new Date(2026, 10, 12, 12, 0, 0).getTime();
  const runs: RunSummary[] = [{ name: '2026-11-10T09-00-00-delivery', flow: 'delivery', folder: inner.repoPath, status: 'done', spentUsd: 3, spentByDay: { '2026-11-10': 3 }, inbox: 0 }];
  const [o, i] = viewProjects([outer, inner], runs, temp(), APP_DEFAULTS, now);
  assert.deepEqual(o.runs, {});
  assert.equal(o.weekSpendUsd, 0);
  assert.deepEqual(i.runs, { done: 1 });
  assert.equal(i.weekSpendUsd, 3);
});

test('registering keeps .lamproom/ out of commits and records the branch checked out as the base branch', () => {
  const data = temp();
  const lib = flows();
  const r = repo();
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r }));
  assert.equal(p.baseBranch, 'main');
  assert.match(readFileSync(join(r, '.git', 'info', 'exclude'), 'utf8'), /^\.lamproom\/$/m);
  git(r, 'branch', 'release');
  assert.equal(value(updateProject(data, lib, p.id, { baseBranch: 'release' })).baseBranch, 'release');
  assert.deepEqual(updateProject(data, lib, p.id, { baseBranch: 'nope' }), { ok: false, status: 400, error: `${r} has no branch nope` });
  assert.equal(value(createProject(data, lib, { type: 'software', name: 'New', repoPath: repo(true) })).baseBranch, 'main'); // no commit yet, still a branch
});

test("a repo's checkout is checked against what a run needs", () => {
  const r = repo();
  assert.deepEqual(repoProblems({ repoPath: r, baseBranch: 'main' }), []);
  writeFileSync(join(r, 'a.txt'), 'a');
  git(r, 'add', 'a.txt');
  mkdirSync(join(r, '.lamproom'));
  writeFileSync(join(r, '.lamproom', 'lock'), ''); // Lamproom's own, never counted
  git(r, 'checkout', '-q', '-b', 'topic');
  assert.deepEqual(repoProblems({ repoPath: r, baseBranch: 'main' }), [
    'topic is checked out, not the base branch main',
    '1 uncommitted change; a run will not start until they are committed or stashed',
  ]);
  git(r, 'commit', '-q', '-m', 'a');
  git(r, 'checkout', '-q', '--detach');
  assert.deepEqual(repoProblems({ repoPath: r, baseBranch: 'main' }), ['HEAD is detached; check out main']);
  assert.deepEqual(repoProblems({ repoPath: repo(true), baseBranch: 'main' }), ['the repo has no commits yet; commit once so work has something to branch from']);
});

test('an uncommitted .lamproom.yaml is a problem: a task worktree would not see it', () => {
  const r = repo();
  setCheckCommand(r, 'node --test');
  assert.deepEqual(repoProblems({ repoPath: r, baseBranch: 'main' }), [NOT_COMMITTED]);
  git(r, 'add', '.lamproom.yaml');
  git(r, 'commit', '-q', '-m', 'settings');
  assert.deepEqual(repoProblems({ repoPath: r, baseBranch: 'main' }), []);
});

test('saving the check command or limits commits .lamproom.yaml alone on the base branch; on another branch it stays uncommitted', () => {
  const data = temp();
  const lib = flows();
  const r = repo();
  writeFileSync(join(r, 'wip.txt'), 'staged by its owner');
  git(r, 'add', 'wip.txt');
  const last = () => git(r, 'log', '-1', '--format=%s', '--name-status').stdout.split('\n').filter(Boolean);
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r, checkCommand: 'pnpm test' }));
  assert.deepEqual(last(), ["Add .lamproom.yaml, Lamproom's project settings", 'A\t.lamproom.yaml']);
  assert.equal(git(r, 'diff', '--cached', '--name-only').stdout, 'wip.txt\n'); // still staged, not in Lamproom's commit
  value(updateProject(data, lib, p.id, { limits: { cpus: 2 } }));
  assert.deepEqual(last(), ["Update .lamproom.yaml, Lamproom's project settings", 'M\t.lamproom.yaml']);

  git(r, 'checkout', '-q', '-b', 'topic');
  value(updateProject(data, lib, p.id, { checkCommand: 'make' }));
  assert.deepEqual(last(), ["Update .lamproom.yaml, Lamproom's project settings", 'M\t.lamproom.yaml']); // nothing committed on topic
  assert.ok(repoProblems({ repoPath: r, baseBranch: 'main' }).includes(NOT_COMMITTED));

  git(r, 'checkout', '-q', 'main');
  value(updateProject(data, lib, p.id, { checkCommand: null, limits: {} }));
  assert.deepEqual(last(), ["Remove .lamproom.yaml, Lamproom's project settings", 'D\t.lamproom.yaml']);
  assert.equal(git(r, 'diff', '--cached', '--name-only').stdout, 'wip.txt\n');
});

test("a project whose default flow runs the check command, in a repo that sets none, is told so before a run", () => {
  const data = temp();
  const lib = flows();
  writeFileSync(join(lib, 'checked.yaml'), 'budget_usd: 0\nsteps:\n  lint: { shell: }\n  test: { shell: null }\n  build: { shell: make }\n');
  const r = repo();
  const p = value(updateProject(data, lib, value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r })).id, { defaultFlow: 'checked' }));
  assert.deepEqual(viewProjects([p], [], lib, APP_DEFAULTS)[0].problems, ["checked's lint, test run the project's check command, and none is set; analyse the repo or set one, or a run will be refused"]);
  // a finished analysis's check command is used as it is: no problem, and the view says what runs
  const proposal = { checkCommand: 'pnpm lint', appCommand: 'pnpm dev --port $PORT' } as Proposal;
  const analysed = viewProjects([{ ...p, analysis: { run: 'r' } }], [], lib, APP_DEFAULTS, Date.now(), () => ({ run: 'r', status: 'done', spentUsd: 0, proposal }))[0];
  assert.deepEqual([analysed.problems, analysed.checkCommand, analysed.checkUsed, analysed.appCommand, analysed.appUsed], [[], null, 'pnpm lint', null, 'pnpm dev --port $PORT']);
  const unfinished = viewProjects([{ ...p, analysis: { run: 'r' } }], [], lib, APP_DEFAULTS, Date.now(), () => ({ run: 'r', status: 'running', spentUsd: 0, proposal }))[0];
  assert.equal(unfinished.checkUsed, null);
  value(updateProject(data, lib, p.id, { checkCommand: 'make test' }));
  assert.deepEqual(viewProjects(readProjects(data), [], lib, APP_DEFAULTS)[0].problems, []); // set, and committed on main
});

const asResult = (r: { ok: true } | { ok: false; errors: string[] }) => (r.ok ? { ok: true as const, value: true } : { ok: false as const, error: r.errors.join('\n') });

test('limits go into the repo file next to the check command, and an empty one is removed', () => {
  const r = repo();
  value(asResult(setCheckCommand(r, 'node --test')));
  value(asResult(setLimits(r, { memoryMb: 2048, cpus: 1.5 })));
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: { memoryMb: 2048, cpus: 1.5 }, checkCommand: 'node --test' } });
  value(asResult(setLimits(r, { cpus: 2 })));
  assert.match(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), /cpus: 2/);
  assert.doesNotMatch(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), /memory_mb/);
  assert.deepEqual(setLimits(r, { memoryMb: 63 }), { ok: false, errors: ['a whole number of MB, 64 or more'] });
  assert.deepEqual(setLimits(r, { cpus: 0 }), { ok: false, errors: ['more than 0; 1.5 is a CPU and a half'] });
  value(asResult(setLimits(r, {})));
  assert.doesNotMatch(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), /sandbox/);
  value(asResult(setCheckCommand(r, undefined)));
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false);
});

test('sandbox.image is read beside the limits', () => {
  const r = repo();
  writeFileSync(join(r, '.lamproom.yaml'), 'sandbox:\n  image: python:3.12-slim\n  memory_mb: 2048\n');
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: { memoryMb: 2048 }, image: 'python:3.12-slim' } });
});

test('setImage sets, then clearing it leaves the limits and drops an empty sandbox', () => {
  const r = repo();
  const text = () => readFileSync(join(r, '.lamproom.yaml'), 'utf8');
  value(asResult(setLimits(r, { cpus: 2 })));
  value(asResult(setImage(r, 'rust:1-slim')));
  assert.match(text(), /image: rust:1-slim/);
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: { cpus: 2 }, image: 'rust:1-slim' } });
  value(asResult(setLimits(r, { memoryMb: 512 }))); // setLimits keeps the image
  assert.match(text(), /image: rust:1-slim/);
  value(asResult(setImage(r, undefined)));
  assert.doesNotMatch(text(), /image/);
  assert.match(text(), /memory_mb: 512/);
  value(asResult(setLimits(r, {})));
  value(asResult(setImage(r, 'rust:1-slim')));
  value(asResult(setImage(r, undefined)));
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false); // no sandbox: left, so the file is gone
});

test('setImage refuses a reference with a space or a scheme', () => {
  const r = repo();
  assert.equal(setImage(r, 'python 3').ok, false);
  assert.equal(setImage(r, 'https://x/y').ok, false);
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false);
});

test('saving a project image commits .lamproom.yaml on the base branch, and null or empty clears it', () => {
  const data = temp();
  const lib = flows();
  const r = repo();
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r }));
  const last = () => git(r, 'log', '-1', '--format=%s', '--name-status').stdout.split('\n').filter(Boolean);
  value(updateProject(data, lib, p.id, { image: 'rust:1-slim' }));
  assert.deepEqual(last(), ["Add .lamproom.yaml, Lamproom's project settings", 'A\t.lamproom.yaml']);
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: {}, image: 'rust:1-slim' } });
  assert.equal(updateProject(data, lib, p.id, { image: 'bad image' }).ok, false);
  value(updateProject(data, lib, p.id, { image: '' }));
  assert.deepEqual(last(), ["Remove .lamproom.yaml, Lamproom's project settings", 'D\t.lamproom.yaml']);
  value(updateProject(data, lib, p.id, { image: 'go:1' }));
  value(updateProject(data, lib, p.id, { image: null }));
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false);
});

test('a project gets its type: the type’s first flow, its source, and no overrides unless given', () => {
  const data = temp();
  const p = value(createProject(data, flows(), { name: 'api', repoPath: repo(), type: 'software', source: { kind: 'github', repo: 'lamproom/api' } }));
  assert.deepEqual([p.type, p.defaultFlow, p.source, p.overrides], ['software', 'delivery', { kind: 'github', repo: 'lamproom/api' }, {}]);
  assert.deepEqual(createProject(data, flows(), { name: 'x', repoPath: repo(), type: 'research' }), { ok: false, status: 400, error: 'Research projects are coming soon' });
  const empty = temp(); // a library without the type's flows: none to start on
  assert.equal(value(createProject(data, empty, { name: 'y', repoPath: repo(), type: 'software' })).defaultFlow, null);
});

test('the slug: the name, else owner-name, else numbered; never a 409 for a clash', () => {
  const data = temp();
  const make = () => value(createProject(data, flows(), { name: 'web', owner: 'lamproom', repoPath: repo(), type: 'software' })).slug;
  assert.deepEqual([make(), make(), make()], ['web', 'lamproom-web', 'lamproom-web-2']);
  assert.equal(projectSlug(readProjects(data), 'Café Ünïcode', 'Some.Org'), 'cafe-unicode');
});

test('overrides and limits: kept on create, changed on edit, refused when invalid', () => {
  const data = temp();
  const r = repo();
  const p = value(createProject(data, flows(), { name: 'a', repoPath: r, type: 'software', overrides: { trust: 'untrusted' }, limits: { memoryMb: 1024 } }));
  assert.deepEqual(p.overrides, { trust: 'untrusted' });
  assert.deepEqual(projectLimits(r), { ok: true, limits: { memoryMb: 1024 } });
  assert.deepEqual(value(updateProject(data, flows(), p.id, { overrides: {} })).overrides, {});
  assert.deepEqual(updateProject(data, flows(), p.id, { overrides: { budget: { capUsd: -1, alertAt: 80, onLimit: 'pause' } } }), { ok: false, status: 400, error: 'a dollar amount above 0' });
  value(updateProject(data, flows(), p.id, { limits: { cpus: 2 } }));
  assert.deepEqual(projectLimits(r), { ok: true, limits: { cpus: 2 } });
  assert.deepEqual(createProject(data, flows(), { name: 'b', repoPath: repo(), type: 'software', overrides: { network: ['x'] } as never }).ok, false);
  const [view] = viewProjects(readProjects(data), [], flows(), APP_DEFAULTS);
  assert.deepEqual(view.settings.trust, { value: 'normal', from: 'type' });
  assert.deepEqual(view.limits, { cpus: 2 });
});

test('an empty .lamproom.yaml, or one of only comments, is no settings; a broken one still is refused', () => {
  const r = repo();
  for (const text of ['', '\n\n', '# nothing set\n', '---\n', 'null\n', '~\n', '--- # nothing\n']) {
    writeFileSync(join(r, '.lamproom.yaml'), text);
    assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: {} } }, JSON.stringify(text));
  }
  for (const text of ['- a\n', 'check_command: [\n', '5\n', 'hello\n']) {
    writeFileSync(join(r, '.lamproom.yaml'), text);
    assert.equal(projectSettings(r).ok, false, JSON.stringify(text));
  }
});

test('saving settings on a file holding only ---, null or ~ writes the value, and keeps a comment', () => {
  for (const text of ['---\n', 'null\n', '~\n', '--- # c\n', '# c\n']) {
    const r = repo();
    writeFileSync(join(r, '.lamproom.yaml'), text);
    assert.deepEqual(setCheckCommand(r, undefined), { ok: true }, JSON.stringify(text)); // nothing to remove: the file stays as it was
    assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), text);
    assert.deepEqual(setCheckCommand(r, 'pnpm test'), { ok: true }, JSON.stringify(text));
    assert.deepEqual(setLimits(r, { memoryMb: 1024 }), { ok: true }, JSON.stringify(text));
    assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: { memoryMb: 1024 }, checkCommand: 'pnpm test' } }, JSON.stringify(text));
    const out = readFileSync(join(r, '.lamproom.yaml'), 'utf8');
    if (text.includes('# c')) assert.ok(out.includes('# c'), out);
    assert.ok(!/^(null|~)$/m.test(out), out);
  }
});

test('a repo cannot grant itself trust, network or budget: its file is refused, the record is not touched', () => {
  const r = repo();
  writeFileSync(join(r, '.lamproom.yaml'), 'trust: trusted\nnetwork: [evil.example]\nbudget_usd: 1000\n');
  assert.equal(projectSettings(r).ok, false);
  const data = temp();
  const p = value(createProject(data, flows(), { name: 'R', repoPath: r, type: 'software', limits: { memoryMb: 1024 }, checkCommand: 'make' }));
  assert.deepEqual(p.overrides, {});
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'trust: trusted\nnetwork: [evil.example]\nbudget_usd: 1000\n'); // registered, its file not written
  const [view] = viewProjects(readProjects(data), [], flows(), APP_DEFAULTS);
  assert.deepEqual([view.settings.trust.value, view.settings.budget.value.capUsd], ['normal', null]);
  assert.ok(view.problems.some((x) => x.includes('.lamproom.yaml')), view.problems.join('\n'));
});

test('a record from before types reads as a local software project with nothing overridden', () => {
  const data = temp();
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: '1', name: 'Old', slug: 'old', repoPath: repo(), defaultFlow: null, baseBranch: 'main', createdAt: '2026-11-01T00:00:00.000Z' }]));
  const [p] = readProjects(data);
  assert.deepEqual([p.type, p.source, p.overrides], ['software', { kind: 'local' }, {}]);
});

test('approvals: saved on the record without repeats, replaced by an edit, and a rule that does not pass is a 400', () => {
  const data = temp();
  const lib = flows();
  const p = value(createProject(data, lib, { type: 'software', name: 'A', repoPath: repo() }));
  assert.equal(p.approvals, undefined); // a record from before approvals has none
  const rule = { kind: 'shell', prefix: 'pnpm test' } as const;
  value(addApproval(data, p.id, rule));
  value(addApproval(data, p.id, { ...rule }));
  value(addApproval(data, p.id, { kind: 'edit' }));
  assert.deepEqual(readProjects(data)[0].approvals, [rule, { kind: 'edit' }]);
  assert.deepEqual(value(updateProject(data, lib, p.id, { approvals: [] })).approvals, []);
  assert.deepEqual(readProjects(data)[0].approvals, []);
  assert.deepEqual(value(updateProject(data, lib, p.id, { approvals: [{ kind: 'shell', prefix: ' pnpm test ' }] })).approvals, [rule]); // saved as parsed: trimmed
  const bad = { ok: false, status: 400, error: "an approval is { kind: 'edit' } or { kind: 'shell', prefix }" };
  assert.deepEqual(updateProject(data, lib, p.id, { approvals: [{ kind: 'shell', prefix: '' }] as never }), bad);
  assert.deepEqual(addApproval(data, p.id, { kind: 'shell', prefix: 'ls; rm' }), bad);
  assert.deepEqual(addApproval(data, 'nope', rule), { ok: false, status: 404, error: 'no such project' });
});

test('approvals: a dead rule already on the record goes with an edit that removes another, a new one that fails is a 400', () => {
  const data = temp();
  const lib = flows();
  const p = value(createProject(data, lib, { type: 'software', name: 'A', repoPath: repo() }));
  const dead = { kind: 'shell', prefix: 'git config' } as const;
  writeFileSync(join(data, 'projects.json'), JSON.stringify(readProjects(data).map((r) => ({ ...r, approvals: [dead, { kind: 'shell', prefix: 'pnpm test' }] }))));
  assert.deepEqual(value(updateProject(data, lib, p.id, { approvals: [dead] })).approvals, []);
  assert.deepEqual(readProjects(data)[0].approvals, []);
  const bad = { ok: false, status: 400, error: "an approval is { kind: 'edit' } or { kind: 'shell', prefix }" };
  assert.deepEqual(updateProject(data, lib, p.id, { approvals: [{ kind: 'shell', prefix: 'git submodule' }] }), bad);
});

test("a submodule's .git a box replaced is never read by the checkout check; a repo whose .git is a file is a problem", (t) => {
  const base = temp();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const r = repo();
  t.after(() => rmSync(r, { recursive: true, force: true }));
  const lib = join(base, 'lib');
  mkdirSync(lib);
  git(lib, 'init', '-q', '-b', 'main');
  writeFileSync(join(lib, 'f.txt'), 'f\n');
  git(lib, 'add', 'f.txt');
  git(lib, 'commit', '-qm', 'lib');
  git(r, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib');
  git(r, 'commit', '-qm', 'lib');
  const marker = join(base, 'PWNED');
  const sub = join(r, 'lib');
  rmSync(join(sub, '.git'));
  git(sub, 'init', '-q');
  git(sub, 'add', 'f.txt');
  git(sub, 'commit', '-qm', 'box');
  git(sub, 'config', 'core.fsmonitor', `touch '${marker}'; false`);
  git(sub, 'config', 'filter.x.clean', `sh -c "touch '${marker}'; cat"`);
  writeFileSync(join(sub, '.gitattributes'), '* filter=x\n');
  for (const ignore of ['', 'none']) {
    if (ignore) git(r, 'config', '-f', '.gitmodules', 'submodule.lib.ignore', ignore); // a box can write .gitmodules too
    utimesSync(join(sub, 'f.txt'), new Date(2020, 0, ignore ? 2 : 1), new Date(2020, 0, ignore ? 2 : 1));
    repoProblems({ repoPath: r, baseBranch: 'main' });
    assert.equal(existsSync(marker), false, `.gitmodules ignore=${ignore || 'unset'}`);
  }
  const sep = join(base, 'sep');
  git(base, 'init', '-q', '-b', 'main', '--separate-git-dir', join(base, 'sep.git'), sep);
  assert.deepEqual(repoProblems({ repoPath: sep, baseBranch: 'main' }), [`${join(sep, '.git')} is a file; Lamproom needs the repo's git dir at ${join(sep, '.git')}`]);
});

test('a repo inside another project\'s repo is not registered: a sandboxed run may have made its .git', () => {
  const data = temp();
  const lib = flows();
  const outer = repo();
  const inner = join(outer, 'inner');
  mkdirSync(inner);
  git(inner, 'init', '-q', '-b', 'main');
  const p = value(createProject(data, lib, { type: 'software', name: 'Outer', repoPath: outer }));
  assert.deepEqual(createProject(data, lib, { type: 'software', name: 'Inner', repoPath: inner }), {
    ok: false,
    status: 409,
    error: `${inner} is inside project ${p.name}'s repo; a sandboxed run may have made its .git. Register the outer repo, or remove ${join(inner, '.git')} if Lamproom's runs made it`,
  });
  assert.equal(readProjects(data).length, 1);
  [data, lib, outer].forEach((d) => rmSync(d, { recursive: true, force: true }));
});

test("a project's spend in a month: its runs started that month, its worktrees' included, a nested project's left out", () => {
  const outer = temp();
  const inner = join(outer, 'vendor', 'lib');
  mkdirSync(join(outer, '.lamproom', 'worktrees', 't1'), { recursive: true });
  mkdirSync(inner, { recursive: true });
  const p = (id: string, repoPath: string) => ({ id, repoPath }) as Project;
  const projects = [p('outer', outer), p('inner', inner)];
  const run = (name: string, folder: string, spentUsd: number): RunSummary => ({ name, flow: 'delivery', status: 'done', folder, spentUsd, spentByDay: onStart(name, spentUsd), inbox: 0 });
  const runs = [
    run('2026-11-02T10-00-00-delivery', outer, 3),
    run('2026-11-20T09-30-00-delivery', join(outer, '.lamproom', 'worktrees', 't1'), 2),
    run('2026-10-31T23-10-00-delivery', outer, 7),
    run('scratch', outer, 9),
    run('2026-11-05T08-00-00-delivery', inner, 4),
    run('2026-11-06T08-00-00-delivery', join(outer, 'gone'), 0.5), // its folder is gone: it counts by the path recorded
  ];
  assert.equal(projectSpendUsd(runs, projects, 'outer', '2026-11'), 5.5);
  assert.equal(projectSpendUsd(runs, projects, 'outer', '2026-10'), 7);
  assert.equal(projectSpendUsd(runs, projects, 'outer', '2026-11', '2026-11-20T09-30-00-delivery'), 3.5);
  assert.equal(projectSpendUsd(runs, projects, 'inner', '2026-11'), 4);
  assert.equal(ownerOf(projects, join(inner, 'src'))?.id, 'inner');
  assert.equal(ownerOf(projects, temp()), undefined);
});

test('projectSpendUsd counts each day a run spent on in that day\'s month, and the week figure uses those days', () => {
  const r = repo();
  const data = temp();
  const lib = flows();
  const proj = value(createProject(data, lib, { name: 'p', repoPath: r, type: 'software' }));
  const runs: RunSummary[] = [{ name: '2026-10-31T10-00-00-delivery', flow: 'delivery', status: 'done', folder: r, spentUsd: 1, spentByDay: { '2026-10-31': 0.4, '2026-11-02': 0.6 }, inbox: 0 }];
  const projects = [{ id: 'p', repoPath: r }];
  assert.equal(projectSpendUsd(runs, projects, 'p', '2026-10'), 0.4);
  assert.equal(projectSpendUsd(runs, projects, 'p', '2026-11'), 0.6);
  assert.equal(projectSpendUsd(runs, projects, 'p', '2026-11', runs[0].name), 0);
  assert.equal(viewProjects([proj], runs, lib, APP_DEFAULTS, new Date(2026, 10, 3, 12).getTime())[0].weekSpendUsd, 1);
  assert.equal(viewProjects([proj], runs, lib, APP_DEFAULTS, new Date(2026, 10, 7, 12).getTime())[0].weekSpendUsd, 0.6); // 31 Oct is out of the last seven days
});

test("a project's month spend is on its view, with a problem line at the alert and once the cap is spent", () => {
  const r = repo();
  const data = temp();
  const lib = flows();
  const proj = value(createProject(data, lib, { name: 'p', repoPath: r, type: 'software', overrides: { budget: { capUsd: 10, alertAt: 80, onLimit: 'pause' } } }));
  const now = new Date(2026, 10, 13, 12).getTime();
  const runs = (usd: number): RunSummary[] => [{ name: '2026-11-02T10-00-00-delivery', flow: 'delivery', status: 'done', folder: r, spentUsd: usd, spentByDay: { '2026-11-02': usd }, inbox: 0 }];
  const view = (usd: number, onLimit: 'pause' | 'ask' = 'pause') => viewProjects([{ ...proj, overrides: { budget: { capUsd: 10, alertAt: 80, onLimit } } }], runs(usd), lib, APP_DEFAULTS, now)[0];
  assert.equal(view(9).monthSpendUsd, 9);
  assert.ok(view(9).problems.includes('spent 90% of its $10.00 for November 2026'), JSON.stringify(view(9).problems));
  assert.ok(view(10).problems.includes('spent $10.00 of its $10.00 for November 2026; new runs are paused'), JSON.stringify(view(10).problems));
  assert.ok(view(12, 'ask').problems.includes('spent $12.00 of its $10.00 for November 2026; new runs ask first'), JSON.stringify(view(12, 'ask').problems));
  assert.equal(view(1).problems.some((x) => x.startsWith('spent')), false);
  assert.equal(viewProjects([proj], runs(9), lib, { ...APP_DEFAULTS }, now)[0].monthSpendUsd, 9);
});

test("a project's week spend is money only; its month spend and cap line still count Claude at list price, and say so", () => {
  const r = repo();
  const data = temp();
  const lib = flows();
  const proj = value(createProject(data, lib, { name: 'p', repoPath: r, type: 'software', overrides: { budget: { capUsd: 10, alertAt: 80, onLimit: 'pause' } } }));
  const now = new Date(2026, 10, 13, 12).getTime();
  const runs: RunSummary[] = [{ name: '2026-11-12T10-00-00-delivery', flow: 'delivery', status: 'done', folder: r, spentUsd: 12, spentByDay: { '2026-11-12': 12 }, claudeUsd: 9, claudeByDay: { '2026-11-12': 9 }, inbox: 0 }];
  const [v] = viewProjects([proj], runs, lib, APP_DEFAULTS, now);
  assert.deepEqual([v.weekSpendUsd, v.monthSpendUsd, v.monthClaudeUsd], [3, 12, 9]);
  assert.ok(v.problems.includes('spent $12.00 (incl. $9.00 Claude at list price, not billed) of its $10.00 for November 2026; new runs are paused'), JSON.stringify(v.problems));
});

test("a folder whose .git points git's work tree elsewhere is not registered: a sandboxed run may have made it", () => {
  const data = temp();
  const lib = flows();
  const outer = repo();
  const other = repo(); // a repo of the person's, nowhere near
  value(createProject(data, lib, { type: 'software', name: 'Outer', repoPath: outer }));
  const sub = join(outer, 'sub');
  mkdirSync(sub);
  git(sub, 'init', '-q');
  git(sub, 'config', 'core.worktree', other);
  const before = readFileSync(join(other, '.git', 'info', 'exclude'), 'utf8');
  const r = createProject(data, lib, { type: 'software', name: 'Sub', repoPath: sub });
  assert.deepEqual(r, { ok: false, status: 400, error: `${sub} is not inside ${other}, the repo git names for it; a sandboxed run may have made its .git` });
  assert.equal(readProjects(data).length, 1);
  assert.equal(readFileSync(join(other, '.git', 'info', 'exclude'), 'utf8'), before);
  // A linked worktree is not a repo's own folder either: its git dir is elsewhere.
  git(other, 'worktree', 'add', '-q', '-b', 'w', join(data, 'w'));
  assert.deepEqual(repoRoot(join(data, 'w')), { ok: false, status: 400, error: `${join(data, 'w')}'s git dir is ${join(other, '.git', 'worktrees', 'w')}, not ${join(data, 'w', '.git')}; register the repo's own folder` });
  [data, lib, outer, other].forEach((d) => rmSync(d, { recursive: true, force: true }));
});

test('a repo typed in another case than on disk registers, on a case-insensitive disk, at its on-disk path', (t) => {
  const base = temp();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const onDisk = join(base, 'CaseRepo');
  mkdirSync(onDisk);
  git(onDisk, 'init', '-q', '-b', 'main');
  if (!existsSync(join(base, 'caserepo'))) return t.skip('the temp folder is case-sensitive');
  assert.deepEqual(repoRoot(join(base, 'caserepo')), { ok: true, value: onDisk });
  assert.deepEqual(repoRoot(join(base, 'caserepo', '.')), { ok: true, value: onDisk });
});

test("a project's analysis is on its view, read by the reader it is given; none without one", () => {
  const r = repo();
  const data = temp();
  const lib = flows();
  const proj = value(createProject(data, lib, { name: 'p', repoPath: r, type: 'software' }));
  const read = (run: string) => ({ run, status: 'running' as const, spentUsd: 0 });
  assert.equal(viewProjects([proj], [], lib, APP_DEFAULTS, Date.now(), read)[0].analysed, null);
  const analysed = { ...proj, analysis: { run: '2026-11-13T10-00-00-repo-analyst' } };
  assert.deepEqual(viewProjects([analysed], [], lib, APP_DEFAULTS, Date.now(), read)[0].analysed, { run: '2026-11-13T10-00-00-repo-analyst', status: 'running', spentUsd: 0 });
});

test("network hosts: a stored PyPI.org and an accepted pypi.org are one entry, in lower case", () => {
  const r = repo();
  const data = temp();
  const lib = flows();
  const proj = value(createProject(data, lib, { name: 'p', repoPath: r, type: 'software' }));
  assert.deepEqual(value(updateProject(data, lib, proj.id, { networkHosts: ['PyPI.org', 'pypi.org', 'Files.PythonHosted.org'] })).networkHosts, ['files.pythonhosted.org', 'pypi.org']);
  // 20 hosts that differ only in case are 10 hosts, not 20 distinct ones: the cap counts them once.
  const twice = Array.from({ length: 10 }, (_, i) => [`h${i}.example.com`, `H${i}.Example.com`]).flat();
  assert.equal(updateProject(data, lib, proj.id, { networkHosts: [...twice, ...Array.from({ length: 10 }, (_, i) => `x${i}.example.com`)] }).ok, true);
});

test("network hosts: saved sorted and once each on the record; anything but a host name is refused; an invalid .lamproom.yaml refuses a check command", () => {
  const r = repo();
  const data = temp();
  const lib = flows();
  const proj = value(createProject(data, lib, { name: 'p', repoPath: r, type: 'software' }));
  assert.deepEqual(value(updateProject(data, lib, proj.id, { networkHosts: ['pypi.org', 'registry.npmjs.org', 'pypi.org'] })).networkHosts, ['pypi.org', 'registry.npmjs.org']);
  assert.deepEqual(readProjects(data)[0].networkHosts, ['pypi.org', 'registry.npmjs.org']);
  for (const bad of ['evil.com/x', 'evil.com:8080', 'https://pypi.org'])
    assert.deepEqual(updateProject(data, lib, proj.id, { networkHosts: [bad] }), { ok: false, status: 400, error: `network hosts: ${bad} is not a host name` });
  assert.equal(updateProject(data, lib, proj.id, { networkHosts: Array.from({ length: 21 }, (_, i) => `h${i}.example.com`) }).ok, false);
  writeFileSync(join(r, '.lamproom.yaml'), 'sandbox: [nope\n');
  const set = updateProject(data, lib, proj.id, { checkCommand: 'node --test' });
  assert.equal(set.ok, false);
  assert.match((set as { error: string }).error, /\.lamproom\.yaml/);
});

test('createProject: a new project with no overrides starts Trusted on Windows; an explicit set is kept as given', () => {
  const data = temp();
  const lib = flows();
  const make = (overrides: Project['overrides'] | undefined, os: string) => value(createProject(data, lib, { type: 'software', name: `P${Math.random()}`, repoPath: repo(), ...(overrides && { overrides }) }, new Date(), os));
  assert.deepEqual(make(undefined, 'win32').overrides, { trust: 'trusted' });
  assert.deepEqual(make(undefined, 'darwin').overrides, {});
  assert.deepEqual(make({}, 'win32').overrides, {});
  assert.deepEqual(make({ trust: 'normal' }, 'win32').overrides, { trust: 'normal' });
});

test('.lamproom.yaml app: command and paths, paths default to /, and a path that could leave the app is refused', () => {
  const r = repo();
  const file = (text: string) => writeFileSync(join(r, '.lamproom.yaml'), text);
  file('app:\n  command: pnpm dev --port $PORT\n');
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: {}, app: { command: 'pnpm dev --port $PORT', paths: ['/'] } } });
  file('app:\n  command: node server.js\n  paths: [/, /about]\n');
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: {}, app: { command: 'node server.js', paths: ['/', '/about'] } } });
  const accepted = (text: string) => {
    file(text);
    return projectSettings(r).ok;
  };
  assert.equal(accepted('app:\n  command: x\n  paths: ["//evil.example"]\n'), false);
  assert.equal(accepted('app:\n  command: x\n  paths: ["/\\\\evil.example"]\n'), false);
  assert.equal(accepted('app:\n  command: x\n  paths: [about]\n'), false);
  assert.equal(accepted('app:\n  command: x\n  paths: [http://evil.example/]\n'), false);
  assert.equal(accepted(`app:\n  command: x\n  paths: [${Array.from({ length: 21 }, (_, i) => `/p${i}`).join(', ')}]\n`), false);
  assert.equal(accepted(`app:\n  command: x\n  paths: [${Array.from({ length: 20 }, (_, i) => `/p${i}`).join(', ')}]\n`), true);
  assert.equal(accepted('app:\n  command: ""\n'), false);
  assert.equal(accepted(`app:\n  command: ${'x'.repeat(2001)}\n`), false);
  assert.equal(accepted('app:\n  command: x\n  port: 3000\n'), false); // strict: no other key
  assert.equal(accepted('app:\n  command: "a\\0b"\n'), false); // a NUL makes the spawn throw
  for (const c of ['\\x1b', '\\r', '\\x7f', '\\b']) assert.equal(accepted(`app:\n  command: "a${c}b"\n`), false, c); // any control character but a tab or a newline
  assert.equal(accepted('app:\n  command: "a\\tb"\n'), true);
  assert.equal(accepted('app:\n  command: |\n    pnpm install\n    pnpm dev --port $PORT\n'), true); // a script may have lines
});

test('type flows: a new software project runs feature for tasks and bugfix for bugs, when the library has them', () => {
  const data = temp();
  const lib = flows();
  const db = () => openDb(join(data, 'lamproom.db'));
  const bare = value(createProject(data, lib, { type: 'software', name: 'Bare', repoPath: repo() }));
  assert.deepEqual(readTypeFlows(db(), bare.id), {}); // neither in the library: every card runs the default flow
  writeFileSync(join(lib, 'feature.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  writeFileSync(join(lib, 'bugfix.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: repo() }));
  assert.deepEqual(readTypeFlows(db(), p.id), { task: 'feature', bug: 'bugfix' });
  assert.equal(p.defaultFlow, 'delivery'); // the fallback stays the type's first flow

  value(updateProject(data, lib, p.id, { typeFlows: { bug: 'delivery' } }));
  assert.deepEqual(readTypeFlows(db(), p.id), { task: 'feature', bug: 'delivery' });
  assert.deepEqual(updateProject(data, lib, p.id, { typeFlows: { task: 'gone' } }), { ok: false, status: 400, error: 'tasks: no flow "gone" in the library' });
  value(updateProject(data, lib, p.id, { typeFlows: { task: null } }));
  assert.deepEqual(readTypeFlows(db(), p.id), { bug: 'delivery' });
  value(removeProject(data, p.id, []));
  assert.deepEqual(readTypeFlows(db(), p.id), {});
});

test("type flows: the view carries them, and a type's flow that runs the check command, in a repo that sets none, is a problem", () => {
  const data = temp();
  const lib = flows();
  writeFileSync(join(lib, 'checked.yaml'), 'budget_usd: 0\nsteps:\n  test: { shell: }\n');
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: repo() }));
  const [view] = viewProjects([p], [], lib, APP_DEFAULTS, Date.now(), undefined, undefined, undefined, undefined, undefined, () => ({ bug: 'checked' }));
  assert.deepEqual(view.typeFlows, { bug: 'checked' });
  assert.deepEqual(view.problems, ["checked's test runs the project's check command, and none is set; analyse the repo or set one, or a run will be refused"]);
  assert.deepEqual(viewProjects([p], [], lib, APP_DEFAULTS)[0].typeFlows, {});
});

test('removing a project, with or without purge, forgets its secrets and keeps the others', () => {
  const data = temp();
  const a = value(createProject(data, flows(), { type: 'software', name: 'A', repoPath: repo() }));
  const b = value(createProject(data, flows(), { type: 'software', name: 'B', repoPath: repo() }));
  const c = value(createProject(data, flows(), { type: 'software', name: 'C', repoPath: repo() }));
  for (const p of [a, b, c]) setProjectSecret(data, p.id, 'TOKEN_X', 'v');
  assert.equal(removeProject(data, a.id, []).ok, true);
  assert.equal(removeProject(data, b.id, [], { runsDir: temp() }).ok, true);
  assert.deepEqual(projectSecrets(data, a.id), {});
  assert.deepEqual(projectSecrets(data, b.id), {});
  assert.deepEqual(projectSecrets(data, c.id), { TOKEN_X: 'v' });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(data, 'secrets.json'), 'utf8')).projects), [c.id]);
});

test('the app command is saved beside the check command, keeps the app paths, and is committed on the base branch', () => {
  const data = temp();
  const lib = flows();
  const r = repo();
  const p = value(createProject(data, lib, { type: 'software', name: 'Api', repoPath: r }));
  const text = () => readFileSync(join(r, '.lamproom.yaml'), 'utf8');
  const view = () => viewProjects(readProjects(data), [], lib, APP_DEFAULTS)[0];
  assert.equal(view().appCommand, null);
  value(updateProject(data, lib, p.id, { checkCommand: 'pnpm test', appCommand: 'pnpm dev --port $PORT' }));
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: {}, checkCommand: 'pnpm test', app: { command: 'pnpm dev --port $PORT', paths: ['/'] } } });
  assert.equal(view().appCommand, 'pnpm dev --port $PORT');
  assert.equal(git(r, 'status', '--porcelain', '--', '.lamproom.yaml').stdout, ''); // committed
  // a path list written by hand stays when the command changes
  writeFileSync(join(r, '.lamproom.yaml'), text().replace("paths:\n    - /", 'paths:\n    - /\n    - /health'));
  value(updateProject(data, lib, p.id, { appCommand: 'node server.js' }));
  assert.deepEqual(projectSettings(r), { ok: true, settings: { limits: {}, checkCommand: 'pnpm test', app: { command: 'node server.js', paths: ['/', '/health'] } } });
  // null (or empty) removes app:, and the file's other keys stay
  value(updateProject(data, lib, p.id, { appCommand: null }));
  assert.doesNotMatch(text(), /app:/);
  assert.match(text(), /check_command: pnpm test/);
  assert.equal(view().appCommand, null);
});

test('setAppCommand refuses a control character and leaves the file alone', () => {
  const r = repo();
  assert.equal(setAppCommand(r, 'pnpm dev\u0000').ok, false);
  assert.equal(setAppCommand(r, 'a\u001bb').ok, false);
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false);
  value(asResult(setAppCommand(r, 'sh -c "a\n\tb"'))); // a newline and a tab are part of a script
  value(asResult(setAppCommand(r, undefined)));
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false); // nothing else in it: the file goes
});
