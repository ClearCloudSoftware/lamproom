---
tags: [lamproom, agent-providers, behaviour, capabilities, validation]
module: Agent Providers
---

# Capability Negotiation

*"The key trick that makes graceful degradation cheap. The engine and flow editor query `capabilities` before using a knob"* (`01-ports.md`, *Capability negotiation*). Feature map §6 in plain words: *"Lamproom checks what each can do and adapts, hiding options a tool can't handle."*

Only park and resume and the plan-usage view read a provider's `capabilities` today: a parked run is forked when its provider has `resume_fork`, and replayed otherwise (`packages/cli/src/flow-exec.ts`); the plan-usage view skips a CLI without `plan_usage` (`packages/cli/src/plan-usage.ts`). Nothing checks a step's knobs or packs against its provider's capability set, at design time or at launch.

## Run-time: degrade, don't fail

The five rules in `01-ports.md`, plus one from PRD §7. The *Who degrades* column is sourced only for `effort` (*"adapter … editor"*), `mcp_tools` (`04` §9: *"the engine watches the `produces:questions` path"*) and `tool_hooks` (*"the flow editor"*); the rest is inferred.

| Missing | Degradation | Who degrades |
|---|---|---|
| `effort` | *"adapter drops it; editor greys the field."* | adapter + flow editor |
| `mcp_tools` | *"HITL uses the artifact-file fallback"* | runner / engine |
| `native_cost` | *"PricingService computes cost from tokens."* | cost ledger |
| `allowed_tools` | *"tool policy becomes advisory / prompt-level."* | runner (prompt) |
| `tool_hooks` | *"a provider without them relies on the sandbox alone, and the flow editor says so."* (PRD §7) | flow editor |

```mermaid
flowchart TD
  K[Step uses a knob] --> S[Flow save: check against the<br/>target provider's capability set]
  S -- unsupported --> W[Design-time warning; editor greys the knob]
  K --> L[Launch]
  L --> Q{provider.capabilities has it?}
  Q -- yes --> N[Pass it to the adapter natively]
  Q -- no --> F[Degrade: drop, context-replay,<br/>file protocol, price from tokens, advisory]
```

Both checks apply to the same knob: `effort` has a run-time fallback (drop it) *and* is a design-time warning (*"step uses effort but its provider lacks it"*, `01-ports.md`). The diagram is a reading of `01-ports.md` and `02` §2, not a source drawing.

### HITL, the biggest fallback

`04` §9: *"two integration strategies behind one interface, chosen by provider capability"*:

1. *"**MCP tool injection** where `mcp_tools` is present (Claude *and* Codex speak MCP) — synchronous feel, `ask_user_batch` preferred"*.
2. *"**Artifact-file fallback** for any provider without it — the engine watches the `produces:questions` path; when the agent writes it and exits, that *is* the batch."*

*"So HITL genericizes to **"MCP where available, file protocol universal."**"* (`04` §9). PRD §9 keeps it: *"The artifact-file exchange … remains the fallback for a provider without MCP."*

Both built providers take the ask-user tool as an MCP server. The artifact-file fallback is not built.

## Design-time: the capability contract

*"Validation (component 2) checks steps against the *target provider's* capability set, so "step uses effort but its provider lacks it" is a design-time warning, same machinery as the artifact contract."* (`01-ports.md`)

`02` §2: *"validation stays provider-independent *if* it validates against **capability descriptors** … rather than hardcoded knobs. Two design-time checks share one engine: 1. **Artifact contract** … 2. **Capability contract**: every knob a step uses is supported by its target provider."* The editor *"greys invalid edges *and* unsupported knobs"*.

A related check sits with packs: *"validation checks the pack's provider matches the step's provider"* (`05` §13). The capability-library mockup says a missing pack is refused, not warned: *"the flow editor refuses to save that combination, because a pack's provider has to match the step's."* See [[Provider Coverage And Portability]].

| Check | Severity in the sources |
|---|---|
| Knob unsupported by provider (e.g. effort) | *"design-time warning"* (`01-ports.md`) |
| Hooks unsupported | *"the flow editor says so"* (PRD §7) |
| Pack provider ≠ step provider | refuses to save (capability-library mockup) |

> [!warning] Gap
> Validation runs on save in `apps/web` (drawio *Flow validation on save*), while providers are adapters the core may not import. How the web process gets a provider's capability set is not said. [[Agent Providers Open Questions]] #26.

## Related

- [[Flow Validation]]
- [[Agent Providers Index]]
