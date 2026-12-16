---
tags: [lamproom, task-detail, api, routes]
module: Task Detail
---

# Task Detail API And Routes

What exists: one task (`GET`, `PATCH` and `DELETE /api/projects/[id]/tasks/[source]/[key]`), a run started for a card (`POST /api/runs` with a `link`), per run its artifacts, built diff, pause, resume, stop and answers (`/api/runs/[run]/…`), and workspace clean-up (`/api/workspaces/[id]`). Nothing serves the task page itself.

## Web route

| Source | Route |
|---|---|
| PRD §13, backlog Story 2.3, design brief | none: a **sheet** opened from a board card (*"Clicking a card opens a detail sheet"*) |
| Drawio *Harness architecture* | **`/t/[id]`**: *"step timeline, attempts, artifacts, plan vs built diff"* |
| Mockup | a standalone page with a `‹ Board` back link |

Entry points:

- the board card: click, or `Enter` on a focused card (PRD §13, backlog Story 2.2, design README)
- the inbox gate card's **Open the task** button (inbox mockup)
- the monitor: its `↵` expands a row in place and does not navigate. No source links the monitor to task detail.

## Gaps: proposed endpoints

> [!warning] Proposals
> `GET /api/tasks/:id` is in the backlog (Story 2.1) with no response shape, and `cancel` is in PRD §12. The rest are in no source. Together they are the smallest set that would back the screen's controls. Each is listed in [[Task Detail Open Questions]].

| Method | Path | For |
|---|---|---|
| `GET` | `/api/tasks/:id` | The whole screen: the task with its runs, their steps, artifacts, questions, pinned flow and totals |
| `GET` | `/api/tasks/:id/stream` | SSE for state, cost and gate changes on one task |
| `POST` | `/api/tasks/:id/demote` | Send to backlog, also while a run works |
| `POST` | `/api/tasks/:id/pause` | Pause the task (needs a status, see [[Task Actions]]) |
| `POST` | `/api/tasks/:id/cancel` | Cancel task |

The Workspaces set proposes the same demote path. The Memory set proposes `GET /api/tasks/:id/memories` for the aside's *carried in from memory* block ([[Memory API And Routes]]).

## Related

- [[Task Detail Index]]
- [[Task Actions]]
- [[Deciding At A Gate]]
