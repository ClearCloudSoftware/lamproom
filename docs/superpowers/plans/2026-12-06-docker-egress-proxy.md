# Docker Egress Proxy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agent steps in Docker boxes (the Normal tier, and Untrusted under gVisor) reach only their model APIs and the hosts their run allows, and never hold the real Claude token or OpenRouter key.

**Architecture:** Each run with agent steps in Docker boxes gets its own internal Docker network and one proxy container. The proxy sits on that network and on Docker's default bridge. Boxes sit on the internal network only, so the proxy is their one way out.

The proxy is a Node script with no dependencies:
- It adds the real credentials on the agents' API routes.
- It lets HTTPS through to allowed hosts only.
- It forwards the ask broker's and Ollama's ports to this machine.
- It carries this machine's requests in to OpenCode's server in a box.

lr-run-flow starts it, controls it over its stdin and stdout, and stops it when the run ends.

**Tech Stack:** Node 24 standard library (`node:http`, `node:https`, `node:net`, `node:dns`, `node:tls` in tests), Docker CLI, `node:test`.

**Spec:** `docs/Lamproom/Sandboxing/Agentgateway Option.md`, section *What to borrow for our own proxy* (rows 1–9). The design rules are in `docs/Lamproom/Sandboxing/Egress Allowlist.md` and `docs/Lamproom/Sandboxing/Credential Injecting Proxy.md`.

This plan departs from the note in two places:
- The live allowlist arrives over the proxy's stdin instead of a file. The proxy container mounts nothing from the run folder, and the acknowledgement means a host is allowed before a retry starts.
- A fourth listener carries this machine's requests in to a box. A probe showed boxes on an internal network can't publish ports (*Known facts*).

## Before you start

- Start after `fix/security-review` is merged into `dev` (Alex, 2026-12-06). Cut `feature/docker-egress-proxy` from that `dev`, in `.claude/worktrees/docker-egress-proxy`.
- The plan is written against `fix/security-review`'s code:
  - `SandboxProfile.env` lists variable names (`string[]`).
  - `sandboxFor` takes `runsDir` as its fifth argument.
  - Pins are written with `writePin` (`packages/cli/src/pin.ts`).
  - `flow-exec.ts` exports `LAMPROOM_CODE`.

  Find code by name; line numbers drift.
- Tasks 1 and 8 make live calls on Alex's Claude subscription and OpenRouter key, a few cents. Ask Alex before each one.

## Known facts

Probed on Alex's Docker Desktop 29.8.0 on 2026-12-06, with `lamproom:cli`:

| Fact | So |
|---|---|
| A container on an `--internal` network only can't be reached through a published port | Reach OpenCode's server in a box through the proxy (`ExecHost.endpoint`), not `-p` |
| On an `--internal` network, outside names don't resolve, but container names do | No DNS leak; boxes find the proxy by its name |
| A box on the internal network only can't reach `host.docker.internal` at all | Reach the ask broker and Ollama through the proxy's forwards |
| A container started on the internal network, then joined to `bridge` with `docker network connect bridge <name>`, reaches this machine's loopback and resolves outside names. Its ports published at start begin to work | The proxy's start sequence |
| `docker run` refuses two `--network` flags when one is `bridge` | Use `docker network connect` |
| The OpenCode provider calls `exec.endpoint(port)` when the exec host has one, and then publishes nothing (`packages/adapters/src/agent/opencode/server.ts`, `startServer`). `opencode serve` listens on `0.0.0.0` in a box | Inbound needs only `endpoint` |

## Global Constraints

- **Standard library only.** The proxy uses Node's standard library, with no new npm dependency and no image change. It runs in `boxImage()` (`lamproom:cli`, Node 24.11.1, which runs `.ts` directly) from Lamproom's `packages` folder, mounted read-only at its host path.
- **Credentials stay out.** A real credential never enters a box, a log line, a pin or a process list. The proxy container gets each one by name (`-e NAME`), with the value in the docker client's env, as `dockerExecHost` passes env.
- **Default deny.** Refuse when any of these holds:
  - the host isn't on the run's list;
  - the port isn't 443;
  - the method and path aren't on a route's list;
  - the model isn't approved;
  - the body doesn't parse;
  - the credential isn't set.
- **Fakes.** A box gets the fakes from `CREDENTIALS`, moved from `KNOWN` in `opensandbox/box.ts`: `sk-ant-oat01-` + 86 zeros, and `sk-or-v1-` + 64 zeros. The CLIs accept those shapes.
- **Names.** `<id>` is 8 random hex characters, new for each run start or resume. The network is `lr-net-<id>`, the proxy is `lr-proxy-<id>`, and each box is `lr-box-<id>-<6 hex>`. Every one has the labels `lamproom=proxy` and `com.docker.compose.project=lamproom`.
- **Ports in the proxy.** CONNECT on 3128, the Anthropic route on 8081, the OpenRouter route on 8082, and inbound on 9000 (published as `127.0.0.1::9000`). A forward listens on the same number as this machine's port.
- **Unchanged.** Shell (check) steps stay `--network none`. `runtime: opensandbox` is untouched. Windows still runs no boxes (`isolationFor`).
- **Docs.** House style in `docs/Lamproom`: Lamproom, never FlowBoard; short sentences.

## Review Focus

1. **The SNI doesn't match the CONNECT host.** A box CONNECTs to an allowed host, then sends a ClientHello naming another site on the same CDN. Expected: the tunnel closes, and a `denied` event names both hosts. Test in Task 2.
2. **An allowed name resolves to an internal address.** `*.example.com` resolves to `127.0.0.1`, `169.254.169.254` or `192.168.65.254` (Docker Desktop's address for this machine). Expected: a 403 and no connection. Test in Task 2.
3. **A box sends a key of its own.** An agent puts its own `Authorization`, `x-api-key` or cookie on a route request. Expected: the upstream sees only `Authorization: Bearer <real>`. Test in Task 3.
4. **lr-run-flow is killed mid-run.** Expected: the proxy exits within 15 s (stdin closed, or no ping), `--rm` removes it, and the next run's start prunes the network. Test in Task 4.
5. **Parallel steps.** Two steps' broker forwards are open and one closes. Expected: the other keeps working, and so does the Ollama forward opened at start. Test in Task 4.

## File Structure

| File | Responsibility |
|---|---|
| Create `packages/adapters/src/exec/credentials.ts` | `CREDENTIALS`: each injectable variable's API host and fake |
| Create `packages/adapters/src/exec/egress-proxy.ts` | The proxy: `startProxy`, and the pure checks `hostAllowed`, `isInternalAddress`, `sniOf` |
| Create `packages/adapters/src/exec/egress-proxy-main.ts` | The container's entry: config from env, control lines on stdin, events on stdout |
| Create `packages/adapters/src/exec/run-proxy.ts` | This machine's side: `openRunProxy`, `pruneProxyNetworks` |
| Modify `packages/adapters/src/exec/docker.ts` | A box joins its run's network under a name, gets the proxy's env, `endpoint`, `expose` and `routes` |
| Modify `packages/core/src/ports/exec-host.ts` | `ExecHost.expose?`, `ExecHost.routes?`, and the `egressAllow` comment |
| Modify `packages/adapters/src/exec/opensandbox/box.ts`, `packages/adapters/src/index.ts` | Use `CREDENTIALS`; export the new functions and types |
| Modify `packages/cli/src/flow-config.ts`, `packages/cli/src/isolation.ts` | `sandbox.egress` on docker; a project's accepted hosts join it |
| Modify `packages/cli/src/run.ts`, `packages/cli/src/flow-run.ts` | `RunDeps`; open and close the proxy for a run and a resume; denials; allowing a host |
| Modify `packages/cli/src/flow-exec.ts`, `packages/cli/src/models.ts` | The ask broker through `expose`; OpenRouter's base URL in a box |
| Modify `packages/adapters/src/agent/opencode/options.ts` | `small_model` is the step's own model |
| Modify `packages/cli/src/settings.ts` | The Normal tier's text |

---

### Task 1: Spike: do the CLIs work through a proxy that swaps the key, and what do they call?

Live: ask Alex first. If Claude refuses the swapped token, stop and tell Alex. The fallback is TLS interception, as OpenSandbox's vault does it (`docs/Lamproom/Sandboxing/OpenSandbox Spike.md`, t3), and this plan changes.

**Files:**
- Create: `docs/Lamproom/Sandboxing/Docker Egress Proxy Spike.md`
- Scratch, not committed: `proxy.mjs` in the session's scratch folder

- [ ] **Step 1: Ask Alex** to OK one Claude call (his subscription, `--model haiku`) and two OpenCode calls on `openrouter/deepseek/deepseek-v4.1-flash`.
- [ ] **Step 2: Write the scratch proxy.** It uses Node's standard library and listens on 127.0.0.1:
  - Ports 8081 and 8082 send to `https://api.anthropic.com` and `https://openrouter.ai`. Each logs `METHOD path model` (the `model` from a JSON body) and replaces `Authorization` with `Bearer $REAL_ANTHROPIC` or `Bearer $REAL_OPENROUTER`.
  - Port 3128 accepts CONNECT, logs `host:port` and tunnels everything.
- [ ] **Step 3: Claude.** Run `HTTPS_PROXY=http://127.0.0.1:3128 ANTHROPIC_BASE_URL=http://127.0.0.1:8081 CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-<86 zeros> claude -p "Reply with the word ok" --model haiku`. Expected: `ok`. Run it again with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
- [ ] **Step 4: OpenCode.** Run `OPENCODE_CONFIG_CONTENT='{"provider":{"openrouter":{"options":{"baseURL":"http://127.0.0.1:8082/api/v1"}}}}' OPENROUTER_API_KEY=sk-or-v1-<64 zeros> HTTPS_PROXY=http://127.0.0.1:3128 opencode run -m openrouter/deepseek/deepseek-v4.1-flash "Reply with the word ok"`. Expected: `ok`. Run it again with `"small_model":"openrouter/deepseek/deepseek-v4.1-flash"` added to the config.
- [ ] **Step 5: Write the note.** For each CLI, record:
  1. whether the swap worked;
  2. every `METHOD /path` it called on its route;
  3. every CONNECT host, and which env setting turned it off;
  4. the models OpenCode asked for, with and without `small_model`.

  Copy *Known facts* above into the note.
- [ ] **Step 6: Commit** the note: `docs(sandboxing): spike for the docker egress proxy`.

The note feeds Task 4's route lists and its box env. Where the note differs from the values in this plan, the note wins. Update the values here in the same commit.

### Task 2: The proxy's CONNECT allowlist

**Files:**
- Create: `packages/adapters/src/exec/credentials.ts`, `packages/adapters/src/exec/egress-proxy.ts`
- Modify: `packages/adapters/src/exec/opensandbox/box.ts` (replace `KNOWN` with `CREDENTIALS`)
- Test: `packages/adapters/test/egress-proxy.test.ts`

**Interfaces:**
- Produces (Task 3 adds routes, forwards and inbound to the same `startProxy`):

```ts
// credentials.ts: the two entries KNOWN holds today, under this name
export const CREDENTIALS: Record<string, { host: string; fake: string }>;

// egress-proxy.ts
export interface Route { port: number; upstream: string; credential: string; allow: string[]; models?: string[] }
export interface ProxyConfig { connectPort: number; inboundPort: number; boxPrefix: string; egress: string[]; routes: Route[]; forwardHost: string; forwards: number[] }
export type ProxyEvent =
  | { kind: 'ready' }
  | { kind: 'denied'; host: string; port?: number; method?: string; path?: string; reason: string }
  | { kind: 'call'; host: string; method: string; path: string; status: number; 'gen_ai.request.model'?: string };
export interface ProxyDeps {
  lookup: (host: string) => Promise<string>; // one address
  connect: (ip: string, port: number) => import('node:net').Socket;
  request: typeof import('node:https').request;
}
export interface Proxy { allow(hosts: string[]): void; forward(port: number, at?: number): Promise<void>; unforward(port: number): Promise<void>; close(): Promise<void> }
export function startProxy(config: ProxyConfig, env: NodeJS.ProcessEnv, emit: (e: ProxyEvent) => void, deps?: Partial<ProxyDeps>): Promise<Proxy>;
export function hostAllowed(host: string, egress: string[]): boolean;
export function isInternalAddress(ip: string): boolean;
/** The server name in a TLS ClientHello; null while `hello` holds less than one whole record; undefined when it names none. */
export function sniOf(hello: Buffer): string | undefined | null;
```

The CONNECT listener on `connectPort` works in this order:
1. Accept port 443 only, for a host `hostAllowed` passes.
2. Look the host up once with `deps.lookup`, and refuse when `isInternalAddress` holds.
3. Answer `HTTP/1.1 200 Connection Established`.
4. Read the client's bytes until `sniOf` isn't `null`, at most 16 KiB.
5. Destroy the socket unless the SNI equals the CONNECT host, case-insensitively.
6. Only then `deps.connect(ip, 443)`, write the bytes read so far, and pipe both ways.

A refusal before the 200 is `403` with the body `lamproom: <reason>` and a `denied` event. Any request that isn't CONNECT gets `403 lamproom: only HTTPS goes through this proxy`.

`allow` adds hosts for every CONNECT after it. `startProxy` emits `{ kind: 'ready' }` once it listens. The defaults are `node:dns` `lookup`, `net.connect` and `https.request`.

- [ ] **Step 1: Write the failing tests.** Tests run the proxy on 127.0.0.1 with free ports. `deps.lookup` maps test names to public addresses (`allowed.test` → `93.184.215.14`), and `deps.connect` dials a local net server instead:

```ts
test('hostAllowed: exact names, and *.domain for the names below it only', () => {
  assert.ok(hostAllowed('registry.npmjs.org', ['registry.npmjs.org']));
  assert.ok(hostAllowed('Registry.NPMJS.org.', ['registry.npmjs.org']));
  assert.ok(hostAllowed('a.b.example.com', ['*.example.com']));
  assert.ok(!hostAllowed('example.com', ['*.example.com']));
  assert.ok(!hostAllowed('evilexample.com', ['*.example.com']));
});
test('isInternalAddress: loopback, private, link-local, CGNAT, unspecified, ULA and mapped forms', () => {
  for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.65.254', '169.254.169.254', '100.64.0.1', '0.0.0.0', 'fe80::1', 'fd12::1', '::ffff:127.0.0.1'])
    assert.ok(isInternalAddress(ip), ip);
  for (const ip of ['8.8.8.8', '104.16.1.1', '172.32.0.1', '2606:4700::1']) assert.ok(!isInternalAddress(ip), ip);
});
// ClientHellos are captured from tls.connect({ socket, servername }) against a net server that records the bytes
test('sniOf: the name in a ClientHello; null for its first 100 bytes; undefined when it names none', () => {
  assert.equal(sniOf(hello('registry.npmjs.org')), 'registry.npmjs.org');
  assert.equal(sniOf(hello('registry.npmjs.org').subarray(0, 100)), null);
  assert.equal(sniOf(helloWithoutName), undefined);
});
test('CONNECT to an allowed host on 443 tunnels once the SNI matches', ...);        // the local server echoes; the client reads its own bytes back
test('CONNECT is refused for a host off the list, a port other than 443, and a name that resolves inside', ...);
  // each answers 403; events: reason 'not on the egress list' / 'only port 443' / 'resolves to an internal address 169.254.169.254'
test('a ClientHello naming another host closes the tunnel and says so', ...);       // denied: { host: 'allowed.test', reason: 'the TLS name is evil.test' }; the local server never sees a connection
test('a ClientHello split across two writes is still read', ...);
test('allow() lets a host through from the next CONNECT on', ...);
test('a plain HTTP request to the CONNECT port is refused', ...);                    // 403, body 'lamproom: only HTTPS goes through this proxy'
```

- [ ] **Step 2: Run** `node --test packages/adapters/test/egress-proxy.test.ts`. Expected: it fails, because the module doesn't exist.
- [ ] **Step 3: Implement** `credentials.ts`, and the four exports plus the CONNECT listener in `egress-proxy.ts`. Point `box.ts` at `CREDENTIALS`. `sniOf` reads one TLS handshake record: it skips the session id, cipher suites and compression methods, then walks the extensions to type 0.
- [ ] **Step 4: Run** the test file, `node --test packages/adapters/test/opensandbox-box.test.ts` and `pnpm typecheck:packages`. Expected: all pass.
- [ ] **Step 5: Commit:** `feat(sandbox): the egress proxy's CONNECT allowlist`.

### Task 3: The proxy's credential routes, forwards and inbound

**Files:**
- Modify: `packages/adapters/src/exec/egress-proxy.ts`
- Test: `packages/adapters/test/egress-proxy.test.ts`

**Interfaces:**
- Consumes and fills in Task 2's `startProxy`, `Route`, `ProxyConfig` and `Proxy.forward`/`unforward`.

There is one listener for each `Route`, on its `port`:
1. Match `METHOD path` against `allow`. The query string is ignored, and a trailing `*` means a prefix.
2. When `models` is set, read the body (at most 32 MiB) and require its JSON `model` to be on the list. Send the body on byte for byte.
3. Drop `authorization`, `x-api-key`, `proxy-authorization`, `cookie` and the hop-by-hop headers. Set `host` to the upstream's, and `authorization` to `Bearer <env[credential]>`.
4. Send with `deps.request` and pipe the response unbuffered.

A credential missing from `env` gets `502` with `{"error":{"type":"lamproom_proxy","message":"lamproom: <NAME> is not set on this machine"}}`. A refusal gets `403` with the same shape, plus a `denied` event. Every answered request emits `call` with `gen_ai.request.model` when there was one.

`forward(port, at = port)` listens on `at` and pipes each connection to `forwardHost:port`:
- It is idempotent.
- It refuses `connectPort`, `inboundPort` and any route's port.
- `unforward` closes the listener.
- `config.forwards` opens at start.

Inbound on `inboundPort` requires both of these, or answers 403:
- `x-lamproom-token` equal to `env.LAMPROOM_PROXY_TOKEN`;
- `x-lamproom-box: <name>:<port>`, where `name` starts with `boxPrefix`.

It looks the box's name up with `deps.lookup`, with no internal-address check, since boxes are internal. It sends the request on with `http.request` to that address and the given port as it came, `Authorization` included (that is OpenCode's server password). It drops only the two `x-lamproom-*` headers and pipes both ways.

- [ ] **Step 1: Write the failing tests.** `deps.request` is `http.request` against local servers:

```ts
test("a route drops the box's credentials and sends the real one as a Bearer", ...);
  // box sends authorization 'Bearer sk-ant-oat01-000…', x-api-key 'stolen', cookie 'a=b', proxy-authorization 'x'
  // upstream sees authorization 'Bearer REAL', host 'api.anthropic.com', and none of x-api-key, cookie, proxy-authorization
test('a route refuses a method or path off its list, and ignores the query string', ...);
  // POST /v1/messages?beta=true → 200; GET /v1/models → 403 and denied { method: 'GET', path: '/v1/models' }
test('a route with models refuses another model and passes an approved body byte for byte', ...);
  // {"model":"x/approved"} → upstream body identical; {"model":"x/other"} → 403 'model x/other is not approved'; 'not json' → 403
test('a route streams: the first SSE event arrives before the upstream ends', ...);
  // upstream writes 'data: 1\n\n', waits 300 ms, writes 'data: 2\n\n'; the client has 'data: 1' before 300 ms pass
test('a route whose credential is not set answers 502 and calls nothing', ...);
test("forward reaches this machine's port and unforward closes it; the proxy's own ports are refused", ...);
  // forward(target, at) → bytes round-trip; unforward → ECONNREFUSED; forward(3128) rejects /own port/
test('inbound needs the token and a box of this run, and passes Authorization through', ...);
  // right token + 'lr-box-t-aaaaaa:<port>' → reaches the server, which sees authorization 'Basic x';
  // a wrong token, a missing token, or 'other:<port>' → 403
```

- [ ] **Step 2: Run** the test file. Expected: the new tests fail.
- [ ] **Step 3: Implement** the routes, forwards and inbound in `egress-proxy.ts`.
- [ ] **Step 4: Run** the test file and `pnpm typecheck:packages`. Expected: all pass.
- [ ] **Step 5: Commit:** `feat(sandbox): the egress proxy's credential routes, forwards and inbound`.

### Task 4: The proxy container and its control

**Files:**
- Create: `packages/adapters/src/exec/egress-proxy-main.ts`, `packages/adapters/src/exec/run-proxy.ts`
- Modify: `packages/adapters/src/index.ts`
- Test: `packages/adapters/test/run-proxy.test.ts`

**Interfaces:**
- Consumes: `startProxy`, `ProxyConfig`, `ProxyEvent` and `CREDENTIALS` (Tasks 2 and 3).
- Produces:

```ts
// egress-proxy-main.ts
// env: LAMPROOM_PROXY_CONFIG (ProxyConfig plus idleMs, default 15000), LAMPROOM_PROXY_TOKEN, and the credentials by name
// stdin lines: {"id":1,"op":"allow","hosts":["x"]} | {"id":2,"op":"forward","port":51234} | {"id":3,"op":"unforward","port":51234} | {"op":"ping"}
// stdout lines: each ProxyEvent, and the replies {"id":1,"ok":true} or {"id":1,"ok":false,"error":"…"}
// it exits 0 when stdin ends, or when no line arrives for idleMs

// run-proxy.ts
export const PROXY_PORTS = { connect: 3128, anthropic: 8081, openrouter: 8082, inbound: 9000 } as const;
export interface RunProxyOptions {
  image: string; packagesDir: string; egress: string[];
  credentials: string[];  // names from CREDENTIALS
  models: string[];       // OpenRouter ids the OpenRouter route allows, without "openrouter/"
  forwards: number[];     // this machine's ports, open from the start (Ollama's)
  onEvent(e: ProxyEvent): void; docker?: string;
}
export interface RunProxy {
  id: string; network: string; hostName: string; boxPrefix: string;
  /** A box's env: HTTPS_PROXY, HTTP_PROXY and NO_PROXY in both cases, ANTHROPIC_BASE_URL, the fakes, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1. */
  env: Record<string, string>;
  /** By API host, for the credentials given: { 'api.anthropic.com': 'http://lr-proxy-<id>:8081', 'openrouter.ai': 'http://lr-proxy-<id>:8082' }. */
  routes: Record<string, string>;
  inbound: { url: string; token: string };
  /** Credentials named but not set on this machine. */
  missing: string[];
  allow(hosts: string[]): Promise<void>;
  /** Makes this machine's `port` reachable at hostName:port until the returned function runs. */
  forward(port: number): Promise<() => Promise<void>>;
  close(): Promise<void>;
}
export function openRunProxy(o: RunProxyOptions): Promise<RunProxy>;
/** Removes the networks dead runs left: unused ones labelled lamproom=proxy. */
export function pruneProxyNetworks(docker?: string): Promise<void>;
```

The routes are these, unless the spike recorded others:
- `CLAUDE_CODE_OAUTH_TOKEN` → `https://api.anthropic.com`, allowing `['POST /v1/messages', 'POST /v1/messages/count_tokens']`.
- `OPENROUTER_API_KEY` → `https://openrouter.ai`, allowing `['POST /api/v1/chat/completions']`, with `models`.

`openRunProxy` works in this order:
1. Run `docker network create --internal --label lamproom=proxy --label com.docker.compose.project=lamproom lr-net-<id>`.
2. Spawn, and keep, this container:

   ```
   docker run --rm -i --init --name lr-proxy-<id> --network lr-net-<id> --label lamproom=proxy \
     --label com.docker.compose.project=lamproom -p 127.0.0.1::9000 --cap-drop ALL \
     --security-opt no-new-privileges --read-only --tmpfs /tmp --user 1000:1000 \
     -e LAMPROOM_PROXY_CONFIG -e LAMPROOM_PROXY_TOKEN -e <each credential set here> \
     -v <packagesDir>:<packagesDir>:ro --entrypoint node <image> \
     <packagesDir>/adapters/src/exec/egress-proxy-main.ts
   ```

   The values go in the docker client's env.
3. Wait for `ready`, at most 30 s. Otherwise fail with the proxy's stderr.
4. Run `docker network connect bridge lr-proxy-<id>`.
5. Read `docker port lr-proxy-<id> 9000/tcp` for `inbound.url`.
6. Send `ping` every 5 s.

`close()` ends stdin, waits up to 5 s, then runs `docker rm -f` and `docker network rm`. `pruneProxyNetworks` runs `docker network prune -f --filter label=lamproom=proxy`.

- [ ] **Step 1: Write the failing tests.** The first three run without Docker, against `node egress-proxy-main.ts` on this machine with free ports. The rest skip without Docker or `lamproom:cli`, as `docker.test.ts` does:

```ts
test('the main process says ready, answers each op with its id, and exits 0 when stdin ends', ...);
test('the main process exits when no line arrives for idleMs', ...);                 // idleMs 300 → exit within 2 s
test('a bad control line gets ok:false and the proxy keeps running', ...);
test("a box reaches this machine's port only through a forward", ...);
  // host listener on 127.0.0.1:P; box `node -e` net.connect(P, hostName) → ECONNREFUSED, then after forward(P) → 'host-ok';
  // box → host.docker.internal:P → EAI_AGAIN
test('two forwards: closing one leaves the other and the start forwards working', ...);   // Review Focus 5
test('inbound reaches a box of this run by name', ...);
  // `docker run --name ${boxPrefix}t --network ${network}` serving on 8123;
  // fetch(inbound.url, { headers: { 'x-lamproom-token': token, 'x-lamproom-box': `${boxPrefix}t:8123` } }) → 'box-ok'
test('close() leaves no container and no network', ...);
test('a killed lr-run-flow takes its proxy with it, and the next start prunes the network', ...);   // Review Focus 4
  // a child process opens a proxy and is SIGKILLed; within 20 s `docker ps -a --filter name=lr-proxy-<id>` is empty; pruneProxyNetworks() removes lr-net-<id>
```

- [ ] **Step 2: Run** `node --test packages/adapters/test/run-proxy.test.ts`. Expected: it fails.
- [ ] **Step 3: Implement** both files, and export `openRunProxy`, `pruneProxyNetworks`, `PROXY_PORTS`, `CREDENTIALS` and the types from `packages/adapters/src/index.ts`.
- [ ] **Step 4: Run** the test file and `pnpm typecheck:packages`. Expected: all pass, or skip without Docker.
- [ ] **Step 5: Commit:** `feat(sandbox): a proxy container per run, controlled over its stdin`.

### Task 5: Boxes on the proxy

**Files:**
- Modify: `packages/core/src/ports/exec-host.ts`, `packages/adapters/src/exec/docker.ts`
- Test: `packages/adapters/test/docker.test.ts`

**Interfaces:**
- Consumes: `RunProxy` (Task 4).
- Produces:

```ts
// exec-host.ts, on ExecHost
/** Makes this machine's `port` reachable from the process at `hostName`:`port` until the returned function runs. Absent: the process reaches it directly. */
expose?(port: number): Promise<() => Promise<void>>;
/** Where the process reaches a model API through a proxy that adds its credential, by API host. */
readonly routes?: Readonly<Record<string, string>>;
// and egressAllow's comment: `[]` = offline; a list = only these hosts, through the run's egress proxy

// docker.ts
export type BoxProxy = Pick<RunProxy, 'network' | 'hostName' | 'boxPrefix' | 'env' | 'routes' | 'inbound' | 'forward'>;
export function dockerArgs(profile: SandboxProfile, command: string, args: string[], cwd: string, envNames: string[], ports?: number[], box?: { network: string; name: string }): string[];
export function dockerExecHost(profile: SandboxProfile, opts?: { tmpDir?: string; docker?: string; proxy?: BoxProxy }): ExecHost;
```

`dockerArgs` with `box` adds `--network <network> --name <name>` and publishes nothing. Without `box`, it behaves as today: `[]` is `--network none`, `['*']` is open, and any other list throws `sandbox: egressAllow needs the run's egress proxy`. Task 7 removes the open `['*']` mode once nothing uses it, so every commit between now and then stays green.

`dockerExecHost` with `proxy`:
- It names each box `${boxPrefix}${6 hex}`.
- The proxy's `env` goes into the docker client's env over the caller's, and its names into `-e`. So a credential that the caller or `profile.env` names arrives as the fake.
- `hostName` is `proxy.hostName`, `expose` is `proxy.forward`, and `routes` is `proxy.routes`.
- `endpoint(port)` returns `{ url: proxy.inbound.url, headers: { 'x-lamproom-token': proxy.inbound.token, 'x-lamproom-box': `${lastBox}:${port}` } }`.

- [ ] **Step 1: Write the failing tests:**

```ts
test('dockerArgs: a box on the proxy joins the run network under its name and publishes nothing', () => {
  const a = dockerArgs({ ...PROFILE, egressAllow: ['registry.npmjs.org'] }, 'x', [], '/w', [], [4096], { network: 'lr-net-1', name: 'lr-box-1-aaaaaa' }).join(' ');
  assert.ok(a.includes('--network lr-net-1') && a.includes('--name lr-box-1-aaaaaa'));
  assert.ok(!a.includes('-p ') && !a.includes('--network none'));
});
test('dockerArgs refuses an allowlist without the run proxy', () => { // the existing refusal test, renamed
  assert.throws(() => dockerArgs({ ...PROFILE, egressAllow: ['api.anthropic.com'] }, 'sh', [], '/w', []), /egress proxy/);
});
test('a proxied box gets the fake even when this machine and the caller hold the real token', ...);
  // opts.docker = a script that prints JSON { argv, token: process.env.CLAUDE_CODE_OAUTH_TOKEN };
  // process.env and the caller's env hold 'real', profile.env names it; the output's token is the fake, and argv has -e CLAUDE_CODE_OAUTH_TOKEN
test('endpoint names the box the last spawn started; expose asks the proxy; hostName and routes are the proxy\'s', ...);
```

- [ ] **Step 2: Run** `node --test packages/adapters/test/docker.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the port additions and `docker.ts`.
- [ ] **Step 4: Run** the test file and `pnpm typecheck:packages`. Expected: all pass.
- [ ] **Step 5: Commit:** `feat(sandbox): docker boxes join their run's proxy network`.

### Task 6: Docker sandboxes take an egress list

**Files:**
- Modify: `packages/cli/src/flow-config.ts`, `packages/cli/src/isolation.ts`
- Test: `packages/cli/test/flow-config.test.ts`; the test file that covers `isolationFor` (`git grep -l isolationFor packages/cli/test`)

**Interfaces:**
- Produces: the docker `Sandbox` becomes `{ runtime: 'docker'; image: string; env: string[]; egress: string[]; limits?: Limits; gvisor?: true }`. `SandboxSchema`'s docker branch takes `egress: z.array(z.string()).default([])`, so an older pin reads as `[]`.

Behaviour:
- **`sandbox.egress`** is allowed on docker, under the same host-name rule as on OpenSandbox. `sandbox.credentials` stays OpenSandbox's only.
- **The default is `[]`.** A docker box's egress doesn't take `NEEDS` hosts: model APIs go through routes, and Ollama through a forward.
- **`isolationFor`:** the default box gets `egress: []`. A project's accepted hosts join a docker box's egress the way they join OpenSandbox's: for Normal, for a Trusted project's own docker flow, and for Untrusted.
- **Warnings:**
  - Remove the warning `sandbox: ai steps have open network access and the variables in sandbox.env`, and the `ponytail:` comment above it.
  - Add a warning for each `sandbox.env` name that isn't a `NEEDS` credential: `sandbox: <NAME> goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY`.

- [ ] **Step 1: Write the failing tests:**

```ts
test('a docker sandbox takes egress hosts', ...);
  // config.sandbox deepEqual { runtime: 'docker', image: 'x', env: [], egress: ['registry.npmjs.org'] }
test('a docker sandbox still refuses credentials', ...);   // error 'sandbox.credentials: only for runtime opensandbox'
test('sandbox.env names other than the agents\' keys get a warning, and no step is called online', ...);
  // warnings include the line for GITHUB_TOKEN; none for CLAUDE_CODE_OAUTH_TOKEN; none contains 'open network access'
test("isolationFor: a project's accepted hosts join a docker box's egress", ...);
  // isolationFor('normal', undefined, [...], false, ['registry.npmjs.org']) → sandbox.egress ['registry.npmjs.org'];
  // isolationFor('untrusted', undefined, [...], true, ['registry.npmjs.org']) → the same, with gvisor: true
test('an older pin of a docker sandbox reads with egress []', () => {
  assert.deepEqual(SandboxSchema.parse({ runtime: 'docker', image: 'x', env: [] }), { runtime: 'docker', image: 'x', env: [], egress: [] });
});
```

- [ ] **Step 2: Run** the two test files. Expected: the new tests fail.
- [ ] **Step 3: Implement** the changes in `flow-config.ts` and `isolation.ts`, and update the comment on `isolationFor`'s project hosts.
- [ ] **Step 4: Run** the two test files and `pnpm typecheck:packages`. Expected: all pass.
- [ ] **Step 5: Commit:** `feat(sandbox): docker sandboxes take an egress list`.

### Task 7: Runs start, use and stop the proxy

**Files:**
- Modify: `packages/cli/src/run.ts` (`RunDeps`), `packages/cli/src/flow-run.ts`, `packages/cli/src/flow-exec.ts`, `packages/cli/src/models.ts`, `packages/adapters/src/agent/opencode/options.ts`
- Test: `packages/cli/test/flow-run.test.ts`, `packages/cli/test/flow-exec.test.ts`, `packages/adapters/test/opencode-options.test.ts`

**Interfaces:**
- Consumes:
  - `openRunProxy`, `pruneProxyNetworks`, `RunProxy`, `CREDENTIALS` (Task 4);
  - `dockerExecHost(profile, { proxy })`, `BoxProxy`, `ExecHost.expose`, `ExecHost.routes` (Task 5);
  - the docker `Sandbox.egress` (Task 6).
- Produces:

```ts
// run.ts, on RunDeps
openRunProxy?: typeof openRunProxy;
pruneProxyNetworks?: typeof pruneProxyNetworks;
// flow-run.ts
export const sandboxFor: (sb: Extract<Sandbox, { runtime: 'docker' }>, artifactsDir: string, repoPath: string, dataDir: string, runsDir: string, proxy?: BoxProxy) => NonNullable<ExecContext['sandbox']>;
// flow-exec.ts, on ExecContext
opencodeConfig?(model: string, hostName?: string, routes?: Readonly<Record<string, string>>): Record<string, unknown> | undefined;
// models.ts
export const opencodeConfigFor: (dataDir: string) => (model: string, hostName?: string, routes?: Readonly<Record<string, string>>) => Record<string, unknown> | undefined;
```

**Start and resume.** This happens in `runFlow`, where `openBox` runs, and in `resume`, where `connectBox` runs. When the sandbox is docker and a step is an agent:
1. Run `pruneProxyNetworks()`.
2. Run `openRunProxy` with:
   - `image: boxImage()`, `packagesDir: LAMPROOM_CODE[0]`, `egress: sb.egress`, `onEvent`;
   - `credentials: sb.env.filter((k) => k in CREDENTIALS)`;
   - `models`: the approved list's `openrouter/` ids with that prefix removed, plus `openrouter/free` when a step runs in draft mode;
   - `forwards`: `[ollamaAddress(process.env).port]` when a step's model is local, else `[]`.
3. Print `-- sandbox: proxy lr-proxy-<id>; egress <hosts, or "model APIs only">`. For each missing credential, print `-- warning: sandbox: <NAME> is not set; steps that need it will fail`.

If the proxy fails to start, print `<yaml>: sandbox: cannot start the egress proxy: <message>` and exit 2. `Drive` gets `proxy?: RunProxy`. Close the proxy in the `finally` that releases the lock.

**`sandboxFor` with a proxy.** An agent box (`online`) gets `egressAllow: sb.egress`, `env: sb.env.filter((k) => !(k in CREDENTIALS))` and `proxy`. A check box stays offline with no proxy.

**Events.** Every event goes to `<runDir>/egress.jsonl` as one JSON line. A `denied` event also shows `-- sandbox: refused <host>[ <method> <path>]: <reason>`.

**Allowing a host.** On a docker run, `allowHost` does what it does on OpenSandbox, through `d.proxy.allow([host])`. The gate offers `allow_host` when `d.box || d.proxy`.

**`execAi`.**
- The shim's address is `${ctx.sandbox!({ online: true }).hostName ?? DOCKER_HOST_NAME}:${broker.port}`.
- Once `spec.exec` exists, run `const unexpose = await spec.exec.expose?.(broker.port)`. Close it in the `finally` that closes the broker.
- The native-pack call passes `spec.exec?.routes`. The pack's `id` is `ollama` for a local model and `openrouter` otherwise.

**`opencodeConfigFor`.** For an `openrouter/` model with `routes['openrouter.ai']`, return `{ provider: { openrouter: { options: { baseURL: `${routes['openrouter.ai']}/api/v1` } } } }`.

**`buildLaunch`.** Set `config.small_model = spec.model`, so every call a step makes uses its own approved model. Keep it even if the spike saw no title calls: it costs nothing.

- [ ] **Step 1: Write the failing tests.** The fake proxy comes through `deps.openRunProxy` and records its options and calls, like `fakeBox`:

```ts
// flow-run.test.ts
test('a docker flow with an agent opens one proxy with the run\'s lists, prints it and closes it at the end', ...);
  // options include egress [], credentials ['CLAUDE_CODE_OAUTH_TOKEN'], forwards [];
  // output has '-- sandbox: proxy lr-proxy-test; egress model APIs only'; closed === 1
test('a docker flow with checks only opens no proxy', ...);
test('a refused host is shown and kept in egress.jsonl', ...);
  // onEvent({ kind: 'denied', host: 'example.com', reason: 'not on the egress list' }) → that line, and one line in the file
test('a failed docker step can be retried with a host let through first; the proxy allows it and the run pins it', ...);   // as the OpenSandbox test does
test('--resume opens a fresh proxy with the pinned egress', ...);
test('sandboxFor with a proxy: an agent box never names the real credentials; a check box is offline', ...);   // extends the existing sandboxFor test
// flow-exec.test.ts
test("in a proxied box the shim dials the proxy's name, and the broker's port is exposed for that run only", ...);
  // ExecHost { hostName: 'lr-proxy-t', expose: async (p) => (opened.push(p), async () => void closed.push(p)) };
  // the ask tool's address is 'lr-proxy-t:<port>'; opened and closed both equal [port]
test('an OpenRouter model in a routed box gets the base URL pack', ...);   // mirrors the Ollama test, routes { 'openrouter.ai': 'http://lr-proxy-t:8082' }
// rewrite 'a shim in an agent box reaches the host broker over TCP…' to go through openRunProxy and dockerExecHost(…, { proxy }), skipped without the image
// opencode-options.test.ts
test("buildLaunch sets small_model to the step's model", ...);
```

- [ ] **Step 2: Run** the three test files. Expected: the new tests fail.
- [ ] **Step 3: Implement** the changes above. Then remove `dockerArgs`'s open `['*']` mode and its test in `docker.test.ts` ("`['*']` is the open network…"); nothing uses it now.
- [ ] **Step 4: Run** `pnpm test:packages`, `pnpm typecheck:packages` and `pnpm lint`. Expected: all pass. `git grep -n "'\*'\]" packages/*/src` prints nothing.
- [ ] **Step 5: Commit:** `feat(sandbox): docker runs go through their own egress proxy`.

### Task 8: Live check, docs and Deferred Work

Live: ask Alex first.

**Files:**
- Create: `docs/Lamproom/Sandboxing/Docker Egress Proxy Handoff.md`
- Modify:
  - `packages/cli/src/settings.ts` (`TRUST.normal.text`);
  - `docs/Lamproom/Sandboxing/Egress Allowlist.md`, `Credential Injecting Proxy.md`, `Sandboxing Roadmap.md` (rows 17–18), `Agentgateway Option.md`;
  - `docker/README.md`, `docs/Lamproom/Deferred Work.md`;
  - every hit of `git grep -n -i "until the egress proxy\|open network access\|no egress proxy" -- docs packages app`.

- [ ] **Step 1: Ask Alex** to OK a live run.
- [ ] **Step 2: Live run.** In a Normal project, run a flow with a Claude step, an OpenCode step on `openrouter/deepseek/deepseek-v4.1-flash`, and a check. Expected:
  1. The run prints `-- sandbox: proxy …`, and both agents finish.
  2. `egress.jsonl` has `call` lines for both routes.
  3. An agent asked to run `printenv CLAUDE_CODE_OAUTH_TOKEN OPENROUTER_API_KEY` prints the zero fakes.
  4. An agent asked to run `curl -sS https://example.com` reports a refusal, and `-- sandbox: refused example.com: not on the egress list` shows.
  5. Retrying with `example.com` allowed at the gate succeeds.
- [ ] **Step 3: The Normal tier's text:** `A throwaway container per step. Only the repo’s folder is writable. Agents reach their model APIs through Lamproom’s proxy, which holds the keys, and only the hosts the project allows.`
- [ ] **Step 4: Docs.**
  - Egress Allowlist and Credential Injecting Proxy: an *As built (date)* callout for the docker runtime.
  - Roadmap rows 17–18: the docker runtime has both.
  - Agentgateway Option: a status line, "Lamproom built its own proxy on <date> from this note's lessons", linking [[Docker Egress Proxy Handoff]].
  - `docker/README.md`: the boxes' network.
- [ ] **Step 5: Deferred Work.**
  - Remove *Docker boxes are online and hold real credentials* (under Isolation enforcement), the *Docker egress proxy* section, and its Contents line.
  - Add what is left in a new section, starting with metering at the proxy: "Only the proxy sees model calls an agent makes outside its CLI. Count spend there: price calls from the approved models' price snapshot, refuse a model with no price, and stop a spent run with a status the CLIs don't retry (they retry a 429)."
  - Add anything the spike or the live run left over.
- [ ] **Step 6: Handoff note.** Cover what was built, the live run's result, and the decisions open to Alex's review:
  1. one proxy per run, not shared;
  2. docker egress defaults to `[]`;
  3. the OpenRouter route checks the app-wide approved list;
  4. the Anthropic route checks no model;
  5. `small_model` is the step's model;
  6. accepted hosts apply to Untrusted too;
  7. `['*']` is gone;
  8. inbound requests are routed by a header.
- [ ] **Step 7: Run** `pnpm test:packages`, `pnpm typecheck:packages` and `pnpm lint`. Expected: all pass. Then commit: `docs(sandboxing): the docker egress proxy as built`.
