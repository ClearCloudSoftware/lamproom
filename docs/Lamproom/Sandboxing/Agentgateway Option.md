---
tags: [lamproom, sandboxing, decision, egress, secrets]
module: Sandboxing
---

# Agentgateway Option

[agentgateway](https://agentgateway.dev/) is an open-source proxy for LLM, MCP and agent-to-agent traffic. This note checks where it could sit in Lamproom. Checked on 2026-12-06 against `dev` a890d30 and agentgateway v1.8.1.

> [!info] Status
> Nothing in Lamproom uses agentgateway. Lamproom built its own proxy on 2026-12-06 from this note's lessons: [[Docker Egress Proxy Handoff]]. The text below is the check as it stood before that, and the recommendation at the end is Claude's.

## What it is

| Fact | Source |
|---|---|
| Apache-2.0. A Linux Foundation project, hosted by the Agentic AI Foundation; Solo.io is one of the companies building it | [README](https://github.com/agentgateway/agentgateway), [home page](https://agentgateway.dev/) |
| v1.8.1, released 2026-12-01. The README says it is "currently in active development" | GitHub releases |
| Written in Rust. One binary; Kubernetes is optional | [Binary install](https://agentgateway.dev/docs/standalone/latest/documentation/setup/install/binary/) |
| Builds for darwin-arm64, linux-amd64, linux-arm64 and windows-amd64; no Intel Mac build. Image `cr.agentgateway.dev/agentgateway:v1.8.1`, not on Docker Hub | `gh release view -R agentgateway/agentgateway`, [Docker install](https://agentgateway.dev/docs/standalone/latest/documentation/setup/install/docker/) |
| One YAML file, reloaded when it changes. The `config` section, the database among it, needs a restart | Binary install, [configuration overview](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/overview.md) |
| Default ports: LLM 4000, MCP 3000, admin UI 15000, metrics 15020 | [LLM observability](https://agentgateway.dev/docs/standalone/latest/documentation/llm/observability/) |

What it does:

- **LLM gateway.** OpenAI-style and Anthropic Messages routes to many providers; Anthropic, OpenRouter and Ollama are native. It renames models and fails over between backends ([LLM overview](https://agentgateway.dev/docs/standalone/latest/documentation/llm/about/)).
- **Virtual keys and budgets.** The client holds a gateway key and the gateway holds the provider key. Each key can have a model allowlist and a USD or token budget ([virtual keys](https://agentgateway.dev/docs/standalone/latest/documentation/llm/cost-controls/virtual-keys/), [per-key budgets](https://agentgateway.dev/docs/standalone/latest/documentation/llm/cost-controls/budget-limits/per-key/)).
- **MCP.** Puts stdio and remote MCP servers behind one endpoint, with CEL allow and deny rules per tool ([stdio servers](https://agentgateway.dev/docs/standalone/latest/integrations/mcp/servers/stdio/), [MCP authorization](https://agentgateway.dev/docs/standalone/latest/documentation/mcp/mcp-authz/)).
- **Egress forward proxy.** Clients set `HTTPS_PROXY` and send CONNECT. Tunnel mode allowlists by SNI. Route mode allowlists by CONNECT host and answers a denied host with 404 ([egress proxy](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/egress-proxy/)).
- **Guards and telemetry.** Regex/PII, moderation and webhook prompt guards. OTel traces and Prometheus metrics with `gen_ai.*` attributes ([prompt guards](https://agentgateway.dev/docs/standalone/latest/documentation/llm/prompt-guards/), LLM observability).
- **A2A.** Proxies Agent2Agent JSON-RPC and rewrites agent cards to point at itself ([A2A](https://agentgateway.dev/docs/standalone/latest/documentation/agent/a2a.md)).

## Where it could sit

| Place in Lamproom | Today | Fit |
|---|---|---|
| `docker` runtime: the Normal tier's box and the Untrusted tier's gVisor box | Agent steps' boxes are online and get the real keys by name (`packages/adapters/src/exec/docker.ts:18-26`, `packages/cli/src/flow-run.ts:813`, `packages/cli/src/flow-config.ts:348`, `packages/cli/src/isolation.ts:77-83`) | **Yes.** It would be the egress and credential proxy the [[Sandboxing Roadmap]] still lists as missing for `docker` (lines 17–18) |
| `runtime: opensandbox` | Its egress sidecar denies by default, and its credential vault keeps fakes in the box ([[OpenSandbox Runtime]]) | No. It already has both |
| Trusted tier (no box) | The agent runs as you on this machine | No. A host process can ignore any proxy, so nothing is enforced |
| Windows | No boxes; a sandboxed project is refused (`packages/cli/src/isolation.ts:70-71`) | No. The Windows build buys nothing |
| Cost: the flow's `budget_usd`, the project's monthly cap | Summed from the run folders | Not as the ledger ([[#Budgets]]); at most a backstop |
| Model classes, draft mode | Resolved before launch | No. Renaming models in the gateway would do the same job twice |
| MCP | Only the `lamproom` ask-user server runs; `strictMcpConfig` keeps plugin servers off ([[Capability Runtime Mounting]]). The shim reaches its broker over raw TCP, newline JSON with a per-run token (`packages/ask-user/src/broker-client.ts:11-14`) | Not today. Maybe once capability MCP servers mount and need per-tool rules or held credentials |
| A2A | Flows drive CLIs; there are no A2A agents | No |
| Prompt guards | Free models get a privacy warning when ticked (Alex, 2026-11-13) | Not now |

## The one fit: the docker runtime's egress and credential proxy

On 2026-12-06 Alex deferred this proxy to its own plan, after the security-review fixes. agentgateway could be that proxy.

```mermaid
flowchart LR
  subgraph net["lamproom-sandbox (internal Docker network)"]
    Box["step box<br/>fake keys"]
    GW["agentgateway<br/>one per run"]
  end
  Box -->|"base URLs"| GW
  Box -->|"HTTPS_PROXY"| GW
  Box -->|"ask_user TCP"| GW
  GW -->|"real Bearer"| M["api.anthropic.com<br/>openrouter.ai"]
  GW -->|"allowlisted CONNECT"| R["registry.npmjs.org, …"]
  GW --> H["this machine:<br/>ask broker, Ollama"]
```

- One gateway container per run, on two networks: the internal one the boxes join, and Docker's default bridge. The internal network is the wall; the gateway decides what passes.
- Its YAML is generated from the lists OpenSandbox already takes, `sandbox.egress` and `sandbox.credentials`, with defaults from `NEEDS` (`packages/cli/src/flow-config.ts:87-89`).
- The box gets the fakes `KNOWN` already defines (`packages/adapters/src/exec/opensandbox/box.ts:65-68`), `HTTPS_PROXY`, and base URLs that point at the gateway.

| Traffic | Gateway config | Credential |
|---|---|---|
| Claude to `api.anthropic.com` | A plain route; the box sets `ANTHROPIC_BASE_URL=http://<gateway>:<port>` | `backendAuth.key` read from a file, sent as `Authorization: Bearer` by default ([backend auth key](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/security/backend-authn/key/)) |
| OpenCode to `openrouter.ai` | `provider: openrouter`, or a plain route. The base URL goes in `OPENCODE_CONFIG_CONTENT` ([OpenCode client](https://agentgateway.dev/docs/standalone/latest/integrations/llm/clients/opencode.md)) | `params.apiKey` or `backendAuth.key` |
| OpenCode to Ollama | `provider: ollama` with `params.baseUrl` on `host.docker.internal:11434` ([Ollama provider](https://agentgateway.dev/docs/standalone/latest/integrations/llm/providers/ollama.md)) | None |
| ask_user shim to its broker | A TCP route to `host.docker.internal:<broker port>` | The per-run token, as today |
| npm, PyPI and other allowed hosts | CONNECT in route mode, so a denied host gets a 404 for [[Egress Denials]] | None |

What would change in Lamproom:

| File | Change |
|---|---|
| `packages/adapters/src/exec/docker.ts:18-26` | Join the internal network instead of `none` or open; accept an `egressAllow` list |
| `packages/cli/src/flow-config.ts:345-348` | Allow `sandbox.egress` and `sandbox.credentials` on `docker` |
| `packages/adapters/src/exec/opensandbox/box.ts:65-68` | Share `KNOWN` with the docker runtime |
| `packages/adapters/src/agent/claude/options.ts:23` | In a box, set `ANTHROPIC_BASE_URL` and the fake token |
| `packages/adapters/src/agent/opencode/options.ts:128`, `packages/cli/src/ollama.ts:129-130` | Base URLs that point at the gateway |
| `packages/cli/src/flow-exec.ts:332` | The broker address, through the gateway |
| `packages/cli/src/settings.ts:154` | The Normal tier's text |
| lr-doctor | Check for the gateway image |

The port needs no change: `SandboxProfile.egressAllow` already means "default-deny, these hosts" (`packages/core/src/ports/exec-host.ts:23-24`).

### Check before building

1. **Claude's subscription token.** The `anthropic` LLM provider sends only `x-api-key` ([Anthropic provider](https://agentgateway.dev/docs/standalone/latest/integrations/llm/providers/anthropic.md)), so Claude needs a plain route with `backendAuth.key`. No page says whether that replaces the box's fake `Authorization` header or adds a second one. Anthropic does accept the swap: OpenSandbox's vault makes the same one ([[OpenSandbox Spike]], t3). Test: a fake token in the box, the real one in the gateway, one `claude -p` call that streams. If it fails, Claude's token stays in the box and only egress is closed. That is the gateway's documented Claude Code setup, which forwards the subscription login ([Claude Code client](https://agentgateway.dev/docs/standalone/latest/integrations/llm/clients/claude-code.md)).
2. **One process for everything.** No page shows CONNECT, HTTP routes and a TCP route in one file. The egress page says "Run one configuration at a time", and its examples use port 3000, MCP's default. If one file can't hold them, run two containers.
3. **Streaming.** Bodies stream unless a `buffer` policy is set ([buffering](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/traffic-management/buffer.md)). SSE is not named; test 1 covers it.
4. **DNS, whichever proxy.** Check whether Docker's embedded DNS still resolves outside names on an `--internal` network. If it does, a box can leak data through lookups.

### Against a hand-written proxy

This job uses only agentgateway's plain-proxy features: a CONNECT allowlist, a Bearer swap on two hosts and TCP forwarding. Node's `http`, `https` and `net` modules do all three. Such a proxy would run in the `lamproom:cli` image the boxes already use, and could write each denial straight into the run log.

| | agentgateway | Node proxy, stdlib only |
|---|---|---|
| New dependency | An image from `cr.agentgateway.dev`, and a config format still moving (the Ollama page's own example uses the deprecated `llm.port`) | None |
| Code Lamproom owns | A YAML generator | The proxy, an estimated 100–150 lines plus tests |
| Claude's Bearer swap | Unverified (check 1) | Direct |
| Denials in the run log | Read from its access log | Written directly |
| Later: prompt guards, per-tool MCP rules, `gen_ai` telemetry | Built in | Each is new work |

## Budgets

agentgateway's per-key budgets can't be Lamproom's ledger ([per-key budgets](https://agentgateway.dev/docs/standalone/latest/documentation/llm/cost-controls/budget-limits/per-key/)):

- A window is rolling (`1h`, `24h`, `30d`) or never resets. There is no calendar month, and the project cap counts calendar months in local time (`packages/cli/src/budget.ts:2-3`).
- A budget needs the gateway's own database and a price for every model. A model without a price costs 0 and never blocks, the same blind spot the OpenCode adapter has ([[Spend Caps And Limits]]).
- Cost is charged after the response, so the request that crosses the limit completes.
- A second ledger is what the costs page design turned down (`docs/superpowers/specs/2026-12-06-costs-page-design.md`, approach B).

What it could add: a key per run, with a budget of what is left of the flow's `budget_usd`, would stop parallel runs together, at the network. Lamproom's own proxy now does that for Docker runs (not for Trusted runs, OpenSandbox runs, Ollama or a box with a real key of its own): it counts each step run's spend, and the host stops the flow when the sum passes the ceiling ([[Docker Egress Proxy Handoff]]). The gateway would cover only traffic through it, which means OpenRouter calls from boxes.

## Recommendation

Claude's, 2026-12-06:

1. Don't adopt it yet. Its one fit is the docker runtime's egress and credential proxy, and that job needs only its plain-proxy features.
2. In the coming proxy plan, write the proxy, or take agentgateway if check 1 passes and a new image is acceptable. Either way, keep what the box sees fixed: `HTTPS_PROXY`, base URLs and fake keys. The proxy behind them can then change without touching boxes or adapters.
3. Look again when one of these becomes real: prompt guards for free models, or capability MCP servers that need per-tool rules or held credentials.

## What to borrow for our own proxy

What agentgateway does, and what the docker runtime's own proxy should take from it. Added 2026-12-06.

| | agentgateway | Lamproom's proxy |
|---|---|---|
| 1 | Claude Code reaches it through `ANTHROPIC_BASE_URL=http://…` on the subscription login, and OpenCode through a provider `baseURL`. No CA goes into the client ([Claude Code client](https://agentgateway.dev/docs/standalone/latest/integrations/llm/clients/claude-code.md), [OpenCode client](https://agentgateway.dev/docs/standalone/latest/integrations/llm/clients/opencode.md)) | Redirect base URLs; don't intercept TLS. The box speaks plain HTTP to the proxy on the run's own network, holding only a fake key, and the proxy speaks HTTPS upstream. OpenSandbox's vault needs its MITM CA in `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `REQUESTS_CA_BUNDLE` ([[OpenSandbox Spike]]); this needs none |
| 2 | Strips the credentials clients authenticated with, then writes the real key as `Authorization: Bearer`. Only a JWT it has verified is passed on ([backend auth key](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/security/backend-authn/key/)) | Delete `Authorization`, `x-api-key`, `Proxy-Authorization` and `Cookie` from each box request, then set the real header. No box header passes through |
| 3 | Route mode allowlists the CONNECT host and answers a denied one with an HTTP status. Tunnel mode allowlists the TLS SNI ([egress proxy](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/egress-proxy/)) | Do both. Check the CONNECT host and port (443) and refuse with a 403 that names the host. Then read the SNI from the ClientHello and close the tunnel unless it is the same host. Without the SNI check, an allowed host behind a shared CDN opens every site on that CDN, because the CDN routes by SNI |
| 4 | Refuses loopback and link-local targets for client-chosen backends unless `allowDynamicLoopback` is set; configured backends may reach them ([egress proxy](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/egress-proxy/)) | For CONNECT, resolve the name once, refuse loopback, link-local, private and ULA addresses, and connect to the address that was checked. This machine (`host.docker.internal`) is reached only through fixed forwards: the ask broker's port and Ollama's 11434 |
| 5 | LLM routes are typed by API (`/v1/messages`, chat completions, …), and a key can be held to `allowedModels`, else 403 `model_not_allowed` ([virtual keys](https://agentgateway.dev/docs/standalone/latest/documentation/llm/cost-controls/virtual-keys/)). A plain route with `backendAuth` forwards any path | Limit what the injected credential can be used for. Per host, allow only the methods and paths the CLI calls (log them in the spike), and check the request body's `model` against the run's models. Today the approved models are checked only at launch (`packages/cli/src/config.ts:38`), and an agent calling the API itself would get past that |
| 6 | Bodies stream unless a `buffer` policy is set ([buffering](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/traffic-management/buffer.md)) | Pipe responses and never hold an SSE stream. Read only the request body, which is small, for the model check. No idle timeout shorter than a long model pause |
| 7 | Watches its YAML file and reloads it | Keep the run's allowlist in a file in the run folder and read it on each CONNECT. **Allow host & retry** and `allowHost` (`packages/cli/src/flow-run.ts:952-967`, OpenSandbox only today) then rewrite that file |
| 8 | A `require` rule fails closed, but a `deny` rule whose expression errors does not match, so it fails open ([HTTP authorization](https://agentgateway.dev/docs/standalone/latest/documentation/configuration/security/authorization/http-authz/)) | Allowlists only. A parse error, an unknown host or a missing secret means refuse |
| 9 | Logs model calls with `gen_ai.request.model`, `gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens` ([LLM observability](https://agentgateway.dev/docs/standalone/latest/documentation/llm/observability/)) | Write a JSON line per model call and per denial into the run folder, with those names. [[Egress Denials]] reads the denials, and OTel later is a mapping |
| 10, built (2026-12-09) | Meters each key: cost is charged after the response, `tokenize` estimates before sending, and a model with no price costs 0 with no error. A spent budget gets 429 `budget_exceeded` with `retry-after` ([per-key budgets](https://agentgateway.dev/docs/standalone/latest/documentation/llm/cost-controls/budget-limits/per-key/)) | Only the proxy sees model calls the CLI didn't make. Built: it prices from the approved models' price snapshot, refuses a Claude model it has no price for rather than count it free (an approved OpenRouter model always has a saved price), and refuses a spent run's calls with 402 and `x-should-retry: false`. The CLIs retry a 429; they are expected not to retry a 402, which is unverified ([[Deferred Work#Deferred answers review#Checks no one has run]]). The count covers only Docker runs: not a Trusted run, an OpenSandbox run, Ollama, or a box with a real key of its own. The host sums the proxy's `spend` lines into the run's budget, so parallel runs in Docker stop together at the first spend line past the ceiling ([[Spend Caps And Limits]]) |
| 11, skip | Virtual keys stored as hashes, `strict` mode, basic auth with a 407 on the egress port: caller identity for a gateway many clients share | One proxy per run, on the run's own internal network, needs no caller identity. Check a random per-run fake key only if one proxy ever serves several runs |

Not worth copying: CEL policies, the budget database, xDS and Kubernetes, the admin UI, MCP federation, A2A, prompt guards, TLS interception with a dynamic CA, model renaming and failover.

The shape this adds up to: one Node script next to `relay.cjs` (`packages/adapters/src/exec/opensandbox/box.ts:53`), run once per run from `lamproom:cli` (`packages/cli/src/isolation.ts:38`), which holds the repo at `/opt/lamproom` (`box.ts:54-57`). Its container sits on two networks: an `--internal` network made for the run, and the default bridge. It has three listeners: CONNECT with the allowlist, the credential routes, and the fixed TCP forwards. Secrets go in by name (`-e NAME`), as `dockerArgs` already passes env (`packages/adapters/src/exec/docker.ts:14`).

## Related

- [[Egress Allowlist]]
- [[Credential Injecting Proxy]]
- [[OpenSandbox Runtime]]
- [[Host-Side Brokers]]
- [[Sandboxing Roadmap]]
- [[Sandboxing Prior Art]]
