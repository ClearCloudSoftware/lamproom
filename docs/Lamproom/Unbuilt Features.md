---
tags: [lamproom, todo, roadmap]
date: 2026-12-15
---

# Unbuilt Features

Features the vault designs that the code does not have yet. It comes from comparing every area's Roadmap, Overview and screen notes with `dev` at `ef6fae6` (2026-12-09). It was checked again on 2026-12-15, when the notes about built features were deleted; the area notes now hold only the designs for what is listed here.

- **Not here:** anything in [[Deferred Work]] (leftovers and known problems in built parts), and each Roadmap's *Ideas* and *Out of scope* lists (about 100 items).
- **Tick** an item when it is built, and delete it once the tick is in `dev`. Add a newly found gap under its section.
- Partial means part of it is built; the line says what is missing.
- **Sources:** the notes cite the design files they came from: the PRD, the rebuild backlog, the architecture notes `01` to `06`, the reference code and the ideation diagram (*drawio*). Those files were removed on 2026-12-15 and are still in git: `git show 5035cb8:docs/old/PRD.MD` prints the PRD, the others are under `docs/old/` in the same commit, and the diagram is `docs/lamproom-ideation.drawio`.

## 1. Tasks linked to runs

A task can start a run: **Start** on the task sheet opens **New run** linked to the card, and `tasksTable` (`packages/cli/src/schema.ts`) keeps the task's `workspace`, `run` and `pr`. A task still has no flow or flow version of its own, so most of sections 2, 3 and the per-task figures in 5 wait on what is left here. A run started from **New run** by hand is not linked to a card ([[Deferred Work#SDLC flow]] item 9).

- [ ] **Start** on the card itself (only the task sheet has it). Built on `feature/ready-for-agent-ux`, not merged. ([[Starting A Task]], [[Execution Roadmap]])
- [ ] Create a task by hand. The task routes (`app/api/projects/[id]/tasks/`) have GET, DELETE and PATCH only. ([[Creating A Task]], [[Task Types And Statuses]])
- [ ] Pin a flow version on a task. ([[Pinned Flow On A Task]], [[Version Pinning]])
- [ ] Card follows its run: furthest step, live cost, per-branch cost. Partial: the card shows its run's state and its pull request, and a card whose run ended moves to `ready-for-human`. ([[Execution Surfaces]], [[Cost Surfaces]])
- [ ] Cancel or fail a whole task (no cancel endpoint; only a gate's *Fail the flow* and Stop). ([[Execution Controls]])

## 2. Task detail page

There is no `/p/[slug]/tasks/[id]`. The task sheet (`app/projects/task-sheet.tsx`) shows the source text, a Move row, **Start**, the run line and the pull request link. ([[Task Detail Screen]], [[Task Detail Roadmap]])

- [ ] The page itself, with a step timeline per task.
- [ ] Approve and reject from the task (today per run, on `/runs` and `/inbox`).
- [ ] Plan vs built as verdicts per item (as planned, deviated, not built, unplanned) with hunks. `/runs` shows the plan beside the diff only. ([[Plan Versus Built]])
- [ ] Aside: pinned flow with a newer-version notice, memory carried in, questions asked. ([[Memory Carried Into A Task]], [[Questions Within A Task]])
- [ ] Task cost: kept, wasted, total, a Cost tab per step, the recipe average. ([[Task Cost And Wasted Spend]])
- [ ] Header figures (agent time, waiting on you, wasted) per task, not per run. Partial.
- [ ] Task actions: Cancel, Pause, Open workspace, and Send to backlog while a run works (the board refuses that move, `canMove`). Partial: per run, the run page has Pause, Resume and Stop, a failed run's gate has Retry and Fail, and `/workspaces` cleans up. ([[Task Actions]], [[Workspaces In The UI]], [[Workspaces Open Questions]] #9)

## 3. Monitor screen

No page renders it. Pieces live on `/runs`, `/costs` and `/inbox`. ([[Monitor Screen]], [[Monitor Overview]])

- [ ] Topbar burn, today and wasted. Partial: only on `/costs` and the run view. ([[Burn Today And Wasted]])
- [ ] Worker slots strip with the queue, the line each agent is on, Stop per slot. Partial: `run-queue.ts` plus a "waiting for a free run slot" banner. ([[Worker Slots]])
- [ ] Needs-you band with inline Approve, Send back, Answer, Retry. ([[Needs You Band]], [[Decisions Outside The Inbox]])
- [ ] Pulse view with the flow bar. ([[Pulse View]], [[Flow Bar And Step States]])
- [ ] Timeline view. ([[Timeline View]])
- [ ] Pipeline view. ([[Pipeline View]])
- [ ] Row detail with live log, artifacts, spend, *See it on the timeline*. ([[Task Row Detail]])
- [ ] Sandbox posture line in the monitor and task-detail status bars. ([[Sandboxing In The UI]])

## 4. Board

- [ ] Drag and drop (Backlog ↔ Todo at least), keyboard model, sort. `tasks-board.tsx` says "no drag-and-drop yet"; drag and drop is built on `feature/ready-for-agent-ux`, not merged. ([[Intake In The UI]], [[Task Types And Statuses]])
- [ ] Triage agent and the `ready-for-agent` check. ([[Task Types And Statuses]])
- [ ] `story-breakdown`, `story-land`, story branches, the wontfix question for a story's or epic's children. ([[Task Types And Statuses]])
- [ ] Task types settings page (type → flow). ([[Task Types And Statuses]])
- [ ] `## status` sections in `BACKLOG.md`. ([[Task Types And Statuses]])

## 5. Flow design

- [ ] Reuse picker: steps or whole flows from other projects. ([[Flow Design Roadmap]], [[Projects Roadmap]])
- [ ] *Start from flow type* in the designer (the wizard's type part is built). ([[Flow Design Roadmap]])
- [ ] Library rail: same-name grouping, variants, ★ default, fork lineage, domain chips. Partial: search and shape glyph only. ([[Flow Library]])
- [ ] Preview a library flow and **Use this flow**. ([[Adopting And Adapting A Flow]])
- [ ] Version chip: adopted and preview states, **Save as v(n+1)**. Partial. ([[Flows And Flow Versions]])
- [ ] A project adopting a flow version, and archiving old versions. ([[Flows And Flow Versions]], [[Version Pinning]])
- [ ] Status bar "N tasks still running on vN". ([[Flow Design Screen]])
- [ ] "Unattended and unsandboxed" flag on a step. ([[Step Guardrails]], [[Flow Validation]])
- [ ] "Hooks missing" notice. ([[Flow Validation]])
- [ ] `board_order` as a layered topological order. ([[Canvas Layout And Board Order]])
- [ ] Draft-mode toggle in the designer, with the haiku/low switch (today a project setting only). Partial. ([[Draft Mode And Spec Transforms]])
- [ ] `RunSpec` transformer chain. ([[Draft Mode And Spec Transforms]], [[Settings Overrides And Spec Transforms]])
- [ ] Fill the prompt placeholders (`{{task_title}}`, `{{artifact:<type>}}`) and check them before a run. Today none is filled, and `--check` only warns (`packages/cli/src/flow-config.ts`). ([[Flow Design Open Questions]] #16)
- [ ] Typical `~$/task` per flow in the library (shows only the budget ceiling). Partial. ([[Cost Surfaces]])

## 6. Execution plumbing

- [ ] `run_events` table: a run's events live only in its JSONL logs. Alex dropped the `jobs` queue on 2026-12-09: the web app starts `lr-run-flow`, and `run_queue` holds the cap. ([[Execution Storage]], [[Execution Data Model]])
- [ ] `runs.provider` and `runs.agent_session_id` columns (run state lives in the run folder). Partial. ([[Agent Providers Roadmap]])
- [ ] A default time limit for agent steps. `timeout_minutes` stops a step on every tier, and shell steps default to 30 minutes, but an agent step without it has no limit outside draft runs. `wallClockMs` (`exec-host.ts`) is applied by nothing. Partial. ([[Resource Limits]])
- [ ] Lint rule keeping `core/` to its ports (restricted imports). ([[Code Layout And Dependency Rule]])
- [ ] An end-to-end test lane: Playwright against the real pages. No test drives a page in a browser. ([[Execution Testing]])

## 7. Costs

- [ ] `/costs` per step definition, per model × effort, per finished task by flow version. `costs.ts` groups by day only. ([[Costs Page]])
- [ ] `/costs` spend per skill. ([[Capabilities In Flows]])
- [ ] `/costs` custom from/to dates (fixed 7/30/90 days today). Partial. ([[Costs Page]])
- [ ] Spend today in the app chrome and the board header. ([[Cost Surfaces]])

## 8. Memory

- [ ] User, agent and task scopes (only project is built). ([[Memory Scopes]])
- [ ] `MemoryStore` port with `none`, local and Mem0 adapters. ([[MemoryStore Port]], [[Mem0 Adapter]])
- [ ] `run_memories` audit and the "why did it think that?" trace. ([[Memory In The UI]])
- [ ] Memory list: search and edit (Forget and Forget all exist). Partial. ([[Memory In The UI]])
- [ ] Memory settings: adapter, endpoint, scopes, recall limit (fixed at `RECALL_MAX_CHARS = 6000`). Partial. ([[Memory Settings]], [[Memory Settings Block]])
- [ ] Project Memory page in the rail (`sidebar.tsx` shows it as soon). ([[Project Settings]])
- [ ] An inbox answer recalled into the next task beyond choice answers. Partial. ([[Answers And Memory]])
- [ ] Injection scan before memory is trusted (Roadmap says Later). ([[Memory Trust Boundary]])

## 9. Inbox and escalation

- [ ] Notifier port, `PostedRef`, `ConsoleNotifier`; Slack is called straight from `escalation.ts`. ([[Notifier Port]])
- [ ] Undo on an answer, from chat or the inbox. ([[Escalation And Notifications Roadmap]], [[Answering Rules]])
- [ ] Show which channel answered (`slack` tag, "from chat N of M", channel on *no longer waiting on you*). Partial: `Escalated.closed.by` is recorded. ([[Escalation In The UI]])
- [ ] Inbox status bar: escalation timing (the key legend is built). ([[Human In The Loop Screen]])
- [ ] All-clear: "next decision in ~N min", "usually asks N". Partial. ([[Human In The Loop Screen]])
- [ ] `declare_artifact` MCP tool in `packages/ask-user`. ([[Ask User MCP Server]])
- [ ] Channels besides Slack: Discord, Google Chat, Email, Webhook, Desktop (shown as soon). ([[Notification Channels]])

## 10. Providers and capabilities

- [ ] Codex adapter (only the `ProviderId` type exists), then Codex in the sandbox and `api.openai.com` on the proxy. ([[Codex Adapter]], [[Sandboxing Roadmap]])
- [ ] Check provider capabilities when a flow is designed or saved, grey out what the provider can't do, and fall back at run time. Partial: only `resume_fork` is read. ([[Capability Negotiation]])
- [ ] Check a pack's provider matches the step's. ([[Capabilities In Flows]])
- [ ] A conformance suite every provider adapter must pass. ([[Adding A Provider]])
- [ ] Replay any past run through the replay provider. Partial: each run's log keeps its `RunSpec` on the start line. ([[Agent Providers Roadmap]])
- [ ] OTel exporter (Langfuse), with a version field `v` on `NormalizedEvent` and OTel names for its events. ([[Agent Providers Roadmap]], [[Normalized Event Envelope]])
- [ ] `StepExecutor` interface (marked optional). ([[Agent Providers Roadmap]])
- [ ] Agents in the library: define one, duplicate one to edit it, and a step that names an agent and a skill. Only skills are built. ([[Agent Capabilities]], [[Capability Library Screen]])
- [ ] A seeded starter set in the library (it starts empty). ([[Seeded Capabilities]])
- [ ] Bundle packs. ([[Bundle Packs]])
- [ ] Provider packs, with a coverage count per provider. ([[Capability Versus Provider Pack]], [[Provider Coverage And Portability]])
- [ ] `/library`: a kind chip and filter, and search by author. ([[Capability Library Screen]])
- [ ] Library update preview shows the change note. Partial: it names the new commit. ([[Capability Library Screen]])
- [ ] "Installing does not open the wall" explainer on network tools. ([[Capability Tools And Egress]])

## 11. Sandboxing

- [ ] A sandbox and an egress allowlist per step (a step's `sandbox` key is refused as unknown). ([[Sandboxing Roadmap]])
- [ ] App-wide sandbox image, egress allowlist and limits. Partial: the tier is app-wide (Isolation, under Settings → Defaults); the rest is set per project and per repo only. ([[Sandbox Profile Setting]])
- [ ] A microVM tier. ([[Sandbox Profile Setting]])
- [ ] `max_turns` and `max_budget_usd` mapped to physical limits. ([[Resource Limits]])
- [ ] Deny writes to a task's non-goal paths. Non-goals reach a run only as prompt text, never as `denyPaths` (`packages/cli/src/flow-run.ts`). ([[In-Agent Hooks]])
- [ ] Deny `git checkout` of the base branch in a task's workspace. `packages/core/src/guard.ts` says the runner adds the rule; nothing does. ([[In-Agent Hooks]])
- [ ] Mem0 reachable from the host only (waits on the Mem0 adapter). ([[Sandboxing Roadmap]])

## 12. Projects, intake and settings

- [ ] Register a local folder in the wizard (shown as soon). Partial: `lr-project add` and `POST /api/projects` register one. ([[Projects Index]])
- [ ] GitLab, Bitbucket, Azure Repos sources. ([[Projects Index]])
- [ ] Writing and Research project types with flows. ([[Project Settings]])
- [ ] Flow and step levels in the settings order (merges app → type → project only). Partial. ([[Project Settings]])
- [ ] Projects and settings in SQLite, as CLAUDE.md asks; today they are `projects.json` and `settings.json`. ([[Domain Schema]], [[Projects Roadmap]])
- [ ] Project cards count tasks by status, not runs. Partial. ([[Projects List Page]])
- [ ] Edit a task's title, body and criteria in Lamproom. ([[Creating A Task]], [[Intake And Import Open Questions]] #18)
- [ ] Tasks removed or closed at the source: re-import leaves them where they were. ([[Intake And Import Open Questions]] #5)
- [ ] GitHub write-back: a card's status as a label, `done` and `wontfix` closing the issue. Jira write-back is built. ([[Task Types And Statuses]], [[Future Task Sources]])
- [ ] Linear and Webhook task sources (the wizard shows them as coming soon), and Beads. ([[Future Task Sources]], [[Task Types And Statuses]])
- [ ] Jira Server / Data Center and a multi-site picker. ([[Future Task Sources]])
- [ ] Theme setting: light, dark, system. ([[Appearance And Theme]])
