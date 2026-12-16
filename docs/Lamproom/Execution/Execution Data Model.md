---
tags: [lamproom, execution, data-model, schema]
module: Execution
---

# Execution Data Model

The tables and columns PRD §5 designs for execution that `lamproom.db` lacks. Today run state lives in the run folder: `flow.json` pins the flow, `state.json` holds the engine's `FlowState` (a `StepInstance` per step, a `RunRecord` per run), and each run's log, `<NNN>-<step>.jsonl`, holds its spec, pid, events and result. The database has `run_queue` and `flow_versions` for execution, and `tasks` has `workspace`, `run` and `pr` (`packages/cli/src/schema.ts`). Schema is PRD §5 (*"Write this as Drizzle schema"*) unless noted.

## Task and instance state

| Table | Column | Values / meaning |
|---|---|---|
| `tasks` | `flow_id` | *"null while in backlog, pinned on promotion"* |
| | `capability_pins` | *"set when the task starts"*; *"Each plugin dir is the commit recorded in the task's `capability_pins`"* (PRD §7). A run pins its library plugins in `flow.json` today |
| `step_instances` | `state` | `pending`, `running`, `awaiting_answers`, `awaiting_approval`, `done`, `failed`, `skipped` |
| | `attempts` | counted runs; the rework budget |
| | `outcome` | `pass`, `fail`, null |
| | `reason` | *"rejection/failure text shown on the card"* (backlog 1.1, `02` §1; not in PRD §5) |

## Runs and events

| Table | Column | Meaning |
|---|---|---|
| `runs` | `attempt` | the attempt this run belongs to |
| | `claude_session_id` | the session a resume forks. `02` §1 proposes renaming it `agent_session_id`; PRD §5 keeps the old name |
| | `pid` | for Stop and restart |
| | `state` | `starting`, `running`, `parked`, `succeeded`, `failed`, `cancelled` |
| | `exit_code`, `error` | process result; `error` holds stderr (PRD §7), *"stderr tail"* (backlog 3.2) |
| | `cost_usd`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `num_turns` | usage |
| | `wasted` | *"1 if superseded by a rework loop or an infra retry"* |
| | `fingerprint` | *"shell steps: normalized hash of a failing check_output"* |
| | `started_at`, `ended_at` | timing |
| | `model`, `effort` | actual values after draft mode (backlog 1.1, `02` §1; named in PRD §11.1's prose, not in PRD §5's SQL) |
| | `provider` | proposed by `02` §1; not in PRD §5 ([[Agent Providers Data Model]]) |
| | `sandbox` | *"tier that ran, for audit"* (backlog 1.1); *"records the tier that actually ran"* (PRD §11.1's prose, not PRD §5's SQL) |
| `run_events` | `run_id`, `seq`, `v`, `type`, `raw`, `summary`, `created_at` | index `run_events_run_seq` |
| `artifacts` | `task_id`, `step_instance_id`, `type`, `path`, `bytes` | registered after a run |
| `run_memories` | `run_id`, `memory_id`, `scope` | optional, audit of recall (PRD §11.2; not in PRD §5). See [[Memory Data Model]] |

## Entity relationships

```mermaid
erDiagram
  tasks ||--o{ step_instances : has
  step_defs ||--o{ step_instances : "instantiated as"
  step_instances ||--o{ runs : "attempted by"
  runs ||--o{ run_events : emits
  step_instances ||--o{ artifacts : produces
  tasks ||--o{ artifacts : owns
  flows ||--o{ step_defs : contains
  flows ||--o{ step_edges : contains
  tasks }o--|| flows : pins
```

## `runs` as a journal

`02` §1: *"treat `runs` as an **append-only usage journal** — never mutate cost after the result lands; corrections are new rows."* The `wasted` flag is set after the fact on superseded runs, which is a mutation; whether it counts as a correction is not stated ([[Execution Open Questions]] #46). The run folder keeps the two apart today: `state.json` is rewritten on every transition, and `flow.jsonl` is the append-only account.

## Related

- [[Execution Index]]
- [[Execution Storage]]
- [[Flow Data Model]]
- [[Agent Providers Data Model]]
- [[Domain Schema]]
