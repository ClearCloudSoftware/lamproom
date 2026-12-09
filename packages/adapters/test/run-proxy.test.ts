import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openRunProxy, pruneProxyNetworks } from '../src/exec/run-proxy.ts';
import type { RunProxy, RunProxyOptions } from '../src/exec/run-proxy.ts';

const exec = promisify(execFile);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAIN = fileURLToPath(new URL('../src/exec/egress-proxy-main.ts', import.meta.url));
const RUN_PROXY = new URL('../src/exec/run-proxy.ts', import.meta.url).href;
const PACKAGES = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const IMAGE = 'lamproom:cli';
const ok = (args: string[]) => spawnSync('docker', args, { stdio: 'ignore' }).status === 0;
const noDocker = !ok(['info']) ? 'docker is not running' : !ok(['image', 'inspect', IMAGE]) && `no ${IMAGE} image`;
const LABELS = ['--label', 'lamproom=proxy', '--label', 'com.docker.compose.project=lamproom'];

const listen = (s: net.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)));
async function freePort(): Promise<number> {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  return port;
}

/** Polls `find` until it gives something, at most `ms`. */
async function waitFor<T>(find: () => T | undefined, ms = 5000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const v = find();
    if (v !== undefined) return v;
  }
  throw new Error('timed out');
}

type Line = { kind?: string; id?: number; ok?: boolean; error?: string };

/** `node egress-proxy-main.ts` on this machine, with free ports and no routes. */
async function mainProcess() {
  const config = { connectPort: await freePort(), inboundPort: await freePort(), boxPrefix: 'lr-box-test-', egress: [], routes: [], forwardHost: '127.0.0.1', listenHost: '127.0.0.1', forwards: [] };
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [MAIN], {
    env: { ...process.env, LAMPROOM_PROXY_CONFIG: JSON.stringify(config), LAMPROOM_PROXY_TOKEN: 'test-token' },
  });
  const lines: Line[] = [];
  createInterface({ input: child.stdout }).on('line', (l) => lines.push(JSON.parse(l)));
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise<number | null>((r) => child.on('close', (code) => r(code)));
  await waitFor(() => lines.find((l) => l.kind === 'ready')).catch(() => assert.fail(`no ready: ${stderr}`));
  return {
    config,
    child,
    lines,
    exited,
    send: (line: unknown) => child.stdin.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`),
    reply: (id: number) => waitFor(() => lines.find((l) => l.id === id)),
  };
}

test('the main process says ready, answers each op with its id, and exits 0 when stdin ends', async () => {
  const p = await mainProcess();
  const port = await freePort();
  p.send({ id: 1, op: 'allow', hosts: ['x.test'] });
  p.send({ id: 2, op: 'forward', port });
  p.send({ id: 3, op: 'unforward', port });
  for (const id of [1, 2, 3]) assert.deepEqual(await p.reply(id), { id, ok: true });
  assert.equal(p.lines.length, 4, 'ready and three replies');
  p.child.stdin.end();
  assert.equal(await p.exited, 0);
});

test('the ops key, spent and flush are answered ok, and a key must be a non-empty string, set once', async () => {
  const p = await mainProcess();
  p.send({ id: 1, op: 'key', key: 'k'.repeat(64) });
  p.send({ id: 2, op: 'spent' });
  p.send({ id: 3, op: 'flush' });
  p.send({ id: 4, op: 'key', key: 'again' });
  p.send({ id: 5, op: 'key', key: '' });
  p.send({ id: 6, op: 'key' });
  for (const id of [1, 2, 3]) assert.deepEqual(await p.reply(id), { id, ok: true });
  for (const id of [4, 5, 6]) assert.equal((await p.reply(id)).ok, false, `line ${id}`);
  p.child.stdin.end();
  assert.equal(await p.exited, 0);
});

test('a bad control line gets ok:false and the proxy keeps running', async () => {
  const p = await mainProcess();
  p.send('not json');
  p.send({ id: 5, op: 'nope' });
  p.send({ id: 6, op: 'forward', port: p.config.connectPort });
  p.send({ id: 7, op: 'allow', hosts: 'x.test' });
  await waitFor(() => p.lines.find((l) => l.ok === false && l.id === undefined));
  for (const id of [5, 6, 7]) assert.equal((await p.reply(id)).ok, false, `line ${id}`);
  assert.match(String((await p.reply(6)).error), /its own port/);
  p.send({ id: 8, op: 'allow', hosts: ['ok.test'] });
  assert.deepEqual(await p.reply(8), { id: 8, ok: true });
  assert.equal(p.child.exitCode, null);
  p.child.stdin.end();
  assert.equal(await p.exited, 0);
});

test('a silent proxy lives on: with nothing sent for 17 s it still answers, and exits 0 only when stdin ends', { timeout: 25_000 }, async () => {
  const p = await mainProcess();
  await sleep(17_000);
  assert.equal(p.child.exitCode, null);
  p.send({ id: 1, op: 'allow', hosts: ['x.test'] });
  assert.deepEqual(await p.reply(1), { id: 1, ok: true });
  p.child.stdin.end();
  assert.equal(await p.exited, 0);
});

// Docker: each test removes what it made; `after` removes what a failure left.
const ids = new Set<string>();
const docker = (args: string[]) => spawnSync('docker', args, { encoding: 'utf8' }).stdout.trim();
after(() => {
  for (const id of ids) {
    const left = docker(['ps', '-aq', '--filter', `name=lr-proxy-${id}`, '--filter', `name=lr-box-${id}`]).split('\n').filter(Boolean);
    if (left.length) docker(['rm', '-f', ...left]);
    spawnSync('docker', ['network', 'rm', `lr-net-${id}`], { stdio: 'ignore' });
  }
});

async function open(extra: Partial<RunProxyOptions> = {}): Promise<RunProxy> {
  const rp = await openRunProxy({ image: IMAGE, packagesDir: PACKAGES, egress: [], credentials: [], models: {}, claudePrices: [], forwards: [], onEvent: () => {}, ...extra });
  ids.add(rp.id);
  return rp;
}

/** A server on this machine's loopback that answers `text` and hangs up. */
async function hostServer(text: string) {
  const server = net.createServer((s) => s.end(text));
  return { port: await listen(server), close: () => server.close() };
}

/** What a box of this run gets dialling each port on `host`: the first bytes back, or the error code. */
async function dialFromBox(rp: RunProxy, host: string, ports: number[]): Promise<string> {
  const script = `const net = require('net');
const dial = (p) => new Promise((r) => net.connect(p, ${JSON.stringify(host)}).on('data', (d) => r(String(d))).on('error', (e) => r(e.code)));
Promise.all(${JSON.stringify(ports)}.map(dial)).then((x) => console.log(x.join(' ')));`;
  const name = `${rp.boxPrefix}${randomBytes(3).toString('hex')}`;
  const { stdout } = await exec('docker', ['run', '--rm', '--network', rp.network, '--name', name, ...LABELS, '--entrypoint', 'node', IMAGE, '-e', script]);
  return stdout.trim();
}

test("a box reaches this machine's port only through a forward", { skip: noDocker }, async () => {
  const host = await hostServer('host-ok');
  const rp = await open();
  try {
    assert.equal(await dialFromBox(rp, rp.hostName, [host.port]), 'ECONNREFUSED');
    const unforward = await rp.forward(host.port);
    assert.equal(await dialFromBox(rp, rp.hostName, [host.port]), 'host-ok');
    assert.equal(await dialFromBox(rp, 'host.docker.internal', [host.port]), 'EAI_AGAIN');
    await unforward();
    assert.equal(await dialFromBox(rp, rp.hostName, [host.port]), 'ECONNREFUSED');
  } finally {
    await rp.close();
    host.close();
  }
});

test('the main process will not guess which address to listen on', { skip: noDocker }, async () => {
  // --network none: a container with no address but loopback.
  const config = { connectPort: 3128, inboundPort: 9000, boxPrefix: 'lr-box-test-', egress: [], routes: [], forwardHost: '127.0.0.1', forwards: [] };
  const r = spawnSync('docker', ['run', '--rm', '--network', 'none', ...LABELS, '-e', 'LAMPROOM_PROXY_CONFIG', '-v', `${PACKAGES}:${PACKAGES}:ro`, '--entrypoint', 'node', IMAGE, MAIN], {
    encoding: 'utf8',
    env: { ...process.env, LAMPROOM_PROXY_CONFIG: JSON.stringify(config) },
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /wants one network address at start, has none/);
});

/** Whether each port on `host` takes a connection, from a container started with `network` args: 'open' or the error code. */
async function probe(network: string[], host: string, ports: number[]): Promise<string> {
  const script = `const net = require('net');
const dial = (p) => new Promise((r) => { const s = net.connect(p, ${JSON.stringify(host)}).on('connect', () => (s.destroy(), r('open'))).on('error', (e) => r(e.code)); });
Promise.all(${JSON.stringify(ports)}.map(dial)).then((x) => console.log(x.join(' ')));`;
  const { stdout } = await exec('docker', ['run', '--rm', ...network, ...LABELS, '--entrypoint', 'node', IMAGE, '-e', script]);
  return stdout.trim();
}

test('a container on the default bridge reaches none of the proxy but inbound; a box of the run reaches it all', { skip: noDocker }, async () => {
  const host = await hostServer('host-ok');
  const rp = await open({ credentials: ['CLAUDE_CODE_OAUTH_TOKEN'], forwards: [host.port] });
  try {
    const ip = docker(['inspect', '--format', '{{.NetworkSettings.Networks.bridge.IPAddress}}', rp.hostName]);
    assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
    const ports = [3128, 8081, host.port, 9000];
    assert.equal(await probe([], ip, ports), 'ECONNREFUSED ECONNREFUSED ECONNREFUSED open');
    const box = ['--network', rp.network, '--name', `${rp.boxPrefix}${randomBytes(3).toString('hex')}`];
    assert.equal(await probe(box, rp.hostName, ports), 'open open open open');
  } finally {
    await rp.close();
    host.close();
  }
});

test('two forwards: closing one leaves the other and the start forwards working', { skip: noDocker }, async () => {
  const [a, b, c] = await Promise.all(['a', 'b', 'c'].map(hostServer));
  const rp = await open({ forwards: [a.port] });
  try {
    const closeB = await rp.forward(b.port);
    await rp.forward(c.port);
    const closeA = await rp.forward(a.port); // a step forwarding the start port too
    await closeB();
    await closeA();
    await closeA(); // twice is once
    assert.equal(await dialFromBox(rp, rp.hostName, [a.port, b.port, c.port]), 'a ECONNREFUSED c');
  } finally {
    await rp.close();
    for (const s of [a, b, c]) s.close();
  }
});

test('inbound reaches a box of this run by name', { skip: noDocker }, async () => {
  const rp = await open();
  const name = `${rp.boxPrefix}t`;
  try {
    const serve = "require('http').createServer((q, s) => s.end('box-ok')).listen(8123)";
    await exec('docker', ['run', '-d', '--rm', '--name', name, '--network', rp.network, ...LABELS, '--entrypoint', 'node', IMAGE, '-e', serve]);
    const get = (token: string) => fetch(rp.inbound.url, { headers: { 'x-lamproom-token': token, 'x-lamproom-box': `${name}:8123` } });
    let body = '';
    for (let i = 0; i < 50 && body !== 'box-ok'; i++, await sleep(200)) body = await get(rp.inbound.token).then((r) => r.text(), () => '');
    assert.equal(body, 'box-ok');
    assert.equal((await get('wrong')).status, 403);
  } finally {
    spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
    await rp.close();
  }
});

test("a box's env and routes name the proxy and the fakes; an unset credential is missing; close() leaves no container and no network", { skip: noDocker }, async (t) => {
  const saved = { a: process.env.CLAUDE_CODE_OAUTH_TOKEN, o: process.env.OPENROUTER_API_KEY };
  t.after(() => {
    for (const [k, v] of [['CLAUDE_CODE_OAUTH_TOKEN', saved.a], ['OPENROUTER_API_KEY', saved.o]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'real-probe-value';
  delete process.env.OPENROUTER_API_KEY;
  const rp = await open({ credentials: ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENROUTER_API_KEY'] });
  const h = rp.hostName;
  assert.deepEqual(rp.missing, ['OPENROUTER_API_KEY']);
  assert.deepEqual(rp.routes, { 'api.anthropic.com': `http://${h}:8081`, 'openrouter.ai': `http://${h}:8082` });
  assert.equal(rp.env.HTTPS_PROXY, `http://${h}:3128`);
  assert.equal(rp.env.http_proxy, `http://${h}:3128`);
  assert.ok(rp.env.NO_PROXY.split(',').includes(h) && rp.env.no_proxy === rp.env.NO_PROXY);
  assert.equal(rp.env.ANTHROPIC_BASE_URL, `http://${h}:8081`);
  assert.match(rp.env.CLAUDE_CODE_OAUTH_TOKEN, /^sk-ant-oat01-0{86}$/);
  assert.match(rp.env.OPENROUTER_API_KEY, /^sk-or-v1-0{64}$/);
  assert.equal(rp.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, '1');
  assert.equal(rp.env.NODE_USE_ENV_PROXY, '1');
  assert.ok(!JSON.stringify(rp).includes('real-probe-value'));
  assert.ok(!docker(['inspect', '--format', '{{json .Args}}', h]).includes('real-probe-value'), 'the value is not in argv');
  await rp.close();
  assert.equal(docker(['ps', '-aq', '--filter', `name=${rp.hostName}`]), '');
  assert.equal(docker(['network', 'ls', '-q', '--filter', `name=${rp.network}`]), '');
});

test("a step run's env and routes carry its tag, the key is in no env and no argv, and spent() and flush() are answered", { skip: noDocker }, async (t) => {
  const saved = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  t.after(() => (saved === undefined ? delete process.env.CLAUDE_CODE_OAUTH_TOKEN : (process.env.CLAUDE_CODE_OAUTH_TOKEN = saved)));
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'real-probe-value';
  const rp = await open({ credentials: ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENROUTER_API_KEY'] });
  try {
    const h = rp.hostName;
    const tag = /^\/s\/3-([0-9a-f]{8})$/.exec(new URL(rp.routesFor(3)['api.anthropic.com']).pathname)?.[1];
    assert.ok(tag, 'a tag of 8 hex characters');
    assert.deepEqual(rp.routesFor(3), { 'api.anthropic.com': `http://${h}:8081/s/3-${tag}`, 'openrouter.ai': `http://${h}:8082/s/3-${tag}` });
    assert.equal(rp.envFor(3).ANTHROPIC_BASE_URL, `http://${h}:8081/s/3-${tag}`);
    assert.deepEqual({ ...rp.envFor(3), ANTHROPIC_BASE_URL: rp.env.ANTHROPIC_BASE_URL }, rp.env);
    // each run has its own tag, the same run the same one, and the untagged env and routes are unchanged
    assert.notEqual(rp.routesFor(4)['api.anthropic.com'], rp.routesFor(3)['api.anthropic.com']);
    assert.deepEqual(rp.routesFor(3), rp.routesFor(3));
    assert.equal(rp.env.ANTHROPIC_BASE_URL, `http://${h}:8081`);
    // neither the tag nor the HMAC key it comes from is in the proxy container's config (env and argv): the key reaches it over stdin
    assert.ok(!docker(['inspect', '--format', '{{json .Config}}', h]).includes(tag), 'no tag in the container config');
    await rp.flush();
    await rp.spent();
    await rp.flush();
  } finally {
    await rp.close();
  }
});

test('the proxy runs with no capabilities, a read-only root, no new privileges and the sandbox user; its Anthropic route checks bodies', { skip: noDocker }, async () => {
  const rp = await open({ credentials: ['CLAUDE_CODE_OAUTH_TOKEN'] });
  try {
    const host = JSON.parse(docker(['inspect', '--format', '{{json .HostConfig}}', rp.hostName])) as { CapDrop: string[]; ReadonlyRootfs: boolean; SecurityOpt: string[] };
    const config = JSON.parse(docker(['inspect', '--format', '{{json .Config}}', rp.hostName])) as { User: string; Env: string[] };
    assert.deepEqual(host.CapDrop.map((c) => c.toUpperCase()), ['ALL']);
    assert.equal(host.ReadonlyRootfs, true);
    assert.ok(host.SecurityOpt.includes('no-new-privileges'), host.SecurityOpt.join());
    assert.equal(config.User, '1000:1000');
    const proxyConfig = JSON.parse(config.Env.find((e) => e.startsWith('LAMPROOM_PROXY_CONFIG='))!.slice('LAMPROOM_PROXY_CONFIG='.length));
    assert.deepEqual(proxyConfig.routes[0].forbid, { keys: ['mcp_servers'], tools: ['web_fetch'] });
  } finally {
    await rp.close();
  }
});

test('onExit hears a proxy that stops on its own, and not the stop close() makes', { skip: noDocker }, async () => {
  const heard: string[] = [];
  const closed = await open({ onExit: (e) => heard.push(e) });
  await closed.close();
  const killed = await open({ onExit: (e) => heard.push(e) });
  try {
    docker(['kill', killed.hostName]);
    await waitFor(() => heard[0], 10_000);
    assert.equal(heard.length, 1);
    await assert.rejects(killed.allow(['x.test']), /the proxy exited/);
  } finally {
    await killed.close();
  }
});

test('a killed lr-run-flow takes its proxy with it, and the next start prunes the network', { skip: noDocker }, async () => {
  const code = `import { openRunProxy } from ${JSON.stringify(RUN_PROXY)};
const rp = await openRunProxy({ image: ${JSON.stringify(IMAGE)}, packagesDir: ${JSON.stringify(PACKAGES)}, egress: [], credentials: [], models: {}, claudePrices: [], forwards: [], onEvent() {} });
console.log(rp.id);
setInterval(() => {}, 1e6);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const id = await new Promise<string>((resolve, reject) => {
    createInterface({ input: child.stdout! }).once('line', resolve);
    child.once('close', () => reject(new Error('the child exited before opening a proxy')));
  });
  ids.add(id);
  child.kill('SIGKILL');
  await waitFor(() => (docker(['ps', '-aq', '--filter', `name=lr-proxy-${id}`]) === '' ? true : undefined), 20_000);
  assert.notEqual(docker(['network', 'ls', '-q', '--filter', `name=lr-net-${id}`]), '', 'the network outlives the run');
  await pruneProxyNetworks('docker', '0s');
  assert.equal(docker(['network', 'ls', '-q', '--filter', `name=lr-net-${id}`]), '');
});

test("killing only the docker run client ends the proxy's container", { skip: noDocker || (process.platform === 'win32' && 'needs pgrep') }, async () => {
  const rp = await open();
  try {
    assert.notEqual(docker(['ps', '-q', '--filter', `name=${rp.hostName}`]), '', 'the proxy container runs');
    // The `docker run` client is the one process whose command line names this container.
    const client = spawnSync('pgrep', ['-f', `docker run .*--name ${rp.hostName}`], { encoding: 'utf8' }).stdout.trim().split('\n')[0];
    assert.ok(client, 'the docker run client is found');
    process.kill(Number(client), 'SIGKILL');
    await waitFor(() => (docker(['ps', '-aq', '--filter', `name=lr-proxy-${rp.id}`]) === '' ? true : undefined), 5000);
  } finally {
    await rp.close();
  }
});
