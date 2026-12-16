---
tags: [lamproom, execution, screen]
module: Execution
---

# Execution Surfaces

Execution has **no screen of its own**; its state shows on other screens. Built: the runs page `/runs` (one run's steps bar, gates, logs, spend, Stop, Pause and Resume), the flow designer, the inbox, and the board, whose card shows one run line (*run running*, *run waiting on you*, *run done: land it* and so on) linking to its run. Not built: what the board, the Monitor and task detail are designed to show of a task's execution. Every control is in [[Execution Controls]].

## Where execution shows

| Screen | What of execution it shows | Mockup | Notes |
|---|---|---|---|
| Board `/p/[slug]` | Each task's furthest-advanced step, state dot, live cost, split badge | none (PRD §13) | *"The board is a projection, not the model."* (PRD §4) Backlog 2.2 asks for a *"split badge with per‑branch cost"* |
| Monitor | Every task's flow bar, worker slots, needs-you band, burn / today / wasted | `monitor.html` | [[Monitor Index]] |
| Task detail `/t/[id]` | One task's step instances, runs, attempts, gate, cost | `task-detail.html` | [[Task Detail Index]] |

The drawio *Harness architecture* front-end box names the task detail route `/t/[id]`: *"step timeline, attempts, artifacts, plan vs built diff"*. PRD §13 calls it a *"detail sheet"* opened from the board.

## How each state reads

The monitor guide's *Life of a single step* marks, and the engine state each reads today (`core/src/flow/engine.ts`):

| Mockup state | Meaning (monitor guide) | Engine state |
|---|---|---|
| pending | *"not started yet"* | step `pending` |
| queued | *"ready, no free worker"* | step `running`, its run `queued: true` while it waits for a slot |
| running | *"an agent is working"* | step `running`, its run live |
| asking | *"paused, billing stops"* | step `running`, its run waiting on a question, or parked |
| gate | *"waiting for your call"* | step `awaiting_approval`, gate kind `verdict` or `escalation` |
| failed | *"spend becomes wasted"* | step `awaiting_approval`, gate kind `run_failed`; a step is `failed` only after *Fail the flow* |
| done | *"artifact written"* | step `done` |

Full mark tables: [[Flow Bar And Step States]], [[Task Status Icons]], [[Task Detail Marks]].

## The four human decisions

*"Nothing on this screen moves because you dragged it. A task's position is decided entirely by the engine following the flow, with exactly four exceptions — the four decisions that are yours: approve, send back, answer, retry or stop."* (monitor guide)

## Related

- [[Execution Index]]
- [[Execution Controls]]
- [[Monitor Screen]]
- [[Task Detail Screen]]
- [[Human In The Loop Screen]]
