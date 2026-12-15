---
tags: [lamproom, task-detail, decisions]
module: Task Detail
---

# Task Detail Open Questions

Places where the sources disagree or leave a gap. Each needs a decision before building. Anything another note labels a **proposal** is listed here too.

## The screen

### 1. Sheet or page?

PRD §13, backlog Story 2.3 and the design brief (*"### 3. Task detail (a sheet, opened from a card)"*) describe a **sheet** over the board. The drawio *Harness architecture* page has a route, `Task detail /t/[id]`. The mockup is a full page with a `‹ Board` back link. A page has a shareable URL and room for four tabs. A sheet keeps the board in view. See [[Task Detail API And Routes]].

### 3. Who produces the verdicts? (proposal)

No source says how *as planned / deviated / not built / unplanned* are computed. The guide calls it mechanical, but judging whether *"the acceptance criterion is met"* is not mechanical. **Proposal** (in [[Plan Versus Built]]): the Plan step writes numbered items with criteria; the Review step writes a structured per-item verdict as a new artifact type (e.g. `plan_check`); Lamproom derives files and the unplanned set from the branch diff. Needs: a `plan.md` format contract, a new artifact type, and a change to the seeded `/code-review` skill.

### 4. Branches on the spine

The spine is one row. Build and Tests run in parallel in the monitor mockup and in the PRD seed (`implement ∥ tests`). No source says how task detail shows a fan-out or join. See [[Task Detail Marks]].

### 5. Missing pills and states

The pill has *running*, *waiting on you*, *done* and a code-only *in progress*. There is no pill or design for a **failed**, **paused** or **queued** run, an **escalation gate** (spent or stuck loop) or a failed run's gate (both with Retry / Fail), a **no-outcome gate**, or the board statuses around a run (`backlog`, `ready-for-human`, `wontfix` and the rest). No loading, error, not-found or cleaned-up state either. See [[Task Detail Screen]].

### 6. Story rows: per step or per run?

The guide says the Story tab shows *"every run"*. The mockup shows one row per step, with earlier attempts reduced to a red band. Does each run get its own row, log and link to `/runs/[id]`? No source gives task detail a link to the live viewer. 
## Lifecycle and actions

### 9. Send to backlog from a running task

The guide allows it *"from anywhere"*. The board refuses to move a card while its run works (*"A run owns this card"*, `canMove` in `packages/core/src/board.ts`). Open: what happens to a live run (cancel? finish?). Same as [[Workspaces Open Questions]] #9 and #10.

## Money

### 18. What is the recipe average?

*"$2.14 across 182 tasks on v4"*: bill or kept? PRD §13 (*"cost per completed task"*) and feature map §18 (*"Cost per finished task"*) count finished tasks only, but do failed or cancelled tasks count? The guide's *"Roughly on par with the recipe's average, plus a toll the sandbox charged once"* reads as kept. And the count: the flow-designer library shows the same flow at `~$2.14/task` over `182 runs`, where the Cost tab says *"182 tasks"*. Same as [[Cost And Control Open Questions]] #10 and #22. See [[Task Cost And Wasted Spend]].

### 19. What counts as agent time?

The mockup sums one duration per step (the kept run). Do wasted runs count? Do infra retries? The guide defines it as *"The sum of run durations"*.

## Data and storage

### 22. Fields the screen shows that the schema lacks (proposal)

`owner` (blocked by *"no user table"*, PRD §2) and `started_at`. **Proposal:** derive `started` from the task's first run, and leave owner as the single local operator until identities exist.

### 24. No task read model or task endpoint (proposal)

One task can be read alone (`GET /api/projects/[id]/tasks/[source]/[key]`), and a run's artifacts, its built diff, pause and the workspace's cleanup have their own endpoints. Nothing reads a task together with its runs, steps and spend; there is no task stream (the drawio's *SSE endpoints* node mentions *"task state"*, with no shape) and no endpoint to fail or cancel a task. **Proposal** in [[Task Detail API And Routes]].

## Smaller

### 26. Memory per task or per run?

Recall is per run, but the aside shows one list per task. There is no `agent` scope line. One line (*"Attempt 1 died…"*) was written mid-task, so it was not *carried in*, and memory commits only after a run succeeds (PRD §7, §11.2), so a failed attempt should leave no memory at all. The tag `you` is not a scope name; the PRD calls that scope `user`. Hidden when memory is off? Same as [[Memory Open Questions]] #9 and #13. See [[Memory Carried Into A Task]].

### 27. Capability pins are invisible

The aside shows the pinned flow version and a newer-version notice, but not `capability_pins`, so a task running an older `code-review` commit is not visible. See [[Pinned Flow On A Task]].

### 30. Stop a run from the story row

The guide's pill table says you can *"stop the run from the story row if it is clearly lost"*. The mockup has no such control. Stop is built on the run page (`/api/runs/[run]/stop`). See [[Task Actions]].

### 32. The mockup's reason box can't be edited

A 1 s timer redraws the gate banner while a gate is open, and the reason box with it. Typed text and focus are lost within a second, so a send back nearly always sends the prefilled reason, and `Esc` only works after a redraw takes focus away. A mockup bug, but it hides whether the design wants the reason prefilled at all. See [[Task Detail Controls]].

## Related

- [[Task Detail Index]]
- [[Task Detail Roadmap]]
- [[Flow Design Open Questions]]
