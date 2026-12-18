import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelInfo, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { NormalizedEvent, RunSpec, Usage } from '@lamproom/core';
import { ClaudeCodeProvider } from '../src/agent/claude/provider.ts';
import type { ListQueryFn, QueryFn } from '../src/agent/claude/provider.ts';

const lines = readFileSync(new URL('./fixtures/claude-hello.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as SDKMessage);
const init = lines[10];

const spec: RunSpec = {
  prompt: { preamble: 'say hello', inputs: [], outputs: [], closing: 'stop' },
  model: 'haiku',
  cwd: tmpdir(),
};

const errorResult = {
  type: 'result',
  subtype: 'error_max_turns',
  is_error: true,
  errors: ['Reached max turns'],
  num_turns: 5,
  total_cost_usd: 0.1,
  usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: {},
} as unknown as SDKMessage;

/** Stands in for the SDK's query(): spawns a real child through the provider's spawn hook, then yields `messages`. */
function fakeQuery(
  messages: SDKMessage[],
  opts: { childScript?: string; throwAfter?: Error; waitForAbort?: boolean } = {},
): QueryFn {
  return ({ options }) =>
    (async function* () {
      const signal = options.abortController!.signal;
      options.spawnClaudeCodeProcess!({
        command: process.execPath,
        args: ['-e', opts.childScript ?? ''],
        env: process.env,
        signal,
      });
      for (const m of messages) yield m;
      if (opts.waitForAbort && !signal.aborted) {
        await new Promise((r) => signal.addEventListener('abort', r, { once: true }));
      }
      if (opts.throwAfter) throw opts.throwAfter;
    })();
}

async function drain(events: AsyncIterable<NormalizedEvent>) {
  const out: NormalizedEvent[] = [];
  for await (const ev of events) out.push(ev);
  return out;
}

test('runs the recorded stream end to end', async () => {
  const run = new ClaudeCodeProvider({ query: fakeQuery(lines) }).launch(spec);
  const events = await drain(run.events);
  assert.deepEqual(
    events.map((e) => e.type),
    ['system', 'usage', 'assistant_text', 'usage', 'plan', 'result'],
  );
  assert.equal(await run.sessionId, 'f16d1674-d449-45b3-a129-112d72e35d53');
  assert.ok((await run.pid) > 0);
  const res = await run.result;
  assert.equal(res.exitCode, 0);
  assert.equal(res.error, undefined);
  assert.equal(res.usage.costUsd, 0.45876175);
});

test('settles result without reading events', async () => {
  const res = await new ClaudeCodeProvider({ query: fakeQuery(lines) }).launch(spec).result;
  assert.equal(res.exitCode, 0);
  assert.equal(res.usage.output, 6);
});

test('keeps the result error when query throws after it', async () => {
  const run = new ClaudeCodeProvider({
    query: fakeQuery([init, errorResult], { throwAfter: new Error('Claude Code returned an error result') }),
  }).launch(spec);
  const errors = (await drain(run.events)).filter((e) => e.type === 'error');
  assert.equal(errors.length, 1);
  assert.equal((await run.result).error, 'error_max_turns: Reached max turns');
});

test('stop() kills the child and settles as stopped', async () => {
  const run = new ClaudeCodeProvider({
    query: fakeQuery([init], { childScript: 'setTimeout(() => {}, 60000)', waitForAbort: true }),
  }).launch(spec);
  for await (const ev of run.events) {
    if (ev.type === 'system') run.stop();
  }
  const res = await run.result;
  assert.equal(res.exitCode, 130);
  assert.equal(res.error, 'stopped');
});

test('a run stopped before its result keeps the usage reported so far', async () => {
  const beforeResult = lines.filter((m) => m.type !== 'result');
  const run = new ClaudeCodeProvider({
    query: fakeQuery(beforeResult, { childScript: 'setTimeout(() => {}, 60000)', waitForAbort: true }),
  }).launch(spec);
  let last: Usage | undefined;
  for await (const ev of run.events) {
    if (ev.type === 'usage') last = ev.usage;
    if (ev.type === 'assistant_text') run.stop();
  }
  const res = await run.result;
  assert.equal(res.exitCode, 130);
  assert.ok(last && last.output > 0);
  assert.deepEqual(res.usage, last); // tokens only: Claude prices a run in its result
});

test('fails when a requested plugin is not loaded', async () => {
  const run = new ClaudeCodeProvider({
    query: fakeQuery([{ ...init, plugins: [] } as SDKMessage, ...lines.slice(11)]),
  }).launch({
    ...spec,
    capabilities: [{ id: 'p', provider: 'claude-code', mount: { kind: 'plugin_dir', path: '/nope' } }],
  });
  const events = await drain(run.events);
  assert.deepEqual(
    events.filter((e) => e.type === 'error').map((e) => (e as { message: string }).message),
    ['plugin not loaded: /nope'],
  );
  assert.equal((await run.result).error, 'plugin not loaded: /nope');
});

test('sessionId rejects when the run dies before init', async () => {
  const run = new ClaudeCodeProvider({ query: fakeQuery([], { throwAfter: new Error('spawn failed') }) }).launch(spec);
  await assert.rejects(run.sessionId);
  assert.equal((await run.result).error, 'spawn failed');
});

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** Resolves once `done()` holds; fails saying `what` after 2 s. */
async function within2s(done: () => boolean, what: string) {
  for (const until = Date.now() + 2000; !done(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > until) assert.fail(what);
}

test('stopping a Claude run stops what its CLI started', { skip: process.platform === 'win32' && 'needs sleep and process groups', timeout: 10_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-claude-'));
  const file = join(dir, 'bg.pid');
  // A CLI that starts a command in the background, as an agent's shell tool can, and says its pid.
  const cli = `const bg = require('node:child_process').spawn('sleep', ['30'], { stdio: 'ignore' }); require('node:fs').writeFileSync(${JSON.stringify(file)}, String(bg.pid)); setTimeout(() => {}, 60000);`;
  const run = new ClaudeCodeProvider({ query: fakeQuery([init], { childScript: cli, waitForAbort: true }) }).launch(spec);
  let bg = 0;
  t.after(() => {
    run.stop();
    if (bg && alive(bg)) process.kill(bg, 'SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });
  await within2s(() => existsSync(file) && (bg = Number(readFileSync(file, 'utf8'))) > 0, 'the CLI never started its background command');
  run.stop();
  assert.equal((await run.result).error, 'stopped');
  await within2s(() => !alive(bg), 'the background sleep is still running');
});

test('stop() after the result does not relabel a finished run', async () => {
  const run = new ClaudeCodeProvider({ query: fakeQuery(lines) }).launch(spec);
  for await (const ev of run.events) {
    if (ev.type === 'result') run.stop();
  }
  const res = await run.result;
  assert.equal(res.exitCode, 0);
  assert.equal(res.error, undefined);
});

describe('listModels', () => {
  const rows = [
    { value: 'opus', displayName: 'Opus', description: '', resolvedModel: 'claude-opus-5-5', supportsEffort: true, supportedEffortLevels: ['max', 'low', 'medium', 'high', 'xhigh'] },
    { value: 'haiku', displayName: 'Haiku', description: '', supportsEffort: false },
    { value: 'claude-haiku-4-5', displayName: 'Haiku 4.5', description: '', resolvedModel: 'claude-haiku-4-5' },
  ] as ModelInfo[];
  const noUsage = { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({}) as never };
  const fakeList = (supportedModels: () => Promise<ModelInfo[]>) => {
    const calls = { close: 0 };
    const listQuery: ListQueryFn = () => ({ supportedModels, ...noUsage, close: () => void calls.close++ });
    return { calls, provider: new ClaudeCodeProvider({ listQuery }) };
  };

  test('maps the SDK rows and closes the query', async () => {
    const { calls, provider } = fakeList(async () => rows);
    assert.deepEqual(await provider.listModels(), [
      { id: 'opus', name: 'Opus', resolvesTo: 'claude-opus-5-5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
      { id: 'haiku', name: 'Haiku', efforts: [] },
      { id: 'claude-haiku-4-5', name: 'Haiku 4.5', efforts: [] },
    ]);
    assert.equal(calls.close, 1);
  });

  test('starts the CLI as a launch does: its own login, no settings files, outside the app folder', async () => {
    let options: Parameters<ListQueryFn>[0]['options'] | undefined;
    const listQuery: ListQueryFn = (p) => ((options = p.options), { supportedModels: async () => rows, ...noUsage, close: () => {} });
    const env = { PATH: '/bin', ANTHROPIC_API_KEY: 'sk-x', ANTHROPIC_AUTH_TOKEN: 't' };
    await new ClaudeCodeProvider({ listQuery, env, claudePath: '/x/claude' }).listModels();
    assert.deepEqual([options?.env, options?.settingSources, options?.cwd, options?.pathToClaudeCodeExecutable], [{ PATH: '/bin' }, [], tmpdir(), '/x/claude']);
    assert.equal(typeof options?.spawnClaudeCodeProcess, 'function'); // through the host tier, which runs npm's claude.cmd on Windows
  });

  test('an aborted listing rejects and closes the query, even when the CLI never answers', async () => {
    const { calls, provider } = fakeList(() => new Promise(() => {}));
    await assert.rejects(provider.listModels(AbortSignal.timeout(10)), { name: 'TimeoutError' });
    assert.equal(calls.close, 1);
  });

  test('a failed listing carries the stderr of the CLI', async () => {
    // A real child that prints to stderr and exits, spawned the way the SDK would.
    const listQuery: ListQueryFn = (p) => {
      const child = p.options.spawnClaudeCodeProcess!({ command: process.execPath, args: ['-e', "process.stderr.write('Invalid API key')"], cwd: tmpdir(), env: process.env, signal: new AbortController().signal });
      const exited = new Promise((r) => (child as unknown as NodeJS.EventEmitter).once('exit', r));
      return { supportedModels: () => exited.then(() => Promise.reject(new Error('process exited with code 1'))), ...noUsage, close: () => {} };
    };
    await assert.rejects(new ClaudeCodeProvider({ listQuery }).listModels(), /process exited with code 1\nInvalid API key/);
  });

  test('closes the query when supportedModels rejects', async () => {
    const { calls, provider } = fakeList(() => Promise.reject(new Error('no login')));
    await assert.rejects(provider.listModels(), /no login/);
    assert.equal(calls.close, 1);
  });
});

describe('planUsage', () => {
  // The shape the CLI answered live on 2026-12-18, plus junk: dozens of codenamed keys, null windows, rows without a label.
  const answer = {
    subscription_type: 'max',
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 9, utilization_precise: 8.5, resets_at: '2026-12-18T15:00:00Z' },
      seven_day: { utilization: 1, resets_at: '2026-12-22T07:00:00Z' },
      seven_day_opus: null,
      tangelo_vine: null,
      limits: [
        { kind: 'session', percent: 9, percent_precise: 8.5, resets_at: '2026-12-18T15:00:00Z' },
        { kind: 'weekly_all', percent: 1, percent_precise: 1.4, resets_at: '2026-12-22T07:00:00Z' },
        { kind: 'weekly_scoped', percent: 3, percent_precise: 'junk', scope: { model: { display_name: 'Sonnet' } }, resets_at: 'not a date' },
        { kind: 'weekly_scoped', percent: 4 }, // no model: no id, skipped
        { kind: 'weekly_all', percent: 99 }, // a repeat of an id: the first wins
        { kind: 'extra', percent: 5, resets_at: 1798200000000 },
        'junk',
      ],
      meter: { warning: 75, critical: 90 },
    },
  };
  const fakeUsage = (get: () => Promise<unknown>) => {
    const seen = { close: 0, opts: undefined as unknown, env: undefined as NodeJS.ProcessEnv | undefined };
    const listQuery: ListQueryFn = (p) => (
      (seen.env = p.options.env),
      {
        supportedModels: async () => [],
        usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: (opts) => ((seen.opts = opts), get() as never),
        close: () => void seen.close++,
      }
    );
    return { seen, provider: new ClaudeCodeProvider({ listQuery, env: { PATH: '/bin', CLAUDE_CODE_OAUTH_TOKEN: 'tok', CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '3', ANTHROPIC_API_KEY: 'sk-x' } }) };
  };

  test('is a capability of Claude', () => {
    assert.ok(new ClaudeCodeProvider().capabilities.has('plan_usage'));
  });

  test('maps limits[] to windows, skipping the junk, and reads the meter levels', async () => {
    const { seen, provider } = fakeUsage(async () => answer);
    assert.deepEqual(await provider.planUsage(), {
      plan: 'max',
      windows: [
        { id: 'five_hour', usedPct: 8.5, resetsAt: '2026-12-18T15:00:00.000Z' },
        { id: 'seven_day', usedPct: 1.4, resetsAt: '2026-12-22T07:00:00.000Z' },
        { id: 'model:Sonnet', usedPct: 3, resetsAt: null, label: 'Sonnet' },
        { id: 'extra', usedPct: 5, resetsAt: new Date(1798200000000).toISOString() },
      ],
      levels: { warning: 75, critical: 90 },
    });
    assert.deepEqual(seen.opts, { skipBehaviors: true });
    assert.equal(seen.close, 1);
  });

  test('falls back to the named keys and model_scoped[] when limits[] is absent', async () => {
    const { five_hour, seven_day, seven_day_opus, tangelo_vine } = answer.rate_limits;
    const old = { ...answer, rate_limits: { five_hour, seven_day, seven_day_opus, tangelo_vine, model_scoped: [{ display_name: 'Opus', utilization: 7, resets_at: '2026-12-22T07:00:00Z' }, { utilization: 1 }] } };
    const got = await fakeUsage(async () => old).provider.planUsage();
    assert.deepEqual(got, {
      plan: 'max',
      windows: [
        { id: 'five_hour', usedPct: 8.5, resetsAt: '2026-12-18T15:00:00.000Z' },
        { id: 'seven_day', usedPct: 1, resetsAt: '2026-12-22T07:00:00.000Z' },
        { id: 'model:Opus', usedPct: 7, resetsAt: '2026-12-22T07:00:00.000Z', label: 'Opus' },
      ],
    });
  });

  test('the named-key fallback takes only five_hour, seven_day and seven_day_*: extra_usage is no window', async () => {
    const rate_limits = { extra_usage: { utilization: 50, resets_at: '2026-12-22T07:00:00Z' }, seven_day_overage_included: { utilization: 3, resets_at: '2026-12-22T07:00:00Z' } };
    const got = await fakeUsage(async () => ({ ...answer, rate_limits })).provider.planUsage();
    assert.deepEqual(got?.windows.map((w) => w.id), ['seven_day_overage_included']);
  });

  test('is null when this login reads no plan usage, and plan is null without a subscription type', async () => {
    assert.equal(await fakeUsage(async () => ({ rate_limits_available: false, rate_limits: answer.rate_limits })).provider.planUsage(), null);
    assert.deepEqual(await fakeUsage(async () => ({ rate_limits_available: true })).provider.planUsage(), { plan: null, windows: [] });
  });

  test('an aborted call rejects and closes the query, even when the CLI never answers', async () => {
    const { seen, provider } = fakeUsage(() => new Promise(() => {}));
    await assert.rejects(provider.planUsage(AbortSignal.timeout(10)), { name: 'TimeoutError' });
    assert.equal(seen.close, 1);
  });

  test('starts the CLI on its own login: neither OAuth token variable, the API keys gone too', async () => {
    const { seen, provider } = fakeUsage(async () => answer);
    await provider.planUsage();
    assert.deepEqual(seen.env, { PATH: '/bin' });
  });
});
