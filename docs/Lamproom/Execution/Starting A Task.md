---
tags: [lamproom, execution, behaviour, start]
module: Execution
---

# Starting A Task

**Start**, on a card in `ready-for-agent` or on a card's sheet, exists: it opens **New run** with the card's flow (its type's, else the project's default), a task workspace named after the card's key and the card's text, and links the run to the card, which moves to `in progress` (`app/projects/tasks-board.tsx`, `app/projects/task-sheet.tsx`, `app/api/runs/linked.ts`). A project can also start its `ready-for-agent` cards by itself (`app/api/runs/dispatch.ts`). Moving a card back to `backlog` keeps its workspace, and **Start** picks it up again. Not built: promote, pinning a flow version on the task, and sending a running task back to the backlog.

## Promote

| Move | What it does | Source |
|---|---|---|
| **Promote** (Backlog → Todo) | Pins the flow version, creates the worktree | *"POST /api/tasks/:id/promote -- backlog -> todo, pin flow, create worktree"* (PRD §12) |

Backlog decision D1 kept promote apart from Start: *"Explicit Start button on card + sheet; promote stays cheap"*. Start makes the workspace today, so what promote would add is the pin: *"Pin `tasks.flow_id` at promotion; project flow edits never move in‑flight tasks."* (backlog 2.1, **PRD**). The pin is [[Version Pinning]] and [[Pinned Flow On A Task]].

`tasks.capability_pins` is *"set when the task starts"* (PRD §5). Whether that is promote or Start is not stated. A run pins its flow version (`recipe: { version, hash }` in `flow.json`) and its library plugins today; nothing pins them on the task.

> [!warning] Pinned at promotion, or at start?
> The sources split on when the flow is pinned and the workspace made:
>
> | At promotion | At start |
> |---|---|
> | PRD §5 `tasks.flow_id`: *"null while in backlog, pinned on promotion"* | PRD §4: *"Flows are version-pinned at task start."* |
> | PRD §12: *"backlog -> todo, pin flow, create worktree"* | drawio *Lamproom ideation*: *"Tasks pin flow_id at start"* |
> | PRD §11: worktree *"On promotion from Backlog to Todo"* | drawio *Functional components*: *"Start task / pin flow version"* |
> | backlog 2.1: *"Pin `tasks.flow_id` at promotion"* | feature map §3: *"Kicking off a task gives it a clean, private copy of the code to work in and locks in the recipe it will follow."* |
> | PRD §14 M2: *"Promote Backlog → Todo creates a worktree."* | feature map §14: workspace *"created when the task starts"* |
> | PRD §16: *"Promoting a task creates a git worktree on its own branch"* | architecture README: *"a task pins its version at start"* |
>
> While promote and Start were one move, the two readings were the same. Once D1 separates them, "task start" is ambiguous. See [[Execution Open Questions]] #2 and [[Flow Design Open Questions]] #7.

## Going back

*"Demote (todo → backlog) keeps worktree; re‑promote reuses it."* (backlog 2.1, **NEW**). Feature map §3: *"Send a task back to the backlog (keeping its workspace)"*. No demote endpoint is listed in PRD §12.

The task-detail mockup's **Send to backlog** is a wider move: *"Returns the task to the backlog, keeping its workspace and everything it produced."*, and it *"can happen from anywhere"*, including a running task. A card in progress can't be moved today: *"A run owns this card."* What Send to backlog does to live runs, and whether a re-promote pins a newer flow version, are not stated. See [[Workspaces Open Questions]] #9 and #10.

## On the screens

- Board: *"Drag is enabled only between Backlog and Todo — everything downstream is driven by the engine, and dragging there would lie about what the system does."* (PRD §13). As built (2026-12-15), drag follows the move rules instead: free between your statuses, never out of `in progress`.
- The monitor has no promote or Start control ([[Monitor Open Questions]] #24).
- Task sheet: backlog 2.3 lists *"Retry, Cancel, Cleanup, Promote, Start, Demote."* (**PRD/GAP**). Backlog 9.4 asks for a *"keyboard equivalent for promote/demote"*; no key is named.

## Related

- [[Execution Index]]
- [[Version Pinning]]
- [[Execution Controls]]
