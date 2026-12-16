import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dockerArgs } from '../src/exec/docker.ts';

// lamproom:kit (docker/kit.Dockerfile) mounted at /opt/lrkit must run Lamproom's programs in any Linux image.
const KIT = 'lamproom:kit';
const ok = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const noKit = !ok('docker', ['info']) ? 'docker is not running' : !ok('docker', ['image', 'inspect', KIT]) && `no ${KIT} image`;
// ponytail: "online" = this machine reaches github.com; then a box's failing ls-remote means bad certificates.
const online = !noKit && ok('git', ['ls-remote', 'https://github.com/git/git', 'HEAD']);

function imagePath(image: string): string {
  if (!ok('docker', ['image', 'inspect', image])) assert.equal(spawnSync('docker', ['pull', '-q', image]).status, 0, `pull ${image}`);
  const env: string[] = JSON.parse(spawnSync('docker', ['image', 'inspect', '--format', '{{json .Config.Env}}', image], { encoding: 'utf8' }).stdout) ?? [];
  return env.find((e) => e.startsWith('PATH='))?.slice(5) ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
}

function run(image: string, script: string): string {
  const r = spawnSync('docker', ['run', '--rm', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--user', '1000:1000', '-e', 'HOME=/tmp', '-e', `PATH=${imagePath(image)}:/opt/lrkit/bin`,
    '--mount', `type=image,source=${KIT},target=/opt/lrkit`, '--entrypoint', 'sh', image, '-c', script], { encoding: 'utf8' });
  return r.stdout + r.stderr;
}

for (const image of ['alpine:3.20', 'debian:bookworm-slim', 'python:3.12-slim']) {
  test(`the kit runs in ${image}`, { skip: noKit }, () => {
    // The box's env comes from the kit's env file, as Task 4's constant gives it to a real box.
    const out = run(image, `set -a && . /opt/lrkit/env && set +a && node -e "require('child_process').fork('/dev/null').on('exit',c=>console.log('fork',c))" && git --version && rg --version | head -1 && claude --version && opencode --version && pnpm --version && npm --version && bash -c 'echo bash ok' && echo "init[$(git init -q /tmp/r 2>&1)]" && git ls-remote https://github.com/git/git HEAD >/dev/null 2>&1; echo net=$?`);
    assert.match(out, /fork 0/, out);
    assert.match(out, /git version/, out);
    assert.match(out, /ripgrep/, out);
    assert.match(out, /Claude Code/, out);
    assert.match(out, /bash ok/, out); // also proves opencode, pnpm and npm exited 0 (the && chain)
    assert.match(out, /init\[\]/, out); // no "templates not found" warning
    if (online) assert.match(out, /net=0/, out);
  });
}

// The flags come from dockerArgs itself: this proves what a real box gets works.
test('a project on node:20: Lamproom node is the kit, the shell finds the image node; boxes share a home but not agent state', { skip: noKit }, () => {
  const image = 'node:20-slim';
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
  chmodSync(home, 0o777); // the box runs as uid 1000
  const profile = { tier: 'container' as const, image, egressAllow: [], kit: { path: imagePath(image) }, home };
  const box = (command: string, args: string[]) => {
    const r = spawnSync('docker', dockerArgs(profile, command, args, home, []), { encoding: 'utf8' });
    return r.stdout + r.stderr;
  };
  try {
    assert.match(box('sh', ['-c', 'node --version']), /^v20\./); // the image's node, found on PATH
    assert.match(box('node', ['--version']), /^v24\.11\.1/); // Lamproom's node, from the kit
    assert.equal(box('sh', ['-c', 'mkdir -p $HOME/cache && echo kept > $HOME/cache/x && echo secret > $HOME/.claude/token && echo wrote']).trim(), 'wrote');
    assert.match(box('claude', ['--version']), /Claude Code/);
    assert.match(box('sh', ['-c', 'cat $HOME/cache/x']), /kept/); // a second box sees the first one's files
    assert.equal(box('sh', ['-c', 'ls -A $HOME/.claude']), ''); // but not its agent state
    assert.doesNotMatch(box('sh', ['-c', 'ls -A $HOME']), /\.claude\.json/); // nor Claude's config file
    assert.equal(box('sh', ['-c', 'echo $HOME']).trim(), '/home/lamproom');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Real downloads, as a run's first build does them: the images keep Cargo's and Go's under / (read-only in a box), so
// dockerArgs points them into the home. Plain network here, not the run's proxy.
for (const [image, script, done] of [
  ['rust:1-slim', 'cargo new -q --vcs none t && cd t && echo \'itoa = "1"\' >> Cargo.toml && cargo build -q && ls $HOME/.cargo/registry >/dev/null && echo built', /built/],
  ['golang:1', 'mkdir g && cd g && go mod init x >/dev/null 2>&1 && go mod download github.com/google/uuid@v1.6.0 && ls $HOME/go/pkg/mod/github.com/google >/dev/null && echo got', /got/],
] as const) {
  test(`a ${image.split(':')[0]} project fetches its dependencies into the home`, { skip: noKit || (!online && 'offline'), timeout: 600_000 }, () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
    const work = realpathSync(mkdtempSync(join(tmpdir(), 'lr-work-')));
    chmodSync(home, 0o777);
    chmodSync(work, 0o777);
    const profile = { tier: 'container' as const, image, egressAllow: [], kit: { path: imagePath(image) }, home };
    try {
      const r = spawnSync('docker', dockerArgs(profile, 'sh', ['-c', script], work, [], [], { network: 'bridge', name: `lr-kit-test-${process.pid}` }), { encoding: 'utf8' });
      assert.match(r.stdout + r.stderr, done, r.stdout + r.stderr);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  });
}
