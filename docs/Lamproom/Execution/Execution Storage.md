---
tags: [lamproom, execution, storage]
module: Execution
---

# Execution Storage

Run state lives in each run's folder today, `runs/<YYYY-MM-DDTHH-MM-SS>-<flow name>/` (`flow.json`, `state.json`, `flow.jsonl`, a log per run), and the runs page follows a run by watching that folder (`app/api/runs/[run]/events`). Not built: execution state in the database, and a run record that can be replayed.

The drawio *Logical components* page splits it in two: **Database** holds *"flows, tasks, steps, runs, questions, costs"*; **Disk** holds *"worktrees, artifacts, skills, session logs"*.

| What | Where | Source |
|---|---|---|
| All execution state | `data/lamproom.db` (SQLite, WAL, `busy_timeout = 5000`) | PRD §3. Backlog 1.1 and `02` §1 open it via `VIBE_DB_PATH` |
| Resolved spec and raw stream (idea) | `data/runs/<id>/spec.json` | `03` §6; drawio *Run records*: *"data/runs/<id>/spec.json + raw stream, replayable at $0"* ([[Execution Open Questions]] #38). Today the spec is the `start` line of each run's log, and nothing replays a run |

## The database is the only shared state

*"Only `apps/web` and `apps/worker` open the SQLite file; the MCP shim never does"* (PRD §3). The drawio *SQLite* card: *"the only shared state: opened by apps/web and apps/worker only, never from a sandbox"*. `02` §1: *"keep it the *only* shared-state coupling."* The process that runs a flow is `lr-run-flow`, which the web app starts detached, not a worker.

Because the run's host is a separate process, live events go through the database, not memory: the SSE endpoint *"cannot share an in-memory emitter: it tails `run_events` by `seq`"* (PRD §7). `03` §8 calls this a *"deviation from PRD's in-memory emitter — keep it"*, and backlog 3.4 tags it *"PRD (deviation, keep)"*. The label is stale: the current PRD §7 already tails `run_events`. The columns are in [[Execution Data Model]].

## Related

- [[Execution Index]]
- [[Execution Data Model]]
