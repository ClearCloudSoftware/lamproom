---
tags: [lamproom, agent-providers, behaviour, extension]
module: Agent Providers
---

# Adding A Provider

`06` calls this *"The acceptance test for the whole genericization program."* Claude Code and OpenCode are built (`packages/adapters/src/agent/`); Codex would be the next ([[Codex Adapter]]).

## The checklist

> *"Adding **Codex** should require only:*
> *1. `adapters/agent/codex/` — implement `AgentProvider`: flag mapping, stream parser → `NormalizedEvent`, session/resume, `capabilities` set (likely without `native_cost`, maybe without `plugins`).*
> *2. A `(codex, model) → rates` row in the price table (12), because `native_cost` is absent.*
> *3. Codex-format `CapabilityPack`s for any skills used by flows targeting it (13).*
> *4. Zero changes to: engine, board projection, HITL protocol, notifier, cost rollups, viewer, API.*
>
> *If step 4 isn't true, the abstraction leaked — trace it back to a port and push the provider knowledge down."* — `06`, *Where a new provider actually touches the codebase*

```mermaid
flowchart LR
  A[adapters/agent/new/<br/>flags · parser · resume · capabilities] --> P{{AgentProvider}}
  B[price-table row<br/>if no native_cost] --> PS[PricingService]
  C[provider-format packs] --> REG[Capability registry]
  P -. zero changes .- Z[engine · board · HITL · notifier · rollups · viewer · API]
```

## What else a provider needs (from other sources)

| Item | Source |
|---|---|
| A composition-root change: *"Swapping Claude for Codex means constructing a different `provider` in the composition root and nothing here changes."* | `07` |
| A captured native stream to write the parser against, kept as raw lines | PRD §0; `01-ports.md` |
| A logical → native model table for `resolveModel` | `01-ports.md` |
| An egress allowlist entry and credential injection (drawio: *"api.openai.com (later)"*) | drawio *Harness architecture* |
| The CLI in the sandbox image (*"claude CLI · codex CLI"*) | drawio *Harness architecture* |

None of these items is on `06`'s four-step list; each comes from the source in its row.

> [!warning] The neutral vocabulary is Claude Code's
> `toolPolicy` entries are Claude tool names (`Read`, `Bash(git *)`, `mcp__server__tool`), and `PermissionMode` is Claude's set of modes. Core's guard (`checkToolCall` in `core/src/guard.ts`) checks only `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `Bash` and `Monitor`, and allows every other tool name. An adapter must translate its provider's tool names and inputs before calling it; OpenCode does so in its guard plugin and in `TOOL_NAMES` (`adapters/src/agent/opencode/permissions.ts`). A new adapter that forgets gets a guard that silently allows everything. It must also pass the folder the shell is in (`checkToolCall`'s `shellCwd`: Claude's hook `cwd`, OpenCode's bash `workdir`), or a recursive `rm` is checked against the run's folder instead. Tool events go the other way: `tool_use` and `tool_result` keep the provider's own names and shapes (`core/src/ports/events.ts`).

## No conformance suite

No shared test suite checks that a provider keeps the port's promises. Each adapter has its own tests in `adapters/test/`, and a new one has to repeat by hand what both real adapters do today:

- a stop before the result settles with exit 130 and `error: 'stopped'`, and a stop after it changes nothing;
- a binary that cannot be spawned gives 127, and `pid` resolves to -1 when nothing spawned;
- `sessionId` rejects when no id arrives;
- a failure sets `RunResult.error`, normally to the first `error` event's message, and a set `error` means failed even at exit 0;
- a stopped or failed run reports the last running usage;
- `result` settles whether or not anyone reads `events` (Replay does not);
- every injected tool server is pre-approved, and an explicit deny still wins.

## Other providers named

- *"Gemini CLI"* appears once, in the architecture README's five-ports table, whose *Unlocks* cell reads *"Codex, Gemini CLI, `ReplayProvider` (tests)"*. No other design source mentions it.

## Related

- [[Codex Adapter]]
- [[Pricing Service]]
- [[Provider Coverage And Portability]]
- [[Agent Providers Roadmap]]
