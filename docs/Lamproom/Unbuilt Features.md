---
tags: [lamproom, todo, roadmap]
date: 2026-12-09
---

# Unbuilt Features

Features the vault designs that the code does not have yet. It comes from comparing every area's Roadmap, Overview and screen notes with `dev` at `ef6fae6` (2026-12-09).

- **Not here:** anything in [[Deferred Work]] (leftovers and known problems in built parts), and each Roadmap's *Ideas* and *Out of scope* lists (about 100 items).
- **Tick** an item when it is built, and delete it once the tick is in `dev`. Add a newly found gap under its section.
- Partial means part of it is built; the line says what is missing.

## 1. Tasks linked to runs

This is the root gap. `tasksTable` (`packages/cli/src/schema.ts`) has no flow, version, run, branch or worktree column, and **New run** takes free text, not a task. Most of sections 2, 3 and the per-task figures in 5 wait on it. [[Deferred Work]] *SDLC flow* #2 names only the symptom.

- [ ] Start a task from the card or task sheet. `task-sheet.tsx` has only **Move to**. ([[Starting A Task]], [[Execution Roadmap]])
- [ ] Create a task by hand: `POST /api/tasks`. The tasks routes have GET, DELETE and PATCH only. ([[Creating A Task]], [[Task Types And Statuses]])
- [ ] Promote makes the worktree and branch and pins the flow version. ([[Promoting A Task]], [[Workspaces Roadmap]])
- [ ] Demote keeps the worktree; re-promote reuses it. ([[Demote And Re-Promote]])
- [ ] Pin a flow version on a task. ([[Pinned Flow On A Task]], [[Version Pinning]])
- [ ] Card follows its run: state dot, furthest step, live cost, per-branch cost. ([[Execution Surfaces]], [[Cost Surfaces]])
- [ ] Cancel or fail a whole task (no cancel endpoint; only a gate's *Fail the flow* and Stop). ([[Execution Controls]])

## 2. Task detail page

There is no `/p/[slug]/tasks/[id]`; `task-sheet.tsx` shows the source text and a Move row. ([[Task Detail Screen]], [[Task Detail Roadmap]])

- [ ] The page itself, with a step timeline per task.
- [ ] Approve and reject from the task (today only per run on `/runs`).
- [ ] Plan vs built as verdicts per item (as planned, deviated, not built, unplanned) with hunks. `/runs` shows the plan beside the diff only. ([[Plan Versus Built]])
- [ ] Aside: pinned flow with a newer-version notice, memory carried in, questions asked. ([[Memory Carried Into A Task]], [[Questions Within A Task]])
- [ ] Task cost: kept, wasted, total, a Cost tab per step, the recipe average. ([[Task Cost And Wasted Spend]])
- [ ] Header figures (agent time, waiting on you, wasted) per task, not per run. Partial.
- [ ] Task actions: Retry, Cancel, Cleanup, Pause, Send to backlog, Open workspace. ([[Task Actions]], [[Workspaces In The UI]])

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

- [ ] Columns from the flow's steps, not fixed `STATUSES` (`app/projects/tasks-board.tsx`). ([[Monitor Roadmap]])
- [ ] Keyboard model and sort. Drag and drop between columns is built (2026-12-15, [[Ready For Agent Plan]] stage 1). ([[Intake In The UI]], [[Task Types And Statuses]])
- [ ] Triage agent for `needs-triage`. The `ready-for-agent` check is the flow's own triage step: a run it turns away sends its card to `needs-context` ([[Ready For Agent Plan]] stage 3). ([[Task Types And Statuses]])
- [x] Cards in `ready-for-agent` start by themselves: the dispatcher, a cap per project, held cards (2026-12-16, [[Ready For Agent Plan]] stage 3).
- [ ] `story-breakdown`, `story-land`, story branches, the wontfix question for a story's or epic's children. ([[Task Types And Statuses]])
- [x] Type → flow for tasks and bugs: Flow for tasks and Flow for bugs on the project's General settings, `lr-project set --type-flow` (2026-12-15, [[Ready For Agent Plan]] stage 2). A story's flow is still to come.
- [ ] `## status` sections in `BACKLOG.md`. ([[Task Types And Statuses]])

## 5. Flow design

- [ ] Reuse picker: steps or whole flows from other projects. ([[Flow Design Roadmap]], [[Projects Roadmap]])
- [ ] *Start from flow type* in the designer (the wizard's type part is built). ([[Flow Design Roadmap]])
- [ ] Library rail: same-name grouping, variants, ★ default, fork lineage, domain chips. Partial: search and shape glyph only. ([[Flow Library]])
- [ ] Preview a library flow and **Use this flow**. ([[Adopting And Adapting A Flow]])
- [ ] Version chip: adopted and preview states, **Save as v(n+1)**. Partial. ([[Flows And Flow Versions]])
- [ ] Status bar "N tasks still running on vN". ([[Flow Design Screen]])
- [ ] "Unattended and unsandboxed" flag on a step. ([[Step Guardrails]], [[Flow Validation]])
- [ ] "Hooks missing" notice. ([[Flow Validation]])
- [ ] `board_order` as a layered topological order. ([[Canvas Layout And Board Order]])
- [ ] Draft-mode toggle in the designer, with the haiku/low switch (today a project setting only). Partial. ([[Draft Mode And Spec Transforms]])
- [ ] `RunSpec` transformer chain. ([[Draft Mode And Spec Transforms]], [[Settings Overrides And Spec Transforms]])
- [ ] Typical `~$/task` per flow in the library (shows only the budget ceiling). Partial. ([[Cost Surfaces]])

## 6. Execution plumbing

- [ ] `jobs` queue and `run_events` table. Partial: `run_queue` plus JSONL logs stand in. ([[Job Queue]], [[Execution Storage]])
- [ ] `runs.provider` and `runs.agent_session_id` columns (run state lives in the run folder). Partial. ([[Agent Providers Roadmap]])
- [ ] Wall-clock kill in Docker: `wallClockMs` is typed (`exec-host.ts`) but `docker.ts` enforces only pids, memory, CPUs. Partial. ([[Resource Limits]])
- [ ] "Connection lost" banner on pages fed by SSE. ([[Settings And Plumbing Roadmap]], [[Live Updates]])
- [ ] Lint rule keeping `core/` to its ports (restricted imports). ([[Code Layout And Dependency Rule]])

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
- [ ] Undo on an answer, from chat or the inbox. ([[Escalation And Notifications Roadmap]])
- [ ] Show which channel answered (`slack` tag, "from chat N of M", channel on *no longer waiting on you*). Partial: `Escalated.closed.by` is recorded. ([[Escalation In The UI]])
- [ ] Inbox status bar: escalation timing and key legend. ([[Human In The Loop Screen]])
- [ ] All-clear: "next decision in ~N min", "usually asks N". Partial. ([[Human In The Loop Screen]])
- [ ] `declare_artifact` MCP tool in `packages/ask-user`. ([[Ask User MCP Server]])
- [ ] Channels besides Slack: Discord, Google Chat, Email, Webhook, Desktop (shown as soon). ([[Notification Channels]])
- [ ] One run against a real Slack workspace (owed check). ([[Slack Escalation Handoff]])

## 10. Providers and capabilities

- [ ] Codex adapter (only the `ProviderId` type exists), then Codex in the sandbox and `api.openai.com` on the proxy. ([[Codex Adapter]], [[Sandboxing Roadmap]])
- [ ] Check provider capabilities when a flow is designed or saved; grey out what the provider can't do. Partial: only `resume_fork` is read. ([[Capability Negotiation]])
- [ ] Check a pack's provider matches the step's. ([[Capabilities In Flows]])
- [ ] Shared logical model ids (`reasoning-high`, `fast-cheap`) with a table per provider. Partial. ([[Logical Model Ids]])
- [ ] Save `spec.json` per run; replay any past run through ReplayProvider. ([[Replay Provider]])
- [ ] OTel exporter (Langfuse). ([[Agent Providers Roadmap]])
- [ ] `StepExecutor` interface (marked optional). ([[Agent Providers Roadmap]])
- [ ] Library update preview shows the commit or change note. ([[Updating And Removing Capabilities]])
- [ ] "Installing does not open the wall" explainer on network tools. ([[Capability Tools And Egress]])

## 11. Sandboxing

- [ ] Sandbox setting per step. ([[Sandboxing Roadmap]])
- [ ] App-wide sandbox defaults: tier, image, egress allowlist, limits. Partial: per project and per repo only. ([[Sandbox Profile Setting]])
- [ ] Mem0 reachable from the host only (waits on the Mem0 adapter). ([[Sandboxing Roadmap]])

## 12. Projects, intake and settings

- [ ] Register a local folder (wizard shows it as soon). ([[Creating A Project]])
- [ ] GitLab, Bitbucket, Azure Repos sources. ([[Projects Index]])
- [ ] Writing and Research project types with flows. ([[Project Settings]])
- [ ] Flow and step levels in the settings order (merges app → type → project only). Partial. ([[Project Settings]])
- [ ] Per-project library at `/p/[slug]/library`. Partial: global `/library` only. ([[Projects Roadmap]])
- [ ] Project cards count tasks by status, not runs. Partial. ([[Projects List Page]])
- [ ] GitHub write-back: a card's status as a label, `done` and `wontfix` closing the issue. Jira write-back is built. ([[Task Types And Statuses]], [[Future Task Sources]])
- [ ] Jira Server / Data Center and a multi-site picker. ([[Future Task Sources]])
- [ ] Theme setting: light, dark, system. ([[Appearance And Theme]])
