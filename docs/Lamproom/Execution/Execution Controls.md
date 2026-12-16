---
tags: [lamproom, execution, controls, keyboard]
module: Execution
---

# Execution Controls

The controls in the sources that start, stop or redirect execution and that no screen has yet. Built: **Start** on a `ready-for-agent` card and on a card's sheet, cards that start by themselves, and **+ New run**; a gate's Approve (`a`), Send back (`r`), Retry, Fail and Allow host & retry on `/runs` and `/inbox`; and, per run on `/runs`, **Stop run**, **Stop this run**, **Pause** and **Resume**. Screen-by-screen control lists live with each screen: [[Monitor Controls]], [[Task Detail Controls]] and [[Flow Design Controls]].

## Start and go back

| Control | Where | Engine effect | Source |
|---|---|---|---|
| Drag Backlog ↔ Todo | Board | promote / demote | PRD §13; backlog 2.2 *"Native HTML5 drag only Backlog ↔ Todo"* |
| Promote | Task detail sheet | `POST /api/tasks/:id/promote` | PRD §12; backlog 2.3 lists *"Retry, Cancel, Cleanup, Promote, Start, Demote"* |
| Send to backlog | Task detail | demote, keep workspace | task-detail guide: *"Returns the task to the backlog, keeping its workspace and everything it produced."* |

No mockup draws a Start or Promote button ([[Monitor Open Questions]] #24).

## Stop, pause and cancel a task

| Control | Where | Engine effect | Money |
|---|---|---|---|
| stop | Monitor workers strip | *"recorded as failed, with "stopped by you""* | *"Everything it had spent moves to wasted"* |
| Stop this run | Monitor row detail | *"Same as the strip's stop, reachable without hunting for the slot."* | same |
| Stop from the story row | Task detail | task-detail guide: *"Watch, or stop the run from the story row if it is clearly lost."* No button is drawn in `task-detail.html`. | — |
| Pause | Task detail | *"Stops after the current run rather than mid-flight."* `/runs` has it per run | *"Stops future spend only."* |
| Cancel task | Task detail | stop all, cancel questions, skip instances ([[Stopping And Cancelling]]) | *"Anything in flight becomes wasted."* |
| Clean up workspace | Task detail | *"Only offered once the task is finished or cancelled. Removes the branch and the folder."* | — |

## Shape what runs

| Control | Where | Effect on execution |
|---|---|---|
| Draft mode | Flow designer topbar | every next run on haiku / low ([[Draft Mode And Spec Transforms]]); today a project setting only |
| Expand workers | Monitor | `w`: shows slots; no effect |

## Keys

No key is assigned to Start, Stop, Cancel or Fail task in any source. Backlog 9.4 (**BUG**) asks for a *"keyboard equivalent for promote/demote"* without naming one. The monitor's and task detail's keys (`a`, `r`, `esc`, `w`) are in their controls notes.

## Related

- [[Execution Index]]
- [[Execution Surfaces]]
- [[Execution API And Routes]]
- [[Stopping And Cancelling]]
