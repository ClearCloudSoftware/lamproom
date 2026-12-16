import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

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
