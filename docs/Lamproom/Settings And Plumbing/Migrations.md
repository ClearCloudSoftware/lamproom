---
tags: [lamproom, settings-and-plumbing, database, migrations]
module: Settings And Plumbing
---

# Migrations

## What the sources say

| Rule | Source |
|---|---|
| *"SQLite via `better-sqlite3`, with **Drizzle ORM** and drizzle-kit migrations"* | PRD §2 |
| `packages/db/` holds *"Drizzle schema, migrations, the db singleton"*; `drizzle.config.ts` at the root | PRD §3 |
| *"Migrations via drizzle‑kit; migrator runs on first open."* — **PRD** | backlog 1.1 |
| M1 is *"Next.js + Tailwind + shadcn + Drizzle + schema + migrations"* | PRD §14 |
| *"later milestones depend on earlier schema being correct"* | PRD §0 |
| Drawio code layout: *"packages/db: Drizzle schema + migrations"* | drawio *Harness architecture* |

That is everything the sources say about migrations. There is no migration policy, naming scheme or rollback rule.

## How it fits together

```mermaid
flowchart LR
  S[packages/db schema.ts] -- drizzle-kit generate --> M[migrations/*.sql]
  M -- migrator on first open --> DB[(data/lamproom.db)]
  WEB[apps/web] --> O1[open db]
  WK[apps/worker] --> O2[open db]
  O1 --> DB
  O2 --> DB
```

## Things the schema will need migrations for

Each is already known, from [[Domain Schema]]:

- the `runs` and `step_instances` columns PRD §5 leaves out (`model`, `effort`, `sandbox`, `provider`, `agent_session_id`, `reason`);
- the optional `memories` (with FTS5) and `run_memories` tables, added at M9 (PRD §11.2, §14). **Inference:** memory is additive, so these can be created whether or not memory is on;
- **Inference:** keys added to `settings` need no migration, because `settings` is key/value; under the proposed encoding their defaults live in code ([[Settings Data Model]]).

## Built migrations

Migrations live in `packages/cli/drizzle/`, one `NNNN_<name>.sql` each, listed in `meta/_journal.json`. Change `packages/cli/src/schema.ts`, then run `pnpm db:generate --name <what>`. The app and every command apply new migrations the first time they open `<data>/lamproom.db` (`openDb`); a process that loses a race with another one opening the same file tries once more.

| Migration | What it does |
|---|---|
| `0000_acoustic_warhawk` | Creates `imports` and `tasks`, with their indexes. |
| `0001_import-note` | Adds `imports.note`. |
| `0002_task-types` | Adds `tasks.type`, `tasks.parent_key` and `tasks.status`, and an index on the parent. |
| `0003_memories` | Creates `memories`. |
| `0004_run-queue` | Creates `run_queue`. |
| `0005_flow-versions` | Creates `flow_versions`. |
| `0006_plugins` | Creates `plugins`. |
| `0007_task-sources` | Creates `task_sources` (a project's task source and its sync) and `project_notices` (the delete-the-backlog note). |
| `0008_import-owner-and-task-runs` | Adds `tasks.workspace`, `tasks.run` and `tasks.pr`, and `imports.pid`, a nullable integer: the process running the import. Nothing is backfilled; an old `running` row has no pid, its owner counts as dead, and the next import of that project or the next app start fails it. See [[Import Job Lifecycle]]. |
| `0009_task-source-from-machine` | Adds `task_sources.from_machine`, a nullable integer: 1 when a Markdown source's file came from this machine, not the repo, so Settings → Task source reopens it as that file. Nothing is backfilled; an older source reads as a repo path, as before. |

## Gaps

> [!question] Who runs the migrator?
> Both `apps/web` and `apps/worker` open the database on start (PRD §3). *"migrator runs on first open"* (backlog 1.1) means both may try at once.
>
> **Proposal:** run migrations once, before both processes start (a `predev` step), and have each process check the schema version on open and refuse to start on a mismatch. SQLite's write lock would serialise two migrators anyway, but a failed migration should stop both processes, not one. Listed in [[Settings And Plumbing Open Questions]] #23.

> [!question] Data inside JSON columns
> Flow versions are *"immutable JSON"* (architecture `README.md`; `02` §2), and several PRD §5 columns hold JSON (`requires`, `produces`, `extra_plugin_ids`, `allowed_tools`, `capability_pins`, `options`, `answer`). `settings.value` would too under the proposed encoding. A shape change in that JSON is not a schema change, so drizzle-kit will not see it. No source says how old flow versions are upgraded. Listed in [[Settings And Plumbing Open Questions]] #23.

## Related

- [[Domain Schema]]
- [[Database And Connection]]
- [[Settings And Plumbing Roadmap]]
- [[Flow Storage]]
