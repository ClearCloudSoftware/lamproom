/**
 * OpencodeProvider — the AgentProvider for OpenCode, on @opencode-ai/sdk/v2.
 * Each run gets its own `opencode serve` (spawned through `RunSpec.exec`) with
 * a per-run password and config, so runs never share state. OpenCode uses
 * its own credentials (XDG_DATA_HOME/opencode/auth.json).
 *
 * See docs/Lamproom/Agent Providers/OpenCode Adapter.md.
 */
import { randomBytes } from 'node:crypto';
import { EventEmitter, on } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOpencodeClient } from '@opencode-ai/sdk/v2';
import type { Event, PermissionRequest } from '@opencode-ai/sdk/v2';
import { ZERO_USAGE } from '@lamproom/core';
import type { AgentProvider, AgentRun, Capability, NormalizedEvent, ProviderModel, RunResult, RunSpec } from '@lamproom/core';
import { hostExecHost } from '../../exec/host.ts';
import { createNormalizer } from './normalize.ts';
import { buildLaunch, modelsFromProviders, pickVariant, serverEnv, variantsOf } from './options.ts';
import { actionFor, approvalCalls, replyFor, toPermissionRules } from './permissions.ts';
import { ServerStartError, startServer } from './server.ts';
import type { StartedServer } from './server.ts';
import { KILL_GRACE_MS, terminate } from '../../exec/terminate.ts';

/** A port free on this machine's loopback now, for a sandboxed server to publish. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

const GUARD_PLUGIN = fileURLToPath(new URL('./guard-plugin.ts', import.meta.url));

export class OpencodeProvider implements AgentProvider {
  readonly id = 'opencode' as const;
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
  ]);

  private readonly models: Record<string, string>;
  private readonly opencodePath: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly killGraceMs: number;

  constructor(opts: { models: Record<string, string>; opencodePath?: string; env?: NodeJS.ProcessEnv; killGraceMs?: number }) {
    this.models = opts.models;
    this.killGraceMs = opts.killGraceMs ?? KILL_GRACE_MS;
    this.opencodePath = opts.opencodePath ?? 'opencode';
    this.env = opts.env ?? process.env;
  }

  /** Logical id -> "providerID/modelID". An id that already names a provider passes through. */
  resolveModel(logical: string): string {
    const id = this.models[logical] ?? (logical.includes('/') ? logical : undefined);
    if (!id) throw new Error(`no OpenCode model for logical id '${logical}'`);
    return id;
  }

  async listModels(signal?: AbortSignal): Promise<ProviderModel[]> {
    const configHome = await mkdtemp(join(tmpdir(), 'lr-oc-'));
    const password = randomBytes(24).toString('hex');
    let server: StartedServer | undefined;
    try {
      server = await startServer(hostExecHost, {
        opencodePath: this.opencodePath,
        cwd: configHome,
        env: { ...serverEnv(this.env, configHome), OPENCODE_SERVER_PASSWORD: password },
        killGraceMs: this.killGraceMs,
      });
      const client = createOpencodeClient({
        baseUrl: server.url,
        directory: configHome,
        throwOnError: true,
        headers: { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` },
        // The SDK rebuilds a GET's Request to put the directory in its query and drops the first one. undici reaches a
        // Request from the caller's signal through a WeakRef to a controller only that Request holds, so once a garbage
        // collection takes the first Request the abort never reaches fetch, and the listing waits for undici's 5-minute
        // header limit. Handing fetch the signal itself links it directly.
        fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal }),
      });
      const { data } = await client.config.providers(undefined, { signal });
      if (!data) throw new Error('empty response from the opencode server');
      return modelsFromProviders(data.providers);
    } finally {
      if (server && server.child.exitCode === null && server.child.signalCode === null) {
        const closed = new Promise((r) => server!.child.once('close', r));
        terminate(server.child, this.killGraceMs, true);
        await closed;
      }
      await rm(configHome, { recursive: true, force: true });
    }
  }

  launch(spec: RunSpec): AgentRun {
    const directory = spec.cwd;
    const emitter = new EventEmitter();
    const queue = on(emitter, 'event', { close: ['end'] }); // buffers until the first read

    let resolvePid!: (pid: number) => void;
    const pid = new Promise<number>((r) => (resolvePid = r));
    let resolveSession!: (id: string) => void;
    let rejectSession!: (e: Error) => void;
    const sessionId = new Promise<string>((res, rej) => {
      resolveSession = res;
      rejectSession = rej;
    });
    sessionId.catch(() => {});

    const streamAbort = new AbortController();
    const startAbort = new AbortController(); // a stop() while the server is still starting
    let client: ReturnType<typeof createOpencodeClient> | undefined;
    let sessionID: string | undefined;
    let finished = false; // the result arrived
    let stopped = false; // stop() came before the result
    const STOP = new Error('stopped');
    const live = <T>(p: Promise<T>) =>
      p.then((v) => {
        if (stopped) throw STOP;
        return v;
      });
    // throwOnError makes failures throw, but the SDK still types `data` as optional.
    const ok = <T>(p: Promise<{ data?: T }>) =>
      live(p).then((r) => {
        if (r.data === undefined) throw new Error('empty response from the opencode server');
        return r.data;
      });

    const exec = spec.exec ?? hostExecHost;
    const pump = async (): Promise<RunResult> => {
      let usage = ZERO_USAGE;
      let error: string | undefined;
      let exitCode: number | undefined;
      let configHome: string | undefined;
      let server: StartedServer | undefined;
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
        const model = this.resolveModel(spec.model);
        configHome = await mkdtemp(join(spec.exec?.tmpDir ?? tmpdir(), 'lr-oc-'));
        const password = randomBytes(24).toString('hex');
        const run = buildLaunch({ ...spec, model }, { env: this.env, configHome, password, guardPlugin: spec.exec?.mapPath?.(GUARD_PLUGIN) ?? GUARD_PLUGIN });

        // Assign before checking for a stop, so cleanup can kill a server that came up after stop().
        const start = async () =>
          startServer(exec, {
            opencodePath: this.opencodePath,
            // A box that serves several steps at once has no free-port check: pick one at random, away from the low ports.
            ...(exec.endpoint ? { port: 20000 + Math.floor(Math.random() * 40000) } : exec.id !== 'host' && { port: await freePort() }),
            cwd: directory,
            env: run.env,
            killGraceMs: this.killGraceMs,
            signal: startAbort.signal,
          });
        for (let attempt = 1; ; attempt++) {
          try {
            server = await start();
            break;
          } catch (e) {
            // That random port was taken by another step's server: another one, a few times at most.
            if (!exec.endpoint || attempt === 3 || !/EADDRINUSE/.test((e as Error).message)) throw e;
          }
        }
        resolvePid(server.child.pid ?? -1);
        if (stopped) throw STOP;
        server.child.once('close', () => streamAbort.abort()); // a dead server ends the event stream
        const reach = exec.endpoint ? await exec.endpoint(server.port) : { url: server.url };
        client = createOpencodeClient({
          baseUrl: reach.url,
          directory,
          throwOnError: true,
          headers: { ...reach.headers, Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` },
        });

        const { providers } = await ok(client.config.providers());
        const { providerID, modelID } = run.prompt.model;
        const variants = variantsOf(providers, providerID, modelID);

        const session = spec.resume?.fork
          ? await ok(client.session.fork({ sessionID: spec.resume.sessionId, directory }))
          : spec.resume
            ? { id: spec.resume.sessionId }
            : await ok(client.session.create({ directory, permission: run.permission }));
        // A fork drops the session's permission rules, and a resumed session keeps the old run's.
        if (spec.resume) await live(client.session.update({ sessionID: session.id, directory, permission: run.permission }));
        sessionID = session.id;
        emit({ type: 'system', sessionId: session.id, raw: session });

        if (spec.effort && !pickVariant(spec.effort, variants)) {
          emit({ type: 'warning', message: `${model} has no ${spec.effort} variant; running without effort` });
        }

        // OpenCode logs a plugin that fails to load and carries on; never run unguarded while claiming tool_hooks.
        const marker = join(configHome, 'lamproom-guard.loaded');
        if (spec.guards && !(await (exec.exists?.(marker) ?? Promise.resolve(existsSync(marker))))) throw new Error('guard plugin not loaded');

        // Subscribe only now: a fork republishes the cloned history, which must not count as this run's events.
        // The SSE stream connects on first read; wait for server.connected so no event is missed.
        // The stop handed to fetch itself, as in listModels: the SDK rebuilds the request and a collection can lose it.
        const { stream } = await client.event.subscribe(
          { directory },
          { signal: streamAbort.signal, sseMaxRetryAttempts: 1, fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: streamAbort.signal }) },
        );
        const events = stream[Symbol.asyncIterator]();
        await live(events.next());

        const normalize = createNormalizer(session.id);
        const cap = spec.limits?.maxBudgetUsd;
        const maxSteps = spec.limits?.maxTurns;
        let rootSteps = 0;
        let cutOff = false; // the step before the latest one still wanted tools
        await live(
          client.session.promptAsync({
            sessionID,
            directory,
            ...run.prompt,
            variant: pickVariant(spec.effort, variants),
            agent: 'build',
          }),
        );

        // Without an approver the mode answers; with one, an edit or shell command the policy allows goes to the owner first.
        const policy = spec.approve ? toPermissionRules({ ...spec, approve: undefined }) : [];
        const answer = async (req: PermissionRequest) => {
          const mode = replyFor(spec.permissionMode, req.permission);
          const gated = req.permission === 'edit' || req.permission === 'bash';
          // A mode that answers `once` to everything counts as allowing it, so `auto` cannot skip the owner.
          const allowed = mode.reply === 'once' || (req.patterns.length > 0 && req.patterns.every((p) => actionFor(policy, req.permission, p) === 'allow'));
          let reply: { reply: 'once' } | { reply: 'reject'; message: string } = mode;
          if (spec.approve && gated && allowed) {
            const calls = approvalCalls(req, directory);
            try {
              let yes = calls.length > 0;
              for (const call of calls) yes = yes && (await spec.approve(call));
              reply = yes ? { reply: 'once' } : { reply: 'reject', message: 'the project owner denied this' };
            } catch (e) {
              reply = { reply: 'reject', message: `the project owner's approval could not be asked: ${e instanceof Error ? e.message : String(e)}` };
            }
          }
          // A reject settles the session's other pending requests too; replying to one of those is a 404.
          await client!.permission.reply({ requestID: req.id, directory, ...reply }).catch((e: unknown) => {
            if ((e as { cause?: { status?: number } }).cause?.status !== 404) throw e;
          });
        };

        for (let r = await events.next(); !r.done; r = await events.next()) {
          const event = r.value as Event;
          // One server per run: every permission request is this run's, and an unanswered one hangs it.
          // Answered off the loop: the owner may take a while, and stop() and the step and budget limits must not wait for them.
          if (event.type === 'permission.asked') {
            answer(event.properties).catch((e: unknown) => {
              if (finished || stopped || error !== undefined) return;
              emit({ type: 'error', message: e instanceof Error ? e.message : String(e) });
              streamAbort.abort();
            });
          }
          const part = event.type === 'message.part.updated' ? event.properties.part : undefined;
          if (part?.type === 'step-finish' && part.sessionID === sessionID) {
            rootSteps += 1;
            if (rootSteps < (maxSteps ?? Infinity)) cutOff = part.reason === 'tool-calls';
          }
          for (const ev of normalize(event)) {
            // On its last allowed step OpenCode takes the tools away, the agent writes a summary, and the session
            // goes idle without an error; Claude fails such a run, so do the same. A run that was done anyway passes.
            // ponytail: with max_turns 1 there is no earlier step to tell, so it always passes.
            if (ev.type === 'result' && maxSteps !== undefined && rootSteps >= maxSteps && cutOff && error === undefined) {
              emit({ type: 'error', message: `max_turns: reached the limit of ${maxSteps} steps` });
            }
            emit(ev);
            if (ev.type === 'usage' && cap !== undefined && (ev.usage.costUsd ?? 0) >= cap && error === undefined) {
              emit({ type: 'error', message: `max_budget: spent $${ev.usage.costUsd!.toFixed(2)} of $${cap.toFixed(2)}` });
              await client.session.abort({ sessionID, directory });
            }
          }
          if (finished) break;
        }
        if (!finished && !stopped && error === undefined) {
          emit({ type: 'error', message: `opencode server ended the run early: ${server.stderrTail().trim()}` });
        }
      } catch (e) {
        if (!stopped) {
          if (e instanceof ServerStartError) exitCode = e.exitCode;
          if (error === undefined) emit({ type: 'error', message: e instanceof Error ? e.message : String(e) });
        }
      } finally {
        emitter.emit('end');
        streamAbort.abort();
        if (server && server.child.exitCode === null && server.child.signalCode === null) {
          const closed = new Promise((r) => server!.child.once('close', r));
          terminate(server.child, this.killGraceMs, exec.id === 'host'); // its process group too, on this machine
          await closed;
        }
        if (configHome) await rm(configHome, { recursive: true, force: true });
      }

      resolvePid(-1);
      rejectSession(new Error(error ?? 'run ended without a session id'));
      if (stopped) return { usage, exitCode: 130, error: 'stopped' };
      return { usage, exitCode: exitCode ?? (error ? 1 : 0), error };
    };

    return {
      sessionId,
      pid,
      events: (async function* () {
        for await (const [ev] of queue) yield ev as NormalizedEvent;
      })(),
      result: pump(),
      stop() {
        if (finished) return;
        stopped = true;
        startAbort.abort();
        const end = () => streamAbort.abort();
        if (client && sessionID) client.session.abort({ sessionID, directory }).then(end, end);
        else end();
      },
    };
  }
}
