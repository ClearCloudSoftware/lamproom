/**
 * This machine's side of the egress proxy: one proxy container per run, on the run's own internal network,
 * controlled over its stdin (see egress-proxy-main.ts). The run's boxes join that network and reach the
 * outside only through the proxy. See docs/Lamproom/Sandboxing/Egress Allowlist.md.
 */
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { CREDENTIALS } from './credentials.ts';
import { COMPOSE_PROJECT_LABEL, DOCKER_HOST_NAME, SANDBOX_USER } from './docker.ts';
import { tagOf } from './egress-proxy.ts';
import type { ProxyConfig, ProxyEvent, Route } from './egress-proxy.ts';
import type { Price, Prices } from './meter.ts';

export const PROXY_PORTS = { connect: 3128, anthropic: 8081, openrouter: 8082, inbound: 9000 } as const;

/**
 * What each credential's route lets a box call; its upstream is `https://` + the credential's host.
 * ponytail: the plan's defaults; patch the lists here once the spike has recorded what the CLIs really call.
 */
const ROUTES: Record<string, { port: number; allow: string[]; checksModels?: boolean; claude?: boolean; forbid?: Route['forbid'] }> = {
  // MCP servers and web_fetch tools make Anthropic's servers fetch URLs a box chose; web_search stays (Anthropic searches).
  CLAUDE_CODE_OAUTH_TOKEN: { port: PROXY_PORTS.anthropic, allow: ['POST /v1/messages', 'POST /v1/messages/count_tokens'], claude: true, forbid: { keys: ['mcp_servers'], tools: ['web_fetch'] } },
  OPENROUTER_API_KEY: { port: PROXY_PORTS.openrouter, allow: ['POST /api/v1/chat/completions'], checksModels: true },
};

export interface RunProxyOptions {
  image: string;
  packagesDir: string;
  egress: string[];
  /** Names from CREDENTIALS. */
  credentials: string[];
  /** The OpenRouter ids the OpenRouter route allows, without "openrouter/", each with its price. */
  models: Record<string, Price>;
  /** What the Anthropic route prices a Claude model by (`CLAUDE_PRICES`): its whole id, else a family its id names. A route refuses a model neither prices. */
  claudePrices: Prices;
  /** This machine's ports, open from the start (Ollama's). */
  forwards: number[];
  onEvent(e: ProxyEvent): void;
  /** The proxy exited on its own, after it started: not the exit `close()` causes. `stderr` is the tail of what it said. */
  onExit?(stderr: string): void;
  /** The proxy is up but did not answer a call (`op`: spent, end, flush, unforward, ...) within 5 s: the call stopped waiting and rejected. */
  onSilent?(op: string): void;
  docker?: string;
}

export interface RunProxy {
  id: string;
  network: string;
  hostName: string;
  boxPrefix: string;
  /** A box's env: HTTPS_PROXY, HTTP_PROXY and NO_PROXY in both cases, ANTHROPIC_BASE_URL, the fakes, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1, NODE_USE_ENV_PROXY=1. */
  env: Record<string, string>;
  /** By API host, for the credentials given: { 'api.anthropic.com': 'http://lr-proxy-<id>.internal:8081', 'openrouter.ai': 'http://lr-proxy-<id>.internal:8082' }. A priced route refuses a call without a step run's tag: see `routesFor`. */
  routes: Record<string, string>;
  /** `routes` for step run `run`: each ends `/s/<run>-<tag>`, the tag 8 hex characters of an HMAC of the run id, made with a key that never leaves this module (the proxy has it in memory). The proxy counts the call's spend against that run. */
  routesFor(run: number): Record<string, string>;
  /** `env` for step run `run`: its ANTHROPIC_BASE_URL is `routesFor(run)`'s. */
  envFor(run: number): Record<string, string>;
  /** The run's budget is spent: every priced call from now on gets 402 with x-should-retry: false. */
  spent(): Promise<void>;
  /** Step run `run`'s box is done: the proxy refuses its tag from now on, so a tag left in a shared folder is dead. Calls already in carry on and book as before. */
  end(run: number): Promise<void>;
  /** Resolves once every event line the proxy wrote before this is in `onEvent`. */
  flush(): Promise<void>;
  inbound: { url: string; token: string };
  /** Credentials named but not set on this machine. */
  missing: string[];
  allow(hosts: string[]): Promise<void>;
  /** Makes this machine's `port` reachable at hostName:port until the returned function runs. */
  forward(port: number): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

const LABELS = ['--label', 'lamproom=proxy', '--label', `${COMPOSE_PROJECT_LABEL}=lamproom`];
/** How long close() waits for the proxy to exit, and each call for its answer. */
const WAIT_MS = 5000;
const run = async (docker: string, args: string[]) => (await promisify(execFile)(docker, args)).stdout.trim();

export async function openRunProxy(o: RunProxyOptions): Promise<RunProxy> {
  const docker = o.docker ?? 'docker';
  for (const c of o.credentials) if (!Object.hasOwn(ROUTES, c)) throw new Error(`egress proxy: no route for ${c}`);
  const id = randomBytes(4).toString('hex');
  const network = `lr-net-${id}`;
  // Under .internal: Ollama on 127.0.0.1 answers 403 to a forwarded call whose Host is a bare name like lr-proxy-<id>.
  const hostName = `lr-proxy-${id}.internal`;
  const boxPrefix = `lr-box-${id}-`;
  const token = randomBytes(32).toString('hex');
  // The HMAC key of the step runs' tags. The proxy gets it over its stdin once it is up, so it is on no env, no command line and no `docker inspect`.
  const tagKey = randomBytes(32).toString('hex');
  const routeList: Route[] = o.credentials.map((c) => ({
    port: ROUTES[c].port,
    upstream: `https://${CREDENTIALS[c].host}`,
    credential: c,
    allow: ROUTES[c].allow,
    ...(ROUTES[c].checksModels ? { models: Object.keys(o.models), prices: { ids: o.models } } : {}),
    ...(ROUTES[c].claude ? { prices: o.claudePrices } : {}),
    ...(ROUTES[c].forbid && { forbid: ROUTES[c].forbid }),
  }));
  const config: ProxyConfig = {
    connectPort: PROXY_PORTS.connect,
    inboundPort: PROXY_PORTS.inbound,
    boxPrefix,
    egress: o.egress,
    routes: routeList,
    forwardHost: DOCKER_HOST_NAME,
    forwards: o.forwards,
  };
  // The real values stay in this process's env: the container gets them by name only.
  const set = o.credentials.filter((c) => process.env[c]);
  const missing = o.credentials.filter((c) => !process.env[c]);

  await run(docker, ['network', 'create', '--internal', ...LABELS, network]);
  const child = spawn(
    docker,
    [
      'run', '--rm', '-i', '--init', '--name', hostName, '--network', network, ...LABELS,
      '-p', `127.0.0.1::${PROXY_PORTS.inbound}`, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--read-only', '--tmpfs', '/tmp', '--user', SANDBOX_USER,
      ...['LAMPROOM_PROXY_CONFIG', 'LAMPROOM_PROXY_TOKEN', ...set].flatMap((k) => ['-e', k]),
      '-v', `${o.packagesDir}:${o.packagesDir}:ro`, '--entrypoint', 'node', o.image,
      `${o.packagesDir}/adapters/src/exec/egress-proxy-main.ts`,
    ],
    { env: { ...process.env, LAMPROOM_PROXY_CONFIG: JSON.stringify(config), LAMPROOM_PROXY_TOKEN: token }, stdio: 'pipe' },
  );

  let stderr = '';
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-8192)));
  child.stdin.on('error', () => {}); // a write after the proxy exited
  // The caller's callbacks run from this module's line handler and timers, where a throw would end lr-run-flow.
  const safely = (f: () => void) => {
    try {
      f();
    } catch {
      // the run goes on without it
    }
  };
  const pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  let exited = false;
  let started = false;
  let closing: Promise<void> | undefined;
  const exitedError = () => new Error(`egress proxy: the proxy exited ${stderr.trim()}`.trim());
  const exit = new Promise<void>((resolve) => {
    const ended = () => {
      if (exited) return;
      exited = true;
      for (const p of pending.values()) p.reject(exitedError());
      pending.clear();
      if (started && !closing) safely(() => o.onExit?.(stderr.trim().slice(-500)));
      resolve();
    };
    child.on('close', ended);
    child.on('error', (e) => ((stderr += e.message), ended()));
  });

  let onReady = () => {};
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m: (ProxyEvent & { id?: undefined }) | { kind?: undefined; id: number; ok: boolean; error?: string };
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.kind) {
      if (m.kind === 'ready') onReady();
      const e = m;
      return safely(() => o.onEvent(e));
    }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve();
    else p.reject(new Error(`egress proxy: ${m.error}`));
  });

  const write = (line: object) => {
    if (!exited) child.stdin.write(`${JSON.stringify(line)}\n`);
  };
  let seq = 0;
  // An exit rejects every call waiting. A proxy that is up but silent (its event loop blocked) would hold them forever, and a
  // step's end and every stop wait on spent, end, flush and unforward: each call stops waiting after WAIT_MS, as close() does.
  // The proxy still acts on a call it answers late (it reads its stdin in order); only the answer is dropped.
  const send = (op: { op: string; [k: string]: unknown }) => {
    let timer: NodeJS.Timeout | undefined;
    return new Promise<void>((resolve, reject) => {
      if (exited) return reject(exitedError());
      const n = ++seq;
      pending.set(n, { resolve, reject });
      write({ id: n, ...op });
      timer = setTimeout(() => {
        pending.delete(n);
        reject(new Error(`egress proxy: no answer to ${op.op} in ${WAIT_MS / 1000} s`));
        safely(() => o.onSilent?.(op.op));
      }, WAIT_MS);
    }).finally(() => clearTimeout(timer)); // else lr-run-flow lingers until it fires
  };

  const close = () =>
    (closing ??= (async () => {
      child.stdin.end();
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([exit, new Promise((r) => (timer = setTimeout(r, WAIT_MS)))]);
      clearTimeout(timer); // else lr-run-flow lingers until it fires
      await run(docker, ['rm', '-f', hostName]).catch(() => {});
      await run(docker, ['network', 'rm', network]).catch(() => {});
    })());

  let inboundUrl: string;
  try {
    let timer: NodeJS.Timeout | undefined;
    const ready = await new Promise<boolean>((resolve) => {
      onReady = () => resolve(true);
      void exit.then(() => resolve(false));
      timer = setTimeout(() => resolve(false), 30_000);
    });
    clearTimeout(timer);
    if (!ready) throw new Error(`egress proxy did not start: ${stderr.trim() || 'no ready in 30 s'}`);
    await send({ op: 'key', key: tagKey });
    // Joined to bridge only now: the proxy reaches the outside and this machine, and its published port starts working.
    await run(docker, ['network', 'connect', 'bridge', hostName]);
    inboundUrl = `http://${(await run(docker, ['port', hostName, `${PROXY_PORTS.inbound}/tcp`])).split('\n')[0]}`;
    started = true;
  } catch (e) {
    await close();
    throw e;
  }

  // A port's forward stays open while anyone holds it; the start forwards are held for the whole run.
  const forwards = new Map<number, { held: number; ready: Promise<void> }>(o.forwards.map((p) => [p, { held: 1, ready: Promise.resolve() }]));
  const forward = async (port: number) => {
    let f = forwards.get(port);
    if (!f) forwards.set(port, (f = { held: 0, ready: send({ op: 'forward', port }) }));
    const held = f;
    held.held++;
    try {
      await held.ready;
    } catch (e) {
      if (--held.held === 0 && forwards.get(port) === held) {
        forwards.delete(port);
        // A forward given up on is still opened when the proxy gets to its line, and no one would close it: this unforward,
        // sent after it, does (the proxy reads its lines in order). Its answer is ignored; after a refusal, or once the
        // proxy exited, it does nothing.
        write({ id: ++seq, op: 'unforward', port });
      }
      throw e;
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      if (--held.held > 0 || forwards.get(port) !== held) return;
      forwards.delete(port);
      await send({ op: 'unforward', port });
    };
  };

  const proxyUrl = `http://${hostName}:${PROXY_PORTS.connect}`;
  const noProxy = `${hostName},localhost,127.0.0.1,::1`;
  const routesOf = (tag = '') => Object.fromEntries(routeList.map((r) => [CREDENTIALS[r.credential].host, `http://${hostName}:${r.port}${tag}`]));
  const routes = routesOf();
  const env = {
    HTTPS_PROXY: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, http_proxy: proxyUrl, NO_PROXY: noProxy, no_proxy: noProxy,
    ...(routes['api.anthropic.com'] ? { ANTHROPIC_BASE_URL: routes['api.anthropic.com'] } : {}),
    ...Object.fromEntries(o.credentials.map((c) => [c, CREDENTIALS[c].fake])),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    // Node's fetch and http ignore HTTPS_PROXY without it, so a host allowed at a gate stayed out of reach.
    NODE_USE_ENV_PROXY: '1',
  };
  const routesFor = (run: number) => routesOf(`/s/${run}-${tagOf(tagKey, run)}`);
  return {
    id,
    network,
    hostName,
    boxPrefix,
    env,
    routes,
    routesFor,
    envFor: (run) => ({ ...env, ...(routes['api.anthropic.com'] ? { ANTHROPIC_BASE_URL: routesFor(run)['api.anthropic.com'] } : {}) }),
    spent: () => send({ op: 'spent' }),
    end: (run) => send({ op: 'end', run }),
    flush: () => send({ op: 'flush' }),
    inbound: { url: inboundUrl, token },
    missing,
    // An allow given up on is still carried out when the proxy gets to its line, though the run never pinned the host:
    // this disallow, sent after it, takes it back (the proxy reads its lines in order), as an unforward follows a forward.
    allow: (hosts) =>
      send({ op: 'allow', hosts }).catch((e: unknown) => {
        write({ id: ++seq, op: 'disallow', hosts });
        throw e;
      }),
    forward,
    close,
  };
}

/**
 * Removes the networks dead runs left: unused ones labelled lamproom=proxy, over a minute old, so a run that
 * has just created its network and not yet attached its proxy keeps it. `olderThan` is a Docker duration.
 */
export async function pruneProxyNetworks(docker = 'docker', olderThan = '1m'): Promise<void> {
  await run(docker, ['network', 'prune', '-f', '--filter', 'label=lamproom=proxy', '--filter', `until=${olderThan}`]);
}
