/**
 * ClaudeCodeProvider — the AgentProvider for Claude Code, on the Claude Agent
 * SDK. The SDK still runs the installed `claude` CLI as a child process (PRD
 * §17 holds); this adapter spawns it through `RunSpec.exec` and authenticates
 * with the CLI's own login.
 */
import { EventEmitter, on } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Options, Query, SDKMessage, SDKUserMessage, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { effortsFrom, ZERO_USAGE } from '@lamproom/core';
import type { AgentProvider, AgentRun, Capability, NormalizedEvent, PlanUsage, PlanWindow, ProviderModel, RunResult, RunSpec } from '@lamproom/core';
import { hostExecHost } from '../../exec/host.ts';
import { createNormalizer } from './normalize.ts';
import { buildQuery, cliEnv } from './options.ts';
import { KILL_GRACE_MS, terminate } from '../../exec/terminate.ts';

export type QueryFn = (p: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;
/** query() as listModels() and planUsage() use it: only the model list or the usage is read, so no prompt is ever sent. */
export type ListQueryFn = (p: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Pick<Query, 'supportedModels' | 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET' | 'close'>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const iso = (v: unknown): string | null => {
  const t = typeof v === 'string' || typeof v === 'number' ? new Date(v).getTime() : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};
const LIMIT_IDS: Record<string, string> = { session: 'five_hour', weekly_all: 'seven_day' };

/** The plan windows in the answer of the CLI's usage call. Every field is guarded: the answer also holds dozens of codenamed keys, and its shape is experimental. */
export function planUsageOf(answer: unknown): PlanUsage | null {
  if (!isObj(answer) || answer.rate_limits_available !== true) return null;
  const rl = isObj(answer.rate_limits) ? answer.rate_limits : {};
  const windows = new Map<string, PlanWindow>();
  const add = (w: PlanWindow) => windows.has(w.id) || windows.set(w.id, w);
  const rows = Array.isArray(rl.limits) ? rl.limits.filter(isObj) : [];
  for (const r of rows) {
    const kind = typeof r.kind === 'string' ? r.kind : '';
    const model = isObj(r.scope) && isObj(r.scope.model) && typeof r.scope.model.display_name === 'string' ? r.scope.model.display_name : '';
    const id = kind === 'weekly_scoped' ? (model && `model:${model}`) : (LIMIT_IDS[kind] ?? kind);
    if (id) add({ id, usedPct: num(r.percent_precise) ?? num(r.percent), resetsAt: iso(r.resets_at), ...(model && kind === 'weekly_scoped' && { label: model }) });
  }
  if (!windows.size) {
    // ponytail: no limits[] rows (an older CLI): the named windows (five_hour, seven_day, seven_day_*), not extra_usage.
    for (const [id, v] of Object.entries(rl)) {
      if (/^(five_hour|seven_day(_.+)?)$/.test(id) && isObj(v) && ('utilization' in v || 'utilization_precise' in v)) add({ id, usedPct: num(v.utilization_precise) ?? num(v.utilization), resetsAt: iso(v.resets_at) });
    }
    for (const list of [rl.model_scoped, answer.model_scoped]) {
      for (const r of Array.isArray(list) ? list : []) {
        const name = isObj(r) && typeof r.display_name === 'string' && r.display_name ? r.display_name : undefined;
        if (name && isObj(r)) add({ id: `model:${name}`, usedPct: num(r.utilization_precise) ?? num(r.utilization), resetsAt: iso(r.resets_at), label: name });
      }
    }
  }
  const meter = isObj(rl.meter) ? rl.meter : {};
  const [warning, critical] = [num(meter.warning), num(meter.critical)];
  return {
    plan: typeof answer.subscription_type === 'string' ? answer.subscription_type : null,
    windows: [...windows.values()],
    ...(warning !== null && critical !== null && { levels: { warning, critical } }),
  };
}

export class ClaudeCodeProvider implements AgentProvider {
  readonly id = 'claude-code' as const;
  readonly capabilities: ReadonlySet<Capability> = new Set<Capability>([
    'effort',
    'sessions',
    'resume_fork',
    'mcp_tools',
    'plugins',
    'allowed_tools',
    'permission_modes',
    'native_cost',
    'partial_stream',
    'budget_cap',
    'tool_hooks',
    'plan_usage',
  ]);

  private readonly claudePath: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly queryFn: QueryFn;
  private readonly listQuery: ListQueryFn;

  private readonly killGraceMs: number;

  constructor(opts: { claudePath?: string; env?: NodeJS.ProcessEnv; query?: QueryFn; listQuery?: ListQueryFn; killGraceMs?: number } = {}) {
    this.killGraceMs = opts.killGraceMs ?? KILL_GRACE_MS;
    this.claudePath = opts.claudePath ?? 'claude';
    this.env = opts.env ?? process.env;
    this.queryFn = opts.query ?? query;
    this.listQuery = opts.listQuery ?? query;
  }

  /** v1: logical ids are Claude aliases (Capability Library Decisions D20). */
  resolveModel(logical: string): string {
    return logical;
  }

  async listModels(signal?: AbortSignal): Promise<ProviderModel[]> {
    const models = await this.idleQuery(signal, (q) => q.supportedModels());
    return models.map((m) => ({
      id: m.value,
      name: m.displayName,
      ...(m.resolvedModel && m.resolvedModel !== m.value && { resolvesTo: m.resolvedModel }),
      efforts: m.supportsEffort === false ? [] : effortsFrom(m.supportedEffortLevels ?? []),
    }));
  }

  /** The 5-hour and weekly windows, from the CLI's own login: a setup-token is left out of its env, as it reads no plan usage. `null` when this login can't. */
  async planUsage(signal?: AbortSignal): Promise<PlanUsage | null> {
    const env = { ...this.env };
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
    delete env.CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR;
    // `skipBehaviors` skips the scan of 7 days of local transcripts.
    return planUsageOf(await this.idleQuery(signal, (q) => q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), env));
  }

  /** Starts the CLI with no prompt, asks it one thing, and closes it; an aborted `signal` rejects. */
  private async idleQuery<T>(signal: AbortSignal | undefined, ask: (q: ReturnType<ListQueryFn>) => Promise<T>, env = this.env): Promise<T> {
    // An input stream that never yields keeps the CLI waiting for a prompt, so nothing is sent or billed.
    const idle = (async function* (): AsyncGenerator<SDKUserMessage> {
      await new Promise(() => {});
    })();
    // As a launch starts it: its own login and no settings files (hooks, MCP servers, plugins), outside the app's folder.
    // Spawned through the host tier, so an npm `claude.cmd` runs on Windows; closing the query aborts `o.signal`, which ends the tree (its group, off Windows).
    let stderrTail = '';
    const spawnClaudeCodeProcess = (o: SpawnOptions) => {
      const child = hostExecHost.spawn(o.command, o.args, { cwd: o.cwd ?? tmpdir(), env: o.env as NodeJS.ProcessEnv });
      child.stderr.on('data', (d) => (stderrTail = (stderrTail + d).slice(-4000))); // also drains the pipe
      o.signal.addEventListener('abort', () => terminate(child, this.killGraceMs, true), { once: true });
      return child;
    };
    const q = this.listQuery({ prompt: idle, options: { pathToClaudeCodeExecutable: this.claudePath, env: cliEnv(env), settingSources: [], cwd: tmpdir(), spawnClaudeCodeProcess } });
    let onAbort: (() => void) | undefined;
    try {
      // The abort only rejects; the `finally` closes the query, which ends the CLI.
      const aborted = new Promise<never>((_, no) => {
        if (!signal) return;
        onAbort = () => no(signal.reason);
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      });
      // The SDK keeps the CLI's stderr only for a spawn of its own, so a failure gets it from here.
      const answer = ask(q).catch((e: Error) => {
        throw stderrTail.trim() ? new Error(`${e.message}\n${stderrTail.trim()}`, { cause: e }) : e;
      });
      return await Promise.race([answer, aborted]);
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      q.close();
    }
  }

  launch(spec: RunSpec): AgentRun {
    const abortController = new AbortController();
    const exec = spec.exec ?? hostExecHost;
    let stopped = false;

    // Created before the pump starts, so events emitted before the first read are buffered.
    const emitter = new EventEmitter();
    const queue = on(emitter, 'event', { close: ['end'] });

    let resolvePid!: (pid: number) => void;
    const pid = new Promise<number>((r) => (resolvePid = r));
    let resolveSession!: (id: string) => void;
    let rejectSession!: (e: Error) => void;
    const sessionId = new Promise<string>((res, rej) => {
      resolveSession = res;
      rejectSession = rej;
    });
    sessionId.catch(() => {}); // a caller that never awaits it must not see an unhandled rejection

    let exited: Promise<number> | undefined;
    let stderrTail = '';
    const spawnClaudeCodeProcess = (o: SpawnOptions) => {
      // A cast for the web app's typecheck: Next's types make NODE_ENV a required key of ProcessEnv.
      const child = exec.spawn(o.command, o.args, { cwd: o.cwd ?? spec.cwd, env: o.env as NodeJS.ProcessEnv });
      resolvePid(child.pid ?? -1);
      exited = new Promise((r) => {
        child.once('exit', (code) => r(code ?? 1));
        child.once('error', () => r(127));
      });
      child.stderr.on('data', (d) => (stderrTail = (stderrTail + d).slice(-4000))); // also drains the pipe
      // On this machine the CLI leads a process group of its own: what it started stops with it. A box's spawn makes none.
      o.signal.addEventListener('abort', () => terminate(child, this.killGraceMs, exec.id === 'host'), { once: true });
      return child;
    };

    const requested = (spec.capabilities ?? []).flatMap((p) =>
      p.mount.kind === 'plugin_dir' ? [path.resolve(p.mount.path)] : [],
    );
    const { prompt, options } = buildQuery(
      { ...spec, model: this.resolveModel(spec.model) },
      { claudePath: this.claudePath, env: this.env, abortController, spawnClaudeCodeProcess },
    );

    const pump = async (): Promise<RunResult> => {
      const normalize = createNormalizer();
      let usage = ZERO_USAGE;
      let error: string | undefined;
      let finished = false; // the result arrived: a later stop() does not relabel the run
      let thrown = false;
      const emit = (ev: NormalizedEvent) => {
        if (ev.type === 'system' && ev.sessionId) resolveSession(ev.sessionId);
        // Running totals, so a run stopped or failed before its result still reports what it spent.
        if (ev.type === 'usage' && !finished) usage = ev.usage;
        if (ev.type === 'result') {
          usage = ev.usage;
          finished = true;
        }
        if (ev.type === 'error') error ??= ev.message;
        emitter.emit('event', ev);
      };

      try {
        for await (const msg of this.queryFn({ prompt, options })) {
          normalize(msg).forEach(emit);
          if (msg.type === 'system' && msg.subtype === 'init') {
            // The CLI skips a missing plugin dir silently; a run without its skill must fail loudly.
            const loaded = new Set(msg.plugins.map((p) => path.resolve(p.path)));
            const missing = requested.find((p) => !loaded.has(p));
            if (missing) {
              emit({ type: 'error', message: `plugin not loaded: ${missing}`, raw: msg });
              abortController.abort();
              break;
            }
          }
        }
      } catch (e) {
        thrown = true;
        // query() throws after yielding an error result; that result already said why.
        if (error === undefined && !stopped) emit({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      } finally {
        emitter.emit('end');
      }

      resolvePid(-1);
      rejectSession(new Error(error ?? 'run ended without a session id'));
      const code = exited ? await exited : error ? 1 : 0;
      if (stopped && !finished) return { usage, exitCode: 130, error: 'stopped' };
      // After the result, a stop()'s SIGTERM is ours, not a failure: the result decides.
      const exitCode = stopped ? (error ? 1 : 0) : code;
      // With a custom spawn the SDK never sees stderr, so its exit error says only the code; read once the child is gone.
      if (thrown && error && stderrTail.trim()) error = `${error}\n${stderrTail.trim()}`;
      return { usage, exitCode, error: error ?? (exitCode !== 0 ? stderrTail || `exit code ${exitCode}` : undefined) };
    };

    return {
      sessionId,
      pid,
      events: (async function* () {
        for await (const [ev] of queue) yield ev as NormalizedEvent;
      })(),
      result: pump(),
      stop() {
        stopped = true;
        abortController.abort();
      },
    };
  }
}
