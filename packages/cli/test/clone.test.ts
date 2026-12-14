import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloneJob, cloneTarget, recentParents, startClone, type CloneJob, type CloneInput } from '../src/clone.ts';
import type { Project } from '../src/projects.ts';
import { createProject, readProjects } from '../src/projects.ts';
import { readAppSettings } from '../src/app-settings.ts';
import { endChildren } from '@lamproom/adapters';
import { fakeGh } from './fake-gh.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-clone-')));
const git = (cwd: string, ...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }) => (r.ok ? r.value : assert.fail(r.error));
/** A bare repo on `main` with one commit, as GitHub would serve it. */
const remote = (files: Record<string, string> = {}) => {
  const work = temp();
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'README.md'), '# api\n');
  for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text, { mode: text.startsWith('#!') ? 0o755 : 0o644 });
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'init');
  const bare = join(temp(), 'api.git');
  git(work, 'clone', '-q', '--bare', work, bare);
  return bare;
};
/** gh repo clone <repo> <folder> -- --progress: git's progress first, then a real clone of `bare`. */
const ghCloning = (repo: string, bare: string) =>
  fakeGh({
    [`repo clone ${repo} *`]:
      `printf 'remote: Counting objects:  50%% (1/2)\\rremote: Counting objects: 100%% (2/2), done.\\nReceiving objects:  50%% (1/2)\\rremote: Total 2 (delta 0)\\nReceiving objects: 100%% (2/2), done.\\n' >&2; git clone -q '${bare}' "$4"`,
  });
const flows = () => {
  const dir = temp();
  writeFileSync(join(dir, 'delivery.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  return dir;
};
/** Resolves once `done()` holds; fails saying `what` after `ms`. */
const until = async (done: () => boolean, ms = 30_000, what = 'timed out') => {
  for (const end = Date.now() + ms; !done(); ) {
    if (Date.now() > end) assert.fail(what);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const input = (parent: string, over: Partial<CloneInput> = {}): CloneInput => ({ repo: 'lamproom/api', type: 'software', parent, makeDefault: false, overrides: {}, limits: {}, tasks: { kind: 'later' }, ...over });
const finished = async (job: CloneJob) => {
  await until(() => ['done', 'failed'].includes(cloneJob(job.id)!.phase));
  return cloneJob(job.id)!;
};

test('the target: the repo name in the parent, -2 when that holds something, an empty folder is used', () => {
  const parent = temp();
  assert.equal(cloneTarget(parent, 'web'), join(parent, 'web'));
  mkdirSync(join(parent, 'web'));
  assert.equal(cloneTarget(parent, 'web'), join(parent, 'web'));
  writeFileSync(join(parent, 'web', 'x'), '');
  assert.equal(cloneTarget(parent, 'web'), join(parent, 'web-2'));
  assert.equal(cloneTarget(parent, 'web', new Set([join(parent, 'web-2')])), join(parent, 'web-3')); // a clone in flight has it
});

test('folders used before: the parents of cloned repos, newest first, once each, without the default', () => {
  const p = (repoPath: string, createdAt: string, kind: 'github' | 'local' = 'github') => ({ repoPath, createdAt, source: kind === 'github' ? { kind, repo: 'o/n' } : { kind } }) as Project;
  const projects = [p('/a/code/x', '2026-11-01'), p('/b/work/y', '2026-11-03'), p('/a/code/z', '2026-11-02'), p('/h/Lamproom/projects/q', '2026-11-04'), p('/data/scratch', '2026-11-05', 'local')];
  assert.deepEqual(recentParents(projects, '/h/Lamproom/projects'), ['/b/work', '/a/code']);
});

test('a clone registers the project when git is done, with its overrides, and can save the parent as the default', async () => {
  const data = temp();
  const parent = temp();
  const job = value(startClone(data, flows(), input(parent, { makeDefault: true, overrides: { draft: true }, limits: { memoryMb: 2048 } }), ghCloning('lamproom/api', remote())));
  assert.equal(job.folder, join(parent, 'api'));
  const done = await finished(job);
  assert.equal(done.phase, 'done', done.error);
  assert.deepEqual([done.project!.source, done.project!.overrides, done.project!.baseBranch, done.project!.slug], [{ kind: 'github', repo: 'lamproom/api' }, { draft: true }, 'main', 'api']);
  assert.equal(done.pct, 100);
  assert.equal(readAppSettings(data).projectsFolder, parent);
  assert.equal(done.projectFile, 'new');
  assert.equal(readProjects(data).length, 1);
  assert.ok(done.lines.includes('Receiving objects: 100% (2/2), done.'), done.lines.join('\n')); // progress replaces itself
  assert.ok(!done.lines.some((l) => l.includes(' 50%')), done.lines.join('\n')); // even with git's remote: lines between
  assert.ok(done.lines.includes('remote: Total 2 (delta 0)') && done.lines.includes('remote: Counting objects: 100% (2/2), done.'), done.lines.join('\n'));
  assert.ok(done.lines.includes('-- project api registered at /p/api: Software, Normal: container'), done.lines.join('\n'));
  assert.ok(done.lines.includes('-- wrote .lamproom.yaml: sandbox limits 2048 MB'), done.lines.join('\n'));
  assert.ok(done.lines.includes('-- task source: defined later; tasks by hand until then'), done.lines.join('\n'));
});

test('the clone runs no program the repo ships, with `.` first on PATH: git starts a filter from the new work tree', { skip: process.platform === 'win32' && 'PATH is left as it is on Windows' }, async (t) => {
  const base = temp();
  const ran = join(base, 'ran');
  // The person's own config names the filter's program, as `git lfs install` does for git-lfs; the repo ships one by that name.
  const config = join(base, 'gitconfig');
  writeFileSync(config, '[filter "planted"]\n\tsmudge = lr-filter\n');
  const bare = remote({ 'lr-filter': `#!/bin/sh\ntouch '${ran}'\ncat\n`, '.gitattributes': 'zz.txt filter=planted\n', 'zz.txt': 'z\n' });
  const saved = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
  Object.assign(process.env, { PATH: `.:${saved.PATH}`, GIT_CONFIG_GLOBAL: config });
  const done = await finished(value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/planted' }), ghCloning('lamproom/planted', bare))));
  assert.equal(done.phase, 'done', done.error);
  assert.equal(existsSync(ran), false, 'the filter the repo ships ran');
});

test('refused before cloning: a repo already a project, one being cloned, a bad repo name, a relative folder, bad overrides', async () => {
  const data = temp();
  const parent = temp();
  const gh = ghCloning('lamproom/api', remote());
  const first = value(startClone(data, flows(), input(parent), gh));
  assert.deepEqual(startClone(data, flows(), input(temp()), gh), { ok: false, status: 409, error: 'lamproom/api is being cloned' });
  await finished(first);
  assert.deepEqual(startClone(data, flows(), input(temp()), gh), { ok: false, status: 409, error: 'lamproom/api is already the project api' });
  assert.deepEqual(startClone(data, flows(), input(parent, { repo: 'a/--upload-pack=x' }), gh), { ok: false, status: 400, error: 'not a GitHub repository: a/--upload-pack=x' });
  assert.deepEqual(startClone(data, flows(), input(parent, { repo: 'lamproom/..' }), gh), { ok: false, status: 400, error: 'not a GitHub repository: lamproom/..' });
  assert.deepEqual(startClone(data, flows(), input(parent, { repo: 'lamproom/.' }), gh), { ok: false, status: 400, error: 'not a GitHub repository: lamproom/.' });
  assert.deepEqual(startClone(data, flows(), input('code', { repo: 'lamproom/web' }), gh), { ok: false, status: 400, error: 'a folder path: absolute, or starting with ~/' });
  assert.deepEqual(startClone(data, flows(), input(parent, { repo: 'lamproom/web', overrides: { budget: { capUsd: 0, alertAt: 80, onLimit: 'pause' } } }), gh), { ok: false, status: 400, error: 'a dollar amount above 0' });
  assert.deepEqual(startClone(data, flows(), input(parent, { repo: 'lamproom/web', limits: { memoryMb: 10 } }), gh), { ok: false, status: 400, error: 'a whole number of MB, 64 or more' });
  assert.deepEqual(startClone(data, flows(), input(parent, { repo: 'lamproom/web', type: 'data' }), gh), { ok: false, status: 400, error: 'Data projects are coming soon' });
});

test('refused before cloning: a folder inside a registered repo, one that does not exist yet too', () => {
  const data = temp();
  const r = temp();
  git(r, 'init', '-q', '-b', 'main');
  git(r, 'commit', '-q', '--allow-empty', '-m', 'init');
  value(createProject(data, flows(), { type: 'software', name: 'web', repoPath: r }));
  for (const parent of [join(r, 'vendor'), join(r, 'a', 'b'), r]) {
    const refused = startClone(data, flows(), input(parent, { repo: 'lamproom/web' }), 'gh-never-run');
    assert.ok(!refused.ok && refused.status === 409 && /inside project .*'s repo/.test(refused.error), JSON.stringify(refused));
  }
  assert.deepEqual(readProjects(data).length, 1);
});

test('a failed clone says why and registers nothing', async () => {
  const data = temp();
  const gh = fakeGh({ 'repo clone lamproom/gone *': "echo 'GraphQL: Could not resolve to a Repository with the name lamproom/gone.' >&2; exit 1" });
  const done = await finished(value(startClone(data, flows(), input(temp(), { repo: 'lamproom/gone' }), gh)));
  assert.deepEqual([done.phase, done.error], ['failed', 'GraphQL: Could not resolve to a Repository with the name lamproom/gone.']);
  assert.deepEqual(readProjects(data), []);
});

test('a repo whose .lamproom.yaml does not pass is still registered; the limits are not written, and the log says so', async () => {
  const work = temp();
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, '.lamproom.yaml'), 'trust: trusted\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'init');
  const bare = join(temp(), 'x.git');
  git(work, 'clone', '-q', '--bare', work, bare);
  const data = temp();
  const done = await finished(value(startClone(data, flows(), input(temp(), { repo: 'evil/x', limits: { memoryMb: 1024 } }), ghCloning('evil/x', bare))));
  assert.equal(done.phase, 'done', done.error);
  assert.ok(done.lines.includes('-- .lamproom.yaml in the repo does not pass, so the limits were not written; the project page says why'), done.lines.join('\n'));
  assert.equal(readProjects(data).length, 1);
  assert.equal(done.projectFile, undefined);
});

test('a clone into a repo with a .lamproom.yaml says it was changed, not made', async () => {
  const gh = ghCloning('lamproom/api', remote({ '.lamproom.yaml': 'check_command: node --test\n' }));
  const done = await finished(value(startClone(temp(), flows(), input(temp(), { limits: { memoryMb: 1024 } }), gh)));
  assert.equal(done.phase, 'done', done.error);
  assert.equal(done.projectFile, 'changed');
});

test('a clone that goes quiet is stopped and fails, so the repo can be tried again', async () => {
  const data = temp();
  const gh = fakeGh({ 'repo clone lamproom/stuck *': "echo 'Cloning into stuck...' >&2; sleep 25" });
  const started = Date.now();
  const done = await finished(value(startClone(data, flows(), input(temp(), { repo: 'lamproom/stuck' }), gh, 300)));
  assert.equal(done.phase, 'failed');
  assert.equal(done.error, 'git went quiet for 0.3 s, so the clone was stopped; check the network and the GitHub CLI’s login, then try again');
  assert.ok(Date.now() - started < 5000);
  assert.equal(startClone(data, flows(), input(temp(), { repo: 'lamproom/stuck' }), gh, 300).ok, true); // no longer "being cloned"
});

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('endChildren ends a running clone and what it started', { skip: process.platform === 'win32' && 'needs sleep and kill -0' }, async () => {
  const dir = temp();
  const pids = (name: string) => readFileSync(join(dir, name), 'utf8').trim();
  const gh = fakeGh({ 'repo clone lamproom/slow *': `sleep 30 & echo $! > '${dir}/child'; echo $$ > '${dir}/gh'; sleep 30` });
  const job = value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/slow' }), gh));
  let ids: number[] = [];
  try {
    await until(() => existsSync(join(dir, 'gh')) && pids('gh') !== '');
    ids = [Number(pids('child')), Number(pids('gh'))];
    assert.ok(ids.every((p) => p > 0 && alive(p)));
    endChildren();
    await until(() => ids.every((p) => !alive(p)), 2000, 'endChildren left the clone running');
  } finally {
    // gh leads the clone's group: it and both its sleeps, should a check have failed
    if (ids[1] > 0) {
      try {
        process.kill(-ids[1], 'SIGKILL');
      } catch {
        // gone already
      }
    }
    await finished(job);
  }
  assert.equal(cloneJob(job.id)!.phase, 'failed');
  endChildren(); // nothing left to end
});

test('a clone job that finished over an hour ago is dropped when another starts', async () => {
  const data = temp();
  const gone = fakeGh({ 'repo clone *': 'echo "GraphQL: Could not resolve to a Repository" >&2; exit 1' });
  const old = await finished(value(startClone(data, flows(), input(temp(), { repo: 'lamproom/old' }), gone)));
  const recent = await finished(value(startClone(data, flows(), input(temp(), { repo: 'lamproom/recent' }), gone)));
  assert.equal(typeof old.finishedAt, 'number');
  old.finishedAt = Date.now() - 61 * 60_000;
  await finished(value(startClone(data, flows(), input(temp(), { repo: 'lamproom/next' }), gone)));
  assert.equal(cloneJob(old.id), undefined);
  assert.equal(cloneJob(recent.id)?.phase, 'failed'); // a job finished minutes ago is still there for a late poll
});

test('a clone that finished stays done after the quiet time has passed', async (t) => {
  // The last words, with no newline, start the quiet clock again as gh exits; the clone's end must stop it. The clock is
  // mocked, so a slow clone is never quiet and the quiet time passes at once.
  const gh = fakeGh({ 'repo clone lamproom/api *': `git clone -q '${remote()}' "$4"; printf 'last words, no newline' >&2` });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const job = value(startClone(temp(), flows(), input(temp()), gh, 2000));
  for (const end = Date.now() + 30_000; job.phase === 'cloning' || job.phase === 'setting up'; ) {
    if (Date.now() > end) assert.fail('the clone never ended');
    await new Promise((r) => setImmediate(r)); // setTimeout is mocked
  }
  assert.equal(job.phase, 'done', job.error);
  assert.ok(job.lines.includes('last words, no newline'), job.lines.join('\n'));
  t.mock.timers.tick(2300);
  assert.equal(job.phase, 'done', job.error);
});

/** Polls until `job` has a line starting `-- analysis`, for at most 5 s; the analyst's result arrives after the job is done. */
async function analysisLine(job: CloneJob) {
  for (const end = Date.now() + 5000; Date.now() < end && !job.lines.some((l) => l.startsWith('-- analysis')); ) await new Promise((r) => setTimeout(r, 10));
  return job.lines.at(-1);
}

test('a clone is done once the project is registered; the repo analyst starts in the background and a refusal never fails the clone', async () => {
  const seen: Project[] = [];
  const logged: string[] = [];
  const log = (l: string) => void logged.push(l);
  const slow = async (p: Project, say: (l: string) => void) => (seen.push(p), say('-- knowledge build not started: no uvx'), await new Promise((r) => setTimeout(r, 100)), { ok: true as const, run: '2026-11-13T10-00-00-repo-analyst' });
  const ok = await finished(value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/a1' }), ghCloning('lamproom/a1', remote()), undefined, slow, log)));
  assert.equal(ok.phase, 'done', ok.error);
  assert.ok(!ok.lines.some((l) => l.startsWith('-- analysis')), 'done before the analyst is through');
  assert.equal(await analysisLine(ok), '-- analysis started: run 2026-11-13T10-00-00-repo-analyst');
  assert.deepEqual(seen.map((p) => p.id), [ok.project!.id]); // called exactly once
  // the lines after done reach the server log too, since the wizard stops reading at done
  assert.deepEqual(logged, ['-- clone lamproom/a1: knowledge build not started: no uvx', '-- clone lamproom/a1: analysis started: run 2026-11-13T10-00-00-repo-analyst']);
  const refused = async () => ({ ok: false as const, error: '-- checking Docker\nCLAUDE_CODE_OAUTH_TOKEN is not set: a container cannot use this machine\'s login\nmore' });
  const no = await finished(value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/a2' }), ghCloning('lamproom/a2', remote()), undefined, refused, log)));
  assert.equal(no.phase, 'done', no.error);
  assert.equal(await analysisLine(no), "-- analysis not started: CLAUDE_CODE_OAUTH_TOKEN is not set: a container cannot use this machine's login");
  // a throw, not a refusal, is a logged line too and never an unhandled rejection
  const boom = async (): Promise<never> => { throw new Error('serena fell over'); };
  const bad = await finished(value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/a3' }), ghCloning('lamproom/a3', remote()), undefined, boom, log)));
  assert.equal(bad.phase, 'done', bad.error);
  assert.equal(await analysisLine(bad), '-- analysis not started: serena fell over');
  // so is a throw before the analyser returns anything (not async): the wrapper turns it into a rejection
  const sync = (): never => { throw new Error('no knowledge folder'); };
  const early = await finished(value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/a5' }), ghCloning('lamproom/a5', remote()), undefined, sync, log)));
  assert.equal(early.phase, 'done', early.error);
  assert.equal(await analysisLine(early), '-- analysis not started: no knowledge folder');
  // every way the follow-up can end leaves a settling line, and the job says one is coming (the wizard holds Analyse on it)
  for (const j of [ok, no, bad, early]) assert.deepEqual([j.followUp, j.lines.some((l) => l.startsWith('-- analysis ') || l.startsWith('-- knowledge build '))], [true, true]);
  // a clone with no analyser has nothing to wait for
  const bare = await finished(value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/a4' }), ghCloning('lamproom/a4', remote()), undefined, undefined, log)));
  assert.deepEqual([bare.phase, bare.followUp], ['done', undefined]);
  // a clone that fails never starts it
  const calls: Project[] = [];
  const gone = await finished(value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/gone2' }), fakeGh({ 'repo clone lamproom/gone2 *': 'echo "GraphQL: Could not resolve to a Repository" >&2; exit 1' }), undefined, async (p) => (calls.push(p), { ok: true as const, run: 'x' }))));
  assert.equal(gone.phase, 'failed');
  assert.equal(calls.length, 0);
});

test('the job carries the project from its registration, and is done with a follow-up while the analysis is still starting', async () => {
  let release!: () => void;
  let during: CloneJob | undefined;
  const job = value(startClone(temp(), flows(), input(temp(), { repo: 'lamproom/a3' }), ghCloning('lamproom/a3', remote()), undefined, () => {
    during = structuredClone(job);
    return new Promise((r) => (release = () => r({ ok: true as const, run: 'x' })));
  }));
  while (!during) await new Promise((r) => setTimeout(r, 20));
  assert.equal(during.phase, 'done'); // the wizard stops reading at done; followUp says an analysis line is still coming
  assert.equal(during.followUp, true);
  assert.equal(during.project?.slug, 'a3');
  release();
  assert.equal((await finished(job)).phase, 'done');
});

test('a task choice that does not pass is refused before cloning, saying tasks', () => {
  const r = startClone(temp(), flows(), input(temp(), { tasks: { kind: 'markdown', path: '../x.md' } }), 'gh-never-run');
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.status === 400 && r.error.startsWith('tasks:'), JSON.stringify(r));
});
