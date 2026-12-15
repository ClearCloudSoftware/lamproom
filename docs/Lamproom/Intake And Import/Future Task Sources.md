---
tags: [lamproom, intake-and-import, roadmap, adapters]
module: Intake And Import
---

# Future Task Sources

Jira Cloud (`packages/adapters/src/ticket/jira/`) and GitHub Issues (`packages/adapters/src/ticket/github/`) are built beside the markdown backlog, and a Jira card's status changes are written back to its issue. What follows is not built.

> **Room for other sources** — *"Built so future sources (issue trackers, webhooks) can plug into the same path."* — feature map §17

## Named adapters

| Source | Where named |
|---|---|
| Linear | architecture README, `05` §14, `task-source.ts`, `01-ports.md` id `'linear'`, feature map §17, drawio |
| webhook | architecture README, `05` §14, `task-source.ts`, `01-ports.md` id `'webhook'`, feature map §17 |

## Left on the built sources

- **Jira Server / Data Center.** Only Jira Cloud is supported.
- **A multi-site picker.** An Atlassian sign-in takes the first site the token can reach (`app/api/jira/auth/callback/route.ts`).
- **Write-back to GitHub.** A GitHub card's status stays on the board. The design: a label per status, `done` closes the issue, and `wontfix` closes it as *not planned* ([[Task Types And Statuses]]).

## Related ideas

| Idea | Source |
|---|---|
| **Kick off work from outside**: *"start a task straight from a GitHub issue, a Slack message, or on a schedule."* | feature map parking lot |
| **Schedule trigger (later)**: *"cron-style rows in jobs → maintenance flows: knowledge-asset refresh, nightly gates"* | drawio *Harness architecture* (dashed) |
| An empty **Integrations** group | drawio *Lamproom ideation* |

A Slack message as a task source is listed in [[Escalation And Notifications Roadmap]] as belonging here, not to escalation.

## What the port does not settle

See [[Intake And Import Open Questions]] #25.

- **Push.** `ingest()` is on the port (`packages/core/src/ports/task-source.ts`) for webhooks, but no adapter implements it, and nothing says how a webhook reaches the app.
- **Two-way sync.** Built for Jira only; GitHub's is above.

## Related

- [[Intake And Import Index]]
- [[Intake And Import Roadmap]]
- [[Intake And Import Open Questions]]
