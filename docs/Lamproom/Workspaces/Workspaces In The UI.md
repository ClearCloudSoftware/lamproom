---
tags: [lamproom, workspaces, ui]
module: Workspaces
---

# Workspaces In The UI

Built: the `/workspaces` list, the Land page (land, pull request, update, clean up), and **Work in** and **Builds on** in New run; see [[Running Agent Work]]. The places below are drawn in the mockups and not built.

## Task detail

The richest source. See [[Task Detail Screen]] and [[Task Detail Controls]].

| Place | What it shows | Source |
|---|---|---|
| Aside, *repo & branch* | `lamproom/api` / `lamproom/auth-refactor` | `task-detail.html` `asideHTML` |
| Aside, *workspace* | `~/.lamproom/ws/auth-refactor`, *"its own copy of the repo — kept until you clean it up"* | same |
| Status bar | *"sandbox container, egress default-deny"* | `task-detail.html`; see [[Sandboxing In The UI]] |
| Top actions, until the task is done | **Pause** · **Send to backlog** · **Cancel task** | `drawHeader` |
| Top actions, when done | **Open workspace** · **Clean up workspace** | `drawHeader` |
| Files tab, *working tree* | changed files with `+`/`−` counts *"on"* the task branch; closing note: *"The workspace stays until you clean it up, and only once the task is finished or cancelled."* | `task-detail.html` |
| Plan vs built | *"what the plan asked for"* against *"what landed in the workspace"* | `task-detail.html`; see [[Plan Versus Built]] |
| Lifecycle diagram | backlog *"no workspace yet"*, done *"workspace kept"*; *"you promote it"* leads from backlog to running | `task-detail-guide.html` |
| Walkthrough, done | *"The task is finished and its branch is still there until you clean it up."* | `task-detail-guide.html` |

## Monitor

Text only, in the guide's walkthrough and status table:

- Beat 1, in the backlog: *"No workspace, no agent, no spend."*
- Beat 2, promoted: *"It has a private copy of the repo waiting for it, but no worker yet"*.
- Beat 4: *"`brief.md` is written to the task workspace."*
- Beat 8: *"Two agents on one task, in the same workspace, on independent work."*
- Done status: *"Its artifacts are in the task workspace, tracked in git."*

## Capability library

*"The ones that can reach outside the workspace are marked, because they interact with the sandbox"* (`capability-library-guide.html`). The amber tool note: *"Amber tools can reach outside the workspace."* See [[Capability Tools And Egress]].

## Board

PRD §13: drag *"is enabled only between Backlog and Todo"*, which is promote and demote, the two moves that create or keep a workspace. Backlog 9.4 wants *"keyboard equivalent for promote/demote"*.

## Related

- [[Workspaces Index]]
- [[Task Actions]]
