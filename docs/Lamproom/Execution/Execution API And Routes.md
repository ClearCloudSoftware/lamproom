---
tags: [lamproom, execution, api, routes]
module: Execution
---

# Execution API And Routes

The run routes exist under `app/api/runs/`, keyed by run folder: start a run (with `link`, for a board card), answer a gate or question, stop the flow or one run, pause, resume, dismiss, and the SSE `events` stream. Gate decisions, Allow host & retry included, are answer values sent through `answer`. What is missing is the task-level routes: there is no route keyed by task or step instance.

## Missing routes

| Method | Path | For | Source |
|---|---|---|---|
| `POST` | `/api/tasks/:id/promote` | *"backlog -> todo, pin flow, create worktree"* | PRD §12 |
| `POST` | `/api/tasks/:id/cancel` | stop runs, cancel questions, skip instances (backlog 2.1) | PRD §12 |
| `POST` | `/api/tasks/:id/demote` | Send to backlog | proposed ([[Task Detail API And Routes]]) |
| `POST` | `/api/tasks/:id/pause` | Pause a task (named in feature map §3, defined in the task-detail guide) | proposed |
| `POST` | `/api/tasks/:id/fail` | **Fail task** outside a gate | proposed ([[Task Detail API And Routes]]) |
| `GET` | `/api/runs/:id/stream` | SSE: *"replays existing `run_events` for the run, then streams new ones. Reconnect with `Last-Event-ID`."* | PRD §12 |

The built `events` stream replays nothing: it watches the run folder and tells the page to fetch again, with a comment every 15 s to keep the connection open.

Sibling sets propose a different shape for Fail task: `POST /api/tasks/:id/fail` ([[Task Detail API And Routes]]) or `POST /api/step-instances/:id/fail-task`, or `reject` with `{ failTask: true }`. Pick one ([[Execution Open Questions]] #47). Clean-up of the workspace, `POST /api/tasks/:id/cleanup`, is proposed by Task Detail and Workspaces; it does not touch execution.

## Related

- [[Execution Index]]
- [[Execution Controls]]
- [[Task Detail API And Routes]]
- [[Monitor API And Routes]]
