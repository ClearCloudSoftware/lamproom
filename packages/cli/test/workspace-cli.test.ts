import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseMarkdown, worktreeWorkspace } from '@lamproom/adapters';
import { getTask, linkTaskRun, openDb, upsertTasks } from '../src/storage.ts';
import { landMessage, listWorkspaces, openRepo, type Repo, review } from '../src/workspace-git.ts';
import { processStart } from '../src/flow-exec.ts';
import { alive } from '../src/lock.ts';
import type { PreviewState } from '../src/preview.ts';
import { workspaceCli, type WorkspaceDeps } from '../src/workspace-cli.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

/** A repo on main with one commit (in a folder called `repoName`), a data folder registering it, and a way to run the command. */
function setup(repoName = 'repo') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-wscli-')));
  const root = join(base, repoName);
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'a.txt'), 'one\ntwo\nthree\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'start');
  const data = join(base, 'data');
  mkdirSync(data);
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'repo', slug: 'repo', repoPath: root, defaultFlow: null, baseBranch: 'main', createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} }]));
  const runs = join(base, 'runs');
  const commit = (cwd: string, file: string, text: string, msg: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-qm', msg);
  };
  const at = (id: string) => join(root, '.lamproom', 'worktrees', `task-${id}`);
  const make = async (id: string) => void (await worktreeWorkspace(root).create({ id }));
  const runWith = async (extra: Partial<WorkspaceDeps>, ...args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await workspaceCli(args, { out: (l) => out.push(l), err: (l) => err.push(l) }, { cwd: root, dataDir: data, runsDir: runs, ...extra });
    return { code, out, err };
  };
  const run = (...args: string[]) => runWith({}, ...args);
  return { base, root, data, runs, commit, at, make, run, runWith };
}

test('list shows each workspace and its state; --json is what the page gets', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('ahead');
  await s.make('idle');
  s.commit(s.at('ahead'), 'b.txt', 'b\n', 'add b');
  writeFileSync(join(s.at('idle'), 'scratch.txt'), 'x');
  const r = await s.run('list');
  assert.equal(r.code, 0);
  assert.equal(r.out[0], `workspaces of ${s.root} (base main @ ${git(s.root, 'rev-parse', '--short', 'HEAD')})`);
  assert.equal(r.out[1], `ahead  unmerged  +1/-0  lr/task-ahead  ${s.at('ahead')}`);
  assert.equal(r.out[2], `idle  dirty  +0/-0  lr/task-idle  ${s.at('idle')}  uncommitted 1`);
  const j = await s.run('list', '--json');
  const repo = openRepo(s.root, s.data) as Repo;
  // `when` is a relative time ("5 seconds ago"), so it can differ between the two reads
  const noWhen = (x: { rows: Array<{ lastCommit?: { when?: string } }> }) => ({ ...x, rows: x.rows.map((r) => ({ ...r, lastCommit: { ...r.lastCommit, when: '' } })) });
  assert.deepEqual(noWhen(JSON.parse(j.out.join('\n'))), noWhen(JSON.parse(JSON.stringify({ repo, rows: listWorkspaces(repo, s.runs) }))));
  // the same repo by its project
  assert.deepEqual((await s.run('list', '--project', 'repo')).out, r.out);
  assert.deepEqual((await s.run('list', '--project', 'p1')).out, r.out);
});

test('a broken workspace prints its problem and fix, and a control character in them prints as ?', async (t) => {
  const s = setup('re\x1b[2Jpo'); // the problem names the repo's path
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  mkdirSync(s.at('plain'), { recursive: true });
  const r = await s.run('list');
  assert.equal(r.code, 0);
  assert.ok(r.out.some((l) => l.includes('re?[2Jpo') && l.startsWith('  ') && l.includes('is not a git worktree')), r.out.join('\n'));
  assert.ok(r.out.some((l) => l.startsWith('  → mv ')));
  assert.ok(!r.out.join('\n').includes('\x1b'));
});

test('--folder and --project together, an unknown project, no subcommand and --help', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  const both = await s.run('list', '--folder', '.', '--project', 'repo');
  assert.equal(both.code, 2);
  assert.equal(both.err[0], 'lr-workspace: give --folder or --project, not both');
  const no = await s.run('list', '--project', 'nope');
  assert.deepEqual([no.code, no.err], [1, ['lr-workspace: no project nope; pnpm lr-project list names them']]);
  assert.equal((await s.run()).code, 2);
  assert.equal((await s.run('diff')).code, 2); // a task id is needed
  const h = await s.run('land', '--help');
  assert.equal(h.code, 0);
  assert.match(h.out[0], /^usage: pnpm lr-workspace list/);
});

test('land refuses while a run holds the workspace, then lands with the default message', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('t1');
  s.commit(s.at('t1'), 'b.txt', 'b\n', 'add b');
  s.commit(s.at('t1'), 'c.txt', 'c\n', 'add c');
  mkdirSync(join(s.at('t1'), '.lamproom'), { recursive: true });
  writeFileSync(join(s.at('t1'), '.lamproom', 'lock'), JSON.stringify({ pid: process.pid }));
  const no = await s.run('land', 't1', '--strategy', 'merge');
  assert.equal(no.code, 1);
  assert.match(no.err[0], /^lr-workspace: .*a run is working in the workspace/);
  const missing = await s.run('land', 't1');
  assert.deepEqual([missing.code, missing.err[0]], [2, 'lr-workspace: --strategy merge, squash or ff is required']);
  assert.equal((await s.run('land', 't1', '--strategy', 'rebase')).code, 2);
  rmSync(join(s.at('t1'), '.lamproom', 'lock'));
  const ok = await s.run('land', 't1', '--strategy', 'merge', '--folder', '.');
  assert.equal(ok.code, 0, ok.err.join('\n'));
  const head = git(s.root, 'rev-parse', '--short', 'HEAD');
  assert.deepEqual(ok.out, [`-- landed: main is now at ${head}`, `→ pnpm lr-workspace clean t1 --folder .`]);
  assert.equal(git(s.root, 'log', '-1', '--format=%B').trimEnd(), 'Land t1\n\n- add b\n- add c\n\nLamproom-Task: t1');
  // nothing left to land
  const again = await s.run('land', 't1', '--strategy', 'merge');
  assert.deepEqual([again.code, again.err[0].includes('nothing to land')], [1, true]);
});

test('land --message, squash\'s note, ff, and a dirty checkout', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('sq');
  await s.make('ff');
  s.commit(s.at('sq'), 'b.txt', 'b\n', 'add b');
  s.commit(s.at('ff'), 'c.txt', 'c\n', 'add c');
  writeFileSync(join(s.root, 'a.txt'), 'edited\n');
  const dirty = await s.run('land', 'sq', '--strategy', 'squash');
  assert.equal(dirty.code, 1);
  assert.match(dirty.err[0], /uncommitted change\(s\) on main/);
  git(s.root, 'checkout', 'a.txt');
  const sq = await s.run('land', 'sq', '--strategy', 'squash', '--message', 'my words');
  assert.equal(sq.code, 0, sq.err.join('\n'));
  assert.equal(sq.out[1], '-- git cannot tell a squashed branch was merged, so clean up keeps lr/task-sq');
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'my words');
  const ff = await s.run('land', 'ff', '--strategy', 'ff');
  assert.equal(ff.code, 0, ff.err.join('\n'));
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'add c');
});

test('land --dry-run on a conflicting branch names the file and changes nothing', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('c1');
  s.commit(s.at('c1'), 'a.txt', 'one\nBRANCH\nthree\n', 'branch edit');
  s.commit(s.root, 'a.txt', 'one\nMAIN\nthree\n', 'main edit');
  const r = await s.run('land', 'c1', '--strategy', 'merge', '--dry-run');
  assert.equal(r.code, 1);
  assert.ok(r.out.includes('ok  1 commit(s) to land'), r.out.join('\n'));
  assert.deepEqual(r.err, ['  conflict: a.txt', 'lr-workspace: landing would conflict']);
  assert.equal(git(s.root, 'status', '--porcelain'), '');
  // the real land is refused the same way, and leaves the checkout clean
  const real = await s.run('land', 'c1', '--strategy', 'merge');
  assert.equal(real.code, 1);
  assert.equal(real.err[0], '  conflict: a.txt');
  assert.equal(git(s.root, 'status', '--porcelain'), '');
  // without a conflict the dry run lands nothing and exits 0
  await s.make('ok');
  s.commit(s.at('ok'), 'b.txt', 'b\n', 'add b');
  const head = git(s.root, 'rev-parse', 'HEAD');
  const clean = await s.run('land', 'ok', '--strategy', 'squash', '--dry-run');
  assert.deepEqual([clean.code, clean.out.at(-1)], [0, '-- lr/task-ok would land in main with no conflicts']);
  assert.equal(git(s.root, 'rev-parse', 'HEAD'), head);
});

test('land --dry-run --json prints the page\'s answer, with the checks, and exits 1 when landing would conflict', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('j1');
  s.commit(s.at('j1'), 'a.txt', 'one\nBRANCH\nthree\n', 'branch edit');
  const ok = await s.run('land', 'j1', '--strategy', 'merge', '--dry-run', '--json');
  assert.equal(ok.code, 0, ok.err.join('\n'));
  const answer = JSON.parse(ok.out.join('\n'));
  assert.equal(answer.ok, true);
  assert.ok(answer.checks.every((c: { ok: boolean }) => c.ok));
  s.commit(s.root, 'a.txt', 'one\nMAIN\nthree\n', 'main edit');
  const bad = await s.run('land', 'j1', '--strategy', 'merge', '--dry-run', '--json');
  assert.equal(bad.code, 1);
  const refused = JSON.parse(bad.out.join('\n'));
  assert.deepEqual([refused.ok, refused.conflicts], [false, ['a.txt']]);
  assert.deepEqual(bad.err, []);
});

test('update replays the branch on the base; a conflict is named and undone', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('u1');
  s.commit(s.at('u1'), 'b.txt', 'b\n', 'add b');
  s.commit(s.root, 'z.txt', 'z\n', 'main moves');
  const r = await s.run('update', 'u1');
  assert.equal(r.code, 0, r.err.join('\n'));
  assert.equal(r.out[0], `-- lr/task-u1 now on main: ${git(s.at('u1'), 'rev-parse', '--short', 'HEAD')}`);
  assert.equal(git(s.at('u1'), 'rev-list', '--count', 'main..HEAD'), '1');
  await s.make('u2');
  s.commit(s.at('u2'), 'a.txt', 'one\nBRANCH\nthree\n', 'branch edit');
  s.commit(s.root, 'a.txt', 'one\nMAIN\nthree\n', 'main edit');
  const bad = await s.run('update', 'u2');
  assert.equal(bad.code, 1);
  assert.deepEqual(bad.err[0], '  conflict: a.txt');
  assert.equal(git(s.at('u2'), 'status', '--porcelain'), '');
});

test('clean refuses while a run holds the worktree, and uncommitted work without --force', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('t1');
  const path = s.at('t1');
  writeFileSync(join(path, 'new.txt'), 'x'); // uncommitted work
  mkdirSync(join(path, '.lamproom'), { recursive: true });
  writeFileSync(join(path, '.lamproom', 'lock'), JSON.stringify({ pid: process.pid }));
  let r = await s.run('clean', 't1');
  assert.equal(r.code, 1);
  assert.deepEqual(r.err, [`lr-workspace: a lr-run-flow (pid ${process.pid}) is working in ${path}; let it finish or stop it first`]);
  assert.deepEqual(r.out, []); // a refusal prints nothing on stdout
  rmSync(join(path, '.lamproom', 'lock'));
  r = await s.run('clean', 't1');
  assert.equal(r.code, 1);
  assert.match(r.err[0], /pass --force to throw them away$/);
  assert.deepEqual(r.out, []);
  assert.ok(existsSync(path));
  r = await s.run('clean', 't1', '--force');
  assert.deepEqual([r.code, r.out, r.err], [0, ['-- removed the workspace of task t1'], []]);
  assert.equal(existsSync(path), false);
  assert.equal(git(s.root, 'branch', '--list', 'lr/task-t1'), '');
  r = await s.run('clean', 't1');
  assert.deepEqual([r.code, r.err], [1, ['lr-workspace: task t1 has no workspace']]);
});

test('clean keeps an unmerged branch and says how to delete it', { skip: process.platform === 'win32' && 'expects a POSIX path, unquoted, in the command' }, async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('k1');
  s.commit(s.at('k1'), 'b.txt', 'b\n', 'add b');
  const r = await s.run('clean', 'k1');
  assert.equal(r.code, 0, r.err.join('\n'));
  assert.equal(r.out[1], `-- kept branch lr/task-k1: it has commits not merged into HEAD; delete it with git -C ${s.root} branch -D lr/task-k1`);
});

test('diff prints the stat, --patch the hunks, and a control character in a patch prints escaped', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('d1');
  s.commit(s.at('d1'), 'a.txt', 'one\ntwo\nthree\nfour \x1b[2J\n', 'edit a');
  s.commit(s.at('d1'), 'b.txt', 'b\n', 'add b');
  const stat = await s.run('diff', 'd1');
  assert.deepEqual([stat.code, stat.out], [0, ['+1 -0  a.txt', '+1 -0  b.txt']]);
  const patch = await s.run('diff', 'd1', '--patch');
  assert.equal(patch.code, 0);
  const text = patch.out.join('\n');
  assert.ok(text.includes('+four ?[2J'), text);
  assert.ok(text.includes('@@ '));
  assert.ok(!text.includes('\x1b'));
  const bad = await s.run('diff', 'nope');
  assert.deepEqual([bad.code, bad.err[0]], [1, 'lr-workspace: task nope has no branch lr/task-nope']);
  const sha = git(s.at('d1'), 'rev-parse', '--short', 'HEAD');
  assert.deepEqual((await s.run('diff', 'd1', '--commit', sha)).out, ['+1 -0  b.txt']);
});

test('diff names the command for a patch cut at 3000 lines', { skip: process.platform === 'win32' && 'expects a POSIX path, unquoted, in the command' }, async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('big');
  s.commit(s.at('big'), 'my file.txt', Array.from({ length: 3500 }, (_, i) => `line ${i}`).join('\n') + '\n', 'big');
  const r = await s.run('diff', 'big', '--patch');
  assert.equal(r.code, 0);
  assert.equal(r.out.at(-1), `-- cut at 3000 lines; the rest: git -C ${s.root} diff main...lr/task-big -- 'my file.txt'`);
});

test('the command for a cut patch quotes a base branch with a character the shell expands', { skip: process.platform === 'win32' && 'expects a POSIX path, unquoted, in the command' }, async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  git(s.root, 'branch', '-m', 'main', 'rel-$x');
  await s.make('big');
  s.commit(s.at('big'), 'f.txt', Array.from({ length: 3500 }, (_, i) => `line ${i}`).join('\n') + '\n', 'big');
  const r = await s.run('diff', 'big', '--patch');
  assert.equal(r.code, 0, r.err.join('\n'));
  assert.equal(r.out.at(-1), `-- cut at 3000 lines; the rest: git -C ${s.root} diff 'rel-$x'...lr/task-big -- f.txt`);
});

test('landMessage lists the commits oldest first', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('m1');
  s.commit(s.at('m1'), 'b.txt', 'b\n', 'first');
  s.commit(s.at('m1'), 'c.txt', 'c\n', 'second');
  const rv = review(s.root, 'm1', s.runs, s.data);
  assert.ok(!('error' in rv));
  assert.equal(landMessage(rv as Exclude<typeof rv, { error: string }>), 'Land m1\n\n- first\n- second\n\nLamproom-Task: m1');
});

test('a malformed task id is a bad argument (exit 2) for every subcommand that takes one', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  for (const args of [['diff', 'bad id'], ['update', '../x'], ['land', 'bad id', '--strategy', 'merge'], ['land', '.x', '--strategy', 'merge', '--dry-run'], ['clean', 'bad id']]) {
    const r = await s.run(...args);
    assert.deepEqual([r.code, r.err[0], r.out], [2, `lr-workspace: task id ${JSON.stringify(args[1])}: use letters, digits, - and _, starting with a letter or digit`, []], args.join(' '));
  }
});

test('clean --project refuses while a live run works in a subfolder of the workspace', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('t1');
  const path = s.at('t1');
  // where `lr-run-flow --folder <repo>/web --workspace t1` keeps its lock, and its run folder
  mkdirSync(join(path, 'web', '.lamproom'), { recursive: true });
  writeFileSync(join(path, 'web', '.lamproom', 'lock'), JSON.stringify({ pid: process.pid }));
  const run = join(s.runs, '20261209-100000-flow');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'flow', folder: join(path, 'web') } }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'running' }));
  writeFileSync(join(run, 'host.json'), JSON.stringify({ pid: process.pid, page: false }));
  for (const where of [['--project', 'repo'], ['--folder', '.']]) {
    const r = await s.run('clean', 't1', ...where);
    assert.equal(r.code, 1, where.join(' '));
    assert.match(r.err[0], /^lr-workspace: a run \(20261209-100000-flow\) is working in .*task-t1/);
    assert.deepEqual(r.out, []);
    assert.ok(existsSync(path), 'the workspace is still there');
  }
  // the run ended: the workspace can go
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'done' }));
  rmSync(join(path, 'web', '.lamproom', 'lock'));
  const done = await s.run('clean', 't1', '--project', 'repo');
  assert.deepEqual([done.code, done.out], [0, ['-- removed the workspace of task t1']]);
});

test('land refuses a broken workspace, and --dry-run shows the failed check', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('b1');
  s.commit(s.at('b1'), 'b.txt', 'b\n', 'add b');
  git(s.at('b1'), 'switch', '-q', '-c', 'other'); // the worktree is on another branch than lr/task-b1
  const head = git(s.root, 'rev-parse', 'HEAD');
  for (const strategy of ['merge', 'ff']) {
    const r = await s.run('land', 'b1', '--strategy', strategy);
    assert.equal(r.code, 1, strategy);
    assert.match(r.err[0], /the worktree is on other, not lr\/task-b1; fix it with: git -C .* switch lr\/task-b1/);
    assert.deepEqual(r.out, []);
  }
  assert.equal(git(s.root, 'rev-parse', 'HEAD'), head);
  const d = await s.run('land', 'b1', '--strategy', 'merge', '--dry-run');
  assert.equal(d.code, 1);
  assert.ok(d.out.some((l) => l.startsWith('no  ') && l.includes('the worktree is on other')), d.out.join('\n'));
});

test('a terminal land finishes the card and ticks its backlog box, and prints or returns the notes of the ticks it skipped', async (t) => {
  // no global or system git config: the identity and signing come from the repo itself
  const before = { g: process.env.GIT_CONFIG_GLOBAL, n: process.env.GIT_CONFIG_NOSYSTEM };
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  const s = setup();
  t.after(() => {
    for (const [k, v] of [['GIT_CONFIG_GLOBAL', before.g], ['GIT_CONFIG_NOSYSTEM', before.n]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(s.base, { recursive: true, force: true });
  });
  const backlog = '## MVP\n\n- [ ] **Add b.** Make b.\n- [ ] **Lost.** Not in the file under this key.\n';
  s.commit(s.root, 'BACKLOG.md', backlog, 'backlog');
  await s.make('t1');
  await s.make('t2');
  await s.make('t3');
  s.commit(s.at('t1'), 'b.txt', 'b\n', 'add b');
  s.commit(s.at('t2'), 'c.txt', 'c\n', 'add c');
  s.commit(s.at('t3'), 'd.txt', 'd\n', 'add d');
  const db = openDb(join(s.data, 'lamproom.db'));
  upsertTasks(db, 'p1', 'markdown', parseMarkdown(backlog, 'markdown'), new Date());
  upsertTasks(db, 'p1', 'markdown', [{ importKey: 'ghost', title: 'Ghost', _hint: { titleSlug: 'ghost' } }, { importKey: 'spook', title: 'Spook', _hint: { titleSlug: 'spook' } }], new Date());
  linkTaskRun(db, 'p1', 'markdown', 'add-b', { workspace: 't1', run: 'r1' });
  linkTaskRun(db, 'p1', 'markdown', 'ghost', { workspace: 't2', run: 'r2' });
  linkTaskRun(db, 'p1', 'markdown', 'spook', { workspace: 't3', run: 'r3' });

  const ok = await s.run('land', 't1', '--strategy', 'merge');
  assert.equal(ok.code, 0, ok.err.join('\n'));
  assert.equal(getTask(db, 'p1', 'markdown', 'add-b')?.status, 'done');
  assert.equal(readFileSync(join(s.root, 'BACKLOG.md'), 'utf8'), backlog.replace('- [ ] **Add b.**', '- [x] **Add b.**'));
  assert.equal(git(s.root, 'log', '-1', '--format=%s'), 'backlog: tick add-b');
  assert.equal(ok.out.length, 2, ok.out.join('\n')); // landed, and the clean hint: nothing to say about the tick

  // a skipped tick is a `--` line, or in the JSON; the land stands
  const line = await s.run('land', 't2', '--strategy', 'ff');
  assert.equal(line.code, 0, line.err.join('\n'));
  assert.ok(line.out.includes('-- the backlog box for ghost was not ticked: no task with that key or title is in the file'), line.out.join('\n'));
  const json = await s.run('land', 't3', '--strategy', 'ff', '--json');
  assert.equal(json.code, 0, json.err.join('\n'));
  const answer = JSON.parse(json.out.join('\n'));
  assert.deepEqual(answer.notes, ['the backlog box for spook was not ticked: no task with that key or title is in the file']);
  assert.equal(answer.base, 'main');
  assert.equal(getTask(db, 'p1', 'markdown', 'spook')?.status, 'done');
});

test('land comments on the Jira issue of the card: with no connection it prints the note, and --json carries it', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('t1');
  s.commit(s.at('t1'), 'b.txt', 'b\n', 'add b');
  const db = openDb(join(s.data, 'lamproom.db'));
  upsertTasks(db, 'p1', 'jira', [{ importKey: 'kan-7', title: 'Seven', _hint: { titleSlug: 'seven' }, extras: { issueKey: 'KAN-7' } }], new Date());
  linkTaskRun(db, 'p1', 'jira', 'kan-7', { workspace: 't1', run: 'r1' });
  const ok = await s.run('land', 't1', '--strategy', 'merge');
  assert.equal(ok.code, 0, ok.err.join('\n'));
  assert.ok(ok.out.includes('-- Jira KAN-7 was not moved to done or commented on: Jira is not connected'), ok.out.join('\n'));
  assert.equal(getTask(db, 'p1', 'jira', 'kan-7')?.status, 'done', 'the land stands');

  await s.make('t2');
  s.commit(s.at('t2'), 'c.txt', 'c\n', 'add c');
  upsertTasks(db, 'p1', 'jira', [{ importKey: 'kan-8', title: 'Eight', _hint: { titleSlug: 'eight' }, extras: { issueKey: 'KAN-8' } }], new Date());
  linkTaskRun(db, 'p1', 'jira', 'kan-8', { workspace: 't2', run: 'r2' });
  const j = await s.run('land', 't2', '--strategy', 'merge', '--json');
  assert.deepEqual(JSON.parse(j.out.join('\n')).notes, ['Jira KAN-8 was not moved to done or commented on: Jira is not connected']);
});

test("land --dry-run applies the strategy's own rules: ff on a branch-only workspace, an empty --message and a squash that cancels out are refused, as land refuses them", async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('undo'); // a commit and the one that takes it back: their squash changes nothing
  s.commit(s.at('undo'), 'b.txt', 'b\n', 'add b');
  git(s.at('undo'), 'rm', '-q', 'b.txt');
  git(s.at('undo'), 'commit', '-qm', 'drop b');
  await s.make('gone'); // work on the branch, its folder deleted
  s.commit(s.at('gone'), 'c.txt', 'c\n', 'add c');
  rmSync(s.at('gone'), { recursive: true, force: true });
  git(s.root, 'worktree', 'prune');
  const head = git(s.root, 'rev-parse', 'HEAD');
  const cases: Array<[string[], string]> = [
    [['undo', '--strategy', 'squash'], "nothing to land: the task's changes cancel out"],
    [['gone', '--strategy', 'ff'], 'rebase needs the workspace folder; run the task again to bring it back, or pick another strategy'],
    [['gone', '--strategy', 'merge', '--message', ' '], 'the commit message is empty'],
  ];
  for (const [args, why] of cases) {
    const dry = await s.run('land', ...args, '--dry-run');
    assert.equal(dry.code, 1, args.join(' '));
    assert.ok(dry.out.includes(`no  ${why}`), dry.out.join('\n'));
    assert.deepEqual(dry.err, ['lr-workspace: landing would be refused; see the checks above']);
    const json = await s.run('land', ...args, '--dry-run', '--json');
    assert.equal(json.code, 1);
    assert.ok(JSON.parse(json.out.join('\n')).checks.some((c: { ok: boolean; text: string }) => !c.ok && c.text === why), json.out.join('\n'));
    const real = await s.run('land', ...args);
    assert.deepEqual([real.code, real.err], [1, [`lr-workspace: ${why}`]], args.join(' '));
  }
  assert.equal(git(s.root, 'rev-parse', 'HEAD'), head);
  // what land takes still passes
  for (const args of [['gone', '--strategy', 'merge'], ['undo', '--strategy', 'merge', '--message', 'Land undo'], ['undo', '--strategy', 'ff']]) {
    const ok = await s.run('land', ...args, '--dry-run');
    assert.deepEqual([ok.code, ok.out.at(-1)], [0, `-- lr/task-${args[0]} would land in main with no conflicts`], args.join(' '));
  }
});

test('list calls a squash-landed workspace landed, and one with commits still to land unmerged', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('done');
  s.commit(s.at('done'), 'b.txt', 'b\n', 'add b');
  await s.make('open');
  s.commit(s.at('open'), 'c.txt', 'c\n', 'add c');
  assert.equal((await s.run('land', 'done', '--strategy', 'squash')).code, 0);
  const r = await s.run('list');
  assert.ok(r.out.includes(`done  landed  +1/-1  lr/task-done  ${s.at('done')}`), r.out.join('\n'));
  assert.ok(r.out.includes(`open  unmerged  +1/-1  lr/task-open  ${s.at('open')}`), r.out.join('\n'));
  // --json is what New run's list gets (`/api/workspaces?landed=1`): the state, and `landed` on the one that has
  const rows = JSON.parse((await s.run('list', '--json')).out.join('\n')).rows as Array<{ id: string; state: string; landed?: true }>;
  assert.deepEqual(rows.map((x) => [x.id, x.state, x.landed]), [['done', 'unmerged', true], ['open', 'unmerged', undefined]]);
});

test('clean refuses a detached HEAD, as the page does', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('d1');
  git(s.root, 'checkout', '-q', '--detach');
  const r = await s.run('clean', 'd1');
  assert.deepEqual([r.code, r.err], [1, [`lr-workspace: ${s.root} is not on a branch; check out the branch tasks land in first`]]);
  assert.ok(existsSync(s.at('d1')));
});

/** A preview state file for task t1 of project p1, its process a `sleep` the test can see end. */
function livePreview(data: string, state: Partial<PreviewState> = {}) {
  const app = spawn('sleep', ['60']);
  mkdirSync(join(data, 'previews', 'p1'), { recursive: true });
  const file = join(data, 'previews', 'p1', 't1.json');
  writeFileSync(file, JSON.stringify({ pid: app.pid, state: 'ready', url: 'http://127.0.0.1:4321', startedAt: '', pidStart: processStart(app.pid!), filesAtStart: 0, ...state }));
  return { app, file };
}

test('preview: the usage line, an address once ready, --json without the pid check, and `starting…` when the app is slow', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('t1');
  assert.match((await s.run('preview', '--help')).out.join('\n'), /pnpm lr-workspace preview <task id> \[--stop\] \[--json\]/);
  assert.equal((await s.run('preview')).code, 2);
  const ready = (state: Partial<PreviewState>) => async () => {
    const { app } = livePreview(s.data, state);
    t.after(() => app.kill());
    return { ok: true as const, state: { pid: app.pid!, state: 'starting' as const, startedAt: '' } };
  };
  // a start that is ready by the time it is looked at
  const a = await s.runWith({ preview: { start: ready({}) } }, 'preview', 't1');
  assert.deepEqual([a.code, a.out], [0, ['-- preview of task t1: http://127.0.0.1:4321']]);
  // run again: the one running is shown, not started twice
  const again = await s.runWith({ preview: { start: () => assert.fail('started a second one') } }, 'preview', 't1', '--json');
  assert.equal(again.code, 0);
  assert.deepEqual(JSON.parse(again.out.join('')), { pid: JSON.parse(again.out.join('')).pid, state: 'ready', url: 'http://127.0.0.1:4321', startedAt: '', filesAtStart: 0 });
  rmSync(join(s.data, 'previews'), { recursive: true });
  // an app that has not answered after the wait
  const slow = await s.runWith({ preview: { start: ready({ state: 'starting', url: undefined }), waitMs: 300 } }, 'preview', 't1');
  assert.deepEqual([slow.code, slow.out], [0, ['starting… run again to see the address']]);
  rmSync(join(s.data, 'previews'), { recursive: true });
  // a refusal
  const no = await s.runWith({ preview: { start: async () => ({ ok: false, error: 'Set the app command in Settings → General' }) } }, 'preview', 't1');
  assert.deepEqual([no.code, no.err], [1, ['lr-workspace: Set the app command in Settings → General']]);
});

test('preview --stop stops it and says what it left; --json is { stopped }', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('t1');
  const stop = (leftFiles?: number) => async () => ({ stopped: true, ...(leftFiles && { leftFiles }) });
  const a = await s.runWith({ preview: { stop: stop(2) } }, 'preview', 't1', '--stop');
  assert.deepEqual(a.out, ['-- stopped the preview of task t1', '-- it left 2 files uncommitted in the workspace']);
  const j = await s.runWith({ preview: { stop: stop() } }, 'preview', 't1', '--stop', '--json');
  assert.deepEqual(JSON.parse(j.out.join('')), { stopped: true });
  const none = await s.runWith({ preview: { stop: async () => ({ stopped: false }) } }, 'preview', 't1', '--stop');
  assert.deepEqual([none.code, none.out], [0, ['-- no preview of task t1 is running']]);
  // one that outlived the wait is not "none running": it says so and exits 1
  const stuck = await s.runWith({ preview: { stop: async () => ({ stopped: false, running: true as const }) } }, 'preview', 't1', '--stop');
  assert.deepEqual([stuck.code, stuck.out, stuck.err], [1, [], ['lr-workspace: the preview of task t1 did not stop within 10 seconds; run --stop again']]);
});

test('land and clean stop the workspace\'s preview first', async (t) => {
  const s = setup();
  t.after(() => rmSync(s.base, { recursive: true, force: true }));
  await s.make('t1');
  s.commit(s.at('t1'), 'b.txt', 'b\n', 'add b');
  const a = livePreview(s.data);
  t.after(() => a.app.kill());
  const land = await s.run('land', 't1', '--strategy', 'merge', '--message', 'Land t1');
  assert.deepEqual([land.code, land.out[0]], [0, '-- stopped the preview of task t1']);
  assert.equal(alive(a.app.pid!), false);
  assert.equal(existsSync(a.file), false);
  const b = livePreview(s.data);
  t.after(() => b.app.kill());
  const clean = await s.run('clean', 't1');
  assert.deepEqual([clean.code, clean.out[0]], [0, '-- stopped the preview of task t1']);
  assert.equal(alive(b.app.pid!), false);
  assert.equal(existsSync(s.at('t1')), false);
});
