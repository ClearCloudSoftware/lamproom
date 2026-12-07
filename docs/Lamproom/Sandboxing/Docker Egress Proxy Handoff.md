---
tags: [lamproom, sandboxing, egress, handoff]
module: Sandboxing
---

# Docker Egress Proxy Handoff

A docker run now has its own egress proxy. Before this branch, agent steps in a docker box (Normal's default box, and Untrusted under gVisor) ran on Docker's default network. They reached any host and held the real `CLAUDE_CODE_OAUTH_TOKEN` and `OPENROUTER_API_KEY`, so a prompt-injected agent could read the keys and send them anywhere. Now a box holds fakes, and only the hosts the run allows are reachable.

This note is the state of branch `feature/docker-egress-proxy` on 2026-12-06: cut from `dev` at `6cfb5de`, commits `67224f5..83bcd0f` plus the docs commit that holds this note and the final review's fixes, not merged or pushed. It records:

- [[#What was built]].
- [[#Not checked against the real APIs]]: what has not run yet.
- [[#Decisions open to your review]]: the choices that shape it.
- [[#Left for later]].

The plan is `docs/superpowers/plans/2026-12-06-docker-egress-proxy.md`. The design it builds on is [[Egress Allowlist]], [[Credential Injecting Proxy]] and [[Agentgateway Option]].

## What was built

- **One proxy container per run.** `openRunProxy` (`packages/adapters/src/exec/run-proxy.ts`) starts it as a run begins or resumes, on the run's own internal Docker network. It runs `egress-proxy-main.ts` in `lamproom:cli` from Lamproom's `packages` folder, mounted read-only, with Node's standard library only. Names carry 8 random hex characters: `lr-net-<id>`, `lr-proxy-<id>`, and `lr-box-<id>-<6 hex>` for each box.
- **Lamproom controls it over its stdin.** A line protocol opens and closes forwards and adds allowed hosts. If `lr-run-flow` or its `docker` client is killed, the proxy's stdin closes and it exits within a second. `--rm` removes it, and the next run's start prunes the network (`pruneProxyNetworks`). Silence doesn't stop it: a run paused with Ctrl+Z, or busy, keeps its proxy.
- **CONNECT, on 3128.** A box sets `HTTPS_PROXY`. The proxy allows a host only when it is on the run's list, and only on port 443. It also checks that the TLS name in the ClientHello is the CONNECT host, and that the name doesn't resolve to an internal address (loopback, link-local, private, or Docker Desktop's address for this machine).
- **Credential routes.** The Anthropic route is on 8081 and the OpenRouter route on 8082. `ANTHROPIC_BASE_URL` and OpenCode's OpenRouter `baseURL` point at them. A route takes only the method and path its list names (`ROUTES` in `run-proxy.ts`), drops the box's own `Authorization`, `x-api-key` and cookie, and sends `Authorization: Bearer <real>` upstream. A request without its credential set is refused. The Anthropic route also reads the body: it refuses `mcp_servers` and any tool whose `type` starts with `web_fetch`, and a body that isn't a JSON object. `web_search` stays allowed. The body goes on byte for byte.
- **Fakes.** `CREDENTIALS` (`packages/adapters/src/exec/credentials.ts`) holds a fake of each credential: `sk-ant-oat01-` and `sk-or-v1-` followed by zeros. The real values reach the proxy container by name (`-e NAME`), never in a box, a log line, a pin or a process list.
- **Forwards.** This machine's ports that a box needs, the ask broker's and Ollama's, are reachable at `lr-proxy-<id>:<port>`, since a box on an internal network can't reach `host.docker.internal`. The Ollama forward opens at start; each step's broker forward opens and closes with the step.
- **Inbound, on 9000.** A box on an internal network can't publish a port, so Lamproom reaches OpenCode's server in a box through the proxy: it sends `x-lamproom-token` and `x-lamproom-box: <box>:<port>` (`ExecHost.endpoint`).
- **Docker sandboxes take an egress list.** `sandbox.egress` is allowed under `runtime: docker`, `[]` by default, and so are the project's accepted `networkHosts`, for Untrusted too. `sandbox.credentials` stays an error. `['*']` is gone from `dockerArgs`.
- **A new warning.** A name in `sandbox.env` other than the two credentials goes into a box as it is, and `--check` and the start say so: `sandbox: <NAME> goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY`. The old warning about open network access is removed.
- **What a run shows.** `-- sandbox: proxy lr-proxy-<id>; egress <hosts, or "model APIs only">`, `-- sandbox: refused <host>: <why>` for each refusal, and `egress.jsonl` in the run folder with a line for each call and denial.
- **Unchanged.** Shell (check) steps stay `--network none`, `runtime: opensandbox` is untouched, and Windows still runs no boxes.
- **Text and docs.** The Normal tier's text on the settings pages now says what the proxy does. The notes that said Docker boxes were online now say what is built.

## Not checked against the real APIs

Neither the spike (plan Task 1) nor the live run (plan Task 8 step 2) has happened. No real Claude token or OpenRouter key was on this machine. So:

- Nobody has checked that the Claude and OpenCode CLIs accept the fake keys and the base URLs, or recorded the routes they call.
- The route lists in `ROUTES` (`packages/adapters/src/exec/run-proxy.ts`) are the plan's defaults, pending the spike. If a CLI calls a route not on a list, the proxy refuses it and the step fails.
- The tests use a stand-in upstream. The Docker tests run only where `lamproom:cli` exists.

The live run is one flow in a Normal project: a Claude step, an OpenCode step on `openrouter/deepseek/deepseek-v4.1-flash`, and a check. It should print the `-- sandbox: proxy` line; both agents should finish; `egress.jsonl` should hold `call` lines for both routes; an agent asked to print `CLAUDE_CODE_OAUTH_TOKEN` and `OPENROUTER_API_KEY` should show only the fakes; `curl https://example.com` should be refused with `-- sandbox: refused example.com: not on the egress list`; and allowing `example.com` at the gate should let a retry through. It costs money and uses the subscription login's token, so it waits for you.

## Decisions open to your review

Each was taken to keep the first version small. The first eight are the plan's; the rest came up while building.

| # | Decision | Why | What changing it takes |
|---|---|---|---|
| 1 | One proxy per run, not shared | A shared proxy would need its own lifecycle and a list per run. A per-run proxy dies with its run and holds only that run's list | A shared proxy with a run id on each request |
| 2 | Docker egress defaults to `[]` | Agents need only their model APIs, which have routes of their own. The old default, open, was the hole | A default list, such as the registries |
| 3 | The OpenRouter route checks the app-wide approved list | The list is the same one OpenCode steps are already checked against ([[OpenCode Models]]) | A per-flow list |
| 4 | The Anthropic route checks no model | Claude's models are chosen by class and profile, and the subscription decides what a token may call | A list on that route, as the OpenRouter route has |
| 5 | `small_model` is the step's model | OpenCode uses a second model for titles. Left alone, it would call a model the route refuses | A second approved model |
| 6 | Accepted hosts apply to Untrusted too | They are the project's own, set by you after the repo analyst's proposal | Dropping them for Untrusted in `isolationFor` |
| 7 | `['*']` is gone | Nothing needs it: an open box was the hole | None; it was an internal value |
| 8 | Inbound requests are routed by a header | A box on an internal network can't publish a port, so the host reaches OpenCode's server through the proxy, and a header names the box | One inbound port per box |
| 9 | CONNECT, the routes and the forwards listen on the run network's address only. Inbound listens on every interface and needs the token | Once the proxy joins `bridge`, any container on Docker's default bridge could otherwise spend the real keys. Inbound has to be reachable from this machine's loopback, through the published port | A second network just for inbound |
| 10 | A ClientHello that carries ECH (extension `0xfe0d`) is refused | The proxy can't read the real name in an encrypted hello, so it can't check it against the CONNECT host. A GREASE ECH extension gets the same refusal: Chromium-family clients send one, so a headless browser in a box is refused too. The proxy can't tell GREASE from real ECH | Terminating TLS, which Lamproom doesn't want to do |
| 11 | The OpenRouter route also checks the body's `models` fallback list | A `models` array could name a model the approved list refuses, after an approved first choice. A non-array `models` is refused | None |
| 12 | `pruneProxyNetworks` leaves networks younger than a minute | Two runs starting together would otherwise remove each other's networks. A dead run's network lingers a minute longer | A lock between runs |
| 13 | Boxes on the proxy carry the label `lamproom=proxy`; offline boxes keep `lamproom=sandbox` | The plan's names constraint says every container the proxy's run makes carries `lamproom=proxy`. Nothing filters on `sandbox` | One label value |
| 14 | A resumed run checks models against today's approved list, not the list it started with | The proxy is new for each resume and reads the saved list. The pin keeps `egress`, not the models | Pinning the list with the run |
| 15 | Classic domain fronting can't be stopped | The SNI matches the CONNECT host, but the HTTP Host inside TLS names another site on the same CDN. Only a proxy that terminates TLS can see it | Terminating TLS for tunnels |
| 16 | The Anthropic route refuses `mcp_servers` and `web_fetch` tools; `web_search` stays allowed | With either, Anthropic's servers fetch a URL the box chose, which goes around the egress list. A search is Anthropic's own, so it stays. A body that doesn't parse is refused | Another entry in the route's `forbid` (`ROUTES` in `run-proxy.ts`) |
| 17 | Known gap: the Ollama forward is raw TCP | A box in a run with a local-model step reaches the host's whole Ollama API. It can ask Ollama to `pull`, `push` or `create` against any registry, which goes around `egress: []` | An HTTP route with no credential that allows only the Ollama calls OpenCode makes, once the spike records them |

## Left for later

What the reviews declined to judge, and the minor problems left unfixed, are in [[Deferred Work#Docker egress proxy leftovers]]: the spike and the live run, metering at the proxy, the proxy's missing timeouts, `allow_host` after a failed check, and the Ollama forward's gap.

## Related

- [[Egress Allowlist]]
- [[Credential Injecting Proxy]]
- [[Agentgateway Option]]
- [[Sandboxing Roadmap]]
- [[Deferred Work]]
