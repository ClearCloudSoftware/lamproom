---
tags: [lamproom, memory, open-questions]
module: Memory
---

# Memory Open Questions

Places where the sources disagree or leave a gap about the parts of memory that are not built. Nothing here is decided. Where another set already logged the same question, it is linked.

## Adapters and switching on

### 2. Is Mem0 cloud a v1 option?

PRD §17 puts it out of scope for v1. PRD §13 offers *"Mem0 cloud"* in the settings adapter list, and the port's `id` includes `'mem0-cloud'`. `06` §15 lists only *"`mem0`/`local`/`none`"*. Same as [[Settings And Plumbing Open Questions]] #9.

### 3. Which scopes are on by default?

Feature map §21 ❓: *"Which memory to switch on first — just *your* preferences (the cheapest win), or project memory too?"* `09` and the README recommend `user` first. PRD §11.2 and §13 make scopes a setting with no default. See [[Memory Scopes]].

### 4. Global, per flow, or per step?

Memory is on or off per app and per project. `09` says *"default `none` until the first flow opts in"* and *"`project`/`agent`/`task` per step"*. No flow or step field exists for either. Same as [[Settings And Plumbing Open Questions]] #9.

## Recall

### 7. What is the recall limit?

`RecallQuery.limit` and the settings' *recall limit* have no default. Recall is capped today only by characters (6,000) and takes at most three notes from one run. See [[Memory Settings]].

### 8. Which id is the agent scope?

The scope is *"the step's *agent/skill*"* but the field is `agentId`. Skill-only steps (`grill`, `explain`) and agent-plus-skill steps (`plan`, `implement`, `review`; Capability Library D27) are not covered. Agents are scoped by project (Capability Library D23), so is agent memory per project too? See [[Agent Memory Scope]].

### 9. Per run or per task?

Recall is per run. The task-detail aside shows one *carried in from memory* list per task, without an `agent` line, and one of its lines was written mid-task. Same as [[Task Detail Open Questions]] #26. See [[Memory Carried Into A Task]].

## Commit

### 11. What is written to which scope?

`write()` takes one scope. `09` lists each scope's sources (answers and rejections → `user`; summaries, review notes, research briefs → `project`; the agent's outputs → `agent`; each run → `task`) but not how one run's output is split. `09` and `08` say a run writes *"its own project/agent/task"*, leaving `user` out. The mockup's `you` line is about *"this repo"*. A split is proposed in [[Memory Commit]].

### 12. Who writes rejections?

Feature map §21 and `09` put rejections into memory. Commit happens *"after a run succeeds"*. A rejection is a human decision at a gate, after the run. No source says when or how it is written.

### 13. Should failed runs leave a memory?

Only successes commit (PRD §7, §11.2). The mockup's task memory *"Attempt 1 died on an egress denial"* describes an infrastructure failure, which is a failed run and commits nothing. 
### 15. When does the task scope commit?

Commit happens once, when the run ends done. A rework's next attempt runs inside the same run, so the task scope would need a commit before the run ends. Parallel branches (`implement` ∥ `tests`) would both commit to the same task scope, with no ordering rule between them. See [[Task Memory Scope]].

### 16. Undo after commit

An answer undone after commit stays in memory. Same as [[Human In The Loop Open Questions]] #16. See [[Answers And Memory]].

### 17. Research briefs and third-party content

`09` says recalled memory is *"never third-party content promoted to "fact""*, but it writes project memory from *"research briefs"*, which summarise web content. Today only `summary` and `review` artifacts are committed, so no brief is. See [[Memory Trust Boundary]].

## Lifetime and visibility

### 18. Editing and retention

A person can forget one memory or all of a project's, and removing a project forgets its memory. No source covers editing, expiring or exporting memories, what happens to task memories after the task ends, or migrating from `local` to Mem0. See [[Contradictions And Freshness]].

### 19. No way to see what a run recalled

The project page lists a project's memories and says whether memory is on. The *"why did it think that?"* trace has no UI, and nothing says what the task-detail aside shows when memory is off ([[Task Detail Open Questions]] #26). Routes are proposed in [[Memory API And Routes]], which also notes that `01-ports.md` forbids routes from calling the port.

## Schema and storage

### 21. The settings block

`memory` is a boolean today, in the app's settings and in a project's overrides. PRD §7's `settings.memory.max_recall_chars` implies a nested block. PRD §13 and `06` §15 omit `max_recall_chars` from the field list. A shape is proposed in [[Memory Settings]]. 
### 22. The memory bucket, and part 7's tokens

No source gives the bucket storage. Part 7's tokens are billed inside the run (inferred), so the *net* figure may never see them. Same as [[Cost And Control Open Questions]] #15. See [[Memory Cost Accounting]].

### 23. Mem0 mapping of `project` and `task`

*"a `run_id`/session or a metadata namespace"* (`09`): two options, no choice.

### 24. Mem0 deployment

The drawio places it on `lr-memory`, host-only. The monitor sample shows `docker compose up -d mem0` on `:8088`. No source names the extraction model, its endpoint, or how its spend is captured. The spend side is [[Cost And Control Open Questions]] #23. See [[Mem0 Adapter]].

## Measurement

### 25. The inbox-repeats meter

`09` says wasted spend and inbox repeats *"both already have meters (§12, the inbox)"*. The inbox mockup has *answered today* and *from chat*, but nothing that counts repeats, and no rule defines a repeat. *"Baseline before enabling, compare after"* (`09`) gives no baseline period, comparison window or threshold. See [[Measuring Memory Payoff]].

## Runtime

### 29. Building the adapter

Settings name the adapter (PRD §13). No source says how lr-run-flow constructs it. The general question of when a settings change takes effect is [[Settings And Plumbing Open Questions]] #10; the on/off switch is read again at each recall and at the commit.

## Related

- [[Memory Roadmap]]
- [[Memory Index]]
