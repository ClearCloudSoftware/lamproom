---
tags: [lamproom, sandboxing, concept, secrets, egress]
module: Sandboxing
---

# Credential Injecting Proxy

> *"**No real credential enters the container.** The CLI gets `ANTHROPIC_BASE_URL` pointing at the egress proxy and a dummy key. The proxy swaps in the real credential, and only on requests to the model endpoint. A prompt-injected agent can read its own environment, so the environment holds nothing worth stealing."* — PRD §11.1

> [!warning] The shipped code differs
> No proxy is built for the host tier. As of 2026-10-18 every run is a host child process holding the owner's real credentials: Claude runs on the owner's subscription login, with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` stripped from its environment, and OpenCode on its own `auth.json`, `OPENCODE_API_KEY` or `OPENCODE_AUTH_CONTENT`. A dummy key fits an API key, not a subscription login: a container tier would need a `claude setup-token` token inside the box, which breaks the rule above. That is an open design question ([[Providers And Sandboxing]], *Credentials*; [[Claude Code Adapter]]).

> [!check] As built (2026-12-06), docker runtime
> A docker run's boxes hold fakes of `CLAUDE_CODE_OAUTH_TOKEN` and `OPENROUTER_API_KEY` (`sk-ant-oat01-` and `sk-or-v1-` followed by zeros), and `ANTHROPIC_BASE_URL` and OpenCode's OpenRouter `baseURL` point at the run's proxy. The proxy container holds the real values, passed to it by name, and sends only `Authorization: Bearer <real>` upstream, whatever the box put on the request. A box's own `Authorization`, `x-api-key` and cookie are dropped. The Claude token is the `claude setup-token` one, as the *shipped code differs* note says a container needs; the fallback above is the design. See [[Docker Egress Proxy Handoff]]. OpenSandbox's vault does the same job in its runtime.

## How it works

```mermaid
sequenceDiagram
  participant CLI as claude (in sandbox)
  participant P as Egress proxy
  participant M as Model endpoint
  Note over CLI: env: ANTHROPIC_BASE_URL=proxy<br/>key = dummy
  CLI->>P: model request + dummy key
  P->>P: host on allowlist?
  P->>M: same request + real key
  M-->>P: response
  P-->>CLI: response
```

- The proxy is the [[Egress Allowlist]] proxy. It *"injects the real API key on model requests"* (drawio *Egress proxy* card).
- Drawio *External services*: *"Anthropic API / only via the claude CLI and the proxy, which holds the key"*.
- Feature map §10: *"Its requests go through Lamproom's network gatekeeper, which adds the key on the way out. A tricked agent that dumps its settings finds nothing worth stealing."*

## Fallback

*"Fallback if a CLI refuses: a short-lived, run-scoped token, never baked into the image."* (`08-sandboxing.md`)

The `SandboxProfile.env` comment in `01-ports.md`: *"run-scoped; never a real credential (the proxy injects it), never baked into the image"*. The reference file `exec-host.ts` is weaker: *"Run-scoped env (model/CLI auth). Never bake secrets into the image."* See [[Sandboxing Open Questions]]. As built, `env` is a list of names (since 2026-12-06): a Docker box gets each variable it names by name (`-e NAME`), and for the two agent credentials the value is a fake, because the run's proxy holds the real one ([[Docker Egress Proxy Handoff]]).

## Verify before building

PRD §0 makes this an empirical check, the third item in a list it introduces as *"Two things you must verify empirically rather than assume"*:

> *"**That the CLI works through a credential-injecting proxy.** Run the probe above with `ANTHROPIC_BASE_URL` pointing at a local proxy that adds the real credential, and a dummy key in the environment (§11.1). If the CLI refuses, stop and tell me; the fallback is a short-lived, run-scoped token."*

## Where the real key lives

No source says where the proxy gets the real credential on the host. Raised in [[Settings And Plumbing Open Questions]] #24; listed as [[Sandboxing Open Questions]] #41.

## On the host tier too

`03-execution-substrate.md` §6 states it without naming a tier: *"No real credential is passed in: the CLI's `ANTHROPIC_BASE_URL` points at the egress proxy, which injects it."* Whether host-tier runs also route through the proxy is not stated. See [[Sandboxing Open Questions]].

## Other providers

The drawio lists `api.openai.com (later)` on the allowlist for the Codex adapter. `ANTHROPIC_BASE_URL` is Claude-specific; how the proxy injects a key for Codex is not described. Same as [[Agent Providers Open Questions]] #23. The second provider built is OpenCode (2026-10-18), not Codex; it raises the same question, and on the host it uses its own credentials. Whether Codex is still next is [[Agent Providers Open Questions]] #38.

## Related

- [[Egress Allowlist]]
- [[Sandbox Security Profile]]
- [[Sandbox Threat Model]]
- [[Sandboxing Runtime]]
