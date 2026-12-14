import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { ApprovalCall, ExecHost, NormalizedEvent, RunSpec } from '@lamproom/core';
import { OpencodeProvider } from '../src/agent/opencode/provider.ts';
import { startServer } from '../src/agent/opencode/server.ts';
import { hostExecHost } from '../src/exec/host.ts';

// This file's own temp folder: other test files (each its own process) make `lr-oc-*` folders in the shared one,
// and the check that the provider leaves none behind would see theirs. The provider and the fake read TMPDIR per call.
const ownTmp = mkdtempSync(join(tmpdir(), 'lrtest-tmp-'));
process.env.TMPDIR = ownTmp;
process.env.TEMP = ownTmp; // os.tmpdir() reads TEMP and TMP on Windows
process.env.TMP = ownTmp;

/** Temp folders made by this file's tests, removed once they are done. */
const temps: string[] = [ownTmp];
after(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));
function tempDir(prefix: string) {
  const dir = mkdtempSync(prefix);
  temps.push(dir);
  return dir;
}

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const FAKE = fixture('fake-opencode.mjs');

type Logged = { env?: Record<string, string | undefined>; method?: string; path?: string; body: Record<string, unknown> };

/** A fake server scripted with `script`; `requests()` reads what it saw. */
function setup(script: object[], extraEnv: Record<string, string> = {}) {
  const dir = tempDir(join(tmpdir(), 'lrtest-'));
  writeFileSync(join(dir, 'script.json'), JSON.stringify(script));
  const log = join(dir, 'log.jsonl');
  writeFileSync(log, '');
  const env = { ...process.env, FAKE_OPENCODE_SCRIPT: join(dir, 'script.json'), FAKE_OPENCODE_LOG: log, ...extraEnv };
  const lines = () =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Logged);
  const spec: RunSpec = { prompt: { preamble: 'say hi', inputs: [], outputs: [], closing: 'stop' }, model: 'default', cwd: dir };
  return {
    spec,
    env,
    provider: (opencodePath = FAKE) => new OpencodeProvider({ models: { default: 'fake/m1' }, opencodePath, env }),
    requests: () => lines().filter((l) => l.method),
    envLine: () => lines().find((l) => l.env)!.env!,
    serverPid: () => (lines().find((l) => l.env) as { pid?: number } | undefined)?.pid,
  };
}

const userMsg = { type: 'message.updated', properties: { sessionID: '$SESSION', info: { id: 'm0', sessionID: '$SESSION', role: 'user' } } };
const userText = {
  type: 'message.part.updated',
  properties: { sessionID: '$SESSION', part: { id: 'p0', sessionID: '$SESSION', messageID: 'm0', type: 'text', text: 'say hi', time: { start: 1, end: 2 } } },
};
const text = {
  type: 'message.part.updated',
  properties: { sessionID: '$SESSION', part: { id: 'p1', sessionID: '$SESSION', messageID: 'm1', type: 'text', text: 'hi', time: { start: 1, end: 2 } } },
};
const step = (cost: number, id = 'sf1', reason = 'stop') => ({
  type: 'message.part.updated',
  properties: {
    sessionID: '$SESSION',
    part: { id, sessionID: '$SESSION', messageID: 'm1', type: 'step-finish', reason, cost, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
  },
});
const idle = { type: 'session.idle', properties: { sessionID: '$SESSION' } };
const asked = (id: string, sessionID: string, permission: string) => ({
  type: 'permission.asked',
  properties: { id, sessionID, permission, patterns: ['*'], metadata: {}, always: [] },
});

const askedWith = (id: string, permission: string, patterns: string[], metadata: Record<string, unknown> = {}) => ({
  type: 'permission.asked',
  properties: { id, sessionID: '$SESSION', permission, patterns, metadata, always: [] },
});

async function drain(events: AsyncIterable<NormalizedEvent>) {
  const out: NormalizedEvent[] = [];
  for await (const ev of events) out.push(ev);
  return out;
}

test('runs a scripted session end to end', async () => {
  const { spec, provider, requests } = setup([userMsg, userText, text, step(0.01), idle]);
  const run = provider().launch(spec);
  const events = await drain(run.events);
  assert.deepEqual(
    events.map((e) => e.type),
    ['system', 'assistant_text', 'usage', 'result'],
  );
  assert.equal(await run.sessionId, 'ses_fake1');
  assert.ok((await run.pid) > 0);
  const res = await run.result;
  assert.equal(res.exitCode, 0);
  assert.equal(res.error, undefined);
  assert.equal(res.usage.costUsd, 0.01);
  const reqs = requests();
  assert.ok(Array.isArray(reqs.find((r) => r.method === 'POST' && r.path === '/session')!.body.permission));
  const prompt = reqs.find((r) => r.path === '/session/ses_fake1/prompt_async')!.body;
  assert.deepEqual(prompt.model, { providerID: 'fake', modelID: 'm1' });
  assert.equal(prompt.agent, 'build');
});

test('passes effort as a variant the model has', async () => {
  const { spec, provider, requests } = setup([idle]);
  await provider().launch({ ...spec, effort: 'high' }).result;
  assert.equal(requests().find((r) => r.path === '/session/ses_fake1/prompt_async')!.body.variant, 'high');
});

test('an effort the model has no variant for runs without it, with a warning', async () => {
  const { spec, provider, requests } = setup([idle]);
  const events = await drain(provider().launch({ ...spec, effort: 'low' }).events);
  const warnings = events.filter((e) => e.type === 'warning');
  assert.equal(warnings.length, 1);
  assert.match((warnings[0] as { message: string }).message, /no low variant/);
  assert.equal('variant' in requests().find((r) => r.path === '/session/ses_fake1/prompt_async')!.body, false);
});

test('answers permission requests per mode', async () => {
  const child = { type: 'session.created', properties: { sessionID: 'ses_child', info: { id: 'ses_child', parentID: '$SESSION' } } };
  const script = [child, asked('per_1', '$SESSION', 'bash'), asked('per_2', 'ses_child', 'edit'), idle];

  const strict = setup(script);
  assert.equal((await strict.provider().launch(strict.spec).result).error, undefined);
  const rejected = strict.requests().filter((r) => r.path?.startsWith('/permission/'));
  assert.deepEqual(
    rejected.map((r) => [r.path, r.body]),
    [
      ['/permission/per_1/reply', { reply: 'reject', message: 'Not permitted in this headless run.' }],
      ['/permission/per_2/reply', { reply: 'reject', message: 'Not permitted in this headless run.' }],
    ],
  );

  const bypass = setup(script);
  await bypass.provider().launch({ ...bypass.spec, permissionMode: 'bypassPermissions' }).result;
  assert.deepEqual(
    bypass.requests().filter((r) => r.path?.startsWith('/permission/')).map((r) => r.body),
    [{ reply: 'once' }, { reply: 'once' }],
  );
});

test('resume with fork forks and re-applies permissions', async () => {
  const { spec, provider, requests } = setup([idle]);
  const run = provider().launch({ ...spec, resume: { sessionId: 'ses_old', fork: true } });
  assert.equal(await run.sessionId, 'ses_fork1');
  await run.result;
  const reqs = requests();
  assert.ok(reqs.some((r) => r.method === 'POST' && r.path === '/session/ses_old/fork'));
  assert.ok(Array.isArray(reqs.find((r) => r.method === 'PATCH' && r.path === '/session/ses_fork1')!.body.permission));
  assert.ok(!reqs.some((r) => r.method === 'POST' && r.path === '/session'));
});

test('budget cap aborts the session', async () => {
  const { spec, provider, requests } = setup([step(0.5, 'a'), step(0.5, 'b'), { hold: true }]);
  const res = await provider().launch({ ...spec, limits: { maxBudgetUsd: 0.6 } }).result;
  assert.equal(res.error, 'max_budget: spent $1.00 of $0.60');
  assert.ok(requests().some((r) => r.path === '/session/ses_fake1/abort'));
});

test('reaching the step limit fails the run', async () => {
  // The agent still wanted tools after step 1; OpenCode made step 2 its last.
  const { spec, provider } = setup([step(0.01, 'a', 'tool-calls'), step(0.01, 'b'), idle]);
  const run = provider().launch({ ...spec, limits: { maxTurns: 2 } });
  const events = await drain(run.events);
  const res = await run.result;
  assert.equal(res.error, 'max_turns: reached the limit of 2 steps');
  assert.equal(res.exitCode, 1);
  const types = events.map((e) => e.type);
  assert.ok(types.indexOf('error') < types.indexOf('result'), 'error comes before the result');
});

test('a run that ends under the step limit succeeds', async () => {
  const { spec, provider } = setup([step(0.01, 'a'), idle]);
  const res = await provider().launch({ ...spec, limits: { maxTurns: 2 } }).result;
  assert.equal(res.error, undefined);
  assert.equal(res.exitCode, 0);
});

test('a run that finishes on exactly its last step succeeds', async () => {
  const { spec, provider } = setup([step(0.01, 'a'), idle]);
  const res = await provider().launch({ ...spec, limits: { maxTurns: 1 } }).result;
  assert.equal(res.error, undefined);
});

test('subagent steps do not count toward the step limit', async () => {
  const child = { type: 'session.created', properties: { sessionID: 'ses_child', info: { id: 'ses_child', parentID: '$SESSION' } } };
  const childStep = (id: string) => {
    const s = step(0.01, id);
    return { ...s, properties: { sessionID: 'ses_child', part: { ...s.properties.part, sessionID: 'ses_child' } } };
  };
  const { spec, provider } = setup([child, childStep('c1'), childStep('c2'), step(0.01, 'a', 'tool-calls'), idle]);
  const res = await provider().launch({ ...spec, limits: { maxTurns: 2 } }).result;
  assert.equal(res.error, undefined);
});

test('stop() aborts the session and settles as stopped', { timeout: 10_000 }, async () => {
  const { spec, provider, requests } = setup([{ hold: true }]);
  const run = provider().launch(spec);
  await run.sessionId;
  run.stop();
  const res = await run.result;
  assert.equal(res.exitCode, 130);
  assert.equal(res.error, 'stopped');
  assert.ok(requests().some((r) => r.path === '/session/ses_fake1/abort'));
});

test('a stopped run keeps the usage reported so far', { timeout: 10_000 }, async () => {
  const { spec, provider } = setup([step(0.25, 'a'), { hold: true }]);
  const run = provider().launch(spec);
  for await (const ev of run.events) if (ev.type === 'usage') run.stop();
  const res = await run.result;
  assert.equal(res.exitCode, 130);
  assert.equal(res.usage.costUsd, 0.25);
  assert.equal(res.usage.input, 10);
});

test('isolates the server from personal config', async () => {
  const { spec, provider, envLine } = setup([idle]);
  await provider().launch({ ...spec, guards: { writeRoots: [spec.cwd] } }).result;
  const env = envLine();
  assert.ok(env.XDG_CONFIG_HOME!.startsWith(join(tmpdir(), 'lr-oc-')));
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1');
  assert.equal(env.OPENCODE_DISABLE_CLAUDE_CODE, '1');
  assert.ok(env.LAMPROOM_GUARDS);
  assert.match(JSON.parse(env.OPENCODE_CONFIG_CONTENT!).plugin[0], /guard-plugin\.ts$/);
  assert.equal(existsSync(env.XDG_CONFIG_HOME!), false);
});

test('listModels lists the server\'s models, then stops it and removes its config home', async () => {
  const { provider, envLine, serverPid } = setup([]);
  assert.deepEqual(await provider().listModels(), [{ id: 'fake/m1', name: undefined, efforts: ['high'] }]);
  const env = envLine();
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1');
  assert.equal(existsSync(env.XDG_CONFIG_HOME!), false);
  assert.throws(() => process.kill(serverPid()!, 0), 'the server is gone');
});

test('an aborted listing stops the server that holds it, though garbage is collected meanwhile', { timeout: 10_000 }, async () => {
  const { provider, envLine, serverPid, requests } = setup([], { FAKE_HOLD_PROVIDERS: '1' });
  const ac = new AbortController();
  const listing = provider().listModels(ac.signal);
  while (!requests().some((r) => r.path === '/config/providers')) await new Promise((r) => setTimeout(r, 20));
  // A collection while the server held the request once lost the abort, and the listing waited five minutes.
  setFlagsFromString('--expose-gc');
  runInNewContext('gc')();
  ac.abort();
  await assert.rejects(listing, { name: 'AbortError' });
  assert.throws(() => process.kill(serverPid()!, 0), 'the server is gone');
  assert.equal(existsSync(envLine().XDG_CONFIG_HOME!), false);
});

test('a stop while the event stream connects is not lost, though garbage is collected meanwhile', { timeout: 10_000 }, async () => {
  const { spec, provider, requests } = setup([idle], { FAKE_HOLD_EVENT: '1' });
  const run = provider().launch(spec);
  while (!requests().some((r) => r.path === '/event')) await new Promise((r) => setTimeout(r, 20));
  // A collection while the server held the request once lost the stop, and the run waited five minutes.
  setFlagsFromString('--expose-gc');
  runInNewContext('gc')();
  run.stop();
  const res = await run.result;
  assert.equal(res.error, 'stopped');
});

test('two concurrent runs get separate servers', async () => {
  const a = setup([text, idle]);
  const b = setup([text, idle]);
  const [ra, rb] = [a.provider().launch(a.spec), b.provider().launch(b.spec)];
  const [resA, resB] = await Promise.all([ra.result, rb.result]);
  assert.equal(resA.exitCode, 0);
  assert.equal(resB.exitCode, 0);
  assert.notEqual(await ra.pid, await rb.pid);
  assert.notEqual(a.envLine().XDG_CONFIG_HOME, b.envLine().XDG_CONFIG_HOME);
});

test('cleans up the config dir on failure', async () => {
  const ours = () => new Set(readdirSync(tmpdir()).filter((d) => d.startsWith('lr-oc-')));
  const before = ours();

  const crash = setup([]);
  const res = await crash.provider(fixture('fake-opencode-crash.sh')).launch(crash.spec).result;
  assert.equal(res.exitCode, 2);
  assert.match(res.error ?? '', /bad config/);

  const unknown = setup([]);
  const res2 = await unknown.provider().launch({ ...unknown.spec, model: 'unknown-model' }).result;
  assert.equal(res2.error, "no OpenCode model for logical id 'unknown-model'");

  assert.deepEqual([...ours()].filter((d) => !before.has(d)), []);
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The fake's pid, read from its log once it has written it; fails if that takes over 2 s. */
async function waitForPid(serverPid: () => number | undefined) {
  for (let i = 0; i < 40; i++) {
    const pid = serverPid();
    if (pid) return pid;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('the fake server never logged its pid');
}

test('stop() before the server is up still kills it', { timeout: 10_000 }, async () => {
  const { spec, provider, serverPid } = setup([idle], { FAKE_START_DELAY_MS: '500' });
  const run = provider().launch(spec);
  const pid = await waitForPid(serverPid);
  run.stop();
  const res = await run.result;
  assert.equal(res.error, 'stopped');
  assert.equal(alive(pid), false);
});

test('stop() while the server is still starting ends it at once', { timeout: 10_000 }, async () => {
  const { spec, provider, serverPid } = setup([idle], { FAKE_START_DELAY_MS: '3000' });
  const run = provider().launch(spec);
  const pid = await waitForPid(serverPid);
  const t0 = Date.now();
  run.stop();
  const res = await run.result;
  assert.equal(res.error, 'stopped');
  assert.ok(Date.now() - t0 < 2000, `settled after ${Date.now() - t0} ms`);
  assert.equal(alive(pid), false);
});

test('stopping an OpenCode run stops what its server started', { skip: process.platform === 'win32' && 'needs sleep and process groups', timeout: 10_000 }, async (t) => {
  const file = join(tempDir(join(tmpdir(), 'lrbg-')), 'bg.pid');
  const { spec, provider } = setup([{ hold: true }], { FAKE_BACKGROUND_PID: file });
  const run = provider().launch(spec);
  let bg = 0;
  t.after(() => {
    run.stop();
    if (bg && alive(bg)) process.kill(bg, 'SIGKILL');
  });
  await run.sessionId;
  bg = Number(readFileSync(file, 'utf8')); // written before the server listened
  assert.ok(alive(bg));
  run.stop();
  assert.equal((await run.result).error, 'stopped');
  for (let i = 0; i < 40 && alive(bg); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(alive(bg), false, 'the background sleep is still running');
});

test('a forked session does not replay its history', async () => {
  const { spec, provider } = setup([text, step(0.01), idle]);
  const run = provider().launch({ ...spec, resume: { sessionId: 'ses_old', fork: true } });
  const events = await drain(run.events);
  assert.ok(!events.some((e) => e.type === 'assistant_text' && e.text === 'old reply'));
  assert.equal((await run.result).usage.costUsd, 0.01);
});

test('a reply to an already-settled permission request does not fail the run', async () => {
  const { spec, provider } = setup([asked('per_1', '$SESSION', 'edit'), asked('gone_2', '$SESSION', 'edit'), idle]);
  const res = await provider().launch(spec).result;
  assert.equal(res.error, undefined);
  assert.equal(res.exitCode, 0);
});

test('fails when the guard plugin does not load', async () => {
  const { spec, provider, requests } = setup([idle], { FAKE_SKIP_PLUGIN: '1' });
  const res = await provider().launch({ ...spec, guards: { writeRoots: [spec.cwd] } }).result;
  assert.equal(res.error, 'guard plugin not loaded');
  assert.ok(!requests().some((r) => r.path?.endsWith('/prompt_async')));
});

test('a server error after start-up does not throw', async () => {
  const { spec, env } = setup([]);
  const server = await startServer(hostExecHost, { opencodePath: FAKE, cwd: spec.cwd, env });
  try {
    assert.doesNotThrow(() => server.child.emit('error', new Error('late')));
    assert.match(server.stderrTail(), /late/);
  } finally {
    server.child.kill('SIGKILL');
  }
});

test('a server that ignores SIGTERM is killed after the grace period', { timeout: 5_000 }, async () => {
  const { spec, env, serverPid } = setup([step(0.01), idle], { FAKE_IGNORE_TERM: '1' });
  const provider = new OpencodeProvider({ models: { default: 'fake/m1' }, opencodePath: FAKE, env, killGraceMs: 200 });
  const res = await provider.launch(spec).result;
  assert.equal(res.exitCode, 0);
  assert.throws(() => process.kill(serverPid()!, 0), 'the server is gone');
});

test('a server that exits on SIGTERM is not sent SIGKILL', async (t) => {
  const { spec, env, serverPid } = setup([step(0.01), idle]);
  // A short grace, so a stray SIGKILL would land inside the wait below.
  const provider = new OpencodeProvider({ models: { default: 'fake/m1' }, opencodePath: FAKE, env, killGraceMs: 100 });
  // On this machine the server leads a process group of its own, and its signals go to the group.
  const sent: (string | number | undefined)[] = [];
  const kill = process.kill.bind(process);
  t.mock.method(process, 'kill', (pid: number, sig?: string | number) => {
    if (pid === -serverPid()!) sent.push(sig);
    return kill(pid, sig);
  });
  await provider.launch(spec).result;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sent[0], 'SIGTERM');
  assert.ok(!sent.includes('SIGKILL'), String(sent));
});

/** The host tier dressed as a sandbox that does not share this disk: its hooks record how they were used. */
function boxLike(o: { exists?: boolean } = {}) {
  const calls = { endpoint: [] as number[], exists: [] as string[] };
  const exec: ExecHost = {
    ...hostExecHost,
    id: 'container',
    endpoint: async (port) => {
      calls.endpoint.push(port);
      return { url: `http://127.0.0.1:${port}`, headers: { 'x-test': 'through-the-gateway' } };
    },
    exists: async (path) => {
      calls.exists.push(path);
      return o.exists ?? true;
    },
    mapPath: (p) => (p.endsWith('guard-plugin.ts') ? '/opt/lamproom/guard-plugin.ts' : p),
  };
  return { exec, calls };
}

test('opencode connects through exec.endpoint when the host offers one', async () => {
  const { spec, provider, requests } = setup([userMsg, userText, text, step(0.01), idle]);
  const { exec, calls } = boxLike();
  const res = await provider().launch({ ...spec, exec }).result;
  assert.equal(res.exitCode, 0, res.error);
  assert.equal(calls.endpoint.length, 1);
  assert.ok(calls.endpoint[0] >= 20000 && calls.endpoint[0] <= 59999, String(calls.endpoint[0]));
  assert.ok(requests().length > 0 && requests().every((r) => (r as { xTest?: string }).xTest === 'through-the-gateway'));
});

test('opencode checks the guard marker through exec.exists', async () => {
  const { spec, provider } = setup([idle]);
  const { exec, calls } = boxLike({ exists: false });
  const res = await provider().launch({ ...spec, exec, guards: { writeRoots: [spec.cwd] } }).result;
  assert.equal(res.error, 'guard plugin not loaded');
  assert.equal(calls.exists.length, 1);
  assert.match(calls.exists[0], /lamproom-guard\.loaded$/);
});

test('the guard plugin path goes through exec.mapPath', async () => {
  const { spec, provider, envLine } = setup([userMsg, userText, text, step(0.01), idle]);
  const { exec } = boxLike();
  await provider().launch({ ...spec, exec, guards: { writeRoots: [spec.cwd] } }).result;
  assert.deepEqual(JSON.parse(envLine().OPENCODE_CONFIG_CONTENT!).plugin, ['file:///opt/lamproom/guard-plugin.ts']);
});

test('a sandboxed server whose random port is taken starts again on another', async () => {
  const busy = join(tempDir(join(tmpdir(), 'lrbusy-')), 'busy');
  const { spec, provider } = setup([userMsg, userText, text, step(0.01), idle], { FAKE_PORT_BUSY_ONCE: busy });
  const { exec, calls } = boxLike();
  const res = await provider().launch({ ...spec, exec }).result;
  assert.equal(res.exitCode, 0, res.error);
  assert.ok(existsSync(busy), 'the first server never hit the busy port');
  assert.equal(calls.endpoint.length, 1); // only the server that came up is reached
});

describe('approve', () => {
  const OWNER_DENIED = { reply: 'reject', message: 'the project owner denied this' };
  /** Runs `ask` through a provider whose policy allows `git *` and edits; returns what approve saw and what was replied. */
  async function ask(event: object, approve: (call: ApprovalCall) => Promise<boolean>, extra: Partial<RunSpec> = {}) {
    const { spec, provider, requests } = setup([event, idle]);
    const calls: ApprovalCall[] = [];
    const res = await provider().launch({
      ...spec,
      toolPolicy: { allow: ['Bash(git *)', 'Write'] },
      approve: (c) => (calls.push(c), approve(c)),
      ...extra,
    }).result;
    return { calls, res, cwd: spec.cwd, replies: requests().filter((r) => r.path?.startsWith('/permission/')).map((r) => r.body) };
  }

  test('asks approve for an allowed bash command', async () => {
    const yes = await ask(askedWith('per_1', 'bash', ['git status'], { command: 'git status && git log' }), async () => true);
    assert.deepEqual(yes.calls, [{ kind: 'shell', command: 'git status && git log' }]);
    assert.deepEqual(yes.replies, [{ reply: 'once' }]);
    const joined = await ask(askedWith('per_1', 'bash', ['git status', 'git log']), async () => true);
    assert.deepEqual(joined.calls, [{ kind: 'shell', command: 'git status; git log' }]);
  });

  test('asks approve for an allowed edit, with its path resolved from the run folder', async () => {
    const rel = await ask(askedWith('per_1', 'edit', ['src/a.ts']), async () => true);
    assert.deepEqual(rel.calls, [{ kind: 'edit', tool: 'edit', path: join(rel.cwd, 'src/a.ts') }]);
    const abs = await ask(askedWith('per_1', 'edit', ['*'], { filepath: '/elsewhere/b.ts' }), async () => true);
    assert.deepEqual(abs.calls, [{ kind: 'edit', tool: 'edit', path: '/elsewhere/b.ts' }]);
  });

  test('every path of a multi-file edit is asked', async () => {
    // apply_patch as OpenCode 1.19.3 sends it: a joined `filepath`, relative patterns, absolute `files`.
    const patch = askedWith('per_1', 'edit', ['a.ts', 'b.ts'], {
      filepath: 'a.ts, b.ts',
      files: [{ filePath: '/repo/a.ts' }, { filePath: '/repo/b.ts' }],
    });
    const r = await ask(patch, async (c) => c.kind === 'edit' && c.path === '/repo/a.ts');
    assert.deepEqual(r.calls, [
      { kind: 'edit', tool: 'edit', path: '/repo/a.ts' },
      { kind: 'edit', tool: 'edit', path: '/repo/b.ts' },
    ]);
    assert.deepEqual(r.replies, [OWNER_DENIED]);
    const bad = await ask(askedWith('per_1', 'edit', ['a.ts'], { files: [{ filePath: '/repo/a.ts' }, { filePath: 7 }] }), async () => true);
    assert.deepEqual(bad.replies, [OWNER_DENIED]);
  });

  test('a request with no patterns is not policy-allowed, so it is not asked', async () => {
    const r = await ask(askedWith('per_1', 'bash', [], { command: 'git status' }), async () => true);
    assert.deepEqual(r.calls, []);
    assert.deepEqual(r.replies, [{ reply: 'reject', message: 'Not permitted in this headless run.' }]);
  });

  test('rejects without asking for one the policy does not allow', async () => {
    const r = await ask(askedWith('per_1', 'bash', ['rm -rf x'], { command: 'rm -rf x' }), async () => true);
    assert.deepEqual(r.calls, []);
    assert.deepEqual(r.replies, [{ reply: 'reject', message: 'Not permitted in this headless run.' }]);
  });

  test('a mode that answers everything still asks the owner first', async () => {
    const r = await ask(askedWith('per_1', 'bash', ['rm -rf x'], { command: 'rm -rf x' }), async () => false, { permissionMode: 'auto' });
    assert.equal(r.calls.length, 1);
    assert.deepEqual(r.replies, [OWNER_DENIED]);
  });

  test('a denied approval rejects', async () => {
    const r = await ask(askedWith('per_1', 'bash', ['git push'], { command: 'git push' }), async () => false);
    assert.deepEqual(r.replies, [OWNER_DENIED]);
    assert.equal(r.res.error, undefined);
  });

  test('an approval that cannot be asked rejects, never allows', async () => {
    const r = await ask(askedWith('per_1', 'bash', ['git push'], { command: 'git push' }), async () => {
      throw new Error('boom');
    });
    assert.deepEqual(r.replies, [{ reply: 'reject', message: "the project owner's approval could not be asked: boom" }]);
  });

  test('a request without a usable path or command is rejected unasked', async () => {
    const anyBash = { toolPolicy: { allow: ['Bash', 'Write'] } };
    for (const ev of [askedWith('per_1', 'edit', [''], { filepath: 7 }), askedWith('per_1', 'bash', [''])]) {
      const r = await ask(ev, async () => true, anyBash);
      assert.deepEqual(r.calls, []);
      assert.deepEqual(r.replies, [OWNER_DENIED]);
    }
  });

  test('a pending question does not hold up stop()', { timeout: 10_000 }, async () => {
    const { spec, provider } = setup([askedWith('per_1', 'bash', ['git status'], { command: 'git status' })]);
    let asked!: () => void;
    const seen = new Promise<void>((r) => (asked = r));
    const run = provider().launch({ ...spec, toolPolicy: { allow: ['Bash(git *)'] }, approve: () => (asked(), new Promise<boolean>(() => {})) });
    await seen;
    run.stop();
    const res = await run.result;
    assert.equal(res.error, 'stopped');
  });
});
