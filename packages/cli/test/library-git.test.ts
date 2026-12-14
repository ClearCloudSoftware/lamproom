import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloneAt, gitUrlProblem, remoteHead } from '../src/library-git.ts';

const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const SKILL = '---\nname: echo\n---\nSay it back.\n';

/** A repo holding one skill, committed twice; its temp base, its folder and its HEAD. */
function repo() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-libgit-')));
  const dir = join(base, 'lr-echo');
  mkdirSync(join(dir, 'skills', 'echo'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['commit.gpgsign', 'false']]) git(dir, 'config', k, v);
  writeFileSync(join(dir, 'skills', 'echo', 'SKILL.md'), SKILL);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'one');
  writeFileSync(join(dir, 'two.txt'), '2');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'two');
  return { base, dir, head: git(dir, 'rev-parse', 'HEAD') };
}

test('gitUrlProblem takes https, ssh, scp-style and file URLs and refuses the rest', () => {
  for (const ok of ['https://github.com/acme/lr-audit.git', 'ssh://git@github.com/acme/lr-audit', 'git@github.com:acme/lr-audit.git', 'file:///Users/me/skills']) {
    assert.equal(gitUrlProblem(ok), undefined, ok);
  }
  for (const bad of ['', 'http://example.com/a.git', 'ext::sh -c touch% /tmp/x', '--upload-pack=touch /tmp/x', '/Users/me/skills', 'fd::17', 'https://github.com/acme/a b']) {
    assert.match(gitUrlProblem(bad) ?? '', /not a git URL Lamproom can clone/, bad);
  }
});

test('cloneAt checks out the default branch one commit deep, returns its commit, and keeps no .git', async () => {
  const r = repo();
  const dest = join(r.base, 'out', 'plugin'); // its parent does not exist yet
  assert.equal(await cloneAt(`file://${r.dir}`, dest), r.head);
  assert.equal(readFileSync(join(dest, 'skills', 'echo', 'SKILL.md'), 'utf8'), SKILL);
  assert.ok(!existsSync(join(dest, '.git')));
});

test('adding a plugin runs the real git, and no program the plugin repo ships, with `.` first on PATH', { skip: process.platform === 'win32' && 'PATH is left as it is on Windows' }, async (t) => {
  const r = repo();
  const ran = (name: string) => join(r.base, `ran-${name}`);
  const plant = (name: string, then: string) => writeFileSync(join(r.dir, name), `#!/bin/sh\ntouch '${ran(name)}'\n${then}\n`, { mode: 0o755 });
  plant('git', 'echo 0000000000000000000000000000000000000000'); // what `rev-parse HEAD` in the fresh clone would print
  plant('lr-filter', 'cat'); // git starts a filter from the clone's work tree as it checks a file out, as it does git-lfs
  writeFileSync(join(r.dir, '.gitattributes'), 'two.txt filter=planted\n');
  git(r.dir, 'add', '.');
  git(r.dir, 'commit', '-qm', 'plant');
  const head = git(r.dir, 'rev-parse', 'HEAD'); // before PATH changes: the planted git is in r.dir
  const config = join(r.base, 'gitconfig');
  writeFileSync(config, '[filter "planted"]\n\tsmudge = lr-filter\n'); // the person's own config names the program, as `git lfs install` does
  const saved = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
  Object.assign(process.env, { PATH: `.:${saved.PATH}`, GIT_CONFIG_GLOBAL: config });
  const got = await cloneAt(`file://${r.dir}`, join(r.base, 'out'));
  assert.deepEqual(['git', 'lr-filter'].filter((n) => existsSync(ran(n))), [], 'a program the plugin repo ships ran');
  assert.equal(got, head);
});

test('remoteHead reads the remote HEAD without cloning, and sees a new commit', async () => {
  const r = repo();
  assert.equal(await remoteHead(`file://${r.dir}`), r.head);
  writeFileSync(join(r.dir, 'three.txt'), '3');
  git(r.dir, 'add', '.');
  git(r.dir, 'commit', '-qm', 'three');
  assert.equal(await remoteHead(`file://${r.dir}`), git(r.dir, 'rev-parse', 'HEAD'));
});

test("a missing or unreachable remote fails fast with git's reason, and cloneAt leaves no folder", async () => {
  const r = repo();
  const dest = join(r.base, 'gone');
  await assert.rejects(cloneAt('file:///nowhere/at/all', dest), /does not appear to be a git repository/);
  assert.ok(!existsSync(dest));
  await assert.rejects(remoteHead('file:///nowhere/at/all'), /does not appear to be a git repository/);
  const started = Date.now();
  await assert.rejects(remoteHead('https://127.0.0.1:9/x.git')); // nothing listens on port 9: refused at once, never a prompt
  assert.ok(Date.now() - started < 10_000);
});

test('an ssh remote that refuses fails with ssh\'s reason and never prompts', async () => {
  const started = Date.now();
  await assert.rejects(remoteHead('ssh://git@127.0.0.1:9/x.git'), /Connection refused/);
  assert.ok(Date.now() - started < 10_000);
});

test('cloneAt refuses a folder that already exists and leaves what is in it', async () => {
  const r = repo();
  const dest = join(r.base, 'taken');
  mkdirSync(dest);
  writeFileSync(join(dest, 'mine.txt'), 'keep');
  await assert.rejects(cloneAt(`file://${r.dir}`, dest), /already exists/);
  assert.equal(readFileSync(join(dest, 'mine.txt'), 'utf8'), 'keep');
});
