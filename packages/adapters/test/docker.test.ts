import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { dockerArgs, dockerExecHost } from '../src/exec/docker.ts';

const PROFILE = { tier: 'container' as const, image: 'alpine:latest', egressAllow: [] };
const noDocker = spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0 && 'docker is not running';

test('dockerArgs: offline, no capabilities, non-root, cwd at the same path, env by name only', () => {
  const a = dockerArgs({ ...PROFILE, limits: { memoryMb: 512 } }, 'sh', ['-c', 'x'], '/w', ['TOKEN']).join(' ');
  for (const part of ['--network none', '--cap-drop ALL', 'no-new-privileges', '--read-only', '--user 1000:1000', '--memory 512m', '-v /w:/w -w /w', '-e TOKEN --entrypoint sh alpine:latest -c x']) {
    assert.ok(a.includes(part), part);
  }
  assert.ok(!dockerArgs({ ...PROFILE, nonRoot: false }, 'sh', [], '/w', []).includes('--user'));
});

test('dockerArgs: every box is in the "lamproom" compose project, so Docker Desktop shows them as one entry', () => {
  assert.ok(dockerArgs(PROFILE, 'sh', [], '/w', []).join(' ').includes('--label com.docker.compose.project=lamproom'));
});

test('dockerArgs: the gvisor tier runs under runsc, the container tier does not', () => {
  const pair = (a: string[]) => a.some((x, i) => x === '--runtime' && a[i + 1] === 'runsc');
  assert.ok(pair(dockerArgs({ ...PROFILE, tier: 'gvisor' }, 'sh', [], '/w', [])));
  assert.ok(!pair(dockerArgs(PROFILE, 'sh', [], '/w', [])));
});

test('dockerArgs: a box on the proxy joins the run network under its name and publishes nothing', () => {
  const a = dockerArgs({ ...PROFILE, egressAllow: ['registry.npmjs.org'] }, 'x', [], '/w', [], [4096], { network: 'lr-net-1', name: 'lr-box-1-aaaaaa' }).join(' ');
  assert.ok(a.includes('--network lr-net-1') && a.includes('--name lr-box-1-aaaaaa'));
  assert.ok(!a.includes('-p ') && !a.includes('--network none'));
  assert.ok(a.includes('--label lamproom=proxy') && a.includes('--label com.docker.compose.project=lamproom') && !a.includes('lamproom=sandbox'));
});

test('dockerArgs refuses an allowlist without the run proxy', () => {
  assert.throws(() => dockerArgs({ ...PROFILE, egressAllow: ['api.anthropic.com'] }, 'sh', [], '/w', []), /egress proxy/);
  assert.throws(() => dockerArgs({ ...PROFILE, image: undefined }, 'sh', [], '/w', []), /no image/);
});

/** stdout and exit code of one spawn. */
function done(child: ChildProcessWithoutNullStreams): Promise<{ out: string; code: number | null }> {
  child.stdin.end();
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise((r) => child.on('close', (code) => r({ out, code })));
}

test('a box profile names its env, so a serialised exec host holds no value', () => {
  process.env.LR_PROBE = 'probe-value-123';
  try {
    const host = dockerExecHost({ tier: 'container', image: 'x', egressAllow: [], env: ['LR_PROBE'] });
    assert.ok(!JSON.stringify(host).includes('probe-value-123'));
  } finally {
    delete process.env.LR_PROBE;
  }
});

test('a container sees the folder, runs as 1000, has no network, and gets the env the caller added and the profile names', { skip: noDocker }, async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-docker-')));
  writeFileSync(join(dir, 'f.txt'), 'hello');
  process.env.LR_PROBE = 'probe-value-123';
  try {
    const host = dockerExecHost({ ...PROFILE, env: ['LR_PROBE'] });
    const script = 'cat f.txt; echo; id -u; echo "[$ADDED][$PATH_FROM_HOST][$LR_PROBE]"; wget -q -T 3 -O- http://example.com >/dev/null 2>&1 && echo online || echo offline';
    const { out, code } = await done(host.spawn('sh', ['-c', script], { cwd: dir, env: { ...process.env, ADDED: 'yes' } }));
    assert.equal(code, 0, out);
    assert.deepEqual(out.trim().split('\n'), ['hello', '1000', '[yes][][probe-value-123]', 'offline']);
  } finally {
    delete process.env.LR_PROBE;
  }
});

test('killing the docker client stops the container and what it started', { skip: noDocker }, async () => {
  const marker = `${300 + Math.floor(Math.random() * 1000) / 1000}`; // its own containers only: other test files run alpine too
  const child = dockerExecHost(PROFILE).spawn('sh', ['-c', `sleep ${marker} & sleep ${marker}`], { cwd: tmpdir() });
  const ended = done(child);
  await new Promise((r) => setTimeout(r, 1500));
  child.kill('SIGTERM');
  const { code } = await ended;
  assert.notEqual(code, 0);
  await new Promise((r) => setTimeout(r, 1000));
  const left = spawnSync('docker', ['ps', '--no-trunc', '--filter', 'status=running', '--format', '{{.Command}}'], { encoding: 'utf8' }).stdout;
  assert.ok(!left.includes(marker), 'its container is still running');
});

/** A stand-in `docker` that prints its argv and the token it was given. */
function fakeDocker(): string {
  const path = join(mkdtempSync(join(tmpdir(), 'lr-fake-docker-')), 'docker');
  writeFileSync(path, '#!/usr/bin/env node\nconsole.log(JSON.stringify({ argv: process.argv.slice(2), token: process.env.CLAUDE_CODE_OAUTH_TOKEN }));\n', { mode: 0o755 });
  return path;
}

const PROXY = {
  network: 'lr-net-ab12cd34',
  hostName: 'lr-proxy-ab12cd34',
  boxPrefix: 'lr-box-ab12cd34-',
  env: { CLAUDE_CODE_OAUTH_TOKEN: 'fake', HTTPS_PROXY: 'http://lr-proxy-ab12cd34:3128' },
  routes: { 'api.anthropic.com': 'http://lr-proxy-ab12cd34:8081' },
  inbound: { url: 'http://127.0.0.1:49152', token: 'tok' },
  forward: async (port: number) => {
    forwarded.push(port);
    return async () => {};
  },
};
const forwarded: number[] = [];

test('a proxied box gets the fake even when this machine and the caller hold the real token', async () => {
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'real';
  try {
    const host = dockerExecHost({ ...PROFILE, egressAllow: ['registry.npmjs.org'], env: ['CLAUDE_CODE_OAUTH_TOKEN'] }, { docker: fakeDocker(), proxy: PROXY });
    const { out } = await done(host.spawn('sh', [], { cwd: '/w', env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'real' } }));
    const seen = JSON.parse(out);
    assert.equal(seen.token, 'fake');
    assert.ok(seen.argv.some((x: string, i: number) => x === '-e' && seen.argv[i + 1] === 'CLAUDE_CODE_OAUTH_TOKEN'));
    assert.ok(!out.includes('real'));
  } finally {
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  }
});

test("endpoint names the box the last spawn started; expose asks the proxy; hostName and routes are the proxy's", async () => {
  const host = dockerExecHost({ ...PROFILE, egressAllow: ['registry.npmjs.org'] }, { docker: fakeDocker(), proxy: PROXY });
  await assert.rejects(host.endpoint!(4096), /no box/);
  const { out } = await done(host.spawn('sh', [], { cwd: '/w' }));
  const { argv } = JSON.parse(out);
  const name = argv[argv.indexOf('--name') + 1];
  assert.match(name, /^lr-box-ab12cd34-[0-9a-f]{6}$/);
  assert.deepEqual(await host.endpoint!(4096), { url: 'http://127.0.0.1:49152', headers: { 'x-lamproom-token': 'tok', 'x-lamproom-box': `${name}:4096` } });
  await host.expose!(11434);
  assert.deepEqual(forwarded, [11434]);
  assert.equal(host.hostName, 'lr-proxy-ab12cd34');
  assert.deepEqual(host.routes, PROXY.routes);
});

test('dockerArgs: a read-only mount below a hidden folder is still mounted, over the tmpfs that hides the rest', () => {
  const plugin = { source: '/app/data/skills/audit/abc', target: '/app/data/skills/audit/abc', readOnly: true };
  const a = dockerArgs({ ...PROFILE, hide: ['/app/data'], mounts: [{ source: '/app', target: '/app', readOnly: true }, plugin] }, 'sh', [], '/w', []).join(' ');
  assert.ok(a.includes('--tmpfs /app/data'), a);
  assert.ok(a.includes('-v /app/data/skills/audit/abc:/app/data/skills/audit/abc:ro'), a);
});

test('a box sees a plugin mounted below the hidden data folder, and nothing else of that folder', { skip: noDocker }, async () => {
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'lr-docker-app-')));
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'lr-docker-work-')));
  const plugin = join(app, 'data', 'skills', 'audit', 'abc');
  mkdirSync(plugin, { recursive: true });
  writeFileSync(join(plugin, 'SKILL.md'), 'audit');
  writeFileSync(join(app, 'data', 'api-key'), 'secret');
  const host = dockerExecHost({ ...PROFILE, hide: [join(app, 'data')], mounts: [{ source: app, target: app, readOnly: true }, { source: plugin, target: plugin, readOnly: true }] });
  const { out, code } = await done(host.spawn('sh', ['-c', `cat ${plugin}/SKILL.md; echo; ls ${app}/data`], { cwd: work }));
  assert.equal(code, 0, out);
  assert.deepEqual(out.trim().split('\n'), ['audit', 'skills']);
});
