---
tags: [lamproom, human-in-the-loop, roadmap]
module: Human In The Loop
---

# Human In The Loop Roadmap

The question loop (`packages/ask-user`, the broker in `packages/cli/src/ask/`), approval and escalation gates, park and resume in `lr-run-flow`, `/inbox` and Slack escalation are built. What is left:

## v1 scope (PRD)

| Milestone | HITL content |
|---|---|
| **M9 — Memory** | *"a preference answered once in the inbox is recalled into the next task and not asked again"*. Partial: project memory recalls the options you picked, not typed answers, and there is no `user` scope ([[Answers And Memory]]). |

## Designed beyond the PRD

| Feature | Where |
|---|---|
| Number default and unit; text placeholder | inbox mockup, guide ([[Human In The Loop Open Questions]] #12) |
| Escalation countdown chip (last 3 min) | inbox mockup ([[Escalation In The UI]]) |
| Context panel: burn rate, next decision, answered today, recently answered with channel | inbox mockup; old handoff right rail ([[Human In The Loop Screen]]) |
| *Needs you* band and task-detail gate banner | monitor, task-detail mockups ([[Decisions Outside The Inbox]]) |
| `undo` on an answer | old handoff 1e; backlog Story 4.4 ([[Answering Rules]]) |

## Ideas

| Idea | Source |
|---|---|
| A "my inbox" filter | feature map §12 |
| A shared pool to claim from | feature map §12 |
| Nudge the right person (DM the assignee) | feature map §13 |
| An escalation ladder (backup or lead, SLA-style) | feature map §13 |
| More channels: Discord, email, webhook, desktop | feature map §13; architecture README ports table; `01-ports.md` (no desktop); drawio |
| Assign a step to a person or role | feature map §2 |
| Route the next human step to a teammate | feature map §4 |
| Two sign-offs on one gate | feature map §4 |
| Separation of duties | feature map §3 |
| Pull a teammate in with an @mention (*"no formal gate needed"*) | feature map §3 |
| A *who* stamped on every approve, reject and answer | feature map *Across everything* |
| Shared team memory of answers | feature map §21 |
| A trends dashboard including *"how fast questions get answered"* | feature map *Parking lot* |
| A human task as one of several step executors (a StepExecutor interface; `manual` is already a built step kind) | `02` §3; architecture README open decision 1; feature map *Parking lot* (*"A step could also call a service or be a simple human checklist."*) |

## Out of scope for v1

- *"authentication, user accounts, roles"* (PRD §17), so there is no real *who* for a filter or a stamp.
- *"No auth, no multi-tenancy, no user table. Do not add them 'for later'"* (PRD §2).
- Channels beyond Slack: the PRD builds only a Slack adapter (§3) and calls Slack optional (§10). The Notifier port allows others later.
- The artifact-file fallback in practice: v1 is Claude-only (Capability Library **D1**), so every run has MCP. The build went further: OpenCode, built on 2026-10-18 as a second provider, takes an injected MCP server too; whether it is in v1 is [[Agent Providers Open Questions]] #38.
- *"A shared team tier"* (feature map *Parking lot*).

## Related

- [[Human In The Loop Open Questions]]
- [[Flow Design Roadmap]]
- [[Escalation And Notifications Roadmap]]
