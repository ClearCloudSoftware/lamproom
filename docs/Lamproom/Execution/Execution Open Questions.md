---
tags: [lamproom, execution, open-questions]
module: Execution
---

# Execution Open Questions

Every place the sources disagree or leave a gap about what execution has not built yet. Numbered for reference; the numbers are kept from the full list.

Callouts say what the code settles today.

## Starting

### 2. What Start does, and what it pins
The sources split on when the flow is pinned and the worktree made: at **promotion** (PRD §5 *"pinned on promotion"*, PRD §11–§12, backlog 2.1) or at **start** (PRD §4 *"version-pinned at task start"*, drawio *"Start task / pin flow version"* and *"Tasks pin flow_id at start"*, feature map §3). `capability_pins` is *"set when the task starts"* (PRD §5). Once D1 separates promote from Start, these readings differ. Feature map §14 (*"created when the task starts"*) and the architecture README (*"a task pins its version at start"*) also say start; PRD §14 M2 (*"Promote Backlog → Todo creates a worktree"*) and §16 say promote. → [[Starting A Task]]

> [!check] Partly answered by the code
> There is no promote: a card's **Start** makes the task's workspace and starts a run (`app/api/runs/linked.ts`). Each run pins its flow version and the commit of each library plugin it uses in its own `flow.json`; nothing is pinned on the task.

## Queue and runner

### 38. `args.json` or `spec.json`
PRD §7: `data/runs/<id>/args.json`. `03` §6 and the drawio: `spec.json` (+ raw stream), for replay. → [[Execution Storage]]

> [!check] Answered for now by lr-run-flow, 2026-10-23
> Neither file: each run's spec is the `start` line of its log, `runs/<stamp>-<flow>/<NNN>-<step>.jsonl` (a shell run logs its command), and the run's events and result follow in the same log. Whether replay needs a file of its own is open.

## Contracts

### 44. Preamble and placeholders
`agent-provider.ts`: preamble is *"task title + body"*. PRD §7 adds acceptance criteria and non-goals. Backlog 3.2's placeholder list omits `{{acceptance_criteria}}` and `{{non_goals}}`. → [[Prompt Assembly]]

### 45. Draft mode: `haiku` or a logical id
PRD §13 and the drawio: `haiku` / `low`. `06` §15: `'fast-cheap'` / `'low'`. PRD §5 treats Claude aliases as the logical ids, so `haiku` is logical under the PRD's reading. Budgets: answered, no; `06` §15's transform changes only model and effort. → [[Draft Mode And Spec Transforms]]

### 46. `wasted` in an append-only journal
`02` §1 wants `runs` append-only; `wasted` is set later on superseded runs. Same as [[Settings And Plumbing Open Questions]] #28. → [[Execution Data Model]]

> [!check] Answered by lr-run-flow for the run folder, 2026-10-23
> The run records in `state.json` are rewritten on every transition, `wasted` included, and `flow.jsonl` is the append-only journal. The database's `runs` table is not built.

## API

### 47. Missing endpoints
Promote and cancel (PRD §12) are not built, and demote, a task's pause and Fail task have no PRD endpoint. Sibling sets propose different shapes for Fail task: `POST /api/tasks/:id/fail` ([[Task Detail API And Routes]]) or `POST /api/step-instances/:id/fail-task`. The demote proposal (`POST /api/tasks/:id/demote`) already agrees across Task Detail, Monitor and Workspaces. Pick one shape for Fail task. → [[Execution API And Routes]]

> [!check] Answered by the code for runs
> The built routes are keyed by run folder, not by task or step instance (`app/api/runs/`). Start is `POST /api/runs` with a `link` to the card; `stop` stops the whole flow, or one run with `{ run }`; `pause` and `resume` are per run; Fail the flow and Allow host are answer values sent with `answer`.

## Concurrency

### 50. Cancel mid-fan-out
Backlog 5.3 asks for the test; no rule beyond Cancel's general effect. → [[Stopping And Cancelling]]

> [!check] Partly answered by lr-run-flow, 2026-10-23
> There is no cancel. Fail the flow, at any gate, stops every live run on every branch, without wasting them, and fails every live step.

## Related

- [[Execution Index]]
- [[Monitor Open Questions]]
- [[Task Detail Open Questions]]
- [[Human In The Loop Open Questions]]
- [[Flow Design Open Questions]]
- [[Agent Providers Open Questions]]
- [[Sandboxing Open Questions]]
- [[Workspaces Open Questions]]
- [[Memory Open Questions]]
- [[Settings And Plumbing Open Questions]]
- [[Intake And Import Open Questions]]
- [[Projects Open Questions]]
