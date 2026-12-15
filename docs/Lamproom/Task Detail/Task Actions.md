---
tags: [lamproom, task-detail, behaviour, actions]
module: Task Detail
---

# Task Actions

At run level these exist: Pause, Resume and Stop on `/runs`, Retry and Fail at a failed run's or a spent loop's gate, and workspace clean-up on `/workspaces`. The task-level actions below are not built.

Things you do to the **task itself rather than to a step** (task-detail guide, region 1). Gate actions (Approve, Send back) are in [[Deciding At A Gate]].

## The actions

| Action | Shown when (mockup) | What it does (guide wording) | Money (guide) | API (PRD §12) |
|---|---|---|---|---|
| **Pause** | task not done | *"Stops after the current run rather than mid-flight. The workspace stays."* | *"Stops future spend only."* | none |
| **Send to backlog** | task not done | *"Returns the task to the backlog, keeping its workspace and everything it produced."* | *"Same."* (as Pause: *"Stops future spend only."*) | none (backlog 2.1 *Demote* is todo → backlog only) |
| **Cancel task** | task not done (styled danger) | *"Stops any running agents and tidies up. The workspace survives until you clean it up."* | *"Anything in flight becomes wasted."* | `POST /api/tasks/:id/cancel` |
| **Open workspace** | every step done | not in the guide; what it opens is [[Workspaces Open Questions]] #17 | — | none |
| **Clean up workspace** | every step done | *"Only offered once the task is finished or cancelled. Removes the branch and the folder."* | — | none |

In the mockup none of the topbar buttons does anything.

## Pause

The feature map (§3) heads its bullet *"Pause, send back, or cancel"*, but the text describes only sending to the backlog and cancelling. A run can be paused and resumed (`/api/runs/[run]/pause` and `/resume`); nothing pauses a task.

## Send to backlog

Feature map §3: *"Send a task back to the backlog (keeping its workspace)"*. The guide says the same for a task mid-flow. The board refuses to move a card while its run works (`canMove` in `packages/core/src/board.ts`). Open: what happens to a live run when its task goes back to the backlog. See [[Task Detail Open Questions]] #9.

## Cancel

> **Pause, send back, or cancel** — Send a task back to the backlog (keeping its workspace), or cancel it — which stops any running agents and tidies up. — feature map §3

What "tidies up" means, from backlog Story 2.1 (**FIX**): *"Cancel: SIGTERM live runs, cancel pending questions, mark instances skipped."* Stopping one run is built: it fails with *"stopped by you"*, its spend is wasted, and it opens a gate with Retry and Fail. The callout:

> [!warning] Stopping never refunds
> *"Cancelling a task, or sending a step back, does not recover what has already been spent — it moves that spend into wasted and stops the future spend. The only free decision on this screen is approving."* — task-detail guide

## Stop a run

The guide's pill table says that while running you can *"Watch, or stop the run from the story row if it is clearly lost."* The mockup has no stop control on a story row. Stop is built on the run page (`/api/runs/[run]/stop`).

## Related

- [[Task Detail Index]]
- [[Task Detail Controls]]
- [[Task Detail API And Routes]]
