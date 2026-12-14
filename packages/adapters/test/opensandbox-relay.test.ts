import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess, ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { encodeFrame, FrameReader } from '../src/exec/opensandbox/frames.ts';
import { relayExecHost } from '../src/exec/opensandbox/relay-host.ts';

const RELAY = fileURLToPath(new URL('../src/exec/opensandbox/relay.cjs', import.meta.url));
const TOKEN = 'test-token';
const PROFILE = { tier: 'container' as const, egressAllow: [] };
let relay: ChildProcess;
let url: string;

/** A port free on loopback now. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

before(async () => {
  const port = await freePort();
  relay = spawn(process.execPath, [RELAY], { env: { ...process.env, RELAY_PORT: String(port), RELAY_TOKEN: TOKEN }, stdio: 'ignore' });
  url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('relay did not start');
});
after(() => relay.kill());

const host = (token = TOKEN) => relayExecHost({ connect: async () => ({ url }), token, profile: PROFILE });
const read = (s: NodeJS.ReadableStream) => {
  const out = { text: '' };
  s.on('data', (d) => (out.text += d));
  return out;
};
/** `p`, or a failure naming what it waited for: a dead relay must not hang the test run. */
const within = <T>(p: Promise<T>, what: string, ms = 10_000) => {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${ms / 1000} s waiting for ${what}`)), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
};
const closed = (c: ChildProcessWithoutNullStreams, what = 'the process to close') =>
  within(
    new Promise<{ code: number | null; signal: string | null; exit: [number | null, string | null] }>((resolve) => {
      let exit: [number | null, string | null] = [null, null];
      c.on('exit', (code, signal) => (exit = [code, signal]));
      c.on('close', (code, signal) => resolve({ code, signal, exit }));
    }),
    what,
  );
const until = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

test('frames round-trip across chunk boundaries', () => {
  const frames = [encodeFrame(1, Buffer.from('out')), encodeFrame(2, Buffer.alloc(0)), encodeFrame(3, Buffer.from('{"code":0}'))];
  const bytes = Buffer.concat(frames);
  const reader = new FrameReader();
  const got = [];
  for (const b of bytes) got.push(...reader.push(Buffer.from([b])));
  assert.deepEqual(got.map((f) => [f.type, f.payload.toString()]), [[1, 'out'], [2, ''], [3, '{"code":0}']]);
});

test('stdin reaches the process and stdout comes back live', async () => {
  // node, not `cat -n`: macOS's cat holds its output back when it writes to a pipe.
  const echo = "let n = 0; process.stdin.on('data', (d) => process.stdout.write(`${++n}\\t${d}`))";
  const c = host().spawn(process.execPath, ['-e', echo], { cwd: '/' });
  const out = read(c.stdout);
  c.stdin.write('first\n');
  await until(() => out.text.includes('first'));
  assert.equal(out.text.trim(), '1\tfirst');
  c.stdin.write('second\n');
  await until(() => out.text.includes('second'));
  c.stdin.end();
  await closed(c);
});

test('stderr and the exit code arrive separately', async () => {
  const c = host().spawn('sh', ['-c', 'echo out; echo err >&2; exit 3'], { cwd: '/' });
  const out = read(c.stdout);
  const err = read(c.stderr);
  const end = await closed(c);
  assert.equal(out.text.trim(), 'out');
  assert.equal(err.text.trim(), 'err');
  assert.deepEqual(end.exit, [3, null]);
  assert.deepEqual([end.code, end.signal], [3, null]);
  assert.equal(c.exitCode, 3);
});

test('kill() ends the remote process with its signal', async () => {
  const marker = `${30 + Math.floor(Math.random() * 1000) / 1000}`;
  const c = host().spawn('sleep', [marker], { cwd: '/' });
  await until(() => spawnSync('pgrep', ['-f', `sleep ${marker}`]).status === 0);
  const ended = closed(c);
  c.kill('SIGTERM');
  const end = await Promise.race([ended, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('no exit in 2 s')), 2000))]);
  assert.deepEqual(end.exit, [null, 'SIGTERM']);
  assert.notEqual(spawnSync('pgrep', ['-f', `sleep ${marker}`]).status, 0, 'the remote sleep is still running');
});

test('two children at once keep their streams apart', async () => {
  const loop = (l: string) => `for i in 1 2 3; do echo ${l}$i; sleep 0.1; done`;
  const a = host().spawn('sh', ['-c', loop('A')], { cwd: '/' });
  const b = host().spawn('sh', ['-c', loop('B')], { cwd: '/' });
  const [oa, ob] = [read(a.stdout), read(b.stdout)];
  await Promise.all([closed(a, 'child A to close'), closed(b, 'child B to close')]);
  assert.deepEqual(oa.text.trim().split('\n'), ['A1', 'A2', 'A3']);
  assert.deepEqual(ob.text.trim().split('\n'), ['B1', 'B2', 'B3']);
});

test('a wrong token is refused', async () => {
  const c = host('wrong').spawn('true', [], { cwd: '/' });
  const e = await within(new Promise<Error>((resolve) => c.on('error', resolve)), 'the refusal of a wrong token');
  assert.match(e.message, /403/);
});

test('stdin end closes the process stdin', async () => {
  const c = host().spawn('wc', ['-l'], { cwd: '/' });
  const out = read(c.stdout);
  c.stdin.write('a\nb\n');
  c.stdin.end();
  await closed(c);
  assert.equal(out.text.trim(), '2');
});

// Task 2: the reverse tunnel. The relay runs on this machine here, so "the box's" socket is a local path.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { startBroker } from '../../cli/src/ask/broker.ts';
import { askBroker } from '../../ask-user/src/broker-client.ts';

const quiet = { onQuestion() {}, onAnswer() {}, onWithdrawn() {}, onDone() {}, onInterrupt() {}, onParked() {}, onFailed() {} };
/** Short and real: a Unix socket path is limited to about 104 characters, and /tmp is a link on macOS. */
const sockDirs: string[] = [];
const sockDir = () => (sockDirs.push(realpathSync(mkdtempSync('/tmp/lr-t-'))), sockDirs.at(-1)!);
after(() => sockDirs.forEach((d) => rmSync(d, { recursive: true, force: true }))); // outside TMPDIR, so test-temp.mjs doesn't take them
const q = { id: 'a', prompt: 'a?', kind: 'text' as const };

async function tunnelled() {
  const dir = sockDir();
  const hostSock = join(dir, 'host.sock');
  const boxSock = join(dir, 'box', 'ask.sock');
  let n = 0;
  const broker = await startBroker(hostSock, async () => ({ a: `yes ${++n}` }), quiet);
  const tunnel = await host().tunnel!(boxSock, hostSock);
  return { boxSock, broker, tunnel };
}

test('a shim connection in the box reaches the host broker', async () => {
  const { boxSock, broker, tunnel } = await tunnelled();
  try {
    assert.deepEqual(await within(askBroker(boxSock, { questions: [q] }), 'the answer'), { answers: { a: 'yes 1' } });
  } finally {
    tunnel.close();
    await broker.close();
  }
});

test('three requests in a row each get their answer', async () => {
  const { boxSock, broker, tunnel } = await tunnelled();
  try {
    const got = [];
    for (let i = 0; i < 3; i++) got.push(await within(askBroker(boxSock, { questions: [q] }), `answer ${i + 1}`));
    assert.deepEqual(got, [{ answers: { a: 'yes 1' } }, { answers: { a: 'yes 2' } }, { answers: { a: 'yes 3' } }]);
  } finally {
    tunnel.close();
    await broker.close();
  }
});

test('close() stops listening', async () => {
  const { boxSock, broker, tunnel } = await tunnelled();
  tunnel.close();
  await new Promise((r) => setTimeout(r, 200));
  try {
    await assert.rejects(askBroker(boxSock, { questions: [q] }), /cannot reach the question broker/);
  } finally {
    await broker.close();
  }
});

test('a process whose host hangs up is killed in the box', async () => {
  const marker = `${40 + Math.floor(Math.random() * 1000) / 1000}`;
  const c = host().spawn('sleep', [marker], { cwd: '/' });
  c.on('error', () => {});
  await until(() => spawnSync('pgrep', ['-f', `sleep ${marker}`]).status === 0);
  (c as unknown as { sock: { destroy(): void } }).sock.destroy(); // the host side vanishes, as when lr-run-flow dies
  await until(() => spawnSync('pgrep', ['-f', `sleep ${marker}`]).status !== 0);
});

// Fix pass (final review).
const marker = (base: number) => `${base + Math.floor(Math.random() * 1000) / 1000}`;
const running = (m: string) => spawnSync('pgrep', ['-f', `sleep ${m}`]).status === 0;

test('stopping a process stops what it started, and the stop does not wait for them', async () => {
  const m = marker(50);
  const c = host().spawn('sh', ['-c', `sleep ${m} & sleep ${m}`], { cwd: '/' });
  await until(() => running(m));
  const ended = closed(c);
  c.kill('SIGTERM');
  await Promise.race([ended, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('no exit in 3 s')), 3000))]);
  await until(() => !running(m));
});

test('a host that hangs up takes the whole process group with it', async () => {
  const m = marker(60);
  const c = host().spawn('sh', ['-c', `sleep ${m} & sleep ${m}`], { cwd: '/' });
  c.on('error', () => {});
  await until(() => running(m));
  (c as unknown as { sock: { destroy(): void } }).sock.destroy();
  await until(() => !running(m));
});

test('a long command line starts: the spec does not travel in the URL', async () => {
  const big = 'x'.repeat(100_000);
  const c = host().spawn(process.execPath, ['-e', 'console.log(process.argv[1].length)', big], { cwd: '/' });
  const out = read(c.stdout);
  const end = await closed(c);
  assert.equal(end.code, 0);
  assert.equal(out.text.trim(), '100000');
});

test('a relayed child has no pid on this machine', async () => {
  const c = host().spawn('true', [], { cwd: '/' });
  assert.equal(c.pid, undefined);
  await closed(c);
});

test('bytes that arrive in the same chunk as the upgrade answer are not lost', async () => {
  // The relay pairs a waiting /listen upgrade with a shim that connected earlier, so its first bytes can follow the 101 at once.
  const { upgrade: open } = await import('../src/exec/opensandbox/relay-host.ts');
  const raw = createServer((s) => {
    s.once('data', () => s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nthe shim spoke first'));
  });
  await new Promise<void>((r) => raw.listen(0, '127.0.0.1', r));
  let sock: Awaited<ReturnType<typeof open>> | undefined;
  try {
    sock = await open({ connect: async () => ({ url: `http://127.0.0.1:${(raw.address() as AddressInfo).port}` }), token: TOKEN }, '/listen', { path: '/x' });
    const got = read(sock);
    await until(() => got.text.length >= 20);
    assert.equal(got.text, 'the shim spoke first');
  } finally {
    sock?.destroy();
    raw.close();
  }
});

// Deferred minors.
test('a malformed request is refused, and the relay keeps serving everyone else', async () => {
  const { upgrade: open } = await import('../src/exec/opensandbox/relay-host.ts');
  // /listen with no path, then a spawn whose spec is not JSON.
  await assert.rejects(open({ connect: async () => ({ url }), token: TOKEN }, '/listen', {}), /HTTP 400/);
  const bad = await open({ connect: async () => ({ url }), token: TOKEN }, '/spawn', {});
  bad.resume(); // read it, or its end is never seen
  bad.write(encodeFrame(6, Buffer.from('{not json')));
  await within(new Promise((r) => bad.once('close', r)), 'the relay to close a malformed request');
  const c = host().spawn('echo', ['still up'], { cwd: '/' });
  const out = read(c.stdout);
  await closed(c);
  assert.equal(out.text.trim(), 'still up');
});

test('a relay that stops answering ends the step instead of hanging it', async () => {
  const port = await freePort();
  const frozen = spawn(process.execPath, [RELAY], { env: { ...process.env, RELAY_PORT: String(port), RELAY_TOKEN: TOKEN, RELAY_PING_MS: '100' }, stdio: 'ignore' });
  try {
    const at = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100 && !(await fetch(at).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 50));
    const c = relayExecHost({ connect: async () => ({ url: at }), token: TOKEN, profile: PROFILE, idleMs: 1000 }).spawn('sleep', ['30'], { cwd: '/' });
    const err = new Promise<Error>((r) => c.on('error', r));
    await new Promise((r) => setTimeout(r, 500)); // pings arrive: not idle yet
    frozen.kill('SIGSTOP'); // the box goes half-dead: no close, no reset, just silence
    const e = await Promise.race([err, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('still waiting after 5 s')), 5000))]);
    assert.match(e.message, /stopped answering/);
  } finally {
    // Only this relay's own sleep: a machine-wide `pkill -f 'sleep 30$'` also ended other files' checks mid-test.
    spawnSync('pkill', ['-P', String(frozen.pid)]);
    frozen.kill('SIGCONT');
    frozen.kill('SIGKILL');
  }
});
