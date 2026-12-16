---
tags: [lamproom, agent-providers, roadmap]
module: Agent Providers
---

# Agent Providers Roadmap

Claude Code and OpenCode run through the `AgentProvider` port, with Replay as a test double. Whether Codex is still the next provider is not decided: see [[Agent Providers Open Questions]] #38.

## v1 scope

| Item | Source | Status |
|---|---|---|
| `NormalizedEvent` v1, raw line kept, OTel-named fields | PRD §5, §7 | Built without a version field `v` and without OTel names ([[Normalized Event Envelope]]) |

## Designed beyond the PRD

| Item | Source | Status |
|---|---|---|
| Codex adapter, and the spike against three risk points | `01-ports.md`; `06`; drawio | Not built. OpenCode took the second-provider role |
| Capability contract at design time; editor greys unsupported knobs | `01-ports.md`; `02` §2 | Not built: only park and resume read a provider's `capabilities` ([[Capability Negotiation]]) |
| Provider-format packs and the provider-match check | `05` §13; capability-library mockup | Partly: a `CapabilityPack` names its provider and can be `native`; nothing checks the provider |
| `runs.provider`, `runs.agent_session_id` | `02` §1 | Not built: there is no `runs` table ([[Agent Providers Data Model]]) |
| PricingService rate rows for token-only providers | `06` §12 | Partly: Claude's tokens are priced from `CLAUDE_PRICES` (`packages/cli/src/live-cost.ts`); a provider without native cost needs its own rows |
| Snapshot `spec.json` and replay any run through ReplayProvider (`packages/adapters/src/agent/replay/`): *"Reproducibility becomes provider-independent — replay any run through `ReplayProvider` from its spec + captured events."* | `03` §6; drawio *"Run records / data/runs/<id>/spec.json + raw stream, replayable at $0"* | Partly: each run's log keeps the `RunSpec` it launched (its `start` line) and every event with its `raw`; nothing replays one |
| A plain OTel exporter to Langfuse (PRD §7 names it too, as *"later"*) | `01-ports.md`; PRD §7; drawio *Langfuse (later)* | Not built |
| `StepExecutor` interface, where `agent`/`skill` delegate to a provider | `02` §3 (optional) | Not built |

## Ideas

- *"Auto-pick the AI per step"* (feature map, parking lot).
- *"Replay any past run — step through exactly what happened, to debug it after the fact."* (feature map, parking lot).
- *"Run agents in the cloud, not just your laptop"* (feature map, parking lot); the worker as *"a **generic executor host**"* that *"later allows remote executors or a fleet"* (`03` §7).
- Gemini CLI as another adapter (architecture README, five-ports table).
- Feature map §6 *💡 Ideas* is empty.

## Out of scope

- *"anything that talks to the Anthropic API directly. Every model call goes through the `claude` CLI."* (PRD §17). This holds on the Claude Code adapter. The OpenCode adapter's server calls its model provider's API directly, with OpenCode's own credentials; since 2026-10-22 it never inherits an Anthropic key, but an `anthropic/...` model still runs when OpenCode's own credentials hold one.
- *"multi-machine support"* (PRD §17).
- The Agent Client Protocol (ACP) as the port (`01-ports.md`; README open decision 2): the hand-written port was built instead, since the Claude Agent SDK and the OpenCode SDK cover every need ACP was meant to. No ACP spike was run.

## Related

- [[Agent Providers Open Questions]]
- [[Codex Adapter]]
- [[Execution Roadmap]]
- [[Capability Library Roadmap]]
