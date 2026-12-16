---
tags: [lamproom, agent-providers, open-questions]
module: Agent Providers
---

# Agent Providers Open Questions

Every place the sources disagree or leave a gap. Items marked **proposal** are inferences, not source facts.

In the questions, `agent-provider.ts`, `events.ts` and `replay-provider.ts` mean the reference port in `docs/old/reference/`. The shipped code is in `packages/` and is cited by package, as in `core/src/ports/agent-provider.ts`.

## Events

### 8. Where `summary` lives
`events.ts` puts `summary` on `tool_use` only; PRD §5/§7 give every `run_events` row a `summary` *"for the viewer"*. Adapter or runner? → [[Normalized Event Envelope]]

The adapters build `summary` for `tool_use` only (`adapters/src/agent/summarize.ts`). Who writes one for the other kinds is open; there is no `run_events` table.

## Choosing a provider

### 16. Run columns
PRD §5 has `runs.claude_session_id` and no `provider`, `model`, `effort` or `sandbox`. `02` §1 renames and adds `provider`; backlog 1.1 adds `model`/`effort`; PRD §11.1 prose names `runs.sandbox` *"alongside `runs.model`/`runs.effort`"*, as do `08`, backlog 1.1 and the drawio. Also [[Cost And Control Open Questions]] #14, [[Settings And Plumbing Open Questions]] #22. → [[Agent Providers Data Model]]

### 17. Is Codex in v1?
The drawio *Logical components* legend says *"dashed = not in v1"* and draws *Codex CLI* solid; the capability-library mockup treats Codex as live. PRD §3, the drawio *Harness architecture* and D1 say later. → [[Codex Adapter]]

OpenCode, not Codex, was built second. See #38.

## Validating the port

### 19. The Codex spike's risk points
Unresolved: (a) resume semantics, (b) cost, (c) MCP injection. `04` §9 already states *"Claude *and* Codex speak MCP"*, which (c) asks to confirm. → [[Codex Adapter]]

OpenCode, built second, met all three (#38). For Codex they are still open.

## Environment

### 23. Credentials for non-Claude providers
`ANTHROPIC_BASE_URL` → proxy is Claude's mechanism. The drawio lists *"api.openai.com (later)"* on the allowlist and labels the CLI-to-proxy edge *"HTTPS_PROXY"*; the Codex injection mechanism is unstated. Same as [[Sandboxing Open Questions]] #28.

### 26. Capability data at design time
Validation and greying happen in `apps/web` and the browser; providers are adapters core may not import; PRD §12 has no capabilities route. **Proposal:** static capability descriptors per provider id in `core/ports`. → [[Capability Negotiation]]

## Models and environment, continued

### 29. Effort on other providers
How effort maps to Codex is unstated. Each built CLI lists the effort levels each of its models takes, and a run refuses an effort its model does not list.

## Scope

### 38. Is OpenCode in v1, and is Codex still next?
The plan: v1 is Claude-only (D1 in [[Capability Library Decisions]]), and Codex comes later (PRD §3; the drawio *Harness architecture*; #17). The build: OpenCode was built on 2026-10-18 as the second real provider, on non-Claude models, as Provider SDK Fit Analysis recommended, and `lr-run-agent` runs either one. That build already exercised the Codex spike's three risk points on OpenCode (#19). Codex is designed ([[Codex Adapter]]) but not built: `codex` is only a name in `ProviderId`. Not decided; Alex owns it. The answer bears on D1 and on #17 and #19.

## Related

- [[Agent Providers Index]]
- [[Execution Open Questions]]
- [[Capability Library Open Questions]]
