---
tags: [lamproom, workspaces, rule, git]
module: Workspaces
---

# Git Inside A Workspace

What may happen in git inside a task's worktree, who does it, and what the sources leave out.

## The host does all git work

> *"not the project's git remote, because the host does all git work and the agent never needs to push or fetch"* — PRD §11.1, on the egress allowlist

`08`: *"**Not the git remote**: the host does all git work."* See [[Egress Allowlist]]. `01-ports.md` on `egressAllow`: *"no git remote"*. The drawio egress proxy card: *"allowlist: api.anthropic.com · api.openai.com (later) · npm / PyPI · no git remote"*.

The drawio draws a dashed edge from the project repo to GitHub, labelled *"host-side push / fetch"*. Dashed means *"optional or later"* (drawio legend).

> [!note] As built (2026-12-10)
> The push is a host action you trigger: **Pull request** on the Land page runs `git push` for that one task branch on your machine, with your own ssh key or saved https login, then opens a draft pull request with `gh`. Lamproom never gives an agent a token or a push: the guard denies `git push` in an agent, and the push runs only on your machine, on your click. Lamproom's step commits are unsigned, so the pushed commits are too. A branch that changes `.github/` needs your tick first, and an Untrusted project can't do it. See [[Workspaces In The UI]].

## What the agent may not do

The per-run `PreToolUse` hooks deny (PRD §7):

- *"writes outside the task's worktree;"*
- *"any path matching a line of the task's `non_goals` that is written as a path or glob;"*
- *"destructive commands: `rm -rf` outside the worktree, any `git push`, `git reset --hard` or `git checkout` of the base branch, and piping a download into a shell."*

Feature map §10: *"no writing outside the task's folder, no touching what the task lists as off-limits, no pushing code or destructive commands."* The drawio *PreToolUse hooks* card: *"deny writes outside /work and to non-goal paths · deny git push, rm -rf outside /work, curl | sh"*. See [[Run Guardrails At Launch]] and [[In-Agent Hooks]].

## Commits

| Source | Says |
|---|---|
| PRD §6 | *"git tracks the files so they are diffable and reviewable"* |
| Feature map §15 | *"tracked in git like any other change"* |
| Drawio *Harness architecture* | artifacts *"committed alongside the code"* |
| Task-detail mockup, Files tab | *"an ordinary file in this task's own copy of the repo, committed on its own branch"* |
| Task-detail guide | *"Lamproom files the output into the task's own copy of the repo, committed on its own branch."* |

No source says who runs `git commit` (the agent, the runner after each run, or a step), when, or with what message. The hooks do not forbid an agent commit. See [[Workspaces Open Questions]] #20.

### What Lamproom does

Lamproom commits each agent step's work in a task workspace, on your machine, whatever the project's trust level. The agent doesn't commit, and in a Normal or Untrusted box it couldn't: the box mounts the repo's git folder read-only. Lamproom does it on the host. A run is in a task workspace when it was started with `--workspace`, or with a `--folder` inside a task's worktree under `.lamproom/worktrees`.

- **When.** An agent step's run ends, whether it passed or failed. A failed step's work is committed too, because the next step builds on that tree. That includes a step the agent CLI cut off at its own budget, which counts as failed. A step that you stop, that Ctrl+C interrupts, that the flow's budget stops while it is running, or that parks on a question is not committed: its work stays in the workspace, and the rerun commits it. A step that changed nothing makes no commit.
- **What.** The commit is on the task's branch, `lr/task-<id>`. Its subject is the step's name, a colon and the first line of the task, with any `#` heading marks and control characters removed and cut at 100 characters, such as `implement: Add a login page`. Its body ends with `Lamproom-Run: <run folder name>`.
- **Steps running at once share a commit.** They work in the same worktree, so a step's commit takes everything there, including another running step's unfinished work.
- **A shell step's leftovers ride along.** A check's build output or new test snapshots go into the next agent step's commit.
- **Junk gets committed.** Lamproom commits every file the workspace's `.gitignore` doesn't ignore, such as build output. Keep `.gitignore` right.
- **A cloned repo becomes an empty link.** If an agent runs `git clone` inside the workspace, the commit records it as a link to that repo (a gitlink), without its files. Landing with a fast-forward carries that link to your branch.
- **Run artifacts are never committed.** Files in `.lamproom` stay out of every commit.
- **Your own folder is never committed.** A run without `--workspace` works in your checkout, and Lamproom leaves your commits to you.
- **A workspace without its own `.git` is refused.** If a step deletes the `.git` file in the worktree, Lamproom refuses to run git there. It never uses your checkout's git instead.
- **Hooks don't run.** Lamproom's git calls ignore the repo's hooks.
- **These commits are unsigned.** A signing program that waits for you would freeze the run, so Lamproom doesn't sign step commits, whatever your git config says. Landing by squash or merge makes the commit on your branch, which your config signs. A fast-forward carries the unsigned commits across, and its rebase re-signs them only when the base has moved. A repo that requires signed commits should land by squash or merge.
- **When git refuses**, for example when no name is set or an `index.lock` is left, the run prints `-- <step>: Lamproom could not commit: <git's words>` and carries on. The work stays uncommitted in the workspace.
- **OpenSandbox runs aren't committed per step.** Their work comes back as `changes.patch`.

## Getting the work back

No source describes how a task's branch reaches the project's main line.

- PRD §17 rules nothing out here, and §12 has no merge endpoint.
- The feature map's *Software developer* starter flow ends in a step: `D -->|approved| E[Merge and integrate]`.
- The flow-designer mockup's `sdlc` step names include *"Merge and integrate"*, and a forked flow is described as *"No approval gate — it merges itself."*

So merging is imagined as a **flow step**, not a workspace action. But the hooks deny `git push` and `git checkout` of the base branch, and egress blocks the git remote. A merge step would have to run on the host. *(Inference.)* As built on `dev` (2026-10-22), the in-agent guard denies `git push` but not the base-branch checkout, which needs a runner that knows the branch, and there is no egress control yet: see [[Run Spec]]. Who pushes, when and where is also [[Projects Open Questions]] #15. Answered on 2026-12-10: you push, from the Land page's **Pull request** option, on the host.

## The base branch

The hooks protect *"the base branch"*. No source defines it, and no column stores it. The reference `worktree add … -b vibe/task-<id>` names no start point, so it branches from the repo's current `HEAD` *(git behaviour, inferred)*. See [[Projects Open Questions]] #14.

## Related

- [[Workspaces Index]]
- [[Workspace In A Run]]
- [[Cleaning Up A Workspace]]
- [[Task Artifacts]]
- [[Workspaces Open Questions]]
