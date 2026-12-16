---
tags: [lamproom, intake-and-import, roadmap]
module: Intake And Import
---

# Intake And Import Roadmap

## v1 scope (PRD)

| In v1, not built | Source |
|---|---|
| `POST /api/tasks`: create a task by hand (M2: *"Create tasks manually."*) | PRD §12, §14 |
| Drag only between Backlog and Todo | PRD §13 |

## Owed from the first build

| Item | Tag | Source |
|---|---|---|
| Keyboard equivalent for promote and demote | **BUG** | backlog 9.4 |

## Ideas

- **More task sources**: Linear, webhook (architecture README, `05` §14). See [[Future Task Sources]].
- **Incremental sync**: the Jira adapter takes `since`, but no import passes it yet.
- **Kick off work from outside**: *"start a task straight from a GitHub issue, a Slack message, or on a schedule"* (feature map parking lot).
- **Schedule trigger (later)** (drawio *Harness architecture*).
- **An owner per task** (feature map §3): *"a task can belong to a teammate"*. That imported tasks would then need an owner is this set's inference.
- **Scan a backlog for prompt injection** before its text enters prompts: the drawio's *Injection scan (later)* and the feature map's *Check for hidden manipulation* aim at artifacts, and nothing scans an imported backlog.
- Feature map §17's own *💡 Ideas* slot is empty: *"(add ideas)"*.

## Out of scope

- PRD §17: *"authentication, user accounts, roles, deployment config, multi-machine support, a plugin marketplace, or anything that talks to the Anthropic API directly. Every model call goes through the `claude` CLI."* Imports are one operator's.
- Promote and demote (Backlog → Todo making the worktree and pinning the flow): **Start** on a card makes the task workspace, and a card moved back to the backlog keeps it.
- A seed project with sample tasks: Lamproom stopped making its Scratch project on 2026-12-09.

## Related

- [[Intake And Import Index]]
- [[Intake And Import Open Questions]]
- [[Future Task Sources]]
- [[Execution Roadmap]]
