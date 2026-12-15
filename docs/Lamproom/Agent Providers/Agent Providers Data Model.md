---
tags: [lamproom, agent-providers, data-model]
module: Agent Providers
---

# Agent Providers Data Model

The port's types are built (`packages/core/src/ports/`). There is no `runs` or `run_events` table: each run's `flow.json`, `state.json` and log in its run folder hold what these columns would ([[Execution Data Model]]).

## Database columns the port feeds

Columns from PRD §5 unless noted. The *Filled from* column is inferred from the type and column names; no source maps port fields to columns.

| Table.column | Filled from | Note |
|---|---|---|
| `runs.claude_session_id` | `AgentRun.sessionId`, which the provider reports | `02` §1: rename to `agent_session_id` |
| `runs.pid` | `AgentRun.pid`, once it resolves: `-1` if nothing spawned; on OpenCode, the server's pid | restart re-attach |
| `runs.exit_code` | `RunResult.exitCode` | |
| `runs.error` | `RunResult.error` | the provider's own error report or the stderr tail; `stopped` after a stop. A set `error` means failed, even at exit 0 |
| `runs.cost_usd` | `Usage.costUsd`, or PricingService when it is absent | |
| `runs.input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `num_turns` | `Usage` | `num_turns`: the main agent's turns |
| `runs.provider` | `AgentProvider.id` | proposed by `02` §1; not in PRD §5 |
| `runs.model`, `runs.effort` | the resolved model and effort | backlog Story 1.1 (*"the three columns that proved necessary"*); `02` §1; PRD §11.1 and `08` prose; not in PRD §5's SQL |
| `runs.sandbox` | `exec.id` | PRD §11.1 prose (*"records the tier that actually ran"*); `08`; backlog 1.1, 3.5; drawio *SQLite* node; not in PRD §5's SQL |
| `run_events.seq`, `type`, `v`, `raw`, `summary` | each `NormalizedEvent` | `v` defaults to 1. `events.ts` has no `v` and no `seq`; `summary` is on `tool_use` only; `raw` is absent on an error the adapter raises with no native message behind it (a thrown exception, a limit it enforces) |

Which run columns exist at all is [[Agent Providers Open Questions]] #16; the missing run columns are also [[Cost And Control Open Questions]] #14 and [[Settings And Plumbing Open Questions]] #22.

## Related

- [[Execution Data Model]]
- [[Cost Data Model]]
- [[Capability Data Model]]
