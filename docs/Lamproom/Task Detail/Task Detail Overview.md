---
tags: [lamproom, task-detail, overview]
module: Task Detail
---

# Task Detail Overview

What exists to build on: the board's task sheet (the task's text, status, its run's line, its PR, Start and Move to), the run page, the Artifacts page and `/workspaces`. The task page is not built.

## Purpose

The feature map (§3 *Tasks*) promises *"A detail view per task — Open a task to see its whole story: each step, how long it took, what it cost, whether it needed approval, links to everything it produced, and a side-by-side 'what we planned vs what got built.'"*

The task-detail field guide narrows that to one decision: *"This screen exists for one moment: an agent has finished work and wants your go-ahead."* Its title is *"One task, and the evidence for deciding about it."*

The tracker scopes the component as *"One task's whole story: timeline, plan vs built, artifacts, cost, the gate decision and task actions"*. It covers:

- whether what it built matches the plan: **plan versus built** ([[Plan Versus Built]])
- what it cost: **bill, kept and wasted** ([[Task Cost And Wasted Spend]])
- the decisions a person makes on it: gates and task actions ([[Deciding At A Gate]], [[Task Actions]])

## Place in the system

```mermaid
flowchart LR
  BOARD[Board card] -->|click / Enter| TD[Task detail]
  INBOX[Inbox gate card] -->|Open the task| TD
  TD -->|approve / send back| ENG[Execution engine]
  TD -. proposed link .-> VIEW[Live run viewer /runs/id]
  ENG -->|events, cost| TD
  WS[(Task workspace<br/>worktree + artifacts)] --> TD
  DB[(SQLite<br/>tasks, step_instances, runs, artifacts)] --> TD
```

Diagram assembled from PRD §13 (*"Clicking a card opens a detail sheet"*), the inbox mockup's **Open the task** button, and the drawio pages. It is not a single drawio figure. The dashed link to the run viewer is a proposal: no source designs it (see [[Task Detail Open Questions]] #6).

On the *Harness architecture* page it is a front-end route: **`Task detail /t/[id]`** — *"step timeline, attempts, artifacts, plan vs built diff"*. The *Lamproom ideation* page has a **Task detail sheet** card in the Board group: *"Step timeline (state, attempts, cost, duration), artifact links, Approve / Reject, plan.md vs summary.md diff."*

## Design principles

| Principle | Source wording |
|---|---|
| **Evidence over the agent's word** | *"the agent's own account of what it did is not the evidence"* (task-detail mockup, Plan vs built note) |
| **Fear the quiet failure** | *"Deviated is the verdict to fear, not missed."* (task-detail guide) |
| **Spend boldness in one place** | Done is grey *"deliberately — most of a healthy task is this, and colouring it would drown the part that wants you"* (task-detail guide); see `docs/mockups/README.md` |
| **Three alphabets, never mixed** | *"The spine is about steps, the story icons are about runs, and the verdict badges are about work items. Don't read one as the other."* (task-detail guide) |

## What it is not

- **Not the live run viewer.** The run page at `/runs?run=<name>` streams one run as it works. Task detail shows a summary log per run, live while a step runs (the mockup re-renders a running row's log and cost every 250 ms). No source designs a link from it to the viewer (see [[Task Detail Open Questions]] #6).
- **Not the engine.** Task detail asks for approve, send back, retry and cancel. What the engine does next belongs to Execution. - **Not the inbox.** The inbox is the queue of everything waiting on you. Task detail is one task, in depth. The same gate can be decided from either.
- **Not the cost dashboard.** `/costs` rolls spend up across projects. Task detail shows one task's bill against its recipe's average.

## Related

- [[Task Detail Index]]
- [[Task Detail Screen]]
- [[Task Detail Glossary]]
