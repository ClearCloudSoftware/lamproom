---
tags: [lamproom, intake-and-import, roadmap, adapters]
module: Intake And Import
---

# Future Task Sources

> [!success] 2026-11-18 — Jira (Cloud via Rovo MCP) landed
> The Jira adapter ships through Atlassian's hosted Rovo MCP server
> (`https://mcp.atlassian.com/v2/mcp`). Lives at
> `packages/adapters/src/ticket/jira/` with OAuth 2.1 +
> PKCE, API-token fallback, token refresh, Retry-After compliance and
> token redaction. The settings page and preview panel are at
> `/settings/connections/tasks/jira`. Still pending: Jira Server/DC,
> multi-site picker, OS keychain. See the
> [plan](../../superpowers/plans/2026-11-17-task-source-jira-mcp.md).

> [!success] 2026-12-14 — Jira write-back
> A Jira card's status changes go back to its issue: a move on the board,
> Start run (`in progress`), a run that ended (`ready-for-human`), and a land
> or a new pull request (`done`, before the comment). The issue moves to the
> Jira status with the card's status name, case ignored: Jira owns its
> workflow, so a Jira admin adds the board's statuses there by hand
> ([[Task Types And Statuses]]). A status Jira lacks, no connection or a
> refusal is a note, never a failure; a board move shows it under *Move to*.
> Code: `moveJiraIssueToStatus` in `packages/adapters/src/ticket/jira/rest-transport.ts`,
> `updateJira` in `packages/cli/src/jira-comment.ts`, `app/api/jira/follow.ts`.

> [!success] 2026-11-17 — GitHub Issues landed
> The GitHub Issues adapter shipped as part of the TaskSource port plan.
> It lives at `packages/adapters/src/ticket/github/` with
> PAT auth, pagination, rate-limit handling, retry with `Retry-After`
> support and token redaction. Still pending for Linear, webhooks and
> OAuth — see the "What this plan does not finish" section of the
> [plan](../../superpowers/plans/2026-11-14-task-source-port-markdown-and-github.md).

> [!success] 2026-12-14 — GitHub Issues in the app
> A project cloned from GitHub can take its repo's open issues as its task
> source, in the wizard's Tasks step or Settings → Task source, synced
> automatically (every 15 min, hour or day) or by hand, like Jira. It signs
> in as the installed GitHub CLI does: `gh auth token` is asked for each
> import and never stored. Code: `app/api/github/intake.ts`; the scheduler
> in `app/api/jira/sync.ts` runs both kinds. Status changes are not written
> back to GitHub yet (see Deferred Work, Task source).

Sources beyond a markdown file. None is in v1.

> **Room for other sources** — *"Built so future sources (issue trackers, webhooks) can plug into the same path."* — feature map §17

## Named adapters

| Source | Where named |
|---|---|
| GitHub Issues | architecture README (five-ports table), `05` §14, `task-source.ts` comment, `01-ports.md` id `'github'`, feature map §17 (*"tools like GitHub or Linear"*), drawio *Lamproom ideation* |
| Linear | architecture README, `05` §14, `task-source.ts`, `01-ports.md` id `'linear'`, feature map §17, drawio |
| Jira | architecture README, `05` §14, drawio *Lamproom ideation*. Not in the `01-ports.md` id union |
| webhook | architecture README, `05` §14, `task-source.ts`, `01-ports.md` id `'webhook'`, feature map §17 |

The architecture README's module layout reserves `adapters/source/markdown/  github/`. The drawio *Logical components* adapter box is labelled *"Markdown / Issues import"*. The PRD names none of them: its `adapters/` list has no `source/` folder (PRD §3).

## Related ideas

| Idea | Source |
|---|---|
| **Kick off work from outside**: *"start a task straight from a GitHub issue, a Slack message, or on a schedule."* | feature map parking lot |
| **Schedule trigger (later)**: *"cron-style rows in jobs → maintenance flows: knowledge-asset refresh, nightly gates"* | drawio *Harness architecture* (dashed) |
| An empty **Integrations** group | drawio *Lamproom ideation* |

A Slack message as a task source is listed in [[Escalation And Notifications Roadmap]] as belonging here, not to escalation.

## What the port does not settle

All **open**; no source answers them. See [[Intake And Import Open Questions]] #25.

- **Push versus pull.** `fetch(input)` pulls from content or a path. A webhook pushes. How a webhook reaches `fetch` is not described.
- **Keys from trackers.** The rule is *"never trust an upstream/agent-supplied key"* (`task-source.ts`). Whether an issue number counts as upstream is not said.
- **Two-way sync.** Nothing says whether closing a task closes the issue.
- **Credentials and egress.** GitHub appears on the *Harness architecture* page only for *"skill install (git clone) · project remote"*.

## Related

- [[Intake And Import Index]]
- [[TaskSource Port]]
- [[Intake And Import Roadmap]]
- [[Intake And Import Open Questions]]
