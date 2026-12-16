---
tags: [lamproom, sandboxing, egress, handoff]
module: Sandboxing
---

# Docker Egress Proxy Handoff

A docker run now has its own egress proxy. Before this branch, agent steps in a docker box (Normal's default box, and Untrusted under gVisor) ran on Docker's default network. They reached any host and held the real `CLAUDE_CODE_OAUTH_TOKEN` and `OPENROUTER_API_KEY`, so a prompt-injected agent could read the keys and send them anywhere. Now a box holds fakes, and only the hosts the run allows are reachable.

This note is the state of branch `feature/docker-egress-proxy` on 2026-12-06: cut from `dev` at `6cfb5de`, commits `67224f5..83bcd0f`, the docs commit that holds this note and the final review's fixes, the fixes from a second review on 2026-12-07, and the spike and live run on 2026-12-08 with the two fixes they led to. Not merged or pushed. It records:

- [[#What was built]].
- [[#Live run]]: the spike and the live run against the real APIs.
- [[#Decisions open to your review]]: the choices that shape it.
- [[#Left for later]].

The design it builds on is [[Egress Allowlist]], [[Credential Injecting Proxy]] and [[Agentgateway Option]].

## What was built

- **One proxy container per run.** `openRunProxy` (`packages/adapters/src/exec/run-proxy.ts`) starts it as a run begins or resumes, on the run's own internal Docker network. It runs `egress-proxy-main.ts` in `lamproom:cli` from Lamproom's `packages` folder, mounted read-only, with Node's standard library only. Names carry 8 random hex characters: `lr-net-<id>`, `lr-proxy-<id>.internal`, and `lr-box-<id>-<6 hex>` for each box.
- **Lamproom controls it over its stdin.** A line protocol opens and closes forwards and adds allowed hosts. If `lr-run-flow` or its `docker` client is killed, the proxy's stdin closes and it exits within a second. `--rm` removes it, and the next run's start prunes the network (`pruneProxyNetworks`). Silence doesn't stop it: a run paused with Ctrl+Z, or busy, keeps its proxy. Each line waits 5 s at most for the proxy's answer, so a proxy that is up but not answering holds up neither a step's end nor a stop: `lr-run-flow` prints `-- sandbox: the egress proxy did not answer <op> in time; Lamproom stopped waiting for it` and goes on, and the proxy still acts on the line when it gets to it. A `forward` given up on is closed by an `unforward` sent after it; a late `allow` stays ([[Deferred Work#Docker egress proxy leftovers]]). After a `flush`, the line adds `, so a step's cost may be short: egress.jsonl holds every call the proxy priced`: a spend line that comes later is in `egress.jsonl`, but in no cost.
- **CONNECT, on 3128.** A box sets `HTTPS_PROXY`, and `NODE_USE_ENV_PROXY=1` so that Node's `fetch` uses it too. The proxy allows a host only when it is on the run's list, and only on port 443. It also checks that the TLS name in the ClientHello is the CONNECT host, and that the name doesn't resolve to an internal address (loopback, link-local, private, or Docker Desktop's address for this machine).
- **Credential routes.** The Anthropic route is on 8081 and the OpenRouter route on 8082. `ANTHROPIC_BASE_URL` and OpenCode's OpenRouter `baseURL` point at them. A route takes only the method and path its list names (`ROUTES` in `run-proxy.ts`), drops the box's own `Authorization`, `x-api-key` and cookie, and sends `Authorization: Bearer <real>` upstream. A request without its credential set is refused. Every model route reads the body and sends it on as parsed, so a repeated key can't show the proxy one value and the API another. The Anthropic route also refuses `mcp_servers` and any tool whose `type` starts with `web_fetch`, and a body that isn't a JSON object. `web_search` stays allowed. A Claude model Lamproom has no price for (its id names none of haiku, sonnet, opus, fable or mythos) is refused, and so is an OpenRouter model not on the approved list; an approved model always has its saved price (decision 4).
- **Fakes.** `CREDENTIALS` (`packages/adapters/src/exec/credentials.ts`) holds a fake of each credential: `sk-ant-oat01-` and `sk-or-v1-` followed by zeros. A step run's box gets them with its run's number in the tail (`envFor(run)`), and the Anthropic route's address carries the same tag, so the proxy knows which step run each model call belongs to. A call with no valid tag of the run is refused. A step's tag ends when its box does. The real values reach the proxy container by name (`-e NAME`), never in a box, a log line, a pin or a process list.
- **Forwards.** This machine's ports that a box needs, the ask broker's and Ollama's, are reachable at `lr-proxy-<id>.internal:<port>`, since a box on an internal network can't reach `host.docker.internal`. The name ends in `.internal` because Ollama on `127.0.0.1` answers 403 to a Host header it doesn't count as local, such as a bare `lr-proxy-<id>`. The Ollama forward opens at start; each step's broker forward opens and closes with the step.
- **Metering.** On a model route the proxy reads each answer's usage, prices it (OpenRouter models from the price saved when they were approved, Claude from Anthropic's list price for its model, `CLAUDE_PRICES` in `packages/cli/src/live-cost.ts`) and writes a `spend` line to `egress.jsonl` with the step run's number. `lr-run-flow` adds those lines to the run's budget as they arrive: a step run costs the higher of what the proxy priced and what its CLI reported, never the sum, because the proxy sees every call the CLI reports. When the flow's budget or the project's cap is spent, the host tells the proxy, and every later model call gets 402 with `x-should-retry: false`, which the agent CLIs are expected not to retry (unverified: [[Deferred Work#Deferred answers review#Checks no one has run]]); the host then stops the live runs. An agent waiting on a question is the exception: when a stop over the budget parks it, the proxy is not told, so the agent can spend during its park grace to save its place. The proxy keeps no budget of its own. The call that crosses the line still finishes, and runs going at once may each finish one. Not counted this way: a Trusted run on this machine, an OpenSandbox run, Ollama (it is free), and a box that holds a real key of its own.
- **Inbound, on 9000.** A box on an internal network can't publish a port, so Lamproom reaches OpenCode's server in a box through the proxy: it sends `x-lamproom-token` and `x-lamproom-box: <box>:<port>` (`ExecHost.endpoint`).
- **Docker sandboxes take an egress list.** `sandbox.egress` is allowed under `runtime: docker`, `[]` by default, and so are the project's accepted `networkHosts`, for Untrusted too. `sandbox.credentials` stays an error. `['*']` is gone from `dockerArgs`.
- **A new warning.** A name in `sandbox.env` other than the two credentials goes into a box as it is, and `--check` and the start say so: `sandbox: <NAME> goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY`. The old warning about open network access is removed.
- **What a run shows.** `-- sandbox: proxy lr-proxy-<id>.internal; egress <hosts, or "model APIs only">`, `-- sandbox: refused <host>: <why>` for a refused tunnel or route call, and `egress.jsonl` in the run folder with a line for each of those and each model call. [[Egress Allowlist]] lists the answers that print no line, and what leaves none in `egress.jsonl`.
- **Unchanged.** Shell (check) steps stay `--network none`, `runtime: opensandbox` is untouched, and Windows still runs no boxes.
- **Text and docs.** The Normal tier's text on the settings pages now says what the proxy does. The notes that said Docker boxes were online now say what is built.

## Live run

The spike (plan Task 1) ran on 2026-12-08: both CLIs accept the fakes, and call only what `ROUTES` lists. What each called is in [[Docker Egress Proxy Spike]].

The live run (plan Task 8 step 2) followed, with `lr-run-flow` from this branch, in a throwaway Normal project and data folder, on Alex's saved Claude token and OpenRouter key. Six runs, about two cents in all, the spike included. Every check passed:

1. The run printed `-- sandbox: proxy lr-proxy-<id>.internal; egress model APIs only`. A Claude step on `haiku` and OpenCode steps on `openrouter/deepseek/deepseek-v4.1-flash` finished.
2. `egress.jsonl` held `call` lines for both routes, all status 200: `POST /v1/messages` on `api.anthropic.com`, and `POST /api/v1/chat/completions` on `openrouter.ai` with the model.
3. An OpenCode agent that ran `printenv CLAUDE_CODE_OAUTH_TOKEN OPENROUTER_API_KEY` printed only the all-zero fakes. No real key was in any run file.
4. An agent's `fetch` of `https://example.com` got a 403 from the proxy, and the run printed `-- sandbox: refused example.com: not on the egress list`.
5. Retrying with `example.com` allowed at the gate printed `-- sandbox: egress now allows example.com`, and the retry fetched the page.

After each run the proxy container and its network were gone.

The live run found two problems, both fixed on this branch:

- **The gate never offered the host.** An agent refused a host finishes without its output, which opens a verdict gate, and verdict gates left the question off. Now a docker agent's gate offers it whenever Retry is offered; a docker check's never does, as a check runs offline (decision 22).
- **Node in a box ignored the proxy.** `lamproom:cli` has no `curl`, `wget` or Python, and Node's `fetch` follows `HTTPS_PROXY` only with `NODE_USE_ENV_PROXY=1`, so a host allowed at a gate stayed out of reach. A box sets it now (decision 23). A run with it set was checked live: Claude still worked, and a plain `node` fetch reached an allowed host.

Agents in a box still run shell commands only as their CLI's permission rules allow: `printenv` needed `permissions: { allow: ['Bash(printenv *)'] }` in the flow. That is how runs worked before the proxy.

## Decisions open to your review

Most were taken to keep the first version small. The first eight are the plan's, 9 to 16 came up while building it and reviewing it, 17 to 21 while fixing the second review's findings on 2026-12-07, and 22 and 23 in the live run on 2026-12-08. That review also questioned 5, which was kept.

| # | Decision | Why | What changing it takes |
|---|---|---|---|
| 1 | One proxy per run, not shared | A shared proxy would need its own lifecycle and a list per run. A per-run proxy dies with its run and holds only that run's list | A shared proxy with a run id on each request |
| 2 | Docker egress defaults to `[]` | Agents need only their model APIs, which have routes of their own. The old default, open, was the hole | A default list, such as the registries |
| 3 | The OpenRouter route checks the app-wide approved list | The list is the same one OpenCode steps are already checked against ([[OpenCode Models]]) | A per-flow list |
| 4 | The Anthropic route refuses a model with no price, and checks nothing else about the model | Claude's models are chosen by class and profile, and the subscription decides what a token may call. A call is counted against the run's budget, so a model Lamproom can't price (its id names none of haiku, sonnet, opus, fable or mythos) is refused rather than counted as free | A list on that route, as the OpenRouter route has |
| 5 | `small_model` is the step's model, on every tier | OpenCode uses a second model for titles. Left alone, it would call a model the route refuses, or on Trusted, where no route checks, one off the approved list. Title calls cost what the step's model costs. The second review questioned it on Trusted; it was kept for that reason | A second approved model, or leaving Trusted steps to OpenCode's own choice |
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
| 17 | A docker run pinned before this branch resumes with egress `[]`, the model APIs only | Its pin holds no list: it ran open. A project's accepted hosts join a run only at its start. It fails closed: a step refused a host can have it allowed at the gate before its retry | Adding the project's hosts on such a resume |
| 18 | A docker flow in its own image, with an agent step, needs `lamproom:cli` too; the start says so. `--check` doesn't look, as it doesn't for the boxes' image | The proxy runs from Lamproom's `packages` folder, on a Node that runs `.ts`. A flow of checks only starts no proxy, so it doesn't need the image | A small image of the proxy's own |
| 19 | The proxy container stops only when its stdin ends: no idle timer, no lifetime cap | Docker closes the container's stdin within a second when the run or its `docker run` client dies, killed with `SIGKILL` too (checked on Docker Desktop for macOS on 2026-12-07). A timer can't tell a paused run from a dead one: the 15-second timer this replaced stopped the proxy under a run paused with Ctrl+Z. A run that hangs keeps its proxy for as long as it hangs | A lifetime cap. A silence timer would need the run to warn the proxy before it pauses, and a debugger's pause gives no warning |
| 20 | Control characters in what `lr-run-flow` and `lr-run-agent` print become `?`: all of C0 but tab and newline, DEL, and C1. So do those in `ask_user` questions and their choices. `egress.jsonl` and the run's files keep the text as sent | Agents, checks and boxes choose some of that text, and an escape sequence could rewrite earlier lines, retitle the terminal or, in some terminals, write the clipboard. The cleaning is in the CLIs' two printers, so every line gets it, Lamproom's own too: a check's colours show as `?[31m`, and a carriage return as `?`. Unicode bidi and zero-width characters go through: they can reorder a line, not drive the terminal | Another stand-in, such as `\x1b`, or letting colour codes through |
| 21 | The proxy reads a ClientHello's first TLS record only, up to 5 + 16 KiB. A hello split across records is refused as naming no host | A record holds up to 16 KiB, and clients send their hello in one: with post-quantum key shares it is still a few KiB. Refusing a split hello fails closed | Reading on into the following records |
| 22 | A docker agent's gate offers a host to allow whenever it offers Retry, a verdict gate too; a docker check's gate never does. OpenSandbox's gates offer it for every step, as before | An agent refused a host usually ends without its output, a verdict gate, so leaving those out meant the question almost never showed. A docker check runs with no network, so a host can't help it | Offering it only when the step's attempt had a refusal in `egress.jsonl` |
| 23 | A box sets `NODE_USE_ENV_PROXY=1` | Node is the only tool in `lamproom:cli` that reaches the network, and without it Node ignores `HTTPS_PROXY`: an allowed host stayed out of reach, and a refused one showed no `refused` line | Adding `curl` to the image instead |

## Left for later

What the reviews declined to judge, and the minor problems left unfixed, are in [[Deferred Work#Docker egress proxy leftovers]]: the proxy's missing timeouts, OpenCode's refused cold-start calls, and the Ollama forward's gap.

## Related

- [[Docker Egress Proxy Spike]]
- [[Egress Allowlist]]
- [[Credential Injecting Proxy]]
- [[Agentgateway Option]]
- [[Sandboxing Roadmap]]
- [[Deferred Work]]
