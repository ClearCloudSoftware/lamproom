---
tags: [lamproom, workspaces, ui]
module: Workspaces
---

# Workspaces In The UI

The sections below come from the sources, which gave workspaces no screen of their own. The workspace appears on other screens; each section points to the notes that describe them.

> [!warning] The shipped code differs
> As built on `feature/workspace-impl` (2026-11-12), workspaces have three screens of their own, each after a mockup in `docs/mockups/`:
>
> - **`/workspaces?folder=<repo>`** (`workspaces.html`): every task worktree in the repo, from `.lamproom/worktrees/` and the `lr/task-*` branches. Each one has a state: *running* (a lr-run-flow holds its lock, or its last run is live), *dirty*, *unmerged*, *merged*, *branch-only* (folder gone) or *broken* (a plain folder in the way, or a switched branch, with the command that fixes it). The dirty, unmerged and broken ones sit under one ochre "needs you" band. **Clean up** asks before throwing uncommitted files away, and keeps an unmerged branch. **Clean up merged** removes every merged, clean one.
> - **The New run sheet** (`new-run-workspace.html`): *Work in* the repo folder, or a task workspace named by id, suggested from the task text. A live preview says whether the workspace is new, picked up again, picked up with uncommitted files (Start waits for *run even with uncommitted changes*), checked out again from a kept branch, or refused (bad id, a run holding it, broken, or the repo folder's own lock).
> - **`/workspaces/land?folder=&id=`** (`land-workspace.html`): **Review** the branch against the base, commit by commit, with numbered diffs; **Land** it by merge commit, squash, or rebase then fast-forward, after a dry run (`git merge-tree`, in memory) that names conflicting files and offers *update the branch from the base* or *send back to the flow*; then **Clean up**. Landing runs in the repo's own checkout and needs it clean and on the base branch. A failed merge or rebase is undone in full. The commit message follows the branch until you edit it, so after an Update it lists only the task's own commits. A link to another task's Land page opens that task on Review. Every path and file name in a command the page shows is quoted as the command line quotes it (single quotes), so a name like `$(…)` pastes safely. On Windows that means every path (`C:\…`) prints in single quotes: PowerShell and Git Bash take it, cmd.exe does not. A name that holds a `'` is escaped the POSIX way, which PowerShell may not read as one word. A diff cut at 3000 lines says so, and the command shows all of it.
>
> - **Pull request, on the same Land page:** a fourth way besides merge, squash and rebase. Nothing lands in your checkout. Lamproom pushes the task's branch (`lr/task-<id>`, that branch only) to your GitHub origin and opens a **draft** pull request with `gh`. Choose it in **How it lands**; the page shows the two commands it runs. For a task that builds on another, the question and the `--base` name both bases: the parent's branch while its pull request is open, otherwise the base. The first line of the text box is the title. The rest is the description, filled with the commit list, the run's review if it wrote one, and the `Lamproom-Task` line; edit any of it. The box can't be typed in while the review loads, and what you type stays when you pick another way and come back. A default description over GitHub's 60,000 characters is cut, with *(the description is cut here)* before the `Lamproom-Task` line. It needs:
>   - a GitHub origin (or a project made from a GitHub repo);
>   - `gh` installed and signed in (`gh auth login`);
>   - your own git login for the push: your ssh key, or for https a saved login (`gh auth setup-git` sets one up). Lamproom never asks for a password and never gives an agent a token.
>
>   Things to know:
>   - the pull request is a **draft**; you mark it ready on GitHub;
>   - the pushed commits are **unsigned**, so a repo that requires signed commits won't merge them;
>   - a branch that changes anything under `.github/` is refused until you tick *Push these workflow changes too*. GitHub runs workflows from the pushed branch's own files, with this repo's secrets, so read those files first. Without the tick nothing is pushed. The page lists the files once, under the refusal;
>   - an **Untrusted** project can't open a pull request yet;
>   - if the branch already has an open pull request, Lamproom pushes the new commits and says it **updated** that one. Only the commits go: the title and description you edited are not applied to it, so change those on GitHub;
>   - when it works, the page links the pull request (it opens in a new tab) and says which branch a new one went into, and the task's card on the board is marked **done** with that link. The workspace stays until the pull request merges: the Clean up step offers no Clean up button for it.
>
> - **A task that builds on another.** A task workspace can start from another task's branch (see [[Git Worktree Adapter]]). The new branch tracks the first task's branch. The two are a stack. Land and Update follow it.
>
>   **Start one in New run.** With **Work in** set to a task workspace, **Builds on** lists the other task workspaces. The default, **None**, starts the new task from the base, as before. Pick one to start the new task from that task's branch. The preview then says `builds on lr/task-<id>`, and the command shown ends in `--from <id>`. A workspace is listed when it has commits and hasn't landed, and it is not the task you are naming. It is greyed out, with the reason, while a run is working in it, while it has uncommitted changes, or while it is broken: a new task would not see that work. The select is also greyed out, with *the workspace exists; it keeps its own start*, when the task you named already has a workspace, because a workspace that exists keeps the start it had.
>
>   **Update on the Land page.** Update is offered when the dry run finds a conflict, and also when the checks say `lr/task-<A> landed; update this branch first` or `lr/task-<A> is gone; update this branch first`. The pull request way offers it too, when it refuses with one of those two texts. The button says what it will do, and the page shows the same commands, so you can run them yourself. When the first task landed or is gone, that is two commands: the replay, then `git branch --unset-upstream`, which takes the task off the stack. Run only the replay and Land still refuses. The four cases:
>   - the first task landed: **Update: replay this task's own commits onto the base**;
>   - the first task's branch is gone: **Update: replay the branch onto the base**;
>   - a conflict while the first task hasn't landed: **Update the branch onto lr/task-<A>**;
>   - any other conflict: **Update the branch from the base**.
>
>   Update needs the workspace idle and clean. When it holds uncommitted work, has a run in it, or is broken, the page gives that reason where the button would be. When the workspace's folder was removed (branch only), it says to start a run with the task id, which brings the folder back. While the first task hasn't landed, updating onto it does not fix a conflict that comes from the base moving: the page says to land the first task, then update.
>
>   After Update the page runs the dry run again, so the checks are read fresh. If Update refuses, the page shows its words as plain text, including the command to run by hand. For `builds on lr/task-<A>, which hasn't landed; land it first` there is no Update: the page says to land the first task, with a link to its Land page.
>
>   What each case does:
>   - **Land** is refused until the first task has landed: `builds on lr/task-<A>, which hasn't landed; land it first`.
>   - Once the first task has landed, Land is refused until you update the second one: `lr/task-<A> landed; update this branch first`. A first task that landed from a pull request merged on GitHub counts too, once you pull it, unless the base changed the same lines before you updated the second task: then Lamproom can't see it landed and Land says it hasn't (the way out by hand is in [[Deferred Work#SDLC flow]]). A first task that got a new commit after it landed counts as not landed: it must land again.
>   - **Update**, while the first task hasn't landed, replays the second task on the first task's branch, so new commits there reach it. The second task stays on the stack.
>   - **Update**, once the first task has landed, replays only the second task's own commits on the base, and takes it off the stack. Then it lands like any other task. Clean up deletes its branch after a merge or rebase land; after a squash land it keeps the branch, as for any task.
>   - If the first task's branch is gone, Land says `lr/task-<A> is gone; update this branch first`. Update replays the whole branch on the base, which carries the first task's commits if they never landed, and takes it off the stack.
>   - If Update hits a conflict, it undoes itself: the workspace is as it was, and the answer names the files. If git no longer remembers the first task's old commits (it keeps them 30 days) and the first task was rewritten, Update refuses and prints the command to run by hand. Once the first task has landed, that is the replay and then `git branch --unset-upstream`, as above.
>   - **Pull request:** a pull request for the second task goes into the first task's branch while the first task's own pull request is open, so it shows only the second task's commits. Otherwise it goes into the base. Once the first task has landed or its branch is gone, the pull request is refused with the same two texts (`lr/task-<A> landed; update this branch first`, `lr/task-<A> is gone; update this branch first`) until you update the second task, and nothing is pushed.
>
> `pnpm lr-workspace list | diff | update | land | clean` does the same from a terminal, over the same functions and checks. All the commands are in [[Running Agent Work#Command line]]. The host-side code is `packages/cli/src/workspace-git.ts`. Every action shows the git or CLI command that does the same thing. This answers [[Git Inside A Workspace]]'s open question of who merges: you do, from the Land page.

## Task detail

The richest source. See [[Task Detail Screen]], [[Task Detail Controls]] and [[Task Workspace]].

| Place | What it shows | Source |
|---|---|---|
| Aside, *repo & branch* | `lamproom/api` / `lamproom/auth-refactor` | `task-detail.html` `asideHTML` |
| Aside, *workspace* | `~/.lamproom/ws/auth-refactor`, *"its own copy of the repo — kept until you clean it up"* | same |
| Status bar | *"sandbox container, egress default-deny"* | `task-detail.html`; see [[Sandboxing In The UI]] |
| Top actions, until the task is done | **Pause** · **Send to backlog** · **Cancel task** | `drawHeader` |
| Top actions, when done | **Open workspace** · **Clean up workspace** | `drawHeader` |
| Files tab, *working tree* | changed files with `+`/`−` counts *"on"* the task branch; closing note: *"The workspace stays until you clean it up, and only once the task is finished or cancelled."* | `task-detail.html` |
| Plan vs built | *"what the plan asked for"* against *"what landed in the workspace"* | `task-detail.html`; see [[Plan Versus Built]] |
| Lifecycle diagram | backlog *"no workspace yet"*, done *"workspace kept"*; *"you promote it"* leads from backlog to running | `task-detail-guide.html`; see [[Task Lifecycle]] |
| Walkthrough, done | *"The task is finished and its branch is still there until you clean it up."* | `task-detail-guide.html` |

## Monitor

Text only, in the guide's walkthrough and status table (see [[Life Of A Task]]):

- Beat 1, in the backlog: *"No workspace, no agent, no spend."*
- Beat 2, promoted: *"It has a private copy of the repo waiting for it, but no worker yet"*.
- Beat 4: *"`brief.md` is written to the task workspace."*
- Beat 8: *"Two agents on one task, in the same workspace, on independent work."*
- Done status: *"Its artifacts are in the task workspace, tracked in git."*

## Capability library

*"The ones that can reach outside the workspace are marked, because they interact with the sandbox"* (`capability-library-guide.html`). The amber tool note: *"Amber tools can reach outside the workspace."* See [[Capability Tools And Egress]].

## Board

PRD §13: drag *"is enabled only between Backlog and Todo"*, which is promote and demote, the two moves that create or keep a workspace. Backlog 9.4 wants *"keyboard equivalent for promote/demote"*.

## Words the UI uses

The UI says **workspace**. The PRD and backlog say **worktree**. The mockup's Files tab says **working tree**. See [[Workspaces Glossary]].

## Related

- [[Workspaces Index]]
- [[Task Workspace]]
- [[Task Actions]]
- [[Cleaning Up A Workspace]]
