---
tags: [lamproom, execution, behaviour, stop, cancel]
module: Execution
---

# Stopping And Cancelling

Per run, `/runs` has **Stop run** (the whole flow, for `--resume`), **Stop this run** (one run, `stopped by you`, then a *run failed* gate), **Pause** (the runs going finish, nothing new starts) and, at any gate, **Fail the flow**. A card in progress moves to `ready-for-human` once its run ends. Not built: cancelling a task. The task-side view is [[Task Actions]].

## Cancel a task

Backlog 2.1 (**FIX**): *"Cancel: SIGTERM live runs, cancel pending questions, mark instances skipped."* PRD §12: `POST /api/tasks/:id/cancel`. Feature map §3: *"cancel it — which stops any running agents and tidies up."*

Task-detail guide: *"Stops any running agents and tidies up. The workspace survives until you clean it up."* and *"Anything in flight becomes wasted."* The worktree is not removed: *"When a task reaches `done` or `cancelled`, offer a "clean up worktree" action; never remove it automatically."* (PRD §11). Feature map §14 and the task-detail guide say the same in their own words (*"only once the task is finished or cancelled"*). Backlog 2.1 also allows it after failure: *"only when done/cancelled/failed"*.

From which statuses Cancel works is not stated: PRD §12's `POST /api/tasks/:id/cancel` names none. What happens to a sibling branch when a fanned-out task is cancelled mid-flight is not stated beyond Cancel's general effect ([[Execution Open Questions]] #50).

The nearest built control is **Fail the flow**, offered at every gate. It stops every live and queued run, marks every `pending`, `running` or gated step `failed`, and ends the flow `failed`. The runs it stops count as spent but not wasted, unlike the guide's *"Anything in flight becomes wasted"*, and it can be reached only at a gate.

## What each does

| Action | Running processes | Pending questions | Instances | Task status | Workspace |
|---|---|---|---|---|---|
| Cancel task | SIGTERM all | cancelled | `skipped` | `cancelled` | kept |
| Fail the flow (built) | stops all; runs `stopped`, not wasted | withdrawn | `failed` | card to `ready-for-human` once the run ends | kept |

## Related

- [[Execution Index]]
- [[Task Actions]]
- [[Execution Controls]]
