---
tags: [lamproom, sandboxing, concept, egress, network]
module: Sandboxing
---

# Egress Allowlist

> [!important] Load-bearing
> *"**Egress restriction is the load-bearing control:** it holds even though `bypassPermissions` is on, because it is enforced below the agent's reasoning."* — PRD §11.1

## The rule

`08-sandboxing.md`: *"**Egress allowlist (load-bearing).** Default-deny outbound; allow only the model/CLI endpoint and the package registries the step needs. **Not the git remote**: the host does all git work."*

PRD §11.1: *"default-deny **network egress** with an allowlist (the model endpoint and the package registries a build needs; **not** the project's git remote, because the host does all git work and the agent never needs to push or fetch)"*.

Feature map §10: *"By default the agent can't reach the internet at all, except a short allow-list of places it genuinely needs (the AI service, package registries). So even a tricked agent can't leak your secrets."*

> [!check] As built (2026-12-06), docker runtime
> A docker run starts one proxy container per run on its own internal network, `lr-net-<id>`; the run's boxes join that network and reach the outside only through the proxy. It lets out a model API through a route that adds the real key, and any other host only when it is on the run's list (`sandbox.egress`, default `[]`, plus the project's accepted `networkHosts`; Untrusted too). Port 443 only. It refuses a host that resolves to an internal address, and a TLS name that differs from the CONNECT host. A refused tunnel or route call prints `-- sandbox: refused <host>: <why>` and is a line in the run's `egress.jsonl`. A tunnel is refused for one of seven reasons: a port other than 443, a host not on the list, a host that does not resolve, one that resolves to an internal address, a TLS hello that is encrypted (ECH), one that names no host, or one whose TLS name is not the CONNECT host. A route call is refused for its tag, its method and path, or its body. A route call also writes a `call` line with its status, whoever answered, when the upstream's answer starts or the proxy answers itself; one whose box hangs up while its body is still arriving, or whose handler fails, writes none. Five route answers print nothing, and show in `egress.jsonl` and in the agent's own error only: a compressed body (415) and a spent budget (402), both below, too many model calls at once (429), a route whose key is not set on this machine (502), and a model API that did not answer (502). An allowed tunnel that reached its host writes a `tunnel` line when it closes, with its host and the bytes the box sent (`sent`) and got back (`received`). Of what a box sends to the proxy's tunnel port and routes, only a plain `http://` request leaves no line; it is answered 403 (`only HTTPS goes through this proxy`). The inbound server, which this machine uses to reach a server in a box, writes an `inbound` line for a wrong or missing token (403), and none for its other answers: 403 for a name that is not a box of this run, and 502 when the box's name does not resolve or the box does not answer. Timeouts: a dial out that hasn't connected in 10 s is given up, and a tunnel or a model call that moves no byte either way for 10 minutes is closed; a model call cut that way books what it saw, marked `cut`. OpenRouter's fallback `models` list may name 64 models at most. The Anthropic route refuses a body with `mcp_servers` or a `web_fetch` tool, which would make Anthropic's servers fetch for the box. A model route reads each call's body, so it refuses one sent compressed (a `Content-Encoding` other than `identity`) with 415. Known gap: the Ollama forward, open in a run with a local-model step, is raw TCP, so a box can make Ollama `pull`, `push` or `create` against any registry, around the list. The proxy also counts what each model call costs, against the step run that made it (an OpenRouter call at what OpenRouter says it billed, `usage.cost`, when its answer says), and a run that has spent its budget has its model calls refused (402), a call still sending its body when the budget runs out included. Not counted this way: a Trusted run on this machine, an OpenSandbox run, Ollama (it is free), and a box that holds a real key of its own. Squid and tinyproxy were not used: the proxy is Node's standard library in `lamproom:cli`. See [[Docker Egress Proxy Handoff]]. OpenSandbox keeps its own sidecar.

## What is on it

| Entry | Source |
|---|---|
| The model endpoint, *"via the credential-injecting proxy"* | `01-ports.md`, `08` |
| `api.anthropic.com` | drawio *Egress proxy* card |
| `api.openai.com` *(later)* | drawio *Egress proxy* card |
| npm / pnpm | `08` *Recommendation* (*"npm/pnpm"*) |
| npm / PyPI | drawio *Egress proxy* card, *Package registries* node |
| **Not** the git remote | everywhere: `08`, PRD §11.1, backlog 3.5, drawio (*"no git remote"*) |
| **Not** the memory store | *"memory adds nothing to the egress allowlist"* (`08`); PRD §16 checklist |
| `[]` | *"fully offline"* (`08`, `exec-host.ts`; `01-ports.md` says *"offline"*) |

Field: `egressAllow: string[]`, *"Domains reachable from inside; default-deny everything else."* (`exec-host.ts`)

## How it is enforced

```mermaid
flowchart LR
  CLI["claude in the sandbox"] -->|"HTTPS_PROXY"| P["Egress proxy<br/>Squid / tinyproxy"]
  P -->|"allowlisted"| A["api.anthropic.com"]
  P -->|"allowlisted"| R["npm · PyPI"]
  P -. "denied" .-x X["anything else"]
  subgraph net["lr-sandbox (internal Docker network)"]
    CLI
    P
  end
```

- *"Implement as an egress proxy (Squid / tinyproxy) on an internal-only Docker network, so the container has no other route out"* (`08`). PRD §11.1: *"the container has no other route out."*
- Drawio: *"lr-sandbox is an internal Docker network, so the proxy is the only way out"*; the edge from the CLI to the proxy is labelled **F `HTTPS_PROXY`**.
- Alternative: *"an in-container firewall (`init-firewall`) is the alternative."* (`08`). Claude Code's dev container does it that way with `NET_ADMIN`/`NET_RAW` (`08` *Prior art*). See [[Sandboxing Prior Art]].

## Per step, not per capability

The capability library mockup and guide: *"Egress is default-deny at the *step*, not the capability. A skill that asks for `WebFetch` will still fail closed until the host it needs is on that step's allowlist"*. And: *"Installing does not grant anything. The capability declares what it wants; the step's sandbox still decides what it gets."* Details in [[Capability Tools And Egress]].

Where the per-step list is stored is not settled. PRD §11.1 keeps the allowlist in the global `sandbox_profile`, *"overridable per step"*. See [[Sandbox Configuration]].

## Why not the git remote

*"the host does all git work and the agent never needs to push or fetch"* (PRD §11.1). The drawio draws the push and fetch as a host-side edge: *"host-side push / fetch"* from the project repo to GitHub. The [[In-Agent Hooks]] also deny *"any `git push`"*.

## Why the seed flow starts offline-safe

*"`scout` gets `Read, Grep` only: it researches the repo, so the first step of every task never fails closed on egress."* (PRD §15). And the web-research template waits: *"The `researcher` web-research template is out of v1 until open-web egress has an answer."* (backlog Story 1.2).

## When a call is blocked

The architecture and PRD say only that egress is default-deny. In the mockups the sandbox refuses the call and the attempt fails; they show the cost and offer **Allow host & retry**. See [[Egress Denials]].

## Related

- [[Credential Injecting Proxy]]
- [[Egress Denials]]
- [[Sandbox Configuration]]
- [[Capability Tools And Egress]]
- [[Sandboxing Runtime]]
