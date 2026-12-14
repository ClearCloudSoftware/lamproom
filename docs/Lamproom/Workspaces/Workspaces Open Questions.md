---
tags: [lamproom, workspaces, open-questions]
module: Workspaces
---

# Workspaces Open Questions

Every place the sources disagree or leave a gap, plus every proposal and inference these notes make. Numbered for reference. Where a sibling set already raises the same question, it is linked.

## Creating

### 1. Promote or start?
PRD §11, §12, §14 M2, §16, backlog 2.1 and the monitor guide create the workspace on **promote**. Feature map §14 says *"created when the task starts"*, and §3 says starting *"gives it a clean, private copy of the code"*. Backlog D1 recommends Start as a separate action, but the mockup guides draw promote as start (task-detail guide: *"you promote it"* from backlog to running, no `todo` box; monitor guide beat 2: the first step is queued). The feature map §3 asks the question itself: *"Should starting a task happen automatically when you pull it out of the backlog, or be a separate "Start" button?"* The flow pin splits the same way (PRD §4 *"version-pinned at task start"*; architecture README *"a task pins its version at start"*). → [[Creating A Workspace]], [[Execution Open Questions]] #2, [[Intake And Import Open Questions]] #14

### 2. Who runs `git worktree add`?
The drawio puts the Workspace manager in the worker; `apps/web` *"never spawns agents"* and only enqueues. No job kind creates a workspace (PRD §5 `jobs.kind`, drawio *Job loop*). PRD §2 says *"Next.js route handlers must never spawn a long-lived child process; they enqueue jobs and the worker picks them up"*. Its wording bans only long-lived processes, so a short `git worktree add` in the route is not ruled out by it *(reading of the wording)*. → [[Workspaces Runtime]], [[Intake And Import Open Questions]] #15, [[Projects Open Questions]] #24

### 3. What if `worktree add` fails?
Not a git repo, path exists, branch exists. No source says what the task does. → [[Creating A Workspace]]

### 4. A fresh scratch repo has no commit
Backlog 1.2 seeds an *"auto‑`git init`ed scratch repo"*. `git worktree add` needs a commit to branch from *(git behaviour, inferred)*. No source makes an initial commit. → [[Seed Scratch Repo]], [[Intake And Import Open Questions]] #20

### 5. Which commit is the branch cut from?
The reference command names no start point, so it uses the repo's current `HEAD` *(inferred)*. The hooks protect *"the base branch"*, which no source defines. → [[Git Inside A Workspace]], [[Projects Open Questions]] #14

## Naming

### 6. Three path and branch schemes
PRD/backlog/`07`: `<repo>/.vibe-worktrees/task-<id>` on `vibe/task-<id>`. Drawio: `<repo>/.lamproom/worktrees/task-<id>` on `lr/task-<id>`. Mockup: `~/.lamproom/ws/<slug>` on `lamproom/<slug>`. → [[Workspace Naming]], [[Task Detail Open Questions]] #20, [[Execution Open Questions]] #3, [[Monitor Open Questions]] #26, [[Projects Open Questions]] #17

> [!check] Decided 2026-11-12 (Alex)
> Worktree at `<repo>/.lamproom/worktrees/task-<id>` on branch `lr/task-<id>`, the drawio scheme. See [[Workspace Naming#Decision]].

### 7. Exclude line for the drawio path, and on every promote
Backlog 2.1 excludes `.vibe-worktrees/`. The drawio path would need its own line. Appending on every promote repeats the line *(inferred)*. → [[Parent Repo Hygiene]]

> [!check] Decided 2026-11-12 (Alex)
> Worktrees go under `.lamproom/worktrees/`, so they need no line of their own: the `.lamproom/` line covers them. The shipped `excludeFromGit` (`packages/cli/src/flow-run.ts`) appends that line only when it is missing, so calling it on every promote does not repeat it. See [[Workspace Naming#Decision]].

## Demote and reuse

### 8. Re-promote has no reuse path
Backlog 2.1: *"re‑promote reuses it"*. The reference `create` always runs `worktree add -b`, which fails on an existing branch *(git behaviour)*. **Proposal:** skip `create()` when `tasks.worktree_path` is set and the folder exists. → [[Demote And Re-Promote]]

### 9. Demote vs Send to backlog
Demote is `todo → backlog` (backlog 2.1). **Send to backlog** works from any state (task-detail guide). Neither has an endpoint in PRD §12. What Send to backlog does to live runs is not stated. → [[Demote And Re-Promote]], [[Task Actions]], [[Intake And Import Open Questions]] #16

### 10. Does re-promote re-pin the flow?
`flow_id` is *"pinned on promotion"*. A second promote may pin a newer version against the old workspace. → [[Version Pinning]]

## Cleanup

### 11. Allowed after `failed`?
PRD §11: `done`/`cancelled`. Feature map §14 and the task-detail guide: *"finished or cancelled"*. Backlog 2.1, `05` §11, `workspace.ts`: also `failed`. Mockup: only when every step is done. → [[Cleaning Up A Workspace]], [[Task Detail Open Questions]] #13, [[Execution Open Questions]] #60

### 12. Branch deleted or kept?
Guide: *"Removes the branch and the folder."* `07` `destroy` runs only `git worktree remove`. → [[Cleaning Up A Workspace]]

### 13. When is `--force` used?
`destroy` takes `force`. Git refuses to remove a worktree with uncommitted or untracked files *(git behaviour)*. No source says whether Lamproom forces, warns, or refuses. → [[Cleaning Up A Workspace]]

### 14. Artifacts after cleanup

**Decided 2026-12-09:** the run keeps a copy in its run folder when it ends. The question below is the earlier one.

Artifacts live in the worktree; `artifacts.path` dangles afterwards. → [[Task Detail Open Questions]] #14, [[Task Storage On Disk]]

### 15. No record of cleanup
No column marks a workspace as removed; `worktree_path` keeps its value. → [[Workspaces Data Model]]

### 16. No cleanup or demote endpoint
**Proposal:** `POST /api/tasks/:id/cleanup` (end states only, calls `destroy`) and `POST /api/tasks/:id/demote`. → [[Workspaces API And Routes]]

### 17. What does Open workspace do?
A button in the mockup, with no behaviour anywhere. Opening a host folder from a browser needs server-side help *(inferred)*. → [[Workspaces API And Routes]]

### 18. Deleting a task, or cancelling one from the backlog
Deleting cascades DB rows (PRD §5) but says nothing of the worktree; PRD §12 has no delete. A never-promoted backlog task has no workspace to keep, but a demoted one does (backlog 2.1 *"Demote (todo → backlog) keeps worktree"*), and no source says what cancel does to it. Deleting a project leaves worktrees on disk too. → [[Workspace Lifecycle]], [[Projects Open Questions]] #9

### 19. No limit on kept worktrees
Workspaces are kept until you clean up, and no source caps or reports how many are kept. *(Observation.)*

## Git

### 20. Who commits?
*"committed alongside the code"* (drawio), *"committed on its own branch"* (mockup, guide), *"git tracks the files"* (PRD §6). Nobody says who runs `git commit`, or when. → [[Git Inside A Workspace]], [[Task Detail Tabs]], [[Task Detail Open Questions]] #21

### 21. How does the work get back?
Answered (2026-12-10): you do it from the Land page, on the host. **Land** merges the branch into your checkout, or **Pull request** pushes it to GitHub and opens a draft pull request (see [[Workspaces In The UI]]). It is not a flow step: the feature map appendix and flow-designer mockup imagined a *"Merge and integrate"* step, but hooks deny `git push` and checkout of the base branch, and the git remote is off the allowlist, so it runs on the host. → [[Git Inside A Workspace]], [[Projects Open Questions]] #15

## Runs and isolation

### 22. Does a container workspace remove the collision?
Five sources say so (`01-ports.md`, `05` §11, `07`, `workspace.ts`, backlog 3.5). Yet the container is per run (backlog 3.5, PRD §11.1, `08`), with the same task worktree bind-mounted read-write. Backlog 3.5's cross-reference *"(2.2)"* points at the board projection story, not at the constraint. **Proposal:** a worktree per parallel branch, merged at the join. → [[Shared Worktree Within A Task]], [[Execution Open Questions]] #48, [[Sandboxing Open Questions]] #21

### 23. Container per task or per run
PRD §7 *"inside the task's container"*; PRD §11.1, `08`, backlog 3.5, the drawio: one per run. → [[Workspace Isolation Tiers]], [[Execution Open Questions]] #61, [[Sandboxing Open Questions]] #17

### 24. Host path or `/work`?
`cwd(task)` returns the host path; the container sees `/work`. The prompt's absolute artifact paths and `{{worktree}}` are not said to be rewritten. A host path would not exist in the box *(inferred)*. → [[Workspace In A Run]], [[Sandboxing Open Questions]] #40

### 25. Per-step tier through a per-task call
`execHost(task)` sees no step, but PRD §7 speaks of *"the step's sandbox tier"*, the profile is *"overridable per step"* (PRD §11.1) via `step_defs.sandbox_profile` (backlog 1.1), and the flow-designer mockup has a per-step **Sandbox** field (`none`, `container`, `sealed container`). PRD §5 has no column for the override. → [[ExecHost Seam]], [[Sandboxing Open Questions]] #8 and #39

## The port

### 26. Workspace or ExecHost as the port?
PRD §3 lists ExecHost as a port and `exec/` adapters, with no Workspace port; the drawio has `exec` adapters and a *Workspace manager* in the worker. The architecture makes Workspace the port. → [[Workspace Port]], [[Workspaces Runtime]], [[ExecHost Port]]

### 27. Port shape differences
`id` is a union in `01-ports.md`, `string` in `workspace.ts`; `destroy` options required vs optional; the Workspace `id` union (`worktree`, `container`, `microvm`, `remote`) is not the `IsolationTier` union (`host`, `container`, `gvisor`, `microvm`). → [[Workspace Port]]

### 28. Adapter list vs tier ladder
Adapters: devcontainer, Docker sandbox, remote. Tiers: host, container, gVisor, microVM. `05` §11 merges them into one ladder, and `07`'s worktree adapter comment (*"container tier returns a docker ExecHost instead"*) picks the tier inside the worktree adapter while `07` also describes a separate `containerWorkspace`. The tier names differ again across PRD §3, §13, the drawio and the flow-designer mockup. → [[Workspace Adapters]], [[Sandboxing Open Questions]] #6

### 29. `cwd` ignores the stored path
The reference adapter recomputes the folder from the task id and never reads `tasks.worktree_path`. If the scheme changes, old tasks break *(inferred)*. → [[Git Worktree Adapter]]

### 30. No fake workspace for tests
`ReplayProvider` and backlog 0.2's fake `claude` replace the agent. Backlog 3.5's container test covers the `ExecHost` side. No source names a test Workspace adapter or a workspace check beyond creation. **Proposal:** add acceptance checks for reuse, exclude, and cleanup refusal. → [[Workspaces Acceptance Checks]]

### 31. Per-repo trust, global settings
The tier is chosen by how far the repo is trusted (`08`: *"an explicit trusted-repo opt-out"*; backlog D8: *"gVisor/Firecracker opt-in per untrusted repo"*), and the reference worktree adapter is built per repo (`worktreeWorkspace(repoPath)`, `07`). But `sandbox_profile` lives in the global `settings` table (PRD §5, §11.1) with a per-step override, and nothing stores a tier per project. → [[Workspace Isolation Tiers]], [[Sandboxing Open Questions]] #5, [[Projects Open Questions]] #16

## Proposals, labels and inferences made by these notes

| Item | Note |
|---|---|
| Phase names `none`, `active`, `kept_in_backlog`, `kept`, `removed` | [[Workspace Lifecycle]] |
| Reuse check on re-promote (#8) | [[Demote And Re-Promote]] |
| Cleanup and demote endpoints (#16) | [[Workspaces API And Routes]] |
| Worktree per parallel branch (#22) | [[Shared Worktree Within A Task]] |
| Extra acceptance checks (#30) | [[Workspaces Acceptance Checks]] |
| Diagram ordering of promote steps | [[Creating A Workspace]] |
| Why `.vibe/task-<id>` is pre-created (the `07` scan) | [[Creating A Workspace]] |
| `?` edges in the runtime diagram (who calls the Workspace manager) | [[Workspaces Runtime]] |
| Status-to-phase mapping | [[Workspace Lifecycle]] |
| M3 and M5 workspace content derived from PRD §7, §11 | [[Workspaces Roadmap]] |
| Git behaviour: branch from `HEAD`, no worktree without a commit, `remove` refuses a dirty tree, existing branch refuses `-b` (#4, #5, #8, #13); `.git/info/exclude` is not committed; git's own worktree bookkeeping | [[Git Worktree Adapter]], [[Seed Scratch Repo]], [[Cleaning Up A Workspace]], [[Parent Repo Hygiene]], [[Workspaces Storage]] |
| `tasks.branch_name` is null until the worktree is created | [[Workspaces Data Model]] |
| Running `git` belongs in an adapter or the worker, not in core | [[Workspaces Runtime]] |
| The Docker probe decides which `ExecHost` tiers the workspace can return | [[Workspaces Runtime]] |
| Branch prefixes name the tool | [[Workspace Naming]] |
| Lamproom's own `.gitignore` matters only if its repo is the managed project | [[Parent Repo Hygiene]] |
| The parking-lot cloud and shared-tier ideas would need the remote adapter | [[Workspaces Roadmap]] |
| Committed artifacts survive cleanup on a kept branch | [[Cleaning Up A Workspace]] |
| The workspace choice decides whether a `bypassPermissions` step may run | [[ExecHost Seam]] |
| PRD §2 bans only long-lived processes in a route (#2) | [[Creating A Workspace]] |

## Related

- [[Workspaces Index]]
- [[Workspaces Roadmap]]
- [[Workspaces Sources]]
- [[Task Detail Open Questions]]
- [[Execution Open Questions]]
- [[Sandboxing Open Questions]]
- [[Projects Open Questions]]
- [[Intake And Import Open Questions]]
