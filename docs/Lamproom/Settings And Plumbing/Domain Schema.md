---
tags: [lamproom, settings-and-plumbing, database, data-model]
module: Settings And Plumbing
---

# Domain Schema

`packages/cli/src/schema.ts` has eight tables: `tasks`, `imports`, `memories`, `run_queue`, `flow_versions`, `plugins`, `task_sources` and `project_notices`. Projects and settings are still JSON files (`projects.json`, `settings.json`), flows are YAML, and runs, their events, artifacts and questions live in run folders. The other PRD tables below have no SQLite table yet.

Architecture #1, *Domain model & migrations* (`02` §1): *"the 14 tables (PRD §5) plus the invariants — flow immutability, version pinning, guarded loops."* This note is the map of the tables and the platform-level changes the architecture asks for. Each table's columns are documented by the set that owns it.

## The tables

| Table | Owner set | Note |
|---|---|---|
| `projects` | Projects | Projects Data Model |
| `flows`, `step_defs`, `step_edges` | Flow Design | [[Flow Data Model]] |
| `tasks`, `step_instances`, `runs` | Execution, Task Detail; Intake And Import writes `tasks`, Workspaces owns `tasks.branch_name` and `worktree_path` | [[Execution Data Model]] |
| `run_events` | Monitor, Execution | [[Execution Data Model]] |
| `artifacts` | Task Detail | Task Data Model |
| `questions` | Human In The Loop | Human In The Loop Data Model |
| `plugins`, `skills`, `agents` | Capability Library | [[Capability Data Model]] |
| `jobs` | Execution | Job Queue |
| `settings` | Settings And Plumbing | Settings Data Model |
| `memories` (+ FTS5), `run_memories` | Memory (optional; not in PRD §5) | [[Memory Data Model]] |

```mermaid
erDiagram
  projects ||--o{ flows : has
  projects ||--o{ tasks : has
  projects ||--o{ plugins : installs
  projects ||--o{ agents : defines
  flows ||--o{ step_defs : contains
  flows ||--o{ step_edges : contains
  plugins ||--o{ skills : ships
  tasks ||--o{ step_instances : occupies
  tasks ||--o{ artifacts : produces
  tasks ||--o{ questions : asks
  step_instances ||--o{ runs : attempts
  runs ||--o{ run_events : streams
  settings {
    TEXT key PK
    TEXT value
  }
  jobs {
    TEXT id PK
    TEXT kind
    TEXT state
  }
```

`settings` and `jobs` have no foreign keys: they are platform tables, not domain tables.

## Changes the architecture asks for

| Change | Why | Source | In PRD §5? |
|---|---|---|---|
| `runs.claude_session_id` → `agent_session_id` | one of *"the only leaks"* of the provider into the schema | `02` §1 | **no** — still `claude_session_id`. See [[Agent Providers Data Model]] |
| add `runs.provider` | No source gives a reason. **Inference:** `PricingService.price(provider, …)` (`06` §12) would read it | `02` §1 (the column only) | **no**. See [[Agent Providers Data Model]] |
| add `runs.model`, `runs.effort` | *"so draft mode can't corrupt cost views"* | `02` §1, backlog 1.1 | **no** |
| add `runs.sandbox` | the tier that ran, for audit | PRD §11.1, backlog 1.1 | **no** (only §11.1's prose). See [[Sandboxing Data Model]] |
| add `step_instances.reason` | rejection or failure text on the card | `02` §1, backlog 1.1 | **no** |
| add `step_defs.sandbox_profile` | per-step override | backlog 1.1 | **no**. See [[Sandboxing Data Model]] |
| `jobs.kind` includes `resume_step` | park and resume | backlog 1.1 (**DEC**) | **no** |

Backlog 1.1 calls `runs.model`, `runs.effort` and `step_instances.reason` *"the three columns that proved necessary"*. The `agent_session_id` rename and `runs.provider` come from `02` §1, not the backlog. See [[Settings And Plumbing Open Questions]] #22.

## Invariants

- **Version pinning.** *"`tasks.flow_id` points at a specific flow version. Editing a project's flow never moves an in-flight task."* (PRD §4)
- **Append-only usage journal** (idea): *"treat `runs` as an **append-only usage journal** — never mutate cost after the result lands; corrections are new rows."* (`02` §1). PRD §5's `runs.wasted` is set after the fact, which conflicts; see [[Execution Open Questions]] #46.

## Related

- [[Execution Data Model]]
- [[Memory Data Model]]
