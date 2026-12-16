---
tags: [lamproom, execution, roadmap]
module: Execution
---

# Execution Roadmap

What is still to build in execution, ideas, and what is out of scope. The engine (`core/src/flow/`) and its host `lr-run-flow` are built, with the runs page, the machine-wide run queue, park and resume, automatic retries, Stop, Pause and manual steps.

## Not built

| Item | Where | Status |
|---|---|---|
| **Promote** pinning the flow version | PRD §12, §14 M2; backlog 2.1 | no endpoint; **Start** makes the workspace today ([[Starting A Task]]) |
| `run_events` and the run tables | PRD §5, §14 M3 | each run's JSONL log stands in ([[Execution Data Model]], [[Execution Storage]]) |
| **Demote** keeping the worktree | backlog 2.1 (**NEW**) | no endpoint; moving a card back to `backlog` keeps its workspace |
| **Cancel** a task | PRD §12, backlog 2.1 | no endpoint ([[Stopping And Cancelling]]) |
| Worker slots strip with per-slot Stop | monitor mockup | the Monitor is not built; the cap is the **Runs at once** setting |
| `RunSpec` transformer chain | `06` §15, backlog 3.5 | architecture ([[Draft Mode And Spec Transforms]]) |
| Run spec replay | `03` §6, drawio *Run records* | the spec is each run log's `start` line; nothing replays a run |
| Logical model ids | `01-ports.md` | architecture |
| Outcome from the produced JSON (`{"outcome": …}`) | PRD §8, `03` §6 | not read: only `set_outcome` and the provider's result are, so a provider without `mcp_tools` would need it |

## Ideas

From feature map §4 *💡 Ideas*:

- **Route the next human step to a teammate**: *"when a step finishes, the engine drops the following approval/manual step into another person's queue (a finished build sends code-review to the reviewer), who can start their own work from there."*
- **Two sign-offs on one gate**: *"a step can require approval from two people (say security and a lead) — the same "join" that waits for parallel branches, applied to humans."*

From the architecture:

- **StepExecutor**: *"generalize `step_defs.kind` (`skill|agent|shell|manual`) into a **StepExecutor interface**"* (`02` §3; README open decision 1).
- **A fleet**: *"the worker can become a fleet later, for free"* (README); *"allows remote executors or a fleet without touching the core"* (`03` §7).
- **A materialised board**: *"expose it as a **materialized view refreshed on job completion** instead of client polling"* (`02` §4).
- **Scheduled flows** (drawio *Schedule trigger (later)*): *"cron-style rows in jobs → maintenance flows: knowledge-asset refresh, nightly gates"*. The knowledge build already runs this way, a one-step flow started by the app's own timer (`cli/src/knowledge-run.ts`); nothing schedules any other flow.
- **Deterministic gates** (drawio, *later*): *"semgrep · gitleaks · trivy · eslint / ruff as extra shell steps: $0 catches before any model reviews"*.
- **Injection scan** (drawio, *later*): *"LLM Guard over artifacts before the next step or memory trusts them"*. The feature map parking lot has the same idea: *"Check for hidden manipulation"*.

From the feature map parking lot:

- *"Run agents in the cloud, not just your laptop"*
- *"Auto-pick the AI per step"*
- *"Kick off work from outside — start a task straight from a GitHub issue, a Slack message, or on a schedule."*
- *"More steps that aren't AI — … A step could also call a service or be a simple human checklist."*
- *"Replay any past run — step through exactly what happened, to debug it after the fact."*

From the run-flow notes deleted on 2026-12-15:

- **Fan out over a list**: a branch per item, each in its own worktree, then a merge step and a check that every item is accounted for.
- **A run's route on the `--mermaid` diagram**: the steps a run actually took, drawn over the flow.

## Out of scope

PRD §17: *"Do not build: authentication, user accounts, roles, deployment config, multi-machine support, a plugin marketplace, or anything that talks to the Anthropic API directly. Every model call goes through the `claude` CLI."* For execution, that rules out remote workers and multi-machine runs in v1. *"**Sandboxing agent execution** … is in scope but optional — it isolates the agent on the same single machine; it is not multi-tenancy or remote execution."*

- **A separate worker process leasing a `jobs` table** (PRD §2, §7): Alex chose on 2026-12-09 that the web app starts `lr-run-flow` itself (Deferred Work question 12, *a*); the `run_queue` table holds the machine-wide cap.
- **Re-attaching to a live run after a restart** (`03` §7): what a dead host left running is stopped instead, and `--resume` reruns it (Alex's call, 2026-10-23).

## Related

- [[Execution Index]]
- [[Execution Open Questions]]
- [[Execution Testing]]
- [[Agent Providers Roadmap]]
- [[Sandboxing Roadmap]]
- [[Workspaces Roadmap]]
- [[Memory Roadmap]]
