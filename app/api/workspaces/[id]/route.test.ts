import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fakeGh } from '../../../../packages/cli/test/fake-gh.ts';
import { worktreeWorkspace } from '../../../../packages/adapters/src/workspace/worktree.ts';
import { processStart } from '../../../../packages/cli/src/flow-exec.ts';
import { alive } from '../../../../packages/cli/src/lock.ts';
import { getTask, linkTaskRun, openDb, upsertTask } from '../../../../packages/cli/src/storage.ts';
import { apiKey } from '../../flows/key.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-land-')));
after(() => rmSync(base, { recursive: true, force: true }));
const data = join(base, 'data');
mkdirSync(data);
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(base, 'runs');
const home = process.env.HOME;
const { POST } = await import('./route.ts');

const root = join(base, 'repo');
mkdirSync(root);
git(root, 'init', '-q', '-b', 'main');
git(root, 'config', 'user.name', 't'); // land() runs git without -c
git(root, 'config', 'user.email', 't@t');
git(root, 'config', 'commit.gpgsign', 'false');
writeFileSync(join(root, 'a.txt'), 'one\n');
git(root, 'add', '.');
git(root, 'commit', '-qm', 'start');
writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'repo', slug: 'repo', repoPath: root, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} }]));

test('landing a workspace from a ~/ folder marks the card linked to it done', async (t) => {
  t.after(() => {
    process.env.HOME = home;
  });
  await worktreeWorkspace(root).create({ id: 't1' });
  const wt = join(root, '.lamproom', 'worktrees', 'task-t1');
  writeFileSync(join(wt, 'b.txt'), 'two\n');
  git(wt, 'add', 'b.txt');
  git(wt, 'commit', '-qm', 'branch edit');

  const db = openDb(join(data, 'lamproom.db'));
  upsertTask(db, 'p', 's', { importKey: 'k1', title: 'k1', _hint: { titleSlug: 'k1' } }, new Date('2020-01-01T00:00:00Z'));
  linkTaskRun(db, 'p', 's', 'k1', { workspace: 't1', run: 'r1' });

  process.env.HOME = base; // `~/repo` is the project's repo
  const res = await POST(
    new Request('http://localhost:3000/api/workspaces/t1', {
      method: 'POST',
      body: JSON.stringify({ action: 'land', folder: '~/repo', strategy: 'merge', message: 'Land t1' }),
      headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` },
    }),
    { params: Promise.resolve({ id: 't1' }) },
  );
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(getTask(db, 'p', 's', 'k1')?.status, 'done');
});

const PR = 'https://github.com/o/r/pull/7';
const signedIn = `echo '${JSON.stringify({ hosts: { 'github.com': [{ state: 'success', active: true, host: 'github.com', login: 'me' }] } })}'`;

/** A second repo, a GitHub project with a bare `origin`, a workspace `id` with one commit, and a card linked to it. */
async function prRepo(id: string, overrides: object) {
  const repo = join(base, `pr-${id}`);
  const bare = `${repo}.git`;
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'start');
  git(base, 'init', '-q', '--bare', '-b', 'main', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'q', name: 'pr', slug: 'pr', repoPath: repo, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'github', repo: 'o/r' }, overrides }]));
  const wt = (await worktreeWorkspace(repo).create({ id })).path;
  writeFileSync(join(wt, 'b.txt'), 'two\n');
  git(wt, 'add', 'b.txt');
  git(wt, 'commit', '-qm', 'branch edit');
  const db = openDb(join(data, 'lamproom.db'));
  const key = `card-${id}`;
  upsertTask(db, 'q', 's', { importKey: key, title: key, _hint: { titleSlug: key } }, new Date('2020-01-01T00:00:00Z'));
  linkTaskRun(db, 'q', 's', key, { workspace: id, run: 'r1' });
  return { repo, wt, bare, db, key, pushed: () => git(bare, 'for-each-ref', '--format=%(refname)') };
}

const post = (id: string, payload: unknown) =>
  POST(new Request(`http://localhost:3000/api/workspaces/${id}`, { method: 'POST', body: JSON.stringify(payload), headers: { host: 'localhost:3000', cookie: `lamproom_key=${apiKey()}` } }), { params: Promise.resolve({ id }) });
const ask = { action: 'pr', title: 'Add b', body: 'the body', draft: true };

const unix = { skip: process.platform === 'win32' && 'needs a POSIX shell (fakeGh)' };

const ORIGINAL = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };

/** A signed-in `gh` on PATH for the test, and the person's own config left out; `args` and `body` are what `pr create` was given. */
function withGh(t: { after: (fn: () => void) => void }) {
  const log = join(base, `gh-${Math.random().toString(36).slice(2)}`);
  mkdirSync(log);
  const ghDir = dirname(
    fakeGh({
      'auth status --json hosts': signedIn,
      'pr list *': "echo '[]'",
      // the arguments one per line, and a copy of the body file gh was given
      'pr create *': `printf '%s\n' "$@" > '${log}/args'; prev=; for a in "$@"; do [ "$prev" = --body-file ] && cat "$a" > '${log}/body'; prev=$a; done; echo ${PR}`,
    }),
  );
  process.env.PATH = `${ghDir}:${ORIGINAL.PATH}`;
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  t.after(() => {
    for (const [k, v] of Object.entries(ORIGINAL)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
  return { args: () => readFileSync(join(log, 'args'), 'utf8').trim().split('\n'), body: () => readFileSync(join(log, 'body'), 'utf8') };
}

test('the pr action is refused for an Untrusted project: nothing is pushed and the card stays', unix, async (t) => {
  const none = withGh(t);
  const u = await prRepo('w1', { trust: 'untrusted' });
  const res = await post('w1', { ...ask, folder: u.repo });
  assert.equal(res.status, 422);
  assert.match((await res.json()).error, /Untrusted/);
  assert.equal(u.pushed(), '', 'nothing was pushed');
  assert.notEqual(getTask(u.db, 'q', 's', u.key)?.status, 'done');
  assert.throws(() => none.args(), 'gh was never asked to create a pull request');

  // a project that is Trusted: pushes, opens the draft with gh, and marks the card done with the address
  const gh = withGh(t);
  const o = await prRepo('w2', { trust: 'trusted' });
  const ok = await post('w2', { ...ask, folder: o.repo });
  assert.equal(ok.status, 200, JSON.stringify(await ok.clone().json()));
  assert.deepEqual(await ok.json(), { ok: true, url: PR, updated: false, base: 'main', notes: [] }); // the base the pull request went into
  assert.equal(o.pushed(), 'refs/heads/lr/task-w2');
  const card = getTask(o.db, 'q', 's', o.key);
  assert.equal(card?.status, 'done');
  assert.equal(card?.pr, PR);
  assert.deepEqual(gh.args().slice(0, 3), ['pr', 'create', '--repo']);
  assert.ok(gh.args().includes('--draft') && gh.args().join('\n').includes('--title\nAdd b\n'), gh.args().join(' '));
  assert.equal(gh.body(), 'the body');

  // the request's own shape: allowGithubChanges only as a boolean, a title and a body within limits
  for (const bad of [{ allowGithubChanges: 'true' }, { title: '' }, { title: 'x'.repeat(257) }, { body: 'x'.repeat(60_001) }, { draft: 'yes' }]) {
    assert.equal((await post('w2', { ...ask, folder: o.repo, ...bad })).status, 400, JSON.stringify(bad).slice(0, 40));
  }
});

test('a branch that changes .github/ is refused with the files listed, and pushes only when the request says allowGithubChanges: true', unix, async (t) => {
  const gh = withGh(t);
  const o = await prRepo('w3', { trust: 'trusted' });
  mkdirSync(join(o.wt, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(o.wt, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  git(o.wt, 'add', '.');
  git(o.wt, 'commit', '-qm', 'ci');

  const refused = await post('w3', { ...ask, folder: o.repo });
  assert.equal(refused.status, 422);
  const body = await refused.json();
  assert.deepEqual(body.githubFiles, ['.github/workflows/ci.yml']);
  assert.match(body.error, /\.github\//);
  assert.equal(o.pushed(), '', 'nothing was pushed');
  assert.notEqual(getTask(o.db, 'q', 's', o.key)?.status, 'done');

  const ok = await post('w3', { ...ask, title: 'Add ci', body: 'why: the ci file', draft: false, folder: o.repo, allowGithubChanges: true });
  assert.equal(ok.status, 200, JSON.stringify(await ok.clone().json()));
  assert.equal(o.pushed(), 'refs/heads/lr/task-w3');
  const args = gh.args();
  assert.ok(args.includes('Add ci') && !args.includes('--draft'), `draft: false reaches gh: ${args.join(' ')}`);
  assert.equal(gh.body(), 'why: the ci file');
  const card = getTask(o.db, 'q', 's', o.key);
  assert.deepEqual([card?.status, card?.pr], ['done', PR]);
});

test('landing ticks the markdown card\'s box on the base and the answer carries the notes of the ticks skipped', unix, async (t) => {
  withGh(t); // only for its environment: no global git config
  const o = await prRepo('l1', { trust: 'trusted' });
  const backlog = '## MVP\n\n- [ ] **Card l1.** Do it.\n- [ ] **Other.** Later.\n';
  writeFileSync(join(o.repo, 'BACKLOG.md'), backlog);
  git(o.repo, 'add', 'BACKLOG.md');
  git(o.repo, 'commit', '-qm', 'backlog');
  upsertTask(o.db, 'q', 'markdown', { importKey: 'card-l1', title: 'Card l1', _hint: { titleSlug: 'card-l1' } }, new Date('2020-01-01T00:00:00Z'));
  upsertTask(o.db, 'q', 'markdown', { importKey: 'lost', title: 'Lost', _hint: { titleSlug: 'lost' } }, new Date('2020-01-01T00:00:00Z'));
  linkTaskRun(o.db, 'q', 'markdown', 'card-l1', { workspace: 'l1', run: 'r2' });
  linkTaskRun(o.db, 'q', 'markdown', 'lost', { workspace: 'l1', run: 'r3' });

  const res = await post('l1', { action: 'land', folder: o.repo, strategy: 'merge', message: 'Land l1' });
  const answer = await res.json();
  assert.equal(res.status, 200, JSON.stringify(answer));
  assert.deepEqual(answer.notes, ['the backlog box for lost was not ticked: no task with that key or title is in the file']);
  assert.equal(readFileSync(join(o.repo, 'BACKLOG.md'), 'utf8'), backlog.replace('- [ ] **Card l1.**', '- [x] **Card l1.**'));
  assert.equal(git(o.repo, 'log', '-1', '--format=%s'), 'backlog: tick card-l1');
  assert.equal(getTask(o.db, 'q', 'markdown', 'card-l1')?.status, 'done');
});

test('landing and removing a workspace stop its preview first', unix, async (t) => {
  withGh(t);
  for (const [action, id] of [['land', 'v1'], ['clean', 'v2']] as const) {
    const o = await prRepo(id, { trust: 'trusted' });
    const app = spawn('sleep', ['60']);
    t.after(() => app.kill());
    const file = join(data, 'previews', 'q', `${id}.json`);
    mkdirSync(join(data, 'previews', 'q'), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid: app.pid, state: 'ready', url: 'http://127.0.0.1:4321', startedAt: '', pidStart: processStart(app.pid!) }));
    const res = await post(id, action === 'land' ? { action, folder: o.repo, strategy: 'merge', message: `Land ${id}` } : { action, folder: o.repo, force: true });
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
    assert.equal(alive(app.pid!), false, `${action}: its app is still running`);
    assert.equal(existsSync(file), false);
  }
});
