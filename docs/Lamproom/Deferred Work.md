---
tags: [lamproom, deferred-work, known-issues]
---

# Deferred Work

The one list of work left for later in the parts of Lamproom that are built: review findings not fixed, limits accepted while building, known problems, and questions left for Alex. Handoff notes link here instead of keeping their own lists.

- **Add** a new leftover under its area here, not in a handoff note. Start a new section for a new area.
- **Remove** an item when it is fixed or decided, and say so in the commit.
- **Not here:** features designed but never built. Those are listed in [[Unbuilt Features]], from each area's Roadmap and Open Questions.

Items were checked against the code on 2026-12-15.

## Contents

- [[#Questions for Alex]]
- [[#Run flow engine]]
- [[#Projects and the wizard]]
- [[#Isolation enforcement]]
- [[#Analysis agent]]
- [[#Knowledge assets]]
- [[#Project budget]]
- [[#Project memory]]
- [[#Slack escalation]]
- [[#Machine doctor]]
- [[#Markdown backlog import]]
- [[#Desktop app]]
- [[#Task source]]
- [[#Desktop app on Windows]]
- [[#License]]
- [[#Model classes]]
- [[#Draft mode]]
- [[#Artifacts page]]
- [[#Skills library]]
- [[#Run engine gaps]]
- [[#Real runs]]
- [[#Inbox]]
- [[#Docker egress proxy leftovers]]
- [[#Per-project box images]]
- [[#Cost page]]
- [[#SDLC flow]]
- [[#Command line]]
- [[#App pages]]
- [[#Test suite]]
- [[#Deferred fixes review]]
- [[#Deferred answers review]]
- [[#Batch 1 review]]
- [[#Batch 2 review]]
- [[#Batch 3 review]]
- [[#Batch 4 review]]
- [[#Batch 5 review]]
- [[#Batch 6 review]]
- [[#Batch 8 review]]
- [[#Batch 7 review]]
- [[#Leftovers from the deleted design notes]]
- [[#Ready for agent]]
- [[#Workspace preview]]

## Questions for Alex

Everything Claude can't settle alone, in plain words, as of 2026-12-10. You answered the 22 questions of 2026-12-08 on 2026-12-09. Answer the new ones the same way, by number and letter, like "23b 24c", or say "all picks" to take every pick below. An answered question goes, and so does its entry once the answer is built.

### Two steps in Atlassian's console

`feature/deferred-answers` merged into `dev` as 100b616, but these two steps still stand. Two things to do in Atlassian's developer console, for Lamproom's Atlassian app (its client ID is in `packages/adapters/src/ticket/jira/oauth.ts`):

- **Add the new sign-in address,** `http://127.0.0.1:5267/api/jira/auth/callback`. Lamproom moved to port 5267, and Atlassian sends you back only to an address it knows.
- **Allow the `write:jira-work` scope,** then connect Jira again in Lamproom. Lamproom now comments on a Jira issue when its task lands or gets a pull request, and commenting needs that scope.
- Until both are done, *Sign in with Atlassian* will most likely fail. The Jira page then says `Atlassian refused the sign-in: <code>. Lamproom's Atlassian app may not allow write:jira-work yet.`
- A Jira connection with an API token needs neither. It only needs a Jira user who may comment.

### 23. A fence around Trusted agents on macOS

On 2026-12-09 you said yes to "answers only through Lamproom". **That yes wasn't built.** The plan was an answer broker: one Lamproom process that takes every answer, so nothing else can give one. Here is why it was dropped. A Normal project's agents run in a Docker box, and a box already can't answer for you. A Trusted project's agents run on your Mac as you, so an agent can answer Lamproom's questions in your place: it can write the answer file, call the answer page with Lamproom's key, or run `lr-runs answer`. Nothing can tell its answer from yours. [[#Isolation enforcement]] lists all six ways in, and a broker would have closed only one of them (ruling 36 in [[#Deferred answers review]]).

macOS has a built-in fence, `sandbox-exec`. Lamproom could start every Trusted agent inside one that lets it work on the project, but not write Lamproom's runs folder or read Lamproom's key. That is the way left to "answers only through Lamproom" for Trusted runs: the one way to stop a Trusted agent answering for you. A Normal project doesn't need it.

- **a.** Build the fence. It is a medium-sized job. The cost: tools that put themselves in a sandbox can break inside it, and Claude Code's own sandbox may be one of them. And Windows has nothing like it, so Trusted projects there stay open.
- **b.** Not now. Trusted stays "trusted means trusted", as you picked for question 2 on 2026-12-09, and the docs say so. The cost: your yes stays unbuilt for Trusted projects, whose agents can still answer for you.

**Claude's pick: b.** A project you don't trust that far can be Normal, which boxes its agents on a Mac today, so its answers already come only through Lamproom. The fence is worth building once you run Trusted projects you only half trust.

### 24. Files a check or app step leaves behind

After each AI step in a task's workspace, Lamproom commits everything new. If a check or the app step wrote a build folder, a log or a database file, and the project's `.gitignore` doesn't list it, that junk goes onto the task's branch with the next AI step's commit, and from there into your pull request.

- **a.** Drop the new untracked files a check or app step left, before the commit. The cost: a file an agent made on purpose in the same workspace could be dropped too.
- **b.** Leave it to `.gitignore`, as now. The cost: junk lands until each project ignores its output. The docs already tell projects to.
- **c.** Commit as now, but list the new files a check or app step left in the run's log, so you see them before you land.

**Claude's pick: c.** Nothing is lost, and you see the junk before it reaches a pull request. More: [[#SDLC flow]] item 17.

### 25. Jira sites outside atlassian.net

The Jira page and `lr-import jira-login` now take only an address shaped `https://<site>.atlassian.net`. That closed a hole: an address like `https://x@evil.example` used to pass, and Lamproom would have sent your Jira token there. Jira Cloud's API tokens only work on Atlassian's cloud anyway.

- **a.** Keep the rule.
- **b.** Also allow `https://<site>.jira.com`. Some older Jira Cloud sites may have such an address; that wasn't checked. The cost: your Jira token could then go to any `<name>.jira.com` as well, a second set of hosts to trust.

**Claude's pick: a,** until someone has a `jira.com` site. Signing in with Atlassian doesn't use the address, so it isn't affected. More: [[#Deferred answers review]], ruling 67.

### 26. Checking `flow.json`'s signature where the pages read it

[[#Run folder trust]] says two readers trust an unsigned `flow.json`: the workspace list (`runFolders` in `packages/cli/src/workspace-git.ts`, which decides whether a workspace is in use) and the run pages (`flow-logs.ts`, whose `artifactsDir` decides which folder's `.md` files the Artifacts page shows). Checking the signature there was meant to be small. It isn't: the key lives in the data folder, and neither reader is given it. About 60 callers would have to pass it on, the app's run routes, the workspace pages and `lr-workspace` among them. Only a process running as you can write a run folder (no box sees it), and such a process can already read every file the pages could be pointed at.

- **a.** Pass the data folder to every reader and check the signature. The cost: a wide change that touches every run route and workspace command.
- **b.** Read less from the pin: the artifacts folder is always `<folder>/.lamproom/<run name>`, so the pages can build it from the run's name and stop reading `artifactsDir`. The cost: `config.folder` is still read unsigned, so a forged pin can still point the pages at a `.lamproom/<run name>` folder elsewhere, or mark a workspace as in use.
- **c.** Leave it, and say in the entry why: whoever can forge a pin already runs as you. The cost: a forged pin can still make the Artifacts page show another folder's `.md` files, or hold a workspace as in use.

**Claude's pick: c,** with b if a box ever gets near the runs folder. Today the forger already has everything the forgery would give.

### 27. A parked question that comes back, and its Slack message

An agent's question left unanswered for 20 minutes parks: the question comes down while the agent saves its place (a few seconds, at most 2 minutes), then the run asks it again under a new id and time. So its inbox card drops down the queue as if newly asked, and an answer typed into it but not sent is lost ([[#Inbox]], known limits). Batch 6 meant to fix that by having the second ask reuse the first one's id and time. That turned out to change Slack too. The escalation check runs every 15 seconds. It sees the question gone while the agent saves its place, so it marks the Slack message *Answered in the terminal*. That's false, but it happens today as well. Today the second ask then gets a fresh Slack message 5 minutes later. If the second ask reused the first one's id, the check would take it as already closed and never post it again: a parked question would drop off Slack for good.

- **a.** Reuse the first ask's id and time (`Parked`, `execAi`, `askPark`, `pageAnswerer`, `either`), and have the escalation check leave a question's Slack message open while its run is parked waiting on it. Slack then shows one message per question, answerable before and after the park, instead of a false *Answered in the terminal* and then a second message. The cost: about six files instead of four, and the check reads each live run's `state.json`. During the minute or two the agent saves its place, a Slack answer gets *No longer waiting*. If the park also took questions the agent had queued behind the first, the Slack message still shows only the first ones.
- **b.** Keep only the first ask's time, with a new id. The card keeps its place, but text typed into it is still lost. On Slack the second ask is posted at the next check (it has already waited past the 5 minutes), and the first message still says *Answered in the terminal*. The cost: half the entry.
- **c.** Leave it. A question parks only after 20 minutes unanswered.

**Claude's pick: a.** It is what "keeps its place" means once Slack is on, and it removes the false *Answered in the terminal*.

### To talk through

- **Legal homework, and how Lamproom makes money** (was question 11). Before a packaged app or a published Docker image goes out, it must carry the license notices of the libraries inside it (libvips, which comes with `sharp`, is LGPL). And someone must read Anthropic's terms for the Agent SDK and the Claude Code CLI, which the image would hand out. You want to talk this through together with how Lamproom will make money. More: [[#License]] item 1.
- **Which apps the SDLC flow builds** (was question 22). Today its coding step may run only `pnpm`. You want it to build more than Node apps: Python, Rust and others. To decide together: which kinds, and the commands each needs to install, test, lint and start the app. More: [[#SDLC flow]] item 4.

### Features you said later to

On 2026-12-09 you said "later" to these. Nothing to answer: each waits until you bring it up.

- **Artifacts page:** a diff when you compare two versions, a filter by type, and Mermaid diagrams ([[#Artifacts page]] items 2 to 4).
- **Skills library:** install from a branch, tag or subfolder URL, and let one step use a second plugin ([[#Skills library]] items 2 and 5).
- **Discard a run:** throw away one parked run by its id ([[#Run engine gaps]] item 11, [[#Skills library]] item 19).
- **Prices that keep themselves current,** for Claude and for the OpenCode models Lamproom can't price ([[#Cost page]] items 3 and 5). Claude's prices per model were added before the merge, because Docker spend now counts by them.
- **A memory payoff meter:** does project memory actually help? ([[#Project memory]])
- **Checking hand-offs for prompt injection** ([[#Run flow safety and leftovers]], the last row).
- **A packaged desktop app** with Node built in, which also fixes the Windows `nvm` problem ([[#Smaller Windows gaps]]).
- **Sandboxes on Windows** ([[#Sandboxes on Windows]]).
- **A Windows runner in CI,** Claude's suggestion, to check most Windows fixes without a Windows machine.

### Things only you have

These need your money, your accounts or a Windows machine. Say yes and Claude runs them, or run them yourself.

- **Your Claude subscription and some OpenRouter credit:** real park-and-resume runs with Claude and OpenCode (does a resumed run count the paused part twice?), project memory with a real agent, the backlog importer with a real `claude`, and what the importer and the analyst can reach inside a sandbox at each trust level.
- **The same, in Docker:** one Docker run each with Claude and with OpenCode. Do they accept the step's tagged address, does a spent budget's 402 stop them, do they retry a 429, and does an AI step's `set_outcome` reach the flow? Only a fake box has reported one.
- **Your OpenRouter key and OpenSandbox server, at no cost:** does OpenCode in a sandbox find the free models?
- **Your GitHub and Jira accounts:** one real pull request from the Land page, and one real Jira comment, once the Atlassian steps above are done.
- **A Slack workspace:** the first real Slack setup, whether both tokens can come from one Slack app, and whether Slack takes Lamproom's messages at their full size.
- **A Windows machine, or a CI runner:** confirm the Windows fixes: temp folders, named pipes, `.cmd` shims, process trees and console windows, Ctrl+C, the sandbox refusal, the app check, the quit dialog and more.
- **Your eyes:** the desktop app's window guards from the security review, its quit dialog, and the hand checks in [[#Deferred fixes review]] and [[#Deferred answers review]].

### Nothing to answer unless you disagree

These calls are already made, and they stand unless you overturn one: the inbox calls 1 to 14 ([[#Inbox]]), the command-line decisions 1 to 13 and the 7 calls in [[#Kept in the app]], "no flow-level status is stored" ([[#Run flow engine]]), the rulings in [[#Deferred fixes review]], the rulings in [[#Deferred answers review]], and the Claude plan usage rulings 1 to 15 ([[#Claude plan usage rulings to review]]).

## Run flow engine

What `pnpm lr-run-flow` left for later, as of 2026-10-23: findings from its final review that were not fixed, limits accepted while building it, what the testing guide's scenarios turned up, and what the fixes after its conformance audit left open. The command is described in [[Running Agent Work]]. The scope the plan left out (the worker, dynamic fan-out, routing on labels and the rest) is not listed here.

Code: `packages/core/src/flow/` and `packages/cli/src/flow-*.ts`. Paths in the tables are under `packages/`.

### Run flow safety and leftovers

| Issue | Effect | Where |
|---|---|---|
| A command that leaves its process group outlives every stop | On macOS and Linux, a check, and an agent CLI on this machine, runs in a process group of its own, and every stop goes to that group: a Stop, the end of its shell or CLI, and the next run's cleanup after a `kill -9`; for an agent CLI, its host's exit too. A command that moves itself into a session or group of its own (`setsid`, or a daemon that detaches, such as `ssh-agent`) is outside that group and keeps running after the run. In a Docker sandbox the container's end stops it | `adapters/src/exec/host.ts` (`hostExecHost`), `adapters/src/exec/terminate.ts` (`endWithProcess`); `cli/src/flow-exec.ts` (`execShell`). A cgroup per step would reach it on Linux; macOS has nothing like it |
| On Windows, what an agent CLI starts in the background outlives the CLI | Windows has no process groups. There a Stop ends an agent CLI's live tree (`taskkill /T`), and a host that ends, `lr-run-flow` or `lr-run-agent`, takes down the processes it started itself, through Node's job object, but not what they started. So a command a CLI started in the background and left running outlives the CLI, and its host too: `taskkill /T` needs a live root, and `--resume` stops only a CLI still running. A CLI installed by npm runs behind `cmd.exe` (its `.cmd` shim), so a host that is killed or crashes ends only that `cmd.exe`, and the CLI runs on. Not tried on Windows | `adapters/src/exec/host.ts` (`hostExecHost`), `adapters/src/exec/terminate.ts` (`killTree`, `endWithProcess`). A Job Object per CLI, without breakaway, would reach those commands |
| Runs going at once may each spend all that is left of the budget, outside Docker | An agent run may spend only what is left of the flow's `budget_usd`: its `limits.maxBudgetUsd` is capped there when it launches (Claude's call, 2026-10-23, open to Alex's review). Outside Docker, what is left counts only the runs that have ended, so runs going at the same time, such as parallel branches, may each spend all of it and together pass the ceiling. A Docker run counts what its proxy has priced as it is spent, and stops at the first spend line past its ceiling; each live run may still finish the call it is in. Outside Docker, the ceiling is checked as each run ends, and only then does the flow stop the rest and pause. A run whose cost is unknown, or one on an OpenCode model with no price, adds nothing to what is spent | `cli/src/flow-run.ts` (`launch`), a known ceiling marked `ponytail:` in the code. Share what is left among the runs going at once, if parallel runs overshoot |
| Agents' shell commands are not path-guarded | Path guards (`write_roots`, `deny_paths`) cover file-editing tools only. Every shell command meets `deny_commands` and the recursive-`rm` check, which keeps a recursive `rm` inside `write_roots`, and nothing else checks its paths. So on the host an agent's shell command, or a check, can delete `<folder>/.lamproom/` (the artifacts and the lock) or change files outside `write_roots`. The host takes a deleted lock back at its next save; deleted artifacts are lost. The sandbox tier is built: a box sees only its mounts, with the project's git dir read-only and Lamproom's data folder hidden. What is left is `.lamproom/`, which sits inside the folder a box has read-write, and the owner's approvals on the host tier, where a Trusted run's agent asks before edits and shell commands | `cli/src/flow-run.ts` (`sandboxFor`); `cli/src/approvals.ts`. Guard `.lamproom/` in a box, if lost artifacts bite |
| Untracked files don't count as uncommitted changes | The dirty check protects tracked files only, so a check's `git clean`, or an agent's `rm`, can delete untracked work (agent steps may not run `git clean`). They don't count because the flow's own new files are untracked too. Every agent step on the host or in Docker starts with a snapshot that holds untracked files (not ignored ones), so those files can now be brought back with `git restore --source=<snapshot> -- <file>`. A check's own deletion before the first agent step is not covered | `cli/src/flow-run.ts` (the `git status` check, `launch`). Count them, outside `runs/` and `.lamproom/`, if untracked work is lost |
| OpenSandbox steps get no snapshot | The snapshot before each agent step covers the host and Docker, where the folder is the host's own. An OpenSandbox box works on its own copy of the last commit, so a wipe inside it can't be undone from the host, and the host's folder is untouched. Agent steps still can't run the git commands that discard edits; `git checkout <path>` without `--` still gets through there | `cli/src/flow-run.ts` (`launch`: `step.kind === 'ai' && !d.box`). Snapshot inside the box, or pull a tree back with `changes.patch`, if someone loses work there |
| Three hosts starting together on a stale lock can let two in | A host that finds a stale lock moves it aside, checks it, and puts it back if it was a fresh lock another host had just taken. A third host that takes the folder between that move and the put-back gets in too, and two hosts then work in one folder | `cli/src/flow-run.ts` (`takeLock`), a known ceiling marked `ponytail:` in the code |
| Removing secrets can remove a variable a check needs | On the host, shell steps run without any variable ending in `_KEY`, `_TOKEN`, `_SECRET` or `_PASSWORD`. A check that needs `NPM_TOKEN` fails, though the removed names are printed at start. In a box a check gets no host variable at all, only `LAMPROOM_*` (`sandbox.env` is for agents) | `cli/src/flow-exec.ts` (`shellEnv`); `adapters/src/exec/docker.ts` (`dockerExecHost`); `cli/src/flow-run.ts` (`sandboxFor`). Add an allow list to `.lamproom.yaml` if it bites |
| On Windows, a start the page gives up on can still leave a half-made worktree. Fixed in 75f84f0, unconfirmed on Windows | A start from the runs page that prints nothing new for 60 s is given up on. On Windows the page no longer stops `lr-run-flow`, whose end would end the `git worktree add` it waits on: it makes the start's file (`LAMPROOM_START_FILE`), and `lr-run-flow` ends itself after the catalogue fetch, or at the claim it makes just before naming its run folder, once a workspace is whole. A start that made the file first is waited for instead (every OS). `lr-run-flow` takes the variable out of its environment at once, so its steps never inherit it. A given-up start has no time limit there: it ends when its current setup step does. The test passes `'win32'`. **Confirm on Windows:** a start given up on during a long `git worktree add` leaves a whole worktree and no run folder; a retry while the first start's checkout is still running is refused (`… is locked: git may still be making it`); the next start after it picks the worktree up; and `tasklist` shows no `lr-run-flow` left | `cli/src/flow-start.ts` (`launch`, `claimStart`); `cli/src/flow-run.ts` (`givenUp`, the claim before the run folder) |
| Hand-offs are not scanned | One agent's artifact can carry instructions that steer the next agent | The parking lot's prompt-injection scanning |

### Run flow rules

| Issue | Effect | Where |
|---|---|---|
| `--resume` runs the pinned `flow.json`, not the edited YAML | A prompt or setting fixed partway through a flow takes a new run; only `--budget-usd`, `--max-runs`, `--page` and `--over-project-budget` can be given again | `cli/src/flow-run.ts` (`resume`). Re-read the prompt files on resume if restarting for a prompt fix becomes a habit |
| Skills and plugins in folders are not pinned | Library plugins are pinned since 2026-12-06: `flow.json` keeps the commit folder's path, so an update never reaches a run that started. `flow.json` pins the flow with its task and prompt text, but each launch still reads a step's `skills:` and `plugins:` folders afresh, `--resume` included, so an edit to one partway through a flow reaches the runs after it (Claude's call, 2026-10-23) | `cli/src/run.ts` (`withAsking`). Copy those folders into the run, as the library's commit folders are kept, if that edit-mid-run case is felt |

### Run flow rough edges

| Issue | Effect | Where |
|---|---|---|
| On file systems with coarse file times, a fresh output can count as not written | An output counts only if its modification time is at or after the run's start. On FAT, with 2-second times, a file written right away can fall before it, and the step stops at a *did not write* gate; Approve continues | `cli/src/flow-exec.ts` (`writtenSince`). Slack would let a fast rework count the last attempt's file as new, which is worse |
| Shell and agent runs shape their log's `result` line differently | An agent run logs `{"kind":"result","result":{…}}`, as `lr-run-agent` does; a shell run puts `exitCode`, `costUsd`, `outcome` or `error`, `fingerprint` and `output` beside `kind`. A stopped agent run also puts `error` (why the host stopped it) beside `result`. A script reading the logs needs both shapes | `cli/src/flow-exec.ts` (`execShell`'s `finish`) |
| No flow-level status is stored | `state.json`'s `status` is `running`, `done` or `failed`. A paused flow (a step at a gate, nothing live) and a stopped one (a step running with no live run) both read `running`, and only the summary line names them (Claude's call, 2026-10-23). A flow paused because its budget is spent reads as one or the other; only its spend reaching `flow.json`'s `config.budgetUsd` tells it apart | `core/src/flow/engine.ts` (`FlowState`). A reader works them out from the steps and runs in `state.json` |

Minor findings from `feature/deferred-answers` (2026-12-10), left for later:

- **A file force-added to git inside a folder the snapshot leaves out** (the run's folder or the runs folder) makes the snapshot fail, so that step starts with a warning and no snapshot. It can't happen with `.lamproom` alone.

## Projects and the wizard

What the projects server still leaves for later, after `fix/deferred-batches-1-3` (2026-12-08) fixed the section's earlier entries. Paths are under the repo root.

- **A clone outlives a server that is killed with SIGKILL.** On macOS and Linux a clone the new project wizard starts runs in a process group of its own, and the server ends that group when it exits, or when it gets SIGINT, SIGTERM or SIGHUP: Ctrl+C on `pnpm dev`, quitting the app, or closing the terminal running `pnpm dev` (SIGHUP since `fix/deferred-b1-run-engine`). A server killed with SIGKILL runs nothing first, so the clone runs on until it finishes, even if it stalls (the stop for a quiet clone is a timer in the server, and goes with it), and so does a model listing the server started. `packages/adapters/src/exec/terminate.ts` (`endChildrenOnSignals`), `packages/cli/src/clone.ts`. A SIGKILL needs something outside the server to end the clone, such as a watcher that polls the server's pid, as a run polls the app's (`LAMPROOM_APP_PID`).

Minor findings from `feature/deferred-answers` (2026-12-10), left for later:

- **An analyser that never returns keeps the wizard polling** every 500 ms while the wizard stays open. Finished clone jobs are dropped only when the next clone starts. Unlikely: the first line comes from `startKnowledgeBuild`'s own return.
- **Saving a setting into a bare `.lamproom.yaml` moves a comment on its `---` line** above the marker. The comment and the YAML stay valid.

Found by `fix/deferred-b5-commands` (2026-12-14), left for later:

- **A committed limit above this machine's blocks the next limits save.** The bound applies only when a limit is written, so a `.lamproom.yaml` committed on a bigger machine runs here, but changing one limit writes both back and the other is refused until it is lowered (`limitsError`, `packages/cli/src/project.ts`).
- **The Settings page's limits fields don't know the machine's bound.** The save refuses a limit above it and the page shows that refusal, but the fields themselves accept it until you save.

## Isolation enforcement

From the isolation enforcement work (merged into dev 6b3d3a6) and its review.

- **Lamproom's own git calls in a registered project's repo run no hooks.** Since 2026-12-09 `hostGit` sets `core.hooksPath` to a path with no hooks in it, `/dev/null` (a temp folder on Windows) (`packages/adapters/src/workspace/host-git.ts`, `NO_HOOKS`). A repo's pre-commit formatting, commit-msg checks (commitlint) and post-merge steps do not run when Lamproom lands a task, updates a workspace from its base branch, adds a worktree, or commits `.lamproom.yaml`; the flow's own checks have run by then. Git LFS's hooks (locks) stop too; its filters do not. Why: a repo that keeps its hooks in its work tree (husky's `.husky/_`) keeps them where a box can write, so a hook a box planted would run on this machine. Alex chose this on 2026-12-09 and wants it revisited later. Three ways to revisit: (1) point `core.hooksPath` at `<git dir>/hooks` instead of nowhere, which runs only hooks a person installed in the git dir (read-only to a box) and still ignores husky's work-tree `.husky/_`; (2) run hooks for Trusted projects only; (3) a per-project setting.
- **A relative entry in `PATH` still reaches a few programs.** Lamproom's own git calls, the git that `gh repo clone` runs for the project wizard, and every program git starts look only in the absolute `PATH` entries outside the repo (or the clone), and the host tier finds an agent CLI's own file in an absolute entry (`absolutePath` and `hostCommand` in `packages/adapters/src/exec/host.ts`; entries under the repo went on 2026-12-14, so direnv's `PATH_add node_modules/.bin` no longer finds a planted `git`). What still finds a program through a relative entry (`.`, `node_modules/.bin`), or through an absolute one inside the folder, from a folder a box may have written: an agent CLI that no absolute entry holds, or one in an absolute entry under the repo (`hostCommand` doesn't take the root); on a Trusted project, what the agent CLI starts (`node`, for an npm-installed `claude`, and the commands it runs), a shell step and the app check, which all get your `PATH` as it is (no box runs in that run, but one may have written the folder in an earlier one: a Trusted project's flow with its own `sandbox:`, or a project switched to Trusted since); and `docker` and `tar`, which start in lr-run-flow's own folder, a project's only when someone runs `node packages/cli/src/flow-main.ts` from inside it rather than `pnpm lr-run-flow`. Windows is unchanged: `isolationFor` refuses non-Trusted runs there (`packages/cli/src/isolation.ts`), so no box writes a folder, but a fresh clone (a plugin's, or the wizard's) still gets the whole `PATH` there.
- **Untrusted projects can't run on macOS.** They need Docker with gVisor's `runsc` runtime, which Docker Desktop doesn't offer. So `isolationFor` refuses them, and the doctor says "not available on macOS". This fails closed. Ways forward: a Docker that has `runsc`, such as a Colima VM with gVisor installed (Lamproom finds `runsc` in any Docker through `docker info`); a Linux host; or a VM-per-container runtime as a new ExecHost. Alex decided 2026-12-06 to keep refusing for now.
- **A Trusted run's agent can answer for you.** It runs on this machine as you, so it has six ways in: it writes `answers/<id>.json` in the run folder (the run name is in its own output paths); it posts to the answer route with the key from `<data>/api-key`; it runs `lr-runs answer --answers`; it rewrites `state.json` (gate decisions and parked answers) from a process that outlives its step; it writes `lamproom.db` or `projects.json`, directly or through the commands that change settings (`lr-project set`, `lr-settings set`, `lr-library add --yes`); and it edits Lamproom's own code. The Project memory section lists the choice-question case (m5). Only a sandbox stops it, and a box can't reach any of these as long as no code on this machine runs something the box wrote (your own git runs a planted `.git`'s config; since 2026-12-14 a run with Docker boxes warns about each `.git` a box left in its folder, but doesn't remove it). Building an answer broker was weighed and dropped (2026-12-09): it closes one way of six. The fence is the one way out, and it waits on Alex ([[#Questions for Alex]], question 23).
- **Global git filters still run.** `NO_HOOKS` stops hooks, not filters. A box can write a `.gitattributes` with `filter=lfs`, and a git-lfs filter installed in your global git config then runs on Lamproom's `git status`. That is your own tool, not the box's code.
- **Not run for real:** an Untrusted project (it can't run on a Mac), OpenCode steps' approvals, and answering from the runs page in a browser.

The review's deferred findings, lower priority.

- **`projects.json` locking.** The app, lr-run-flow (`addApproval`) and the knowledge scheduler all write it with no lock, so a rare simultaneous write could be lost. Closes when projects move to SQLite.

### Run folder trust

- **`state.json` is unsigned.** It holds each gate's decision, each step's attempts and the run's `choices` (what project memory is written from), so whoever can write a run folder can mark a gate passed. Today only host processes can: a box never sees `runs/`. Sign it as `flow.json` is, if a box ever gets near the runs folder. The same hole lets it move a step's `costAt` to a far date, so that step's spend counts in no month and the monthly cap, the project page and the Slack alerts do not see it; `spentUsd` and the run page still show the whole total. It is the same class as writing a lower `costUsd`, so there is no clamp.
- **Two readers trust an unsigned `flow.json`.** `runFolders` in `packages/cli/src/workspace-git.ts` reads `config.folder` to decide whether a workspace counts as in use, and `packages/cli/src/flow-logs.ts` reads `pin.artifactsDir`, which decides which folder's `.md` files the artifact route serves. Check the signature there too, or take the values from somewhere a box cannot write. Bigger than it looked (2026-12-14): waits on [[#Questions for Alex]], question 26.
- **A box can forge the project lock.** It can write `<folder>/.lamproom/lock` with any `runDir`, and a later run's stale-lock cleanup (`stopLeftovers`) reads pid logs from that folder and can signal a process group. This was true before the signed runs; the lock lives in a folder the box writes.
- **On a data folder without hard links, two first runs at once can read a half-written `run-key`** and refuse. The refusal is clean and the next run works.
- **Env precedence differs between exec hosts.** The docker host lets a variable the caller set win over a profile name; the OpenSandbox relay lets the profile win. Harmless today, since nothing sets both.

### Saved shell rules and the guard

- **A saved shell rule is only as safe as the files its command reads.** Git hooks, aliases, `core.fsmonitor` in `.git/config`, `package.json` scripts and a Makefile all run when the command does, and an allowed edit can change them. Nothing denies edits under `.git/` in Trusted runs. `GIT_RUNNERS` is a deny-list and does not cover `instaweb`, `daemon` or `hook`. Deny edits under `.git/` and turn the list into an allow-list. A rule typed in a terminal can also be broad: `lr-project set --allow-shell git` saves `git`, which allows every `git` command the guard doesn't deny, `git checkout .` and a `git push` to any address among them. The page only builds a rule from a command an agent asked to run (`ruleFor`).

### Settings file

- **An invalid `trust` or `budget` key in `settings.json` falls back to its default** (Normal, no cap), which lowers protection. The run says so (`-- settings.json: …; this run uses Lamproom's default for each`, `settingsRefused` in `packages/cli/src/flow-run.ts`) and goes on. A key that guards something could refuse the run instead of falling back.

## Analysis agent

### Seen in a real run (2026-12-16)

- **A local model can answer in chat instead of writing the proposal.** `ollama/qwen3-coder:30b` found the stack and `pnpm lint`, put the JSON in its last message, and never wrote its output file, so the step stopped at "did not write: proposal". Options: retry with a note, take the JSON from the last message when the file is missing, or run the analyst on a stronger model.
- **The skill's example names `.github/workflows/ci.yml:31-38`,** and the same model went to read that exact file in a repo with no `.github`. A placeholder path would not send it looking.

### Set aside by the analysis review

The final review declined to judge these. I left each as it is.

1. **Whether the analyst's skill files can be reached inside a box.** The skill folder lives in the app, outside the repo, but the run copies it into the step's temp folder (`withAsking` in `run.ts`, since `6732849`), and every box gets that folder. What is left is one real run in each tier; a draft-mode run costs $0 and needs the OpenRouter key.

## Knowledge assets

- **A rebuild of the base repo's maps can delete them while a worktree run reads them.** A build starts by deleting `.lamproom/knowledge/` and takes the lock of the base folder, not the worktree's, so a scheduled or manual rebuild during a task's run leaves its agents with a missing or half-written map until the build ends. A Docker box that starts while the folder is gone could also make Docker create it (`docker run -v` makes a missing source folder itself, owned by root on Linux, so a later build as you may not be able to write into it). `sandboxFor` checks that the folder is there as each box starts and mounts it only then (`flow-run.ts`, `realDir(maps)`), so only a deletion between that check and the mount is left. Accepted for now. Better: `dueBuild` skips while a run holds a worktree lock under the repo, or the build writes to a new folder and swaps it in.
- **`inWorktree`'s check that `.lamproom/worktrees` is no link can't be reached, so it has no test.** `--folder` (and with it a workspace's path) is made a real path first (`loadFlow`, `packages/cli/src/flow-config.ts`), so a folder reached through a linked `worktrees` never looks to be inside it and gets no maps before the guard is asked (`inWorktree`, `packages/cli/src/flow-run.ts`). Defence in depth, for a caller that one day passes a folder as given.
- **Serena is not offered in a Docker box for a worktree run.** Serena in a box needs the base checkout's source files, and mounting the checkout would show a sandboxed agent its untracked files, `.env` included (a worktree holds only tracked files). A worktree run in a box gets graphify's report only, through a read-only mount; a Trusted worktree run gets both. Better: mount a read-only `git archive` of the base commit and point Serena at that. `knowledgeFor` in `packages/cli/src/flow-run.ts`.
- **A resumed run's prompt and its maps can disagree.** A resume pins the prompt's line about the maps, while the mount follows today's build state, so after a rebuild or a settings change the line can name a map that isn't mounted, or miss one that is.
- **Not tested:** whether Serena's read-only tools can read files outside the repo.
- **Not judged:** graphify's report repeats the repo's own text, and that text reaches the agents' context.

## Project budget

### Budget deferred findings

Minor problems the review found and that were left unfixed.

- **Every check reads every run folder.** `listRuns` also checks each run's status (a second `state.json` read, `host.json`, a process probe), plus a `realpath` per run of the month, on every pass of `drive`'s loop. A Docker run adds a pass, and a `listRuns` for a capped project, for every priced model call. Fine at hundreds of runs; a lighter reader, or a cache by modification time, past that.
- **Runs going at once can together pass the monthly cap.** Each agent call is capped at what is left as it starts. Reserving money per call would need a ledger shared between `lr-run-flow` processes: a lock file, or a reservation per call.

## Project memory

- **A Trusted agent can answer its own choice question** through the answer file before you do, and the answer is saved as *your answer*. The question shows in your inbox and in the agent's log.
- **Keyword stuffing wins recall:** ranking is a raw count of shared words, so a hostile note listing many common words still ranks first. A recall takes at most three notes from one run, so one run can no longer crowd the rest out; bm25 ranking waits for FTS5.
- **Keyword recall is crude.** No stemming (`test` and `tests` are different words), no synonyms, and a long preamble matches broadly. Fine for 500 short notes; Mem0 or FTS5 is the upgrade, and FTS5 is now one table away: the notes are rows of `memories` in `lamproom.db`.
- **There's no measure of whether memory pays** ([[Measuring Memory Payoff]]): no inbox-repeats meter, and part 7's tokens are billed inside the run.
- **`cut()` can split a surrogate pair** at the 500th character, leaving half an emoji (`packages/cli/src/memory.ts`).

## Slack escalation

- **Two Lamproom servers on one data folder can both post.** The `globalThis` guard is per process, and each server records an ask as tried before it posts, so the other skips it for 60 s (`RETRY_MS`). A double post needs both servers' passes to read `escalations.json` before either records the ask (its read-modify-write in `update` isn't atomic), or a post that takes longer than the 60 s wait.
- **Answers from Slack need the server's socket.** While it reconnects, a click or a submission is delivered again by Slack on the next connection, or lost after Slack's retries.
- **`escalations.json` keeps a secret-looking ask's prompt text for a week**, because the Slack repaint needs it. `looksSecret` knows only a few secret shapes. `askModal` still uses `stepOf` and is safe only because `escalation.ts` refuses secret asks before it builds one.
- **Agents' questions in runs started without `--page`** (a terminal-only `pnpm lr-run-flow`) have no asks file and never escalate.
- **A parked question's Slack message says *Answered in the terminal*.** The question comes down while its agent saves its place, and `escalationTick` closes any escalated ask that is gone while its run lives as answered in the terminal (`close`, `packages/cli/src/escalation.ts`). The second ask is posted again as a new message. Found by Batch 6 item 18; the fix goes with [[#27. A parked question that comes back, and its Slack message|question 27]].
- **Left to judgement by the review:** Slack turns bare URLs in `plain_text` into links; `clip` can split a surrogate pair, cutting an emoji in half (`packages/cli/src/slack-blocks.ts`); a crashed run leaves its asks behind; what Next does with an unhandled rejection; and agents outside a box can read `secrets.json`, which is the isolation layer's job.

## Machine doctor

From `pnpm lr-doctor` (merged into dev 1988916) and the System status page (`/settings/status`, branch `feature/doctor-page`, 2026-11-17). Paths are under the repo root; bare file names such as `doctor.ts` are in `packages/cli/src/`.

- **Packaging the Electron app** (unbuilt; option 2 of the doctor design) would drop `node` and `pnpm` from the doctor's list.

### System status page minor issues

Found by the page's final review and left unfixed. None blocks merging.

1. **Docker, gVisor and `gh` still run one after another before the other checks.** Accepted; named in the code (a
   `ponytail:` comment on the serial phase in `doctor.ts`). With Docker stuck the page waits about 20 s, plus `gh`'s time.
   The phase goes, with its test, once no blocking probe can be passed in.

## Markdown backlog import

What `feature/markdown-import-agent` (2026-11-27) left for later. It moved the importer-agent-first import from `feature/markdown-task-source` onto the task-source stack.

| Issue | Effect | Where |
|---|---|---|
| The importer's run takes the repo's folder lock | While another run works in the repo, every markdown import is read by the parser instead, and the note says why | Same as the repo analyst; `startRun` |
| A group heading with only an `{#id ...}` line reads as a task | A `##` whose only content of its own, before its first `###`, is a line holding only an `{#id ...}` block is read by the parser as one task, with its `###` tasks folded into that task's text. An HTML comment there no longer does this (`fix/deferred-b4-imports`). The importer agent, which runs first, may still read it right | `packages/adapters/src/ticket/markdown/normalize.ts` (`groupSpans`). Whether such a line names the group (as an id in the heading does, ruling 8 of [[#Deferred fixes review]]) or is text is a call to make first |

## Desktop app

What `feature/deferred-answers` (2026-12-09) left for later in the desktop app: its quit dialog and its port, in `electron/main.js` and `electron/quit.js`, and the production build it runs on (`pnpm build`).

- **A busy port 5267 goes unnoticed** (from the final review of `feature/deferred-answers`). When another program holds 5267, the app starts on a free port instead (`pickPort` in `electron/main.js`), and nothing tells you. Slack's *Open in Lamproom* buttons and the budget alerts still link to the saved address, on 5267, where the app isn't. *Sign in with Atlassian* sends Atlassian the new port's sign-in address, which Lamproom's Atlassian app doesn't list, so the sign-in fails. And the pages' saved state, which the browser keeps per address, starts empty. A line in the window saying which port the app is on, or a refusal to start, would fix it.
- **`pnpm build` warns that it traces the whole project** (from the final review of `feature/deferred-answers`). The build passes, but Turbopack prints warnings, *Dynamic filesystem access causes tracing of the whole project*: 14 on 2026-12-10, 17 on 2026-12-15. Each is a file call or a spawn on a path the build can't work out. On 2026-12-10 they were:
  - in `packages/adapters/src/`: `exec/docker.ts:92`, `exec/run-proxy.ts:114`, and `workspace/worktree.ts:55`, `:68` and `:93`;
  - in `packages/cli/src/`: `clone.ts:101`, `flow-files.ts:273`, `:274` and `:282` (two), `library.ts:189`, and `workspace-git.ts:113`, `:208` and `:214`.

  Nothing reads the traces today: `next.config.ts` sets no `output: 'standalone'`, and the app runs `next start` in the repo. A packaged app may copy the files the traces list, and then each of these warnings pulls in the whole project. Fix it then, for example with `outputFileTracingExcludes` in `next.config.ts`.
## Task source

Built on `feature/wizard-task-provider` (2026-12-14): a Tasks step in the new project wizard, and a Task source page in the project's settings. Left open:

1. **The repo file list shows sizes, not each file's task count.** The mockup showed counts; that needs one GitHub call per file.
2. **The Jira project list shows no open-issue count per project.** The mockup showed the count.
3. **A notice is only raised for Markdown imports from a named file.** Jira imports raise none.
4. **The Jira-connected parts were never looked at in a browser.** Jira is not connected on the build machine, so the wizard's Tasks step and the Task source page (project list, JQL count, sync choices, `Save and sync now`, `Sync now`) were only tested in code.
13. **`/api/import/markdown` and `/api/import/jira` have no UI caller any more;** kept as API entry points.
15. **GitHub Issues and Jira write-back were only partly run against the real services** (`feature/task-source-github-jira-writeback`, 2026-12-14). Tests cover them with stubs; one real fetch through the `gh` token reached GitHub (a repo with no open issues). Owed: a whole import of a repo that has issues, the Tasks step's GitHub row in a browser on localhost, and a Jira card moved on a site whose workflow has the board's statuses.
17. **Write-back from Start run and a run that ended goes only to the server's log.** Only a move by hand shows Jira's notes, under *Move to*; the others are fire-and-forget (`app/api/jira/follow.ts`). Moves made by a terminal command (`lr-workspace land` aside) are not written back.
18. **The scheduler's names still say Jira** (`jiraSyncPass`, `startJiraSync` in `app/api/jira/sync.ts`) though it syncs GitHub sources too.
19. **`lr-import` has no GitHub source,** and there is no `/api/import/github`: GitHub imports start only from a task source.
20. **The GitHub source imports open issues only.** A closed issue is never imported, and one closed after an import stays on the board as it was.
21. **A typed path in a file list cut short passes Continue even when the file is missing** (`fix/deferred-b4-imports`). When GitHub cuts a large repo's tree short, or there are more than 500 Markdown files, a path not in the list is checked only by its preview, which says *no such file*; Continue doesn't wait on the preview, so the clone's log then says `-- import not started: … no such file`. Have `tasksProblem` read the preview's answer if that bites.

### Task source rulings to review

What Claude decided on Alex's behalf while building and reviewing `feature/wizard-task-provider`, in the order made: what was decided, why, and what it costs if wrong. Remove an item once it is reviewed.

1. **Browser code imports values only from Node-free modules.** The shared task-source values (`EVERY`, `MD_PATH`, `MAX_BACKLOG_BYTES`, `TaskChoiceSchema`, `describeChoice`) moved into a new `packages/cli/src/task-source-rules.ts`, which `task-sources.ts` re-exports, because the plan had the wizard import them from modules that open the database. If wrong: one extra small file.
2. **The unseen Jira-connected screens count as a check Alex owes, not a code gap** (item 4 above). The reviewer checked their copy word for word against the plan, and connecting Jira needs Alex's own account. If wrong: a layout fix later.
3. **Settings → Task source drops the wizard's "after the clone" wording.** The sync note there says "The first sync runs when you save.", and the "import right after the clone" checkbox is hidden, because *Save and sync now* and *Sync now* cover it. If wrong: two copy edits.
4. **The settings page's Markdown preview adds "imported when you press Import"**, for the same reason as ruling 3. If wrong: one copy edit.
5. **Saving a task source still resets "last synced"**, as the plan says (`setTaskSource`). If wrong: re-saving an unchanged by-hand Jira source shows "never".

## Desktop app on Windows

What stops Lamproom working on Windows, found while making the Electron app (`feature/electron-app`, 2026-11-15). Items marked "Fixed in 9.x, unconfirmed on Windows" (or in a commit, for Batch 8's) are fixed in code; the rest are not. Nothing has been run on a Windows machine either: every item comes from reading the code, so each fix needs a run on Windows to confirm it.

The app's own shell, `electron/`, is written for Windows. The rest of Lamproom assumes macOS or Linux. Paths below are relative to the repo root.

### What already handles Windows

- `electron/path.js` reads the current machine and user PATH from the registry (an app opened from Explorer gets Explorer's PATH, which misses tools installed since login), then adds the usual install folders that exist: Program Files `nodejs`, `Git\cmd`, `GitHub CLI` and `Docker\Docker\resources\bin`; `%USERPROFILE%\.local\bin` (Claude Code's installer); `%APPDATA%\npm`; Scoop's shims; Chocolatey's `bin`. Only the folder list is tested (`electron/path.test.js`). The registry read has never run.

### Windows order to fix

1. [[#Agent steps fail at setup|Agent steps]]: without these, no run gets past its first agent step.
2. [[#Shell steps on Windows|Shell steps]]: `check` steps and shell gates.
3. [[#Process control on Windows|Process control]]: stopping, timeouts and clean-up.
4. [[#Sandboxes on Windows|Sandboxes]]: refused on Windows (9.7); path translation for the `container` tier and OpenSandbox is unbuilt.
5. [[#Smaller Windows gaps|Smaller gaps]].

### Agent steps fail at setup

#### Temp folders were made under `/tmp`. Fixed in 9.2, unconfirmed on Windows

`runTemp` in `packages/cli/src/ask/broker.ts` makes each agent step's folder (`flow-exec.ts`, and `run.ts` for `lr-run-agent`): `/tmp` on macOS and Linux, `os.tmpdir()` on Windows. The unit test passes `'win32'` as the platform and passes. The old failure: `mkdtempSync('/tmp/lr-')` fails with `ENOENT` unless `C:\tmp` exists, so every agent step failed at setup. The OpenSandbox host folder (`lr-h-`, `flow-exec.ts`) comes from the same `runTemp`. `/tmp` stays on macOS and Linux because a Unix socket path is limited to about 104 characters, and `os.tmpdir()` on macOS is a long `/var/folders/…` path.

**Confirm on Windows:** an agent step makes its folder under `%TEMP%`, and clean-up with `rmSync` doesn't fail with `EBUSY` while a child still holds a file (add `maxRetries` if it does).

#### The ask broker listened on a Unix socket. Fixed in 9.2, unconfirmed on Windows

`askAddress` in the same file gives the broker's address: `<dir>/ask.sock` on macOS and Linux, `\\.\pipe\<folder name>` on Windows. `flow-exec.ts` and `run.ts` pass it to the broker and the `ask_user` shim (`packages/ask-user/src/broker-client.ts`), which reads it unchanged. The old failure: a path that is not a pipe name can't be listened on under Windows, so an agent step failed at setup. The path inside an OpenSandbox box stays `<tmp>/ask.sock`; boxes are refused on Windows (Task 9.7). The unit test passes `'win32'` as the platform and passes.

**Confirm on Windows:** the shim connects on the pipe, and an agent step gets past setup to its first question and answer.

#### npm-installed CLIs are `.cmd` files. Fixed in 9.5, unconfirmed on Windows

`spawn` without a shell runs only `.exe` and `.com` files, and since Node's 2024 security fix (CVE-2024-27980) spawning a `.cmd` without a shell fails with `EINVAL`; npm installs `claude`, `opencode` and `pnpm` as `.cmd` shims. `hostCommand` in `packages/adapters/src/exec/host.ts` now looks a command up on `PATH` × `PATHEXT` on Windows: an `.exe` runs from its path, and a `.cmd` or `.bat` runs as `<ComSpec> /d /v:off /s /c "<file> <args>"` with verbatim arguments (an absolute `cmd.exe`, from `ComSpec` or `SystemRoot`, so one planted in a worktree never runs; relative PATH entries are skipped for the same reason), each argument quoted for node.exe's argv and `^`-escaped twice (cmd parses it once for `/c` and again when the shim passes `%*` on). `:` is escaped too, so no `%NAME%` or `%NAME:…%` in an argument expands. The host tier (`hostExecHost`), Claude's `listModels`, `packages/cli/src/harnesses.ts` and the doctor's `--version` probe go through it. The unit test (`packages/adapters/test/host.test.ts`) passes `'win32'` and replays cmd's two passes on a model of cmd, not cmd itself. An argument with a line break is refused.

**Confirm on Windows:** `claude.cmd`, `opencode.cmd` and `pnpm.cmd` start; the `--mcp-config` JSON arrives intact; an argument holding `%PATH%`, `&`, `^` and `"` reaches the program as typed; stopping a step or a listing ends the CLI behind `cmd.exe` (the tree kill from 9.3), and a harness or doctor probe that times out leaves no `node.exe` behind (`execFile`'s timeout kills only `cmd.exe`); a launch with a large `--mcp-config` plus allow and deny lists stays under cmd's 8191-character line limit once every special character is escaped as `^^^`.

### Shell steps on Windows

#### Windows had no `sh`. Fixed in 9.6, unconfirmed on Windows

Recipes' commands are written for `sh` (`pnpm test`, `&&`, `$VAR`, pipes), so switching to `cmd.exe` would change what they mean. `posixShell` in `packages/adapters/src/exec/host.ts` now gives the host's shell step (`execShell`, `packages/cli/src/flow-exec.ts`; the knowledge build runs through it too) Git for Windows' `sh.exe` on Windows, always as an absolute path and searching only absolute `PATH` entries (a bare name is looked up in the spawn's cwd, a worktree, first). It tries `bin\sh.exe` beside the `git.exe` found on PATH (`bin\sh.exe` puts `usr\bin` on PATH, so `tail` and `date` are found), then `%ProgramFiles%\Git\bin\sh.exe`, then any `sh.exe` on PATH. With none, the step fails at setup: `shell steps need Git for Windows' sh.exe`. `electron/path.js` adds `Git\bin` to the fallback folders. macOS and Linux still spawn `sh`; commands inside a container still run Linux's `sh`. The unit tests (`packages/adapters/test/host.test.ts`, `electron/path.test.js`) pass `'win32'` and a fake `isFile`.

**Confirm on Windows:** `pnpm test`, `test -n "$(git status --porcelain)"` and the knowledge build script behave as under sh; a machine without Git for Windows fails the step with the message above.

### Process control on Windows

#### Process groups. Fixed in 9.3, unconfirmed on Windows

Windows has no process groups: `process.kill(-pid)` threw and was read as "already gone", so a stopped shell step, a quiet clone and `--resume`'s leftovers kept running. Every stop now goes through `killTree` in `packages/adapters/src/exec/terminate.ts`. On macOS and Linux it sends the same signals to the same groups as before. On Windows it runs `taskkill /pid <pid> /T`, with `/F` for `SIGKILL`, and reads a process as gone only when `process.kill(pid, 0)` says so. Its callers:

- a shell step's stop and timeout, what a check leaves running, and the agent's hard kill (`packages/cli/src/flow-exec.ts`);
- `stopLeftovers` on `--resume` (`packages/cli/src/flow-run.ts`);
- a clone that goes quiet (`packages/cli/src/clone.ts`);
- a start that names no run folder in time (`packages/cli/src/flow-start.ts`): on Windows it is no longer stopped but asked to stop, through the start's file, and ends itself between its setup steps (Batch 8, see [[#Run flow safety and leftovers]]).

On Windows, shell steps and clones are no longer `detached`: a child left attached dies with its parent. lr-run-flow stays `detached` from the server, as a run must outlive a dev-server reload. Every host spawn outside the sandboxes (refused on Windows) passes `windowsHide: true`, so no console window opens. The unit test (`packages/adapters/test/terminate.test.ts`) passes `'win32'` and a fake `spawnSync`.

**Windows ceiling:** `taskkill /T` follows parent pids from a live root. What a check starts in the background and leaves after its shell exits can't be reached, nor can `--resume` reach what a dead shell left. A Job Object would; Node has none.

**Confirm on Windows:** after a Stop on the runs page and after a quiet clone, `tasklist | findstr /i "node sh claude opencode"` lists nothing of theirs, and no console window opens for a run, a shell step, an agent step or a clone.

#### Signals. Fixed in 9.3, unconfirmed on Windows

On Windows, `child.kill('SIGTERM')` ended a process at once. `terminate` (agent CLIs and `opencode serve`) now runs `taskkill /T`, then `taskkill /T /F` after the grace. Quitting the Electron app runs `taskkill /pid <server> /T /F` (`electron/main.js`): the server, its workers and the runs it started all end (D-15 (a)), and `--resume` continues the runs. On every OS the app's runs stop when the app goes: each run sees `LAMPROOM_APP_PID` (set in `electron/main.js`) gone within a second, and stops within a few seconds (an agent step mid-flight gets its grace, `KILL_GRACE_MS`, before `SIGKILL`) as a Stop on the page would (`watchStop`, `packages/cli/src/ask/page.ts`), so `--resume` can continue it. This covers a crash or a force quit too. On Windows, 9.3's tree kill gets there first.

What is left: there is still no graceful stop on Windows. A soft `taskkill` closes windows, and a console process with none ignores it, so it ends only at the `/F` after the grace. Agent CLIs can't save their state, and `opencode serve` can't shut down its own children. Windows never delivers `SIGTERM` to lr-run-flow either, which stops cleanly on `SIGINT`, `SIGTERM` or `SIGHUP` (`packages/cli/src/flow-run.ts`), and `lr-run-agent` relies on the same signals (`packages/cli/src/run.ts`). Run from the app, lr-run-flow stops cleanly only through its `stop` file.

**Confirm on Windows:** an agent step stopped from the page ends within the grace with nothing of it left in `tasklist`; quitting the app leaves no `node` behind.

#### `ps` tells processes apart. Fixed in 9.4, unconfirmed on Windows

| Where | Code |
|---|---|
| `packages/cli/src/flow-exec.ts` (`processStart`) | `ps -o lstart= -p <pid>` on macOS and Linux; on Windows `powershell.exe -NoProfile -NonInteractive -Command "(Get-Process -Id <pid>).StartTime.ToString('o')"`, with `windowsHide: true` |
| `packages/cli/src/flow-exec.ts` (`execShell`, the agent step's pid log) | the start time logged with each pid |
| `packages/cli/src/flow-run.ts` (`stopLeftovers`) | compares it, so a reused pid is never killed; on Windows it never targets a pid whose start time is unknown (9.3) |

On Windows `processStart` now returns PowerShell's ISO 8601 start time, so `stopLeftovers` can tell an earlier host's process from a reused pid and stops it with `taskkill /T`. If PowerShell fails or is missing, the start time is "unknown" and `--resume` stops nothing of that process. The unit test passes `'win32'` and a fake `spawnSync`.

**Confirm on Windows:** two reads of one process give the same string, so `--resume` stops a process an earlier host left running; and the cost per call (a few hundred ms at each step start) is acceptable.

### Sandboxes on Windows

#### Sandboxed runs are refused on Windows. Fixed in 9.7, unconfirmed on Windows

Every path that crosses into a box is the host's path: the folder, the artifacts and verdicts, the temp folder, the shim, the plugins, OpenCode's config and the guard's write roots. A Windows path such as `C:\Users\a\repo` is not a Linux path, and the `:` after the drive letter breaks `-v`'s `source:target` syntax (`packages/adapters/src/exec/docker.ts`, which mounts each folder at the same path). OpenSandbox's `tar` push of extra files (`packages/adapters/src/exec/opensandbox/box.ts`, `-C /` with root-relative paths) assumes POSIX absolute paths too.

Nothing translates them (D-14 (a), native Windows). `isolationFor` (`packages/cli/src/isolation.ts`) takes a trailing `platform` and, on `win32`, refuses every sandboxed result: Normal, Untrusted, and any flow with `sandbox:` at any trust. A Normal or Untrusted project without a flow `sandbox:` is told `sandboxes need Linux paths: on Windows run this project as Trusted, or run Lamproom inside WSL2`; a flow with `sandbox:`, at any trust, is told `sandboxes need Linux paths: this flow runs in its own sandbox, which Windows cannot give; run Lamproom inside WSL2`. Trusted without a flow `sandbox:` runs on the host. macOS and Linux refuse nothing new. The unit test passes `'win32'`.

**Not built:** path translation (`C:\Users\a\repo` → `/c/Users/a/repo`, then every path above) is its own plan, built on the existing `ExecHost.mapPath` seam. Until then:

- New projects are Trusted by default on Windows (2026-12-09, Alex). Revisit when a sandbox works there, perhaps a different one: remove `platformOverrides` (`settings.ts`) and its callers, and decide what to do about projects created with the override.
- **The doctor says sandboxes aren't available on Windows. Fixed in c27c478, unconfirmed on Windows.** It asks for no image, gVisor, Claude token or OpenSandbox there and doesn't probe Docker; its `docker` check reads `sandboxes aren't available on Windows`, skipped when nothing needs a sandbox and a `fail` when a project or a flow's `sandbox:` (Docker or OpenSandbox) does. Its fix names Trusted only for projects; a flow's own `sandbox:`, refused at any trust, gets *run Lamproom inside WSL2, or take sandbox: out of flow <names>* (`doctorNeeds`, `packages/cli/src/doctor-needs.ts`; `dockerRun`, `packages/cli/src/doctor.ts`). The tests pass `'win32'`. **Confirm on Windows:** `pnpm lr-doctor` and Settings → System status show that line, with Docker not installed.

**Confirm on Windows:** a new project starts Trusted and its run goes on the host, and a project set to Normal stops at setup with the message above.

### Smaller Windows gaps

| Gap | Where | Effect | Fix |
|---|---|---|---|
| Failure fingerprints saw only POSIX paths. Fixed in 9.1, unconfirmed on Windows | `packages/core/src/flow/fingerprint.ts` (`ABSOLUTE_PATH`) | `C:\…` paths are now cut to their last segment, and the unit test passes | Confirm on Windows that the paths real tools print (`C:\…` and `C:/…`) are cut, so the same failure in two checkouts keeps one fingerprint |
| Env assignments in `package.json` scripts. Fixed in 9.1, unconfirmed on Windows | `package.json` `test:packages`, `test:live` | The scripts no longer set a variable inline; `test:live` reads `packages/live.env` through `--env-file` | Confirm on Windows that pnpm runs both scripts under `cmd.exe` |
| File modes are ignored. Documented in 9.9 | `packages/cli/src/secrets.ts` (`secrets.json`), `jira.ts` (`jira.json`), `flow-run.ts` (`sandbox.json`), all `0o600` | The files take the data folder's permissions. The user's profile is private by default, so this is acceptable unless the data folder is moved somewhere shared | `docs/Development.md` says to keep Lamproom, or `LAMPROOM_DATA_DIR`, under `%USERPROFILE%`; no code change unless the data folder can live outside the profile |
| A bare command name runs from the spawn's cwd. Fixed in dc8a8d5, unconfirmed on Windows | `hostCommand`, `packages/adapters/src/exec/host.ts`; the `git` spawns in `packages/adapters/src/workspace/host-git.ts` (`hostGit`, `hostGitAsync`, which the `workspace-git` helpers and the project's `git` helper use), `packages/cli/src/projects.ts` (`repoRoot`) and `packages/cli/src/library-git.ts` | On Windows libuv searches the spawn's cwd before PATH, and these cwds are task worktrees, untrusted repos. Every one of these spawns now goes through `hostCommand`, which finds the program in PATH's absolute folders, and on `win32` throws `ENOENT` (`<name> is not installed, or not on PATH: install it, then start Lamproom again`) instead of returning a bare name. `gh`, `docker`, `tar`, `powershell.exe` and the desktop app's `node` start in Lamproom's own folder or a temp folder, and are left as they are. The tests pass `'win32'` | Confirm on Windows that a `git.exe` committed to a task's worktree never runs, git calls find Git for Windows' `git.exe`, and a machine without `claude` fails an agent step with the message above |
| The guard expands `~/` but not `~\`. Fixed on `fix/deferred-b3-isolation` (2026-12-14), unconfirmed on Windows | `packages/core/src/guard.ts` (`expandHome`, used by `checkToolCall`) | A write path `~\x` was resolved as `cwd\~\x`, a path inside the worktree. Core now has its own `expandHome`, reading `~`, `~/` and `~\` as `packages/cli/src/config.ts`'s does; the unit test passes on macOS | Confirm on Windows that an agent's write to `~\x` is refused as outside the worktree |
| A run's folder under `.lamproom\worktrees`. Fixed in 9.8, unconfirmed on Windows | `packages/cli/src/workspace-git.ts` (run lookup), `owns` in `packages/cli/src/projects.ts` | The lookup uses the separator-aware `owns` instead of a hard-coded `/`; the unit tests pass | Confirm on Windows that a run under `C:\…\.lamproom\worktrees\task-x` shows as that worktree's last run. `owns` is a plain `startsWith` on the platform separator, so a `C:/…` repo path against a `C:\…` run folder doesn't match; both must come from the same source |
| `nvm` is not a fallback folder | `electron/path.js` (both platforms) | If the shell or registry read fails, a `node` from nvm or nvm-windows is not found | Bundle Node with the packaged app, which also removes the need for `node` on PATH |
| Suggested commands quote paths for POSIX shells. Not fixed, not run on Windows | `shown` in `packages/cli/src/page-shared.ts`, which uses `q` in `knowledge.ts`; the update hint of `lr-library check` (`library-cli.ts`) | A path with a space, and every Windows path (`C:\…`), prints in single quotes. PowerShell and Git Bash accept that; cmd.exe doesn't. A name with a `'` is escaped the POSIX way (`'it'\''s'`), which PowerShell may not read as one word | Quote per platform on Windows: double quotes there, which cmd.exe, PowerShell and Git Bash all read |
| An ssh path with spaces loses the push's options. Fixed in ab7d08b, unconfirmed on Windows | `sshCommand` and `sshProgram`, `packages/cli/src/workspace-git.ts` | Git hands `GIT_SSH_COMMAND` and `core.sshCommand` to its shell, Git for Windows' `sh` included, so the program is now read as that shell reads it: quotes, and `\` as an escape outside single quotes. A quoted `"C:\Program Files\Git\usr\bin\ssh.exe"` and an escaped `C:/Program\ Files/…/ssh.exe` are ssh and get `-o BatchMode=yes` and the time-outs; before, the escaped one read as `C:/Program\` and lost them. An unquoted `C:\Program Files\…\ssh.exe` reads as `C:Program`, which git can't run either, so it is left as it is. The test uses Windows paths; the function takes no platform | Confirm on Windows that a pull request's push through a quoted `core.sshCommand` under `C:\Program Files` gets the options (no passphrase prompt, the push ends at its time-out) |

### How to check a Windows fix

There is no Windows machine in the loop yet. For each fix:

1. Add a unit test that passes `'win32'` as the platform, as `electron/path.test.js` does, for anything that builds a command line or a path.
2. Run the app on Windows: `pnpm install`, `pnpm build`, `pnpm electron`. Then start `flows/review-loop.yaml` from the New run sheet, stop it from the run page, and confirm no `node`, `sh` or agent process is left (`tasklist | findstr /i "node sh claude opencode"`).

## License

Lamproom is under Apache-2.0 since 2026-11-19: `LICENSE` is the apache.org text, unchanged, `NOTICE` names Clear Cloud Software, Alex's company, as the copyright holder, and every `package.json` says `"license": "Apache-2.0"`. `CONTRIBUTING.md` says contributions come in under the same license. Left open:

1. **Third-party terms once builds ship** (to talk through with Alex, together with how Lamproom makes money: [[#Questions for Alex]]). `LICENSE` covers Lamproom's own code only. A packaged Electron app should ship third-party notices, including libvips (LGPL-3.0-or-later, through `sharp`). The Claude Agent SDK, and the Claude Code CLI that `docker/Dockerfile` installs, are Anthropic's, all rights reserved. Check the terms the SDK's `LICENSE.md` links to before redistributing them, for example in a published image.

## Model classes

Built on `feature/model-classes` (2026-11-27). Left open:

1. **App-start listing.** The listings run one CLI at a time, and `harnessStatus` (up to about 2 x 20 s) runs outside the 60 s list timeout, so a slow check delays the later CLIs; a `ponytail:` comment in `listAllAgentModels` names it. Run the CLIs in parallel, with `harnessStatus` under the timeout, if that is felt.
2. **Missing tests.** Claude's default list is untested: the SDK needs a CLI that speaks its control protocol.

## Draft mode

Built on `feature/draft-mode-free` (2026-11-30). Left open:

1. **A testing aid, kept until Alex says it ends** (D-12, answered 2026-12-09). Draft mode runs everything on OpenRouter's free router while Lamproom is being built. When Alex ends it, it is removed or given back its PRD meaning, the cheapest paid models; that choice is made then.
2. **The router is a black box.** Accepted with approach C, which chose the free router knowing this. OpenRouter doesn't promise that `openrouter/free` picks only models that can use tools, the run doesn't say which model answered, and OpenCode's catalogue caps its output at 8k tokens.
3. **Free limits stall or end steps.** Past 20 requests a minute, or 50 a day on an account that has bought less than $10 of credit, OpenRouter answers 429. What a step stuck on 429 answers does, read in OpenCode 1.19.3's own code (its binary carries it; Batch 7, 2026-12-15):
   - **OpenCode retries a model call itself, up to 5 times** (`SessionRetry`, `RETRY_MAX_RETRIES = 5`), for a 429, a 408, a 409, any 5xx, and errors whose text reads as a rate limit, an overload or a network failure. Its provider SDK retries nothing on top (`maxRetries: 0`). Each retry is a `retry` status, which the run log shows as a `warning` line (`retry <n>: <why>; next try in <s> s`).
   - **The wait between them** is what the answer's `retry-after-ms` or `retry-after` header says, with no upper bound. Without one it is 2, 4, 8, 16 and 32 s, each plus up to a quarter more, the last capped at 30 s when the error carries no headers at all: a minute or so in all. Whether OpenRouter's 429 carries `retry-after` was not checked.
   - **After the fifth retry** OpenCode gives up: the step's run fails with the provider's error. Its text (`Rate limit exceeded: …`, or `Too Many Requests`) reads as transient to Lamproom (`isTransient`), so Lamproom retries the step 3 times, 30 s, 2 min and 8 min apart, each a fresh OpenCode run with its own 5 retries. With no long `retry-after`, a step that meets 429s on every call reaches the *run failed* gate after about 15 minutes.
   - **A long `retry-after`** (a daily limit's) keeps OpenCode waiting inside the call, and the step ends at the 30-minute limit a draft run gives an AI step (a step's own `timeout_minutes` wins, and a `max_turns` limit can end it sooner), then waits at the *run failed* gate.
4. **Not everywhere, by design.** `lr-run-agent`, `lr-run-flow --check` and the flow designer ignore draft mode (a test pins `--check` and `--mermaid`).
5. **The sandboxed tiers need Lamproom's key.** A Normal or Untrusted box gets only the key saved on the OpenRouter settings page or exported as `OPENROUTER_API_KEY`; OpenCode's own login (`~/.local/share/opencode/auth.json`) works only at the Trusted tier, on the host.
6. **What does not travel to OpenCode.** A Claude plugin's MCP servers, hooks and agents don't load in a draft run, and a `skill:` from a plugin not in `plugins:` runs without it (both as on OpenCode already). Whether OpenCode inside an OpenSandbox box knows `openrouter/free` when models.dev is blocked is under *Real runs*.

## Artifacts page

Built on `feature/artifacts` (2026-12-06). Left open:

2. **Compare has no diff.** Two runs' plans are read side by side, not diffed.
3. **No type filter.**
4. **Mermaid blocks show as code.** The docs page draws them; artifacts don't.
7. **The renderer leans on marked's internals.** `renderArtifact` resets marked 16.4.2's `escaped` flag on text tokens (`walkTokens`), because text after an inline `<pre>`, `<code>`, `<kbd>` or `<script>` comes out raw otherwise. A `marked` upgrade needs the spike again.
8. **The kept copy is the run's last end, and only the artifacts.** A resume after **Clean up workspace** is refused (*folder not found*, `flow-run.ts`, the resume's first check on the pinned folder), so the kept copy is never needed for one. What is left is a run whose workspace stays but whose `.lamproom/<run>` folder was deleted by hand: its resume writes into a new, empty artifacts folder and doesn't copy the kept files back, so its earlier inputs show as missing. `.parked/` notes aren't copied, so a replay after a cleanup can't read them. While the live folder exists it wins, even if someone edited it by hand later. The copy has no size limit (`keepArtifacts`, `packages/cli/src/flow-logs.ts`).
9. **A kept artifact can be written through a swapped `artifacts` folder.** `keepArtifacts` (`packages/cli/src/flow-logs.ts`) checks once, before it copies, that the run folder's `artifacts` is not a link, so a link swapped in for it during the copies is followed. No box sees the run folder, so only a process on this machine could swap it. Writing through a handle on the folder would close it.

## Skills library

Built on `feature/skills-library` (2026-12-06); the page is under *Capability Library* in [[Running Agent Work]]. Left open:

2. **The URL takes no branch, tag or subfolder.** Install takes the remote's default branch. A repository whose only skill is a `SKILL.md` at its root doesn't install (`packages/cli/src/library.ts`, `library-git.ts`).
3. **Skills only (S1).** No agents, seeded skills, bundle packs or provider packs. A step's role stays its inline `system_prompt`.
4. **Used by is partial.** It sees the recipes in the flows folder and the runs in the app's runs folder. Recipes elsewhere on disk, and runs in a folder `LAMPROOM_RUNS_DIR` names, aren't seen, so Remove can pass while one of them still names the plugin (`packages/cli/src/library.ts`, `usedBy` and `removePlugin`).
5. **A step mounts one plugin.** D14's `extra_plugin_ids` isn't built, so a step can't mount a second plugin beside the one its `skill:` names (`packages/cli/src/config.ts`).
6. **No size limit on a clone.** A preview clones whatever the remote holds, one commit deep (`packages/cli/src/library-git.ts`). Only the clone's 120-second time limit bounds it, on the Library page and in `lr-library add`.
10. **Git's own ssh settings are overridden.** `GIT_SSH_COMMAND` is always set, to keep ssh from prompting, so git's `core.sshCommand` and `GIT_SSH` are overridden; a user's own `GIT_SSH_COMMAND` is kept, with `-o BatchMode=yes` appended. The user's `~/.ssh/config` still applies (`packages/cli/src/library-git.ts`).
12. **Remove knows two run statuses.** It counts a run as unfinished unless it is `done` or `failed`. A future terminal status would block Remove until it is added (`packages/cli/src/library.ts`, `removePlugin`).
18. **A URL holding credentials is shown as is.** `https://user:token@…` is stored in the `plugins` row and printed on the page (`packages/cli/src/library.ts`, `app/library/library.tsx`).
19. **A paused run blocks Remove until it ends.** A stopped, parked or crashed run can still be resumed onto the plugin's folder, so Remove waits for it (Alex's call, 2026-12-07). The app can't discard a run, so a run that will never be resumed has to be deleted from the runs folder by hand (`packages/cli/src/library.ts`, `removePlugin`).
21. **Old commit folders go only at the next update** (`pruneCommits`, `packages/cli/src/library.ts`, a `ponytail:` comment). A folder an unfinished run kept stays until the plugin updates again; a folder that can't be deleted (Windows holding it open) is skipped without a word; and a run in a folder `LAMPROOM_RUNS_DIR` names doesn't keep its folder, as it doesn't block Remove (item 4).

## Run engine gaps

Built on `feature/run-engine-gaps` (2026-12-06): automatic retries, stop one run and pause, manual steps, a machine-wide run queue with **Runs at once**, park and resume, flow versions and the designer's new fields. Left open:

1. **The retry classifier reads error text** (a `ponytail:` comment in `isTransient`, `cli/src/flow-exec.ts`). One pattern matches a rate limit, an overload or a network error (a status number only after `API Error`, `HTTP` or `status`), and a kill by a signal or another nonzero exit is not retried. Let each adapter classify its own failures.
2. **A reused pid keeps a dead host's queue rows** (a `ponytail:` comment in `sweep`, `cli/src/run-queue.ts`). Compare the process's start time (`processStart`) if it bites. Until then a killed host's slots stay held while another process has its pid.
3. **A queue that cannot be opened lets the run go uncapped** (a `ponytail:` comment in `drive`, `cli/src/flow-run.ts`): `-- run queue: not opened: <why>; this run starts without waiting its turn`. The cap is not kept then.
4. **Docker resumes a parked run only by replay.** The container took the session with it, so the answer starts a fresh run with the notes and the answers, not a fork. Keeping the session outside the container would let it fork.
5. **Approval questions are not parked.** A Trusted project's *ask before edits* never reaches the broker, so a run waiting on one holds its slot and its process however long it waits.
7. **Quitting the app on Windows does not park a waiting agent.** `taskkill /T /F` ends the tree, so the agent is cut off and `--resume` reruns it (D4 says quit parks it). On macOS and Linux the run sees `LAMPROOM_APP_PID` go and parks. Needs a graceful stop on Windows.
8. **An expired OpenSandbox box cannot use the replay fallback.** The box lives 24 h unattended. A forked resume whose session is gone now starts over with the answers, but `connectBox` refuses an expired box before any step starts, so the fallback never gets to run.
10. **An over-budget stop parks too**, which spends one extra turn on the agent's notes. D4 lists only Stop, Pause and quit.
11. **The page cannot discard one parked run by its id.**
12. **An answer that races a Stop or Ctrl+C parking an agent's question is still dropped.** Since `fix/deferred-b1-run-engine` an answer the page wrote as a run parked on its park time or a Pause is kept, and the run is picked up with it (`StepEnd.answers`, `cli/src/flow-exec.ts`). When a Stop or Ctrl+C parks the agent, the flow ends at once, so `stopAll` (`cli/src/flow-run.ts`) leaves the answer out and `--resume` asks the question again; so does a park that took a queued batch with it. A question the run had already parked on (the host's own ask, `askPark`) is not in this case: its answer is kept, and `--resume` doesn't ask again. Feed the agent's late answer as `answered` in `stopAll` too if the second ask is felt.
17. **Pause takes down gate prompts while other runs still finish.** The gates are asked again at `--resume`, not meanwhile.
24. **Restored text goes through the draft,** so its comments and layout may differ from the old version: Save lays the old version's values over the file as it is now. Keeping the old text as written needs a save that takes text, not a draft.
27. **Not checked on Windows:** the pid check, the stop and pause files, and the quit path in item 7. The test of two processes claiming the last slot at once (`cli/test/run-queue.test.ts`) has run on macOS only.
29. **The stop and pause files and the renames of `host.json` and `state.json`: fixed, not checked on Windows.** `watchStop` (`cli/src/ask/page.ts`) now acts on a file only once it has taken it away and tries a refused file call again at its next poll, and `publish` and `save()` try a rename Windows refuses again for up to 0.8 s (`replaceFile` in `cli/src/pin.ts`, `fix/deferred-b1-run-engine`). On Windows a handle opened without share-delete (an antivirus scan) is what refuses them; that it now passes there has not been seen.
30. **History can't restore the version the file is while the designer holds an unsaved edit.** Its **Restore** is greyed for that version (*This is the file as it is*), so going back to the saved text takes switching flows and discarding, or restoring an older version first. Seen in the 2026-12-15 browser pass (`app/flows/history.tsx`). Enable it when `dirty`, with the same one question.

## Real runs

Paths that have only run against fakes and stand-ins. Each needs one real run, which spends money or a subscription or needs a real account, so none is part of the test suites.

- **OpenCode in an OpenSandbox box may not know the free router.** Draft mode runs every AI step on `openrouter/free`. Nothing checked that OpenCode inside a box knows that model when models.dev is blocked. Run one draft step in an OpenSandbox box with outbound traffic limited to OpenRouter, and see whether OpenCode finds the model.
- **Park and resume have run only with scripted agents.** Run a real Claude and a real OpenCode through a question left unanswered for 20 minutes, then answer it, and check the notes file, the forked resume and the replay. Check too what a Claude run costs after a forked resume: the cost may include the parked session's earlier turns, counting them twice. Only a live run shows it. Check also that a real `claude` refuses a missing session before it sends `system/init`: the first pick-up's replay fallback relies on it, and if it sends init first the fallback never fires and a person's Retry replays instead. OpenCode's order is already shown by its adapter.
- **Project memory has run only with scripted agents.** Run a real agent through the commit and recall paths once, and check the notes it commits and the ones a later run recalls.
- **Slack escalation has never run against a real workspace.** Everything was checked against a fake that follows Slack's documented shapes. The first real setup may find a Block Kit field Slack refuses; the post's error then shows as a problem on the Connections page.
- **The two Slack tokens are not checked to belong to the same app.** If the app-level token is another app's, the socket connects and **Answer** clicks on the bot's messages never arrive. A real workspace is needed to confirm which field names the bot's app; then the check is code.
- **The importer agent hasn't run with a real `claude`.** It is the main import path, but it is tested only with a stand-in `startRun` and run output (`packages/cli/src/backlog-import.ts`, `internal/backlog-importer/SKILL.md`). Import a real backlog once and check the tasks it makes.
- **OpenRouter's `usage.cost` has been read only from answers shaped like its docs.** The proxy now books what an OpenRouter answer says it billed (Batch 2). Run one OpenCode step on an OpenRouter model in a Docker box and compare the step's `spend` line in `egress.jsonl` with the call's cost on OpenRouter's activity page; with a BYOK provider key, check that the line adds the provider's charge (`cost_details.upstream_inference_cost`) to OpenRouter's fee.
- **The importer's credentials depend on the project's tier.** A Trusted project runs the importer on this machine with the `claude` login. A Normal or Untrusted project runs it in a container, which needs `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`) set where Lamproom runs; without it the run never starts and the parser reads every backlog, and the note says so. Draft mode or an OpenCode importer in a container needs the OpenRouter key instead (on a Trusted project OpenCode's own login works on the host). Check each once.

## Inbox

`/inbox`, built 2026-12-06 on `feature/inbox`. These are Claude's calls from its plan, settling questions in [[Human In The Loop Open Questions]], and are open to Alex's review.

1. **The inbox stores nothing.** It reads the asks the run hosts already write and answers through the run's answer route. There's no `questions` table: the SQLite rule covers project data, and the inbox keeps none.
2. **Five card kinds, one card per ask:** `question`, `batch`, `gate` (a verdict gate), `failure` (an `escalation` or `run_failed` gate) and `paused` (a gate in a run whose host is gone, which opens the run page).
3. **Oldest first,** with paused cards after the live ones.
4. **No *Waiting on me / Everyone*** and no *waiting on <who>*. Lamproom has no people.
5. **`↵` never spends money.** It sends a question or batch and opens a paused card's run. A gate takes `a` and `r`; Retry and Fail are buttons you Tab to.
6. **Send back needs a reason.** The button stays off until the note has text. `↵` in the note sends back only after `r` opened it; a note you clicked into and typed (meant for an approval, say) never sends back on `↵`. The plan had any `↵` there send back, which broke call 5.
7. **`⌘↵` or `Ctrl+↵` sends from inside a field, and `esc` leaves the field.**
8. **The side panel shows only *running now*** (OQ #32). *Costing you*, *next decision*, *answered today* and *recently answered* need figures Lamproom doesn't keep; the burn rate is on the costs page.
9. **An *escalated* chip, but no countdown.** A card shows *escalated* once Slack has it.
10. **No number default, unit or placeholder** (OQ #12). `Question` has no such fields.
11. **Runs started without `--page`** write no asks, so they don't reach the inbox, just as they don't escalate.
12. **A paused card has *Dismiss*** (second review). It writes an empty `dismissed` file in the run folder (`POST /api/runs/[run]/dismiss`, paused runs only), and the run's paused cards stay out of the inbox and the rail count while that file is newer than `state.json`. A resume rewrites `state.json`, so a gate the run stops at again comes back. The run page still shows the run.
13. **The host to allow is offered, never filled in** (second review), on the inbox and the run page alike. The step's output names it, and an agent writes that output; allowing it opens the box's egress. *Use <host>* fills it in with one click.
14. **Keys on a button or link outside the open card are the browser's**, except `esc` (second review). Tabbing to another card's header or the rail and pressing `a`, `r` or a digit no longer decides the open card. When a card opens because the queue changed, focus moves to it only from the queue or from nowhere.

Known limits, and the final review's minor findings, not fixed:

- A dismissed paused run comes back if anything rewrites its `state.json` without resuming it.
- An agent's question left unanswered for 20 minutes parks, and its run asks it again under a new ask id: its card moves down the queue as if newly asked, and an answer typed into it but not sent is lost (the page keeps what you type by card key). Batch 6 left it: keeping the card's place needs the time the question was first asked kept through the park (`Parked` in `packages/core/src/flow/engine.ts`, `execAi` in `flow-exec.ts`, `pageAnswerer` in `ask/page.ts`, `askPark` in `flow-run.ts`), and Batch 1 was changing those same paths. Checked again on `fix/deferred-b6-item18` after Batch 1: reusing the first ask's id would stop the second ask reaching Slack, so it waits on [[#27. A parked question that comes back, and its Slack message|question 27]].

## Docker egress proxy leftovers

From `feature/docker-egress-proxy` (2026-12-06).

- **OpenCode's cold start is refused every step.** A box starts with an empty cache, so each OpenCode step asks `models.opencode.ai` for its model list and `registry.npmjs.org` for a package, and each run prints three `-- sandbox: refused` lines for them. OpenCode works without both (live run, 2026-12-08), but the lines hide the refusals that matter. Try `OPENCODE_DISABLE_MODELS_FETCH=1` in the box env (`run-proxy.ts`), and find what it fetches from npm.
- **A huge non-streaming answer books $0.** The meter reads at most 2 Mi characters of a non-streaming answer and books nothing for a larger one, so a box could aim for one, for example with many `web_search` results. The CLI's own report stays the floor.
- **Large integers in a model call's body.** A model route that meters sends the body on as the proxy parsed it, so a repeated key cannot show the proxy one value and the API another. The cost is that an integer above 2^53 in the body, such as a `seed`, loses its last digits. Fix it only if an agent is found to send one.
- **The real keys show in `docker inspect`.** The proxy container gets them by name (`-e NAME`), so its `Config.Env` holds the values. A box can't run `docker inspect`, but anyone with Docker access on this machine can.
- **The Ollama forward goes around `egress: []`.** It is raw TCP to this machine's Ollama, so a box in a run with a local-model step can make Ollama `pull`, `push` or `create` against any registry. Fix: an HTTP route with no credential and an allow-list of the Ollama calls OpenCode makes, once they are recorded (the spike covered OpenRouter only) (`run-proxy.ts`, `flow-run.ts` `proxyFor`).
- **A late spend line that reaches `lr-run-flow` after it has finished counts nowhere but `egress.jsonl`.** A line that comes after a step's flush was given up on is added to the step run's recorded cost while the run goes on (`onLate` in `flow-run.ts`), but `lr-run-flow` closes the proxy once its loop ends, and a line still on its way then is lost to the run's cost, the flow's budget and the project's cap. The flush gives up after 5 s, so it needs a proxy silent for that long at the very end of a run.
- **A stop ends its agent runs one at a time.** `stopAll` in `flow-run.ts` sends each run's `end` in turn, and each waits 5 s at most, so a stop of n agent runs on a silent proxy takes up to n × 5 s longer. Send the ends together if that bites.

Minor findings from `feature/deferred-answers` (2026-12-10), left for later. Paths are under `packages/adapters/src/exec/`:

- **Pricing:** `priceOf` takes the first family that matches, and prices aren't checked, since they come from settings. A fallback in OpenRouter's `models` list that is approved but has no price is skipped, not refused; that can't happen while `run-proxy.ts` builds both lists from one table.
- **A lone `\r` is not a line break** to the meter. No provider sends one.
- **When an agent parks, the other boxes' tags end only after the park grace.** Those boxes stop at once, so only a call already in flight, or a slow container stop, can use the gap.
- **For one loop pass, a superseded run is counted by neither budget condition;** the next pass counts it.
- **One test changes `process.env` and puts it back** (`run-proxy.test.ts`, the `routesFor(run)` test), which is safe only while `node:test` runs a file's tests one at a time.
- **Untested from Batch 2:** a route call's connect timeout (the tunnel's has a test), and booking an answer cut by backpressure as `cut` (the race needs the box's socket to fill while the answer's end is already read).

## Per-project box images

From `feature/project-box-images` (2026-12-16).

- **An Untrusted project with a project image is refused** until gVisor with image mounts is tested.
- **Kit gaps.** The x86_64 kit build has never run (only arm64). The kit has no gconv modules. Bun programs (`claude`, `opencode`) see the loader as their `execPath`, so Claude's built-in ripgrep is disabled for that. OpenCode plugin installs and Claude's Grep in a logged-in session are unproven. The kit test has no Ubuntu image.
- **No digest pinning of project images.** Only a project's first analysis runs on `lamproom:cli` (it has no toolchains yet); a re-analysis runs in the project's image.
- **Untrusted boxes and the home.** Untrusted (gVisor) boxes also get the home mount and `--tmpfs …:uid=1000,gid=1000` for agent state, untested under `runsc`. An Untrusted project whose re-analysis finds a non-Node toolchain is refused from then on, until its image is set to `lamproom:cli` in Settings → Sandbox.
- **Purge on native Linux.** `--purge` can fail to delete the home when the host's uid isn't 1000: folders a box made are 0755 and owned by uid 1000.
- **The kit's git and node in a project image.** The image's own `git` runs with the kit's `GIT_EXEC_PATH` helpers: fine with Debian bookworm's 2.39, but a trixie image mixes versions. Fix: a kit `bin/git` wrapper that sets `GIT_EXEC_PATH` for itself only. Only `node` is pinned to the kit; an image's own `claude`, `opencode` or `git` wins on `PATH`.
- **No `/bin/sh` check at run start.** A distroless override fails at its first step with Docker's message, not refused up front.
- **Small leftovers from the final review.** A pull that times out or is killed is refused as `could not pull X: Command failed: docker pull --quiet X`, without saying the 30-minute limit was hit (`packages/cli/src/project-image.ts`; check `killed`). With `GOPATH` and `CARGO_HOME` in the home, `go install` and `cargo install` put tools in `~/go/bin` and `~/.cargo/bin`, which aren't on the box's `PATH`. The doctor counts a missing image as pullable when a project image is also a `runtime: docker` flow's own `sandbox.image`.
- **Home folder.** A parent swapped for a link between the check and the child's `mkdir` can still create one new empty folder through the link. `process.umask` throws in workers. An existing loose `homes/` mode isn't tightened. On Windows, `unlinkSync` on a junction needs `rmdirSync`.
- **Tests not written.** No resume test for a kit pin after a trust change. A mode assert in `flow-run.test.ts` lacks a `win32` skip. No route test for a bad image answering 400.
- **Messages and writes.** The Docker 28 refusal reads "of an unknown version" when `docker version` fails. An unreadable analysis run is silent on the status page. The project's `limits` and `image` writes aren't atomic.

### Box image rulings to review

What Claude decided on Alex's behalf while designing, building and reviewing `feature/project-box-images`, in the order made: what was decided, why, and what it costs if wrong. Remove an item once it is reviewed.

Design calls (the spec stays out of git, so they are recorded here):

1. **The kit carries only programs; Lamproom's code is still mounted from the checkout**, as boxes already do, so the kit can't fall out of step with the code. If wrong: a kit rebuild per Lamproom upgrade.
2. **The image's own tools come first on `PATH`; the kit only fills gaps.** A `node:20` project keeps Node 20 for its checks; Lamproom's own scripts use `/opt/lrkit/bin/node`. If wrong: a project's old tool runs where the kit's was wanted.
3. **Trusted projects run on this computer and ignore the image**; the Settings field and the analysis card say so. If wrong: Trusted runs need a box to use an image.
4. **Untrusted projects with a project image are refused** (gVisor with image mounts is untested); setting the image to `lamproom:cli` clears it. If wrong: Untrusted projects need that override after every analysis that finds a non-Node language.
5. **A flow's own `sandbox.image` beats the project's**, OpenSandbox flows included (ignored, not refused). If wrong: a flow silently runs without the project's toolchain.
6. **Every Docker box of a project gets the persistent home**, also projects on the default `lamproom:cli`. If wrong: a run can leave files that later runs of the same project pick up (accepted by Alex for package caches).
7. **Images are pulled automatically at run start, by tag, without pinning a digest.** If wrong: an upstream tag change alters a project's box between runs.
8. **The analyst reports languages and versions, never an image name**; a fixed table in `packages/cli/src/box-image.ts` maps them to official images, applied without an Accept click. If two non-Node languages are found, the first listed wins and the card names the other. If wrong: a mixed repo needs an override.
9. **The automatic choice isn't stored**: it is worked out from the project's latest analysis run. If that run's folder is deleted, runs go back to `lamproom:cli` until the next analysis.
10. **No `/bin/sh` check at run start** (it would mean starting a container). If wrong: a distroless override fails at its first step instead of up front.

Build and review calls:

11. **Languages get display names** (`LANGUAGE_LABEL`: ".NET", "C/C++") for the log line and the card. If wrong: a rename.
12. **The image-name check lives in a Node-free module** so the pages can use it. Names with `://` are refused. If wrong: none known.
13. **One bad entry in the analyst's language list is dropped, not the whole proposal**; Java `1.8` becomes `8` (tag `1.8` doesn't exist); a C/C++ version is ignored (always `gcc:14`); .NET `8` becomes `8.0`. If wrong: a project gets the default version.
14. **The kit sets `GIT_TEMPLATE_DIR`** so agents don't see a git warning on every clone (`KIT_ENV` has 5 entries). If wrong: none known.
15. **Each box gets its own Claude settings file** (`CLAUDE_CONFIG_DIR` inside per-box state), so parallel runs can't corrupt a shared `.claude.json`. Agent caches (`.cache/opencode`, `.cache/claude-cli-nodejs`, OpenCode's state) are per box too, so a run can't plant code the next agent loads. If wrong: agents re-download their plugins each box.
16. **Preparing the home folder never follows links and never changes the mode of an existing folder**, closing a way for a box to change permissions on any host folder. A narrow race remains (see "Home folder" above). If wrong: none known.
17. **The new-project wizard doesn't offer the Image field**: there is no analysis before the clone. If wrong: the image is set in Settings afterwards.
18. **Pages were not checked in a browser from the worktree** (a second dev server can stall Alex's). They are checked on Alex's server after the merge. If wrong: a visual fix later.
19. **Some commits credit Sonnet 5.5 and others Opus 5.5**, after the model that wrote them. If wrong: cosmetic.
20. **Three final-review findings were parked here instead of fixed**: the kit's git helpers in images with their own git, the image's own `claude`/`opencode` winning on `PATH`, and the small leftovers listed above. Each works today; the first two need a kit rebuild. If wrong: a future Debian-trixie image mixes git versions.

## Cost page

Built on `feature/costs-page` (2026-12-08). Left open:

3. **Claude's prices are a hand-kept list.** `CLAUDE_PRICES` (`packages/cli/src/live-cost.ts`) holds Anthropic's list prices of November 2026 for each Claude model it serves, by the model's whole id, cache reads included. The run page's list-price figure, the monthly cap and the Docker proxy all price Claude from it. A new model or a price change needs an entry there. Until then, an id the list doesn't hold counts at the newest price of the family it names (`haiku`, `sonnet`, `opus`, `fable` or `mythos`). An id that names none has no price: no live estimate, and a Docker run refuses its calls. Some calls count low, and the CLI's own figure sets the step's cost right when it ends:
   - A one-hour cache write costs twice the input price, but counts at the five-minute price, a quarter more than input. The meter reads only the total of cache writes.
   - Haiku 5.5 costs five times more for a prompt over 100K tokens. The proxy prices each call at its own rate, but the run page prices a step's running totals, so they always use the lower rate.
   - Extras the token counts don't show: web search, which is billed per search; fast mode, which costs twice as much on Opus 5.5; and inference kept in the US.
   - Retired and deprecated models that aren't listed, such as Opus 4.1 and Mythos Preview, count at their family's newest price.

   The Pricing Service design is the fix.
4. **Each poll reads every run folder**, plus the whole log of each live agent run, every 10 s. This is fine at hundreds of runs and logs of a few MB (Budget deferred findings). `/costs` also reads every run's `state.json` for its per-step days, as the cap does. If that gets slow, skip a run that started before the window and whose `state.json` was last written before it: every cost write rewrites that file, and `isDismissed` already relies on its mtime. Before building that, know the skip can be forged: a file's mtime is whatever `utimes` sets, so an agent that can write `state.json` can also backdate it, and `/costs` would then leave that run's spend out of the window. This is the same class as the unsigned `state.json` (an agent that can write the file can lower a cost anyway, item 8 below).
5. **OpenCode's $0 for a model it can't price counts as free outside Docker**, in spend and in the burn rate. The run warns about it as it ends (`flow-exec.ts`). In a Docker run the proxy counts each OpenRouter call at what OpenRouter says it billed (`usage.cost`), or at the price saved when the model was approved when the answer gives none, but the burn rate still reads the CLI's figure, so it stays $0 there. A rate table, or OpenRouter's own price list, would fix it.
8. **From the final review (minors, left as they are):**
   - A `state.json` record without `id`, `step` or `attempt` adds its cost to the budget (`listRuns`) but not to `/costs` (`spendOf`). The engine never writes one, and an agent that can write the file can lower a cost anyway.
9. **Budgets and caps still count Claude at list price.** Claude runs on the subscription, and its dollars left the money figures on 2026-12-18 (`/costs`, the projects list, the run page). A step's or a flow's `budget_usd`, a project's monthly cap and an internal step's budget still count its list-price estimate (`costBasis: "list"`), and each place that shows such a figure says *Claude at list price, not billed* (Alex chose this, option A). If wrong: a cap fills up from spend that costs nothing. The other way is to count only money and limit Claude by the plan's windows instead, for example holding new Claude starts above 95 % of the 5-hour window (one more refusal in `startRun`, shown as the card's `held` reason). A guard would treat the readings as a hint, never as a key, since an agent's own output supplies them.
10. **A Claude step stopped before its result counts $0.** It records `costUsd` as null (`usage.costUsd ?? (tokens ? null : 0)` in `packages/cli/src/flow-exec.ts`), so `/costs` and the monthly cap count nothing for it, though `CLAUDE_PRICES` could price its tokens. [[#Run flow safety and leftovers]] covers the flow budget's side, outside Docker.
11. **Extra usage isn't shown.** It is off on Alex's account. If someone turns it on, a Claude run past a plan limit costs real money. The probe's answer holds it under `rate_limits.extra_usage` (`used_credits` of `monthly_limit`, in minor units, with `decimal_places` and `currency`; `rate_limits.spend` has the same as `used.amount_minor` and `exponent`). The plan section should show a line only when `is_enabled` is true, and that spend should count toward the `/costs` money figures and the monthly cap, because it is real. Not built: Alex deferred it.
12. **Claude's plan readings from a run are unchecked against the current CLI.** The CLI's rate-limit report (`unifiedWindows`) is unlisted, and the 2.1.351 binary was only read, not run. The first real Claude run's log shows a `plan · 5-hour … · week …` line if the CLI still sends it; with none, only the probe fills the meter.
13. **The probe was checked only with a `/login`.** With a `claude setup-token` token and no login, `planUsage()` should answer `null` and the section show the *needs a `claude /login`* line, but no machine was tried. The probe strips the token on purpose.
14. **The Settings → Agents login line may read `oauth_token`.** `claude auth status` runs with the Next server's environment, and once a saved setup-token is copied into it (`applySavedKey`, from the OpenCode model listing) the card may say `logged in (oauth_token)`, not a subscription login. Stripping the token for that call too would make it describe the `/login`. Inferred, not seen.
15. **A run's status doesn't tint the bar.** The table keeps no run status, so a run's `warning` or `rejected` below the amber level shows no colour. *Limited* comes from the window being at 100 % or more. The rail's *Limited · Claude runs wait until …* is only words: Lamproom holds no run for it.
16. **The Docker proxy's metered spend counts Claude at list price,** and the mid-run project-budget message leaves metered Claude calls out of its Claude label. The label covers recorded step-run costs, not the live metered part.
17. **`lr-runs` and `lr-project remove` still print Claude's list price as money** in their terminal output. The app's pages don't.
18. **The meter, `/costs` and Settings → Agents were never seen in a browser before merge.** A second dev server can stall Alex's, so they were checked by types, lint and tests of the helpers only. Check the striped and outlined bars, the narrow-width grid, the collapsed rail's bars and its hover card.
19. **A Claude run past a plan limit is still retried inside the window.** If the failure's text reads as transient (`isTransient` in `flow-exec.ts`), the step reruns after 30 s, 2 min and 8 min, all in the same window, then opens the *run failed* gate. When a `plan` event says `rejected`, the step could wait for the window's reset instead (with `CLAUDE_CODE_RETRY_WATCHDOG` set, Claude Code 2.1.348 and later also send `system/api_retry` with `usage_limit.resets_at`).
20. **Plan usage has no history yet.** Later ideas, each small on top of what exists: keep every reading for 8 days, for a trend and a pace line (*at this pace the 5-hour window fills at 22:15*); a run's share, as the window's percentage at the step's start and end (approximate, since other use of the account counts); Lamproom's own tokens in the current window; and a `--json` view in an existing `lr-` command.
21. **Codex has no plan meter.** The port, the `plan_usage` capability, the `agent` column of `plan_usage` and the per-agent route are ready, so Codex needs only its adapter: set the capability, implement `planUsage()` and emit `plan` events. From memory of its source, not checked: a ChatGPT-plan login has a `primary` window (300 minutes) and a `secondary` one (10080), each with `used_percent`, `window_minutes` and `resets_at`, on the session's `token_count` events, and `codex app-server` has an `account/rateLimits/read` request for an idle probe. The rail would then group per agent, and a limit one agent hits should hold only that agent's steps. The Codex adapter itself isn't built ([[Codex Adapter]]).

### Claude plan usage rulings to review

What Claude decided on Alex's behalf while building and reviewing `feature/claude-plan-usage` (2026-12-18), in the order made: what was decided, why, and what it costs if wrong. Remove an item once it is reviewed.

1. **The Settings → Agents login line is left as it is** (item 14 above). Stripping the saved setup-token from `claude auth status` wasn't in the build order. If wrong: the card may read `oauth_token` until it's fixed.
2. **A run keeps every window the CLI reports**, `seven_day_overage_included` too, shown as "Week, overage included" after the 5-hour and week rows (`LABELS` in `components/plan-usage-format.ts`). If wrong: one extra row on `/costs` and in the hover card.
3. **`ExecContext.savePlan` takes the agent with the windows**, `savePlan(agent, windows)`, because the step's provider id is known only per step (`flow-exec.ts`). If wrong: nothing outside the engine sees it.
4. **The probe's rows map to Lamproom's window ids** (`planUsageOf` in `packages/adapters/src/agent/claude/provider.ts`). In `rate_limits.limits[]`, kind `session` maps to `five_hour`, `weekly_all` to `seven_day` and `weekly_scoped` to `model:<display name>`. The figure is `percent_precise`, else `percent`. Without `limits[]`, only the named keys `five_hour`, `seven_day` and `seven_day_*` count, plus `model_scoped[]`. The levels come from `rate_limits.meter`. If wrong: the ids drift if the server renames its kinds.
5. **The table stores no run status** (item 15 above). It is the table the design gave, so the bar's colour comes from the levels and the percentage, and *Limited* means 100 % or more. If wrong: a run's `warning` or `rejected` below the amber level shows no colour.
6. **The route's `probe` carries `unavailable: true`** when the login can't read plan usage. The *needs a `claude /login`* line needs that signal. If wrong: one field to rename.
7. **The collapsed meter's card is the `Tooltip`, not a `HoverCard`.** The design allowed either, and adding a shadcn component could run an install in the worktree. If wrong: the card shows text only, with no bars.
8. **The plan's name is "Claude", not "Claude Code"**, as the design's examples read (`PRODUCT` in `packages/cli/src/plan-usage.ts`; any other agent keeps its harness name). If wrong: one map entry.
9. **Money figures drop Claude, and caps and budgets keep it, labelled.** The projects list counts money only. Every budget or cap that shows a Claude figure keeps it and adds "list price, not billed". No check changed (option A). If wrong: two figures where there used to be one.
10. **The rail still says *Limited · Claude runs wait until …*** though nothing holds a run yet, because that is the design's and the mockup's text. If wrong: it overstates until the plan guard (item 9) is built.
11. **A run reading without a percentage isn't saved.** The typed fallback of `rate_limit_event` gives a window with no figure, which would blank the probe's known one (`onEvent` in `flow-exec.ts`; the run log still shows it). If wrong: a window with only a reset time is never stored from a run.
12. **The final review's smaller findings were left as they are**, except the ones fixed in `a80b221`. Items 14–18 above record the rest. If wrong: polish left for later.
13. **With two windows at the limit and one missing its reset time, the alert line may name the wrong time** (`railLine` in `components/plan-usage-format.ts`). This is rare. If wrong: one sort fix.
14. **The collapsed meter's screen-reader label reads a missing figure as 0 %** (`nameOf` in `components/plan-meter.tsx`). If wrong: spoken text says 0 % instead of "no figure".
15. **The Analysis card's "list price, not billed" follows the app's analyst setting, not draft mode** (`app/projects/analysis.tsx`). Draft mode is a temporary testing aid. If wrong: a draft analysis on the free router is labelled list price.

## SDLC flow

What `feature/sdlc-flow` (2026-12-08) left for later.

4. **`implement` may run only `pnpm`**, and so may `implement`, `fix` and `reproduce` in `feature.yaml` and `bugfix.yaml`. A project on npm or yarn needs its own `Bash(...)` pattern in the flow. Alex wants the flow to build more than Node apps; which kinds, and the commands each needs, is a discussion item in [[#Questions for Alex]].
7. **OpenSandbox runs' work is not committed per step.** Lamproom commits an agent step's work in a task workspace on the host, but an OpenSandbox run's work comes back as `changes.patch` when the run ends, so nothing is committed for it (`packages/cli/src/flow-run.ts`, `drive`).
8. **In a project that waits for Start, a card settles only when something reads it.** A card whose run ended goes on to `ready-for-human` (or `needs-context`) when the board or a move reads it (or a Start is pressed). Any other reader sees a stale `in progress` until then. A project whose cards start by themselves settles every 20 seconds, in the dispatcher's pass (`app/api/runs/dispatch.ts`); that pass could settle every project.
9. **A run started by hand isn't linked to its card.** A run started from **New run** in a task's workspace is not linked to the task, so the card doesn't follow it. Only Start on the card links.
10. **A pushed task branch holds unsigned commits.** Lamproom makes each step's commit with `--no-gpg-sign`, so a signer that waits for a person can't freeze a run. A pull request opened from a task branch therefore has unsigned commits, and a repo that requires signed commits rejects it. Fixing it means signing with a key that never asks (or re-signing at push time).
11. **A stacked task can get stuck when its parent landed outside Lamproom.** If the first task landed from a pull request merged on GitHub and pulled, and the base then changed the same lines before the second task was updated, Lamproom can't see that it landed. Land says `builds on lr/task-<A>, which hasn't landed; land it first`, landing the first task again conflicts, and Update keeps the second task on the first. The way out is by hand: find the newest of the first task's commits in `git -C <workspace> log --oneline`, run `git -C <workspace> rebase --onto <base> <that commit>`, then `git -C <workspace> branch --unset-upstream lr/task-<B>`. A task landed through Lamproom is not affected: Lamproom records the land. If git refused that record, the land warned you, and the task counts as landed elsewhere.
12. **A pull request that is already open keeps its base.** A stacked task's pull request goes into the first task's branch while that one's pull request is open. After the first task lands, the open pull request still targets `lr/task-<A>`. GitHub may retarget it when the first task's branch is deleted on merge; that is unverified.
13. **A squash-landed parent that is then deleted makes Update conflict.** If the first task was squash-landed and its branch was deleted before the second task was updated, Update replays the second task's whole branch on the base, which includes the first task's old commits, so it conflicts on them. The conflict is undone and named. The way out is the same `rebase --onto` by hand.
14. **Update can't follow a rewritten parent once git forgets its old tips.** Git keeps a branch's old tips for 30 days by default. After that, if the first task was rewritten (amended or rebased) since the second was cut from it, Update refuses and prints the `rebase --onto` command to run by hand, followed by `branch --unset-upstream` once the first task has landed. A first task that only gained commits is refused too, because the two cases look the same without the old tips.
16. **The app step can't prepare what the app needs.** In a box the step is offline, and in any case it installs nothing: it uses the dependencies `implement` was told to install in the task's workspace. The demo app's check is only lint and a typecheck, so the app step is where a trial sees whether it starts. An app that can't start without something else (a font or remote config fetched at start, a database or other service, a download) fails, and the report shows it. Nothing in the flow starts a service or lets the step reach the network. The way out today is an app that starts without them. A fix would be a step before it that prepares the app, or a project's allowed hosts for this step.
17. **A task's commits take whatever a check or app step wrote that `.gitignore` misses.** After each AI step in a task workspace, Lamproom commits everything but its own `.lamproom` folder. A build folder, log or database file that the check or the app wrote, and the project's `.gitignore` doesn't list, is therefore committed onto the task's branch by the next AI step (the review, or `implement` on a rework). Whether Lamproom should drop or list such files is question 24 in [[#Questions for Alex]].
18. **The `feature`, `bugfix` and `plan` flows and their skills haven't run against a real model** (2026-12-15). Only `lr-run-flow --check` and the flow-loading test ran. The first real runs: a feature and a bug on the demo app, and a small plan.
20. **`plan`'s task list is imported by hand.** After the run, you land its branch and import `specs/<slug>/TASKS.md`. A story's flow ending in its tasks, as [[Task Types And Statuses]] proposes, would do it.
21. **Nothing keeps a spec current.** A change to a feature that has a spec gets a spec of its own that names the rules it replaces; the old spec isn't updated.

Claude's calls in building the `feature`, `bugfix` and `plan` flows (2026-12-15), open to Alex's review. Each flow file in `flows/` opens with what it does.

- **Separate bug and feature flows**, plus a plan flow. `sdlc.yaml` is left alone, because it is on trial and another worktree's tests read it.
- **Skills, not prompts.** The step instructions moved from `flows/prompts/sdlc-*.md` into skills, so a step in any flow can reuse them. The skills live with the flows, not in the app-wide library at `/library`.
- **Implement reports a verdict.** `implement → check` is `on_pass`, not `always`, so an implementer that stops early reaches you instead of bouncing between the check and the review until its attempts run out. `sdlc.yaml` still uses `always`.
- **The review reads one part of the implementer's notes.** `sdlc.yaml`'s review never reads them. Here it reads only the Rework section, where the implementer says why it left a finding as it was, and checks that reason against the code. Without it, a finding the implementer disputes comes back every round.
- **Security review rides with the code review**, in one step on the `deep` class, and writes into the same findings file. A separate step would cost a second deep run for every review.
- **Test-first is a method, not a step.** It is loaded beside `implement` and `reproduce-bug`. There is no separate step to prove the regression test fails, because a project whose check runs no tests (the demo app's is lint and a typecheck) couldn't show it.
- **`reproduce-bug` fails when it can't run the reproduction**, for example a UI bug in a project with no tests, where it can only write steps. You can still Approve at the gate.
- **The design may change `PRODUCT.md` on rework**, the smallest edit that answers a finding or your note, keeping rule numbers. Otherwise a review finding about a rule would come back every time.
- **The spec review asks no questions while it runs.** A gap only a person can fill becomes a finding, and you see it at its gate.
- **A change to a feature that already has a spec gets a spec of its own** that names the old spec's rules it replaces. Nothing keeps the old spec up to date afterwards.
- **You approve the task list.** `breakdown` has a gate: **Approve** before you import it, or **Reject** with a note to have it broken down again.

Minor findings from `feature/deferred-answers` (2026-12-10), left for later:

- **Shell steps aren't told the base branch** (from `fix/deferred-b5-commands`). Agent steps get it as a preamble line; a shell step that needs it reads `projects.json`. `LAMPROOM_BASE_BRANCH` in `execShell` (`packages/cli/src/flow-exec.ts`) would be a few lines.
- **Clean says a stacked task's branch "is merged now"** when it has no commits of its own past its parent, though the parent hasn't landed (`app/workspaces/land/land.tsx`, `merged`, from `fix/deferred-b5-commands`). Git's own `branch -d` still keeps an unmerged branch, so only the message is wrong.
- **A cosmetic nit** in `app/api/workspaces/[id]/route.ts`: the `;` sits inside the trailing comment. And the land test's clean-up would set `HOME` to "undefined" if `HOME` were ever unset.

## Command line

The `lr-*` terminal commands, and what is left of them. A review of the app's 59 API routes on 2026-12-08 found what the app could do that the commands couldn't. Every route wraps a function in `packages/cli/src/`. `lr-project`, `lr-runs` and `lr-inbox` were built on `feature/cli-projects-and-runs`. Alex said yes to the rest on 2026-12-09, and it is built: `lr-workspace`, `lr-library`, `lr-settings`, `lr-import`, `lr-runs dismiss`, and `lr-project set`, `memory` and `forget`. Every command is in [[Running Agent Work#Command line]]. Below are the decisions made while building, the known problems, and what stays in the app.

### Decisions in lr-project, lr-runs and lr-inbox

These are Claude's calls while building, open to Alex's review.

1. **Three scripts with subcommands.** `lr-project add | list | set | remove | memory | forget`, `lr-runs list | show | stop | pause | answer | dismiss`, and `lr-inbox`, with no `lr` dispatcher. Every other command has a script of its own. The code is in `packages/cli/src/project-cli.ts` and `runs-cli.ts`.
2. **Exit codes as `lr-doctor` uses them.** 0 done, 1 refused (one line, `lr-<name>: <why>`, on stderr), 2 a bad argument, 130 Ctrl+C at a question.
3. **Reads print text, or with `--json` what the code behind the app's pages returns.** That is `listRuns`, `readRun` and `readInbox`. `lr-project list --json` prints each project record with its resolved `settings`. Writes print `-- ` lines.
4. **Every row prints on one line, through `printableLine`.** Agents in Trusted runs can write run folders and `projects.json`. Text from them can't drive the terminal, or start a line that looks like one of the commands' own `→ pnpm …` hints. JSON output keeps its own line breaks.
5. **A project is named by its slug or its id.**
6. **`add` registers software projects only**, the one type offered. A project is named after its repo folder unless `--name` gives a name.
7. **`set` covers every setting a project has:** its name, its default flow and its base branch (since batch 5), trust, the monthly budget and its alert and on-limit, the check command, memory, draft mode, escalation, the code maps, the sandbox limits, the hosts a sandbox may reach and the saved approvals. It writes the project's other overrides back unchanged, because `updateProject` replaces the whole set. `inherit` drops the project's own value. A setting of several fields keeps the fields you don't give at the values they have now.
8. **`remove` needs `--yes`**, because it forgets the project's memory. It never removes a project while one of its runs is going in the runs folder it reads; that check moved from the route into `removeProject`.
9. **Where runs are.** `LAMPROOM_RUNS_DIR`, taken from where pnpm ran, else the app's `runs/`. `lr-run-flow` uses the same folder, so a run started from a terminal lands where the app and the other commands read. A run argument that holds a `/` is a run folder's path. `lr-runs list`, and `lr-inbox` when nothing waits, name the folder they read.
10. **`answer` asks in the terminal**, the oldest open question unless you name one. `--answers '<json>'` needs the ask id and asks nothing. With no terminal and no `--answers`, it exits 2 at once and never waits on stdin. In `show` and `answer`, an ask counts as open as the inbox counts it: only while the run is `waiting` and takes the page's answers. A paused run's leftover ask files get no answer hint, because `answerAsk` would refuse an answer to them.
11. **Answers go through the answer files**, through `answerInLamproom`, which the page's route also calls, so Slack's message says *Answered in Lamproom*. No box can reach those files or the route's key, as long as no code on this machine runs something the box wrote (see "A Trusted run's agent can answer for you" under Isolation enforcement). An agent on this machine reaches both, and it would reach any other channel the same way, since the key is in `<data>/api-key`. A broker in `lr-run-flow` would not change who can answer.
12. **No `start` or `resume` in `lr-runs`.** `show`, `stop`, `pause`, `answer` and `lr-inbox` print `pnpm lr-run-flow --resume <run folder>`, quoted the way `lr-run-flow` quotes it.
13. **A Trusted run's agent can answer for you.** It runs on this machine as you, so it can answer any open question or gate on this machine, its own included: through the answer files, through the answer route with `<data>/api-key`, or with `lr-runs answer --answers`. No answer channel can tell it from you; a sandbox stops it (a Normal or Untrusted project, or a Trusted project's flow with `sandbox:`), as long as no code on this machine runs something the box wrote (see "A Trusted run's agent can answer for you" under Isolation enforcement). The command opens no new way in.

Known limits:

- **Two processes write `escalations.json`.** `lr-runs answer` closes the ask's Slack record from its own process, while the app's escalation tick writes the same file. Each write reads the file, changes it and renames a new copy into place, with no lock. The file is never torn, but in the instant both write, one update can be lost. At worst, Slack says *No longer waiting* instead of *Answered in Lamproom*, or posts another waiting question twice.
- **`LAMPROOM_DATA_DIR` and `LAMPROOM_FLOWS_DIR` resolve from the repo root**, as in `lr-doctor` and `lr-run-flow`, while `LAMPROOM_RUNS_DIR` resolves from where pnpm ran. A relative data folder given in a subfolder points into the repo root.
- **`projects.json` has another writer.** `lr-project add`, `set` and `remove` read, change and rewrite it, with no lock, while the app's scheduler may do the same. The list of writers in the `ponytail:` comment in `projects.ts` doesn't name them. A `set` that races a knowledge build can be lost after it printed success.
- **`settings.json` has another writer** (from the final review of `feature/deferred-answers`). `lr-settings set` reads the file, changes it and writes it back, with no lock (`updateAppSettings` in `app-settings.ts`), as the app does when you save a settings page, or when the new-project wizard makes a folder the default for new projects. The file is never torn: each write renames a whole new copy into place. But a `set` and a save in the same instant can lose one of the two changes, after `set` printed it as saved.
- **`remove` sees only the runs in the folder it reads**, as the app's **Remove** does. A run in a folder `LAMPROOM_RUNS_DIR` names doesn't stop the removal.
- **A relative `LAMPROOM_RUNS_DIR` resolves from the server's folder in the app, but from where pnpm ran in the commands.** Since batch 5 the app and the commands read the same default runs folder, `runs/` in Lamproom's own folder, wherever the server starts.
- **Suggested commands quote paths for POSIX shells.** A path with a space, and every Windows path (`C:\…`), prints in single quotes, as a POSIX shell quotes it and as in `lr-run-flow`'s own hint. PowerShell and Git Bash accept that; cmd.exe doesn't, so there you quote the path yourself. A file name with a `'` is escaped the POSIX way, which PowerShell may not read as one word. The fix is in [[#Smaller Windows gaps]].

Minor findings from `feature/deferred-answers` (2026-12-10), left for later:

- **A flag given twice takes the last value** silently, in every `lr-` command (`parseArgs`). Refuse it in the shared kit if it ever matters.
- **`lr-project add --trust` prints none of the page's warnings,** while `set --trust` does.
- **`lr-settings`:** an address with `user:pass@` is accepted and printed, as on the page.
- **`lr-workspace`:** `clean --project` doesn't see a lock alone in a subfolder whose run sits in another runs folder (the page can't either).
- **Jira comments:** a token endpoint that hangs keeps a command alive until Node's own fetch time-out (on purpose).

### Known problems

The commands are built; the reference for them is in [[Running Agent Work#Command line]]. What is left:

- **The hidden Jira token prompt and Ctrl+C on Windows.** `lr-import jira-login`'s masked prompt and Ctrl+C (during it, and during `lr-import jira`) have not been run there.
- **A recycled pid can hold an import for up to an hour** (a `ponytail:` comment on `ownerGone`, `cli/src/storage.ts`). The guard tells a dead import from a live one by its pid, and gives up on any import older than `IMPORT_MAX_AGE_MS` (1 hour). If the owner died and another process took its pid, that process looks like the owner: the project's source cannot start a new import until the hour is up, and a start that reused the dead import waits that long. Store the process's start time next to the pid if an hour is too long.

- **A tag named like the base branch makes two other checks read the branch as another.** `git symbolic-ref --short HEAD` answers `heads/main` when a tag `main` exists too. The task workspaces read the branch in full since batch 5, but `currentBranch` and the commit of `.lamproom.yaml` (`packages/cli/src/projects.ts`) and the knowledge build's branch check (`packages/cli/src/knowledge-run.ts`) still use `--short`, so with such a tag the file stays uncommitted and says another branch is checked out. Nothing wrong is written.

### Kept in the app

These are Claude's calls from the same review, open to Alex's review. None of them needs a command, for the reason given.

- **Page plumbing.** The two event streams (`/api/runs/[run]/events`, `/api/inbox/events`), the previews (`/api/workspace-preview`, `/api/jira/preview`, `/api/library/preview`) and the clone target (`GET /api/projects/clone`) exist to serve the pages.
- **The flow designer, prompts and versions** (`/api/flows/*`, `/api/prompts`). Edit the YAML and prompt files in an editor; `lr-run-flow --check` and `--mermaid` already check and draw a recipe.
- **Run logs, artifacts and the built diff** (`/api/runs/[run]/logs`, `artifact`, `built`). They are files in the run folder; `lr-runs show` lists the artifacts and the patch.
- **GitHub and cloning** (`/api/github/*`, `/api/projects/clone`). Use `gh auth status`, `gh repo list`, `gh auth switch` and `gh repo clone`, then `lr-project add`.
- **The Claude token and the OpenRouter key** (`/api/claude/token`, `/api/openrouter/key`). Export `CLAUDE_CODE_OAUTH_TOKEN` and `OPENROUTER_API_KEY` where Lamproom runs; `lr-doctor` says when one is missing.
- **What needs the running server.** This covers the Slack tokens and the Slack connection (`/api/slack`), Jira's OAuth sign-in and its callback, and starting a repo analysis or a knowledge build (`/api/projects/[id]/analysis`, `knowledge`), which the server's scheduler also starts.
- **Agent and model lists** (`/api/agents`, `/api/agents/models`, `/api/models`). `lr-doctor` checks the agent CLIs, and the lists serve the settings forms.

## App pages

Problems in the app's pages, and the routes behind them, that no one feature owns, from the final review of `fix/deferred-batches-1-3`, its re-review and its browser checks (2026-12-09).

4. **The run routes' error wrapper would also catch Next's own throws.** `withReason` (`app/api/flows/local.ts`) answers any error a run route throws as a 500 with its message, and that would include the errors Next throws to steer a request: `notFound()`, `redirect()`, and a build's prerender stopped at request data. None reaches it today: no wrapped route calls `notFound()` or `redirect()`, and `next build` runs none of them, as each takes a run's name or, like GET `/api/runs`, shares its file with a POST, which Next never prerenders. Its build log is clean (checked 2026-12-09). Before a wrapped route can meet one, call `unstable_rethrow(e)` first in the catch, imported in a way both runners accept: `next/navigation` doesn't load in the app's tests, which run in plain Node (`next` has no `exports` map), and `next/navigation.js` fails `next build` ("Could not parse module … app-router-context.js").
5. **Builds on is slow with many workspaces.** The list behind it (`GET /api/workspaces?…&landed=1`) took 181 ms with one workspace and 2.4 to 3.4 s with nine, in the 2026-12-10 browser pass: the landed check costs about 0.3 s a workspace. Until it answers, the select reads "None: start from the base" with no other choice. Once, 2.5 s after a reload, the command still showed `<flow.yaml>`.
6. **`GET /api/projects` gets slow as projects grow,** and the project page asks for it every 2 s during a knowledge build: 270 to 460 ms of the server's own time with 2 projects (once 565 ms), 570 to 630 ms with 3, and 850 to 1210 ms with 9.
17. **The wizard's Analyse waits out the whole knowledge build.** With the maps on, the done card's Analyse stays greyed until the build ends: 69 s for a small repo in the 2026-12-10 browser pass, where with no maps it could be pressed at 2.9 s. Beside it the card says only *after the knowledge build*, not that the build holds the project's folder, or how long it takes. The wait itself is meant: a click during the build would be refused by the folder lock (`building` in `app/projects/analysis.tsx`, older than `feature/deferred-answers`). The branch made it show by ending the wizard before the build (B3). No code change was made: a known problem for Alex.
19. **A card's run that ended done with no workspace says *run done: land it*** (found by Batch 6, 2026-12-14). `runLine` (`app/projects/board-model.ts`) links such a run to the run page, since there is no workspace to land, but keeps the words. A card's Start always makes a workspace, so only a run linked some other way meets it. Say *run done* there.
20. **The run page's lost-connection banner is no live region** (`app/runs/run-view.tsx`), so a screen reader doesn't announce it. The inbox's banner has `role="alert"`.

## Test suite

What the test files themselves leave for later, found on `feature/deferred-answers` (2026-12-10).

- **Runs cut off in tests can leave folders in `/tmp`.** A run's own temp folders sit in `/tmp` itself on macOS and Linux, not `TMPDIR`, to keep a Unix socket's path short (`runTemp`, `packages/cli/src/ask/broker.ts`), so `scripts/test-temp.mjs` doesn't take them. A run removes them as it ends; one a test cuts off may not. Not counted: other sessions use `/tmp` too.
- **A test file run on its own still leaves its temp folders.** `pnpm test:packages` and `pnpm test:app` give each test process a temp folder of its own, removed as it exits (`scripts/test-temp.mjs`, since Batch 7), but `node --test <file>` alone loads no such clean-up, and most older test files don't remove what they make. Add `--import ./scripts/test-temp.mjs` to such a run, or an `after()` to the file, if the leftovers bite.
- **The inbox dismiss test in `runs-cli.test.ts` fails now and then** (seen 2026-12-16): it checks the output doesn't mention run `r1`, and the output names the test's random temp folder, which can contain `r1` (`lr-runs-cli-7r1jUU`). Match the run's row, not any `r1`.
- **The open pull request test can time out on this Mac** when its file runs together with others in one `node --test`: macOS's first-launch check (`syspolicyd`) stalls the first start of a new program. `pnpm test:packages` passes.

## Deferred fixes review

What Alex should look at from `fix/deferred-batches-1-3` (2026-12-08/09): the rulings Claude made on his behalf while building and reviewing it, and the checks no one has run. Remove an item once it is reviewed or done.

### Rulings to review

Each says what was decided, why, and what it costs if wrong, in the order they were made.

1. **Task 23 stops only `lr-run-flow`'s own process, not its process tree, on every platform**. The plan's constraints say a tree on Windows stops through `killTree`, but the point was to let a `git worktree add` it waits on finish. If wrong: on Windows, a start that goes quiet leaves its git or Docker child to finish on its own.
2. **Task 22 gave Task 2's new stop call, for an OpenCode server still starting, the process-group stop too.** If wrong: a stop while OpenCode's server starts would leave that server's background children running.
3. **Task 14: a `###` under a `##` that has its own text stays part of that task's body**. The triage said to read `###` headings as tasks, but that would turn sections like *Notes* into tasks. If wrong: such a `###` task isn't split out; nothing is lost.
4. **Task 2's Windows TEMP/TMP test fix went in with Task 5**, which edited the same test file for lint. If wrong: only that test's isolation on Windows.
5. **From Task 4 on, each commit's co-author line names the model that wrote it**; Tasks 1–3 keep Opus 5.5, as history was not rewritten. If wrong: mixed attribution lines, cosmetic.
6. **Lint keeps `argsIgnorePattern: '^_'`**, the repo's convention for parameters a stub must accept; the alternative is a `void` line per parameter. If wrong: lint lets any `_arg` through.
7. **Task 9 removes `host.json` on the two early refusals without checking that it still holds this run's pid.** The plan asked for the check, but the run lock is held by this pid before the pin, so nothing else can have written it. If wrong: a refused run could delete another process's `host.json`, which needs a second process inside the lock.
8. **Task 14: a `##` with no text but an id block (`{#id …}`) stays a task, and its `###` headings are tasks too**. Dropping it would lose a board item and leave `parent=` pointing at nothing; the documented epic shape has no `###` and is unaffected. If wrong: a group heading someone tagged with an id shows up as an empty task, visible and deletable on the board.
9. **Task 17's removal of the `data-open:`/`data-closed:` styles was reverted whole**. They were in use: shadcn's variants match Radix's `data-state`. The entry that called them dead was removed as wrong, not as fixed. If wrong: nothing visible.
10. **Task 21: the server's signal hook stops clones, then, if it is the only listener, removes itself and sends the signal again**, so it never swallows Ctrl+C. If wrong: Ctrl+C on `pnpm dev` leaves a clone running, or a quit during startup leaves the server running.
11. **Task 22: one shared registry for the process groups that must end with the server**: host agent CLIs and clones (`endWithProcess` and `endChildren`, `packages/adapters/src/exec/terminate.ts`). Only the server hooks SIGINT and SIGTERM, and `lr-run-flow` is never registered, as runs outlive the server. If wrong: a second registry appears, or a model-listing CLI is missed on Ctrl+C.
14. **Task 23's tests wait up to 10 s instead of 3 s**, because starting a process took up to 8 s under the full suite; both tests still fail against the old code. If wrong: a failing run takes 7 s longer.
15. **The final review's 14 "drop" verdicts were accepted**: style, report-only, hidden by the exit hook, older than the branch, or harmless. If wrong: a small style or test-coverage gap stays.
16. **The 14 items the final review declined to judge were taken as older than the branch or outside its tasks**; one, no time limit on the app's requests, was recorded (since fixed by Batch 6). If wrong: an older gap stays unrecorded.
17. **One round of fixes took all 22 findings of the final review**, two of them recorded instead (a quick retry picking up a worktree still being made, and a group heading with only an HTML comment), with the documentation pass and both browser findings (run routes say why they failed; the 1280 px tab strip, recorded). If wrong: a wider round to re-review.
18. **The re-review's five small items and the "0 flows" finding went into one last commit with no further review round**: comments, wording and Deferred Work rows. If wrong: one small commit landed unreviewed.
19. **`unstable_rethrow` was left out of the run routes' error wrapper** ([[#App pages]] item 4). A real `next build` showed no error, and neither import spelling works in both the app's tests and the build. If wrong: a later run route that calls `notFound()` or `redirect()`, or gets prerendered, answers a 500 instead of Next's own response.
20. **The OpenCode model-listing bug found at the finish was fixed on this branch, not only recorded**. Batch 1 is about a test suite that tells the truth, and the bug was real in the app; the fix had its own review. If wrong: one more small change outside the plan.

### Checks no one has run

1. **Windows, for Tasks 21–23**: clones and agent CLIs in process groups of their own, the server's signal hook, and a start the page gives up on. [[#How to check a Windows fix]] says how.
2. **Ctrl+C in a real terminal with the real agent CLIs.** The checks sent SIGINT to the dev server's process group, with stand-ins for `gh` and `opencode`.
3. **Quitting the desktop app while a clone runs.**
4. **The tooltip's and the sheet's exit animations.** A headless browser has no hover, and a sheet's close was not seen.

## Deferred answers review

What Alex should look at from `feature/deferred-answers` (2026-12-09/10): the calls Claude made on his behalf while building, reviewing and sweeping it, the checks no one has run, and what is worth knowing. Remove an item once it is reviewed or done.

### Rulings to review

Each says what was decided, why, and what it costs if wrong. They are grouped by area, the ones that reach your users, data or money first. Left out: the process rulings (which findings joined a fix round, which model reviewed, how commits were grouped, when each pass ran), because they decide nothing a person sees.

**Money**

1. **A step's cost is the higher of the proxy's count and its CLI's report, never the sum** (D7): both count the same calls. If wrong: a step whose two counts each miss different calls is charged a little too little.
2. **The proxy's budget stop covers Docker runs only** (D7): Trusted, OpenSandbox, Ollama and a box with its own real key go around the proxy. If wrong: those runs overshoot as far as each CLI's own cap lets them.
3. **On an over-budget stop where an agent parks, the proxy isn't told the budget is spent** (D7): the agent may spend during its park grace to save its place, which costs less than redoing the step. If wrong: the run overshoots by what it spends in that grace.
4. **An answer naming an unpriced model is priced at the dearest model the request named** (D5): erring high pauses early. If wrong: such a call is booked above its price.
5. **A `stream` that isn't true or false is refused** (D5): OpenRouter might stream `1` without usage. If wrong: a client sending `1` is refused; neither CLI does.
6. **16 metered calls at once per run; the 17th gets 429 with `retry-after: 1`** (D5): the smallest bound on the proxy's memory. If wrong: busy runs slow down; whether the CLIs retry the 429 is unverified.
7. **The meter reads at most 2 Mi characters; a bigger answer books $0 at the proxy** (D4): that covers about 128k output tokens, and the CLI's report stays the floor. If wrong: a box aiming for a huge answer pays only what its CLI reports.
8. **A step's tag rides in the address path, not in a fake key** (scan, D6): a path in `ANTHROPIC_BASE_URL` is a known pattern. If wrong: Claude steps in Docker fail at their first call.
9. **An ended step's tag gets 403** (D6): a box that outlives its step can't keep spending. If wrong: nothing known.
10. **A metered body is sent on as the proxy parsed it** (D5): a repeated key can't fool the meter. If wrong: an integer above 2^53 in a body loses digits.
11. **No clamp on a forged far-dated `costAt`** (D1): whoever can write `state.json` can already zero a cost. If wrong: a forged date moves spend to another day or month.
12. **A run folder name with no time counts in the current month** (D2): the safe side. If wrong: an odd folder counts against this month's cap.
13. **After *Start anyway*, a run crossing into a new month has no project cap until it pauses** (D2, Q4 a). If wrong: one run spends past the new month's cap.
14. **No `--runs-dir`; the app passes its runs folder to the runs it starts** (D3): `LAMPROOM_RUNS_DIR` already names another folder. If wrong: nothing for the app.
15. **A folder named with `LAMPROOM_RUNS_DIR` stays uncounted unless the app reads it** (D3, Q5 b). If wrong: its spend misses the cap; the command warns.
16. **Lamproom waits 5 s at most for each proxy answer; a late `allow` stays, a late `forward` is closed** (S1): a silent proxy can't hold a stop. If wrong: a gate-allowed host stays reachable, and spend after a given-up flush misses the step's cost.
17. **The analyst runs on what Settings → Internal steps names, nothing else** (B4, Q6; reversed by Alex 2026-12-17: an approved local or free model no longer replaces a Claude Code setting). For a free analysis, set it to OpenCode. If wrong: an Ollama user who left the default pays Claude for the analysis.

**Your code, commits and git**

18. **A step's work is committed when it ends, whatever its exit status, never when stopped, interrupted or parked** (F1): a failed step's edits are what the rework starts from. If wrong: broken edits sit in a commit.
19. **A Trusted step its own CLI budget cap cut off is committed** (F1), as the docs say. If wrong: half-done work lands in a commit.
20. **Steps running at once share a commit** (F1): they share a worktree. If wrong: one step's commit holds another's partial work.
21. **Step commits are unsigned; Land's commits and the base's tick are signed as you set** (F1, F7): an unattended commit can't wait on a prompt. If wrong: a repo requiring signatures rejects the task branch's pull request.
22. **The step commit leaves out `.lamproom` with a glob pathspec, on top of `info/exclude`** (scan, F1). If wrong: nothing known.
23. **A run under `<repo>/.lamproom/worktrees/` counts as a workspace run, `--workspace` or not** (F1). If wrong: a `--folder` run on a task worktree is committed too, as documented.
24. **A worktree folder with no gitfile of its own is refused, never sent to the main repo** (F1): else a box could aim host git at your checkout. If wrong: a damaged worktree needs repair by hand.
25. **Every host git call runs with submodule recursion off** (F5): a planted submodule's config ran on the host during a push. If wrong: a repo that recurses into submodules does it by hand.
26. **No hooks for Lamproom's own git, but no flag on `gh repo clone` or the library's git** (A2, Q19 a): on a clone the flag would be written into the new repo's config. If wrong: a hook your global git settings name can run during a clone or a library fetch.
27. **Only absolute `PATH` entries are searched for Lamproom's git, what git starts and a Trusted agent's CLI; Windows unchanged** (S1). If wrong: a relative entry someone relies on for git is ignored.
28. **The snapshot is a git tree with no branch, kept at least two weeks by git's default, taken before agent steps only, never stopping one** (C6, Q1 b). If wrong: a snapshot git cleaned up after two weeks, or one that failed, can't undo a wipe.
29. **The snapshot includes untracked files but not the run's folder or the runs folder** (C6). If wrong: big untracked files are hashed before each step.
30. **Each run keeps its own snapshot index** (C6): a shared one collides on its lock. If wrong: each run hashes the folder from scratch once.
31. **The restore hint prints `<snapshot>` literally, once; each step's line ends with its own** (C6). If wrong: you copy the sha from the step's line.
32. **The pinned git folders win over a caller's `GIT_DIR` or `GIT_WORK_TREE`** (C5). If wrong: nothing known.
33. **A tick commits that one file by a literal pathspec, leaves nothing staged on failure, skips non-UTF-8; page and terminal share the after-land step** (F7). If wrong: a tick is skipped where a looser rule would make it.
34. **Ticks go on the base after Land, and on the task branch before a push** (Part F). If wrong: a declined pull request keeps its tick on the task branch only.
35. **The stack's checks and Update name task branches in full; a failed start deletes only its own branch** (S2a). If wrong: nothing known; the short names left are in [[#Known problems]].

**Answers, memory and trust**

36. **No answer broker; `lr-runs answer --answers` stays** (scan, C9): a broker closes one of six ways in. If wrong: a Trusted agent can still answer for you (question 23).
37. **No Trusted chip on runs; the Trusted choice and the docs say what it means** (C9). If wrong: a run's page doesn't remind you its agents ran as you.
38. **Memory takes answers from `state.json`: parked answers yes, gate decisions and approvals no, no log fallback** (C7, Q17.1). If wrong: runs paused before the update keep no earlier answers.
39. **A question with id `note` is left out of memory** (C7). If wrong: an agent question named `note` isn't kept.
40. **A parked run forks only on its first pick-up and its automatic retries; later pick-ups replay with the answers** (C4, S2c, Q15 b). If wrong: a later pick-up redoes pre-question work, never a dead end.
41. **The start-over fallback runs only when the first launch spent nothing** (C4). If wrong: a resume whose session is gone after spending fails instead.

**Runs and artifacts**

42. **Artifacts are copied at every end, a pause included; not on a crash, and not back on resume** (C3, Q14 a). If wrong: a crashed, then cleaned-up run loses its artifacts.
43. **A kept file the agent deleted is dropped; an empty or missing live folder keeps the copy** (S2c). If wrong: an emptied artifacts folder still shows the old copy.
44. **The designer's version is recorded only after the file's record works** (C2, Q16 b). If wrong: History has a gap until the next good save.
45. **Worktree runs get the maps by tier: Serena and the report here, the report only in a box** (B6, Q7 a): Serena in a box would see untracked files, `.env` included. If wrong: boxed worktree runs miss Serena.
46. **The draft-mode limit is 30 minutes, only for AI steps with no `timeout_minutes`** (C1, Q13 c). If wrong: an honest slow free-model step is cut and waits at a gate.
47. **Not done counts toward "failed the same way" whatever its note** (C8, Q17.2). If wrong: two different reasons are flagged as one failure.
48. **The app check reports a redirect to another site without following or failing it; it follows 5 inside the app** (F12). If wrong: an app that sends every page away passes.
49. **The app's process group ends with the check; a watchdog on macOS and Linux, none on Windows** (F12). If wrong: a killed check can leave the app running on Windows.
50. **In a box the app check runs from read-only code with a base64url argument; OpenSandbox refuses app steps** (F13). If wrong: OpenSandbox projects can't use the app step.
51. **`run_app`: between check and review, offline, 3 shared attempts, a fixed 120 s wait, fails at 400, passes without `app:`** (Part F, F14). If wrong: an app needing the network or more time fails the step.
52. **What a check or app step writes that `.gitignore` misses is committed by the next AI step** (F14). If wrong: build output lands on task branches until question 24 is answered.

**The board, landing and pull requests**

53. **A pull request opens as a draft, only on your click, with your own logins** (Part F). If wrong: you mark it ready by hand.
54. **The Untrusted refusal lives inside `openPullRequest`** (scan, F5): every caller gets it. If wrong: nothing known.
55. **A `.github/` change needs your tick on every push; checked from the merge-base, a move counted as both paths** (F5, F6). If wrong: a stacked task's refusal names its parent's files too.
56. **The push goes only to the project's own GitHub repo, checked against every push address of `origin`** (F5). If wrong: a fork-based workflow can't push from Lamproom.
57. **A stacked task lands after its parent; a parent landed outside Lamproom counts; one changed after landing lands again** (F10). If wrong: a parent merged on GitHub and changed on the base blocks the child ([[#SDLC flow]] item 11).
58. **`--from` needs `--workspace` and a task branch; an existing workspace ignores it** (F9). If wrong: you remake a workspace to restack it.
59. **Builds on greys out busy, dirty or broken workspaces in the page only** (F11): the terminal refuses them at start. If wrong: nothing known.
60. **The SDLC review compares a stacked task with the branch it tracks, and may run `git rev-parse`** (F11). If wrong: nothing known.
61. **A finished run sends its card to Ready for human; Land finishes every linked card, wontfix too; only Start links** (F2, F3). If wrong: a wontfix card you landed is marked done.
62. **The card links `/runs?run=<name>`** (F4): there is no page for one run. If wrong: nothing.
63. **Promote, demote and `task_types` are written up as not built** (F4). If wrong: they wait.
64. **A box already ticked is left without a note** (S2b). If wrong: a box ticked by hand isn't mentioned either.

**Jira**

65. **One comment per Jira task, on land or a new pull request, only on the site it came from** (F8). If wrong: a task imported before sites were recorded is still commented on.
66. **Sign in with Atlassian asks for `write:jira-work`** (F8). If wrong: sign-in fails until the scope is added (see [[#Questions for Alex]]).
67. **A Jira address must be exactly `https://<site>.atlassian.net`** (E11): it closed a token leak. If wrong: a `*.jira.com` site, if any are still in use, can't save a token (question 25).

**Terminal commands and imports**

68. **`--help` and `-h` exit 0 everywhere; `lr-clean-workspace` is gone with no alias** (E1, E5). If wrong: a script calling the old command breaks.
69. **`lr-workspace` refusals exit 1; a bad task id exits 2** (E5). If wrong: a script expecting 2 for a held workspace misreads it.
70. **A running import refuses a terminal start with exit 1 and doesn't wait** (E10, E11). If wrong: scripts retry by themselves.
71. **An import's owner is gone after an hour, whatever its pid** (E9): a recycled pid would block imports for good. If wrong: a real hour-long import is failed.
74. **`set --trust` prints the tier's warnings; `add --trust` doesn't** (E7). If wrong: adding a Trusted project from a terminal shows no warning.
75. **Counts agree in number ("1 memory")** (E8). If wrong: nothing.
76. **Git below 2.38 is a warning, not a problem that stops runs** (S2a): only landing needs it. If wrong: a land gets git's own error.
77. **Hints and page commands keep POSIX quoting, documented for cmd.exe** (S2a). If wrong: commands pasted into cmd.exe fail.

**Projects, the wizard, the address and the desktop app**

78. **Port 5267, address `http://127.0.0.1:5267`** (A1, Q20): uncommon, and the key cookie's origin matches. If wrong: links show the IP; Windows may reserve the port.
79. **The exact old default reads as the new address, without rewriting `settings.json`** (A1). If wrong: nothing.
80. **The quit dialog lists the runs this app started, which quitting stops, and says how many others keep going; no "keep running" button** (A3, Q12): a run from a terminal or another server doesn't watch the app. If wrong: you can't quit the app and keep its own runs going.
81. **An existing Scratch project is left alone** (B1, Q9). If wrong: you remove it yourself.
82. **A new Windows project records Trusted as its own setting** (B2, Q21 b). If wrong: it stays Trusted after Windows sandboxes arrive.
83. **The analysis waits for the maps; no percentage; the maps line only when a map is on** (B3, Q8 a). If wrong: big repos are analysed later.
84. **The wizard's box is a native checkbox; `/settings/llm-providers` redirects to its first page** (B5). If wrong: cosmetic.
85. **Only the wizard's done card promises an analysis; Analyse stays greyed for the whole knowledge build** (S2b, S2d). If wrong: nothing known for the promise; with the maps on, the build takes about a minute ([[#App pages]] item 17).

**Added after review: the board and landing**

86. **A card's run has ended when it is done, failed, dismissed or its folder is gone; dismissed by the inbox's rule** (F2, F3): the `dismissed` file must be at least as new as `state.json`, so a resume makes the run live again, and a run with no `state.json` and no live host counts as failed. If wrong: the board and the runs page disagree on such a run.
87. **Each land is recorded in git config, with `git merge-tree` as the fallback for lands made elsewhere** (F10): the record holds while the base keeps the land and the branch stays put. If wrong: a parent landed outside Lamproom and then changed on the base can block its child ([[#SDLC flow]] item 11).

**Added before the merge: Claude's prices**

88. **Claude is priced per model, by its whole id, at Anthropic's list prices of November 2026, cache reads included** (price fix): the Docker proxy's count now holds budgets and the monthly cap, so the family prices of the older models paused runs early and refused Fable and Mythos. If wrong: a model counts at the wrong price until its entry in `CLAUDE_PRICES` is fixed.
89. **An id the list doesn't hold gets the newest price of the family it names** (price fix, after review): the CLI's alias, such as `opus`, runs the newest model, and a new point release such as a made-up `claude-opus-5-6` more likely costs what the newest does than what an older generation did. A first version matched by part of the id, so `opus-5` would have priced that point release as Opus 5, a quarter high and never corrected. If wrong: a newer model that costs more counts low until its step ends, when the CLI's own figure sets the cost right ([[#Cost page]] item 3).
90. **Haiku 5.5's rate for a prompt over 100K tokens counts that prompt's cache reads and writes, and covers the whole call** (price fix). This follows Anthropic's long-context billing; the model notes say only "a prompt over 100K tokens". If wrong: the proxy prices a call near the line at the wrong rate.

### Checks no one has run

1. **Jira, once the Atlassian app is updated** ([[#Questions for Alex]]): sign-in on port 5267; one real comment on a land; one on a new pull request, with a working link; and a second push that adds none.
2. **One real GitHub pull request** from the Land page, with your own git and `gh` logins.
3. **One Docker run each with Claude and with OpenCode,** to confirm both accept the step's tagged address (the tag is a path in the address the box gets), that a spent run's 402 stops the agent, and whether each retries the proxy's 429 `too many model calls at once`.
4. **Inside a Docker box:** that `localhost` reaches the app over IPv4 and IPv6, and a real dev server's memory and process count within the box's limits. A real box did run the app step in the browser pass, with a small Node server.
5. **The desktop app's quit dialog,** on macOS (Cmd+Q, the close button, Cancel; Cmd+Q twice shows one dialog; Cmd+Q while the server lists a run as `null`) and on Windows (the close button, Alt+F4, Cancel). Also a run started from a terminal with `pnpm lr-run-flow` while the app runs: alone, it brings no dialog; next to one of the app's runs, the dialog counts it as going on; and it is still running after the app quits. It was written from Electron's documented behaviour; the desktop app wasn't run.
7. **Windows,** where nothing of this branch has run. [[#How to check a Windows fix]] says how.
   - That Windows reserves no port range holding 5267: `netsh interface ipv4 show excludedportrange protocol=tcp`.
   - The app check: Git's `sh` for the step, `taskkill` through MSYS `sh`, Ctrl+C, the base64url argument through MSYS, and the missing watchdog when the check is killed. Also a Trusted project's app step on the host.
   - Quitting the app, which ends its runs with `taskkill`.
   - That clones still get the whole `PATH` (S1 changed it on macOS and Linux only).
   - The hints and page commands, which quote the POSIX way that cmd.exe doesn't read.
   - The pull request push: Git Credential Manager's window kept shut, `plink`, an unquoted ssh path with spaces, and `rmSync` hitting EBUSY.
   - Backslash paths, such as `docs\BACKLOG.md`, reaching git for a backlog tick.
   - `lr-import jira-login`'s hidden prompt, and Ctrl+C in `lr-import`.
   - Keeping a run's artifacts, which sets file times with `lutimes`.
8. **Import, pressed in a browser.** The import dialogs are gone since the merge with dev; imports start from Settings → Task source and the wizard's Tasks step. Start one there while another import of the project runs (from `lr-import`, say) and check the page says *An import of this project was already running … yours was not started*.
9. **`pnpm test:live`,** not run on this branch. (`pnpm build` passed after the final review's fixes.)
10. **The Costs page's spend by day, with real spend.** No run in the browser pass spent anything, so it only loaded `/costs`. A run spread over two days should show its cost on both, and the project's week and month figures should count the same days.

### Worth knowing

- **Fixed on the way, worth a look:** a Jira token leak (an address like `https://x@evil.example` passed, E11); a box-planted submodule's config running on the host during a push (F5, verified); host git calls a box could aim at your own checkout by deleting a worktree's gitfile (F1); and backlog ticks that could have swept in other changes (F7).
- **`--allow-shell` takes broad prefixes** from a terminal, such as `git` ([[#Saved shell rules and the guard]]).
- **`node --test` reads `[id]` in a path as a glob,** so pass a route's test file with its brackets escaped.
- **A bisect that lands on d61eeb6 sees one failing test;** the commits after it pass, and history wasn't rewritten.

## Batch 1 review

What Alex should look at from `fix/deferred-b1-run-engine` (2026-12-14): the calls Claude made on his behalf and the checks no one has run. Remove an item once it is reviewed or done.

### Calls to review

1. The runs-folder refusal is for Docker runs only; a host run whose runs folder is the repo still runs.
2. An app check `command` keeps tab and newline; `\r` and other control characters are refused.
3. `refusalLine` falls back to the last line when every line starts with `-- `.
4. "waits its turn" prints once per run that waits; an automatic retry prints it only when no run of its attempt has, a Retry at a gate or a pick-up after an answer prints it again.
5. Flow versions are keyed by real path; history saved under a link path starts again at v1 once.
6. A `state.json` that can't be read still reads paused, not failed.
7. What a check left behind gets SIGKILL 5 s after its stop, or at once when the host exits.
8. A check's `output` log lines stop at 1,000,000 characters a run, then one line says the rest is left out.
9. After a mid-run queue failure the run warns once and claims go through uncapped.
10. SIGHUP's re-send on Windows is unchecked. On macOS a `nohup`'d server already died on SIGHUP before the hook (Node resets signals at start); the hook only ends its clones first.
11. The resume line for a step that couldn't start on its earlier session reads `it could not start on its earlier session (<why>); it starts over with your answers`.
12. `--resume` clears stale `stop`, `pause` and `stops/` files; the watch no longer clears them.
13. A refused rename is retried on EPERM, EBUSY and EACCES for up to 0.8 s, blocking the host meanwhile.
14. An answer given as a run parks is kept only when its batch is all the run parked on.
15. An answer to an agent's question that a Stop or Ctrl+C parks is not kept; `--resume` asks again.
16. A page answer file that is whole when its question is taken down counts, gates included: a gate answered as a Stop or Pause comes in is decided as the flow ends.
17. A Stop or Pause that throws while the host carries it out prints a warning instead of ending the host; the Pause writes `host.json` last.

### Checks no one has run

1. **Windows:** the stop and pause file retries, the rename retry, SIGHUP, and the check's process group (the SIGKILL-at-exit path is macOS and Linux only).
2. **A real OpenCode server** for the Stop while its event stream connects: only the fake server was used.
3. **The runs page in a browser** for a check's live `output` lines and a run that reads failed.
4. **No test** of a gate, or a question the run had parked on, answered in the same moment as a Stop, Ctrl+C or Pause (calls 16 and the Run engine gaps 12 entry); read from the code only.

## Batch 2 review

Built on `fix/deferred-b2-egress-proxy` (2026-12-14): the Docker egress proxy and its meter.

### Calls to review

1. **Timeouts: 10 s to connect, 10 minutes idle** on a tunnel and on a model call. Ten minutes outlasts a slow non-streaming answer (Anthropic's own SDK waits that long). If wrong: a stalled call holds one of the run's 16 metered slots for up to 10 minutes, or a model that thinks silently for longer is cut and the step fails or retries.
2. **A BYOK call books OpenRouter's fee plus the provider's charge** (`cost` + `cost_details.upstream_inference_cost` when `is_byok` is true). OpenRouter's docs say `cost` is what your OpenRouter account is charged, and its BYOK page says that is 5% of the usual price, so the rest is billed to your own provider key. If wrong: a BYOK run's budget counts money that never left your OpenRouter account.
3. **The answer's `usage.cost` replaces the table's price whenever it is there,** lower or higher, on the OpenRouter route only. If wrong: a run whose OpenRouter answers carry a wrong `cost` is counted wrong; the CLI's own report stays the floor.
4. **At most 64 fallback models** in OpenRouter's `models`; a body with more is refused (403). If wrong: an agent that sends a longer list fails its call.
5. **A late spend line adds only what moves the step's booked cost,** which is the larger of the CLI's report and the proxy's total; it also moves the run's `costAt` to the late line's time. If wrong: a late line in a new month moves that run's whole cost into the new month.
6. **The `inbound` line is written for a wrong or missing token only,** not for a name that is not a box of this run or a box that doesn't answer. The entry asked for the token; the others are this machine's own mistakes.

### Checks no one has run

1. **OpenCode's cold start (`OPENCODE_DISABLE_MODELS_FETCH=1`)** was not tried: it needs a real OpenCode step on OpenRouter with Alex's key. Its entry in [[#Docker egress proxy leftovers]] is unchanged.
2. **A real OpenRouter answer's `usage.cost`** ([[#Real runs]]).
3. **The timeouts in a real Docker box:** tested on this machine only, with a short idle time.

## Batch 3 review

What Alex should look at from `fix/deferred-b3-isolation` (2026-12-14): isolation, trust and the code maps. Remove an item once it is reviewed or done.

### Calls to review

1. **A task workspace's run reads all of `.lamproom.yaml` from the base branch, `app:` included**, not only the check command and the limits.
2. **The base branch is the project's `baseBranch`, else the checked-out `HEAD`; one that isn't a commit refuses the run.**
3. **`hostCommand` (an agent CLI's lookup) still keeps `PATH` entries under the repo**; only `absolutePath` drops them.
4. **The planted `.git` scan warns and removes nothing, only after runs with Docker boxes, and skips `node_modules` and submodules.** A nested clone is still named.
5. **`flow.json` pins signed before 2026-12-14 still resume** by their old signature, only for runs whose folder name says they started before that day, and are signed again with their run's name when they do.
6. **The maps folder of a project with both maps off is removed by the scheduler (within 10 minutes), not when the setting is saved.** Never while `settings.json` falls back, nor while any lock is in the repo's folder or a task worktree's.
7. **A clone's build deadline counts only time out of the queue**, so a build queued again and again has no bound.
8. **Forgetting one note rewrites the old `.imported` file to the notes still kept**, so earlier forgets, replacements and drops leave it too.
9. **The "must be an object" branch in `app-settings.ts` is now live, not deleted**: it is the warning the entry asked for.

### Checks no one has run

1. **Windows:** the guard's `~\` (marked in [[#Smaller Windows gaps]]); `absolutePath` is unchanged there.
2. **A real Docker run** that plants a `.git`: the tests use stand-ins for Docker and the agent.
3. **A real knowledge build** refused for tracked `.lamproom/` files, and the maps folder removed with both maps off, on a real project.

## Batch 4 review

What Alex should look at from `fix/deferred-b4-imports` (2026-12-14): imports, the task source and Jira. Remove an item once it is reviewed or done.

### Calls to review

1. **The Jira project list stops at 10,000 projects**, counted as they arrive, whatever page size Jira uses. If wrong: a larger site lists only the first 10,000.
2. **A file from this machine is recorded in a new column, `task_sources.from_machine`** (migration `0009_task-source-from-machine`), and the page reopens it with *on this machine* picked and no file chosen. If wrong: a migration later batches number after.
3. **Task source 6: the Settings list is labelled *in the checkout*,** not changed to list the base branch, because an import reads the checkout's file. If wrong: one label and one route.
4. **A file list cut short lets a typed path through Continue,** checked only by its preview ([[#Task source]] item 21). If wrong: a typo in a very large repo is caught after the clone.
5. **No retry for a file list that failed**: the Tasks step says to pick a file on this machine. If wrong: one button.
6. **`docs\backlog.md` passes the browser's check**; the server says whether it exists. If wrong: a Windows-style path fails only at import on macOS.
7. **Task source 12 was closed with no code change**: `readJira` catches every error, so there is nothing to redact. If wrong: a later `readJira` that throws reaches those routes unhandled.
8. **Any question the importer asks gives the import up at once**, not only a gate. If wrong: an importer that would ask is never answered.
9. **The GitHub start got the same watch as Jira's** (App pages 18 named Jira only).
10. **Only HTML comments are skipped** when looking for a group's first child; a `<div>` stays the `##` task's text.
11. **`.env.local` is the repo root's, and `lr-workspace` reads it too**, for the Jira comment a land or a pull request makes. It is read only when a refresh needs the secret, and never put in the environment, so no run, git or `gh` the commands start inherits it.
12. **`jira-logout` also removes an OAuth client secret saved on the Jira page**, as Disconnect does.
13. **A refresh error is never quoted but `fetch failed`**: `lr-import jira`, the app's Jira import and preview, and the Jira notes all print one fixed text (`refreshFailure`); the app's Jira count and project list also redact the client secret.

### Checks no one has run

1. **The Tasks step and Settings → Task source in a browser**: the *listing the repo's files…* wait, the failed-list line, *the first 500; type a path for another*, *markdown files in the checkout*, and a machine file reopening. The wizard asks GitHub, so this batch didn't open it.
2. **A Jira site with more than 100 projects**, and a real OAuth refresh with the secret only in `.env.local`, from `lr-import jira` and from a `lr-workspace land`. Owed with the other Jira checks ([[#Task source]] item 4).
3. **A real importer run stopped for its time or a question**: tested with a stand-in run only.

## Batch 5 review

What Alex should look at from `fix/deferred-b5-commands` (2026-12-14): the calls Claude made on his behalf and the checks no one has run. Remove an item once it is reviewed or done.

### Rulings to review

1. An empty `--flow` or `--base-branch` removes the value; an empty `--name` exits 2.
2. The sandbox limits' upper bound is this machine's memory and CPU count, checked when a limit is written, never when a committed file is read.
3. A git that can't read the repo counts as the file not committed.
4. `lr-project forget` with a short id finds the project first, so `forget nope abc` exits 1.
5. `lr-library add`'s clean-up warning goes to stderr.
6. The base branch reaches agent steps as a preamble line, not an env variable; shell steps get nothing.
7. The SDLC review prompt names the project's base branch, falling back to the branch the task started from.
8. A stacked task's commit list and diff compare with its parent; the base commits, the overlap check and the `.github/` check stay against the base.
9. Old commit folders are deleted on install only, and a failed delete is ignored.
10. A preview is stale after any change to the plugin's row since the fetch.
11. The hooks mark covers LSP servers and front matter `hooks:`, and reads *Ships hooks or LSP servers*.
12. A broken database during Save is a warning on the `skill` field.
13. `lr-doctor` reads the library as a run does; a broken database is its data error.
14. Three `lr-workspace` tests skip on Windows.
15. The runs-folder warning compares real paths.

### Checks no one has run

1. **The Land page's new labels and the Library page's hooks wording in a browser.**
2. **The push time-out on Windows.** There `hostGitAsync` doesn't start git in a group of its own, and the kill is a tree kill; the test is POSIX-only.
3. **The SDLC flow with a project whose base branch isn't `main`.**

## Batch 6 review

What Alex should look at from `fix/deferred-b6-pages` (2026-12-14): the app pages and the desktop app. Remove an item once it is reviewed or done.

### Calls to review

1. **Every page request gives up after 5 minutes** and names the request that didn't answer (`request` in `app/flows/api.ts`). Long enough for a slow clone or import step; the pages that poll start the next request anyway. A land, pull request, update or clean-up that runs out says the server may still be doing it, to check before trying again. If wrong: a request that may rightly take longer reports a timeout.
2. **The pull request box and its Push button can't be used while the run's review loads**, so the review can't overwrite what you typed. If wrong: a second or two of a box that refuses keys.
3. **The board's run line has an icon per run status**: Play (starting, running), Clock (queued), Hand (waiting on you), Pause, GitMerge (done) and CircleAlert (failed, dismissed).
4. **Board columns shrink to 176 px**, from 226 px, so six columns fit a 1280 px window beside the sidebar.
5. **The app-wide budget, memory, knowledge and draft pages got intros of their own**, and the memory summary now reads *runs remember facts about their project's code*.
6. **The designer keeps and shows a docker sandbox's `egress`**: it used to drop it on any edit (found by Batch 6). Env shows for docker only and Credentials for opensandbox only, as the loader allows.
7. **A `sandbox:` that isn't a mapping is kept as written**, a YAML list included, with a note in the designer, until you pick a runtime; the check names the problem.
8. **The desktop app asks before quitting when it can't read its server's list of runs**, and says so, instead of quitting.
9. **The desktop window allows clipboard writes for the app's own origin only**, asked or checked, and refuses `<webview>` and every other permission.
10. **A route answers `null` for a missing artifact when asked with `optional=1`**, so the Land page no longer logs a 404 for a run with no review.
11. **Restore with an unsaved edit asks once.**
12. **`inProject` is gone**: the board, the project page and the sidebar count a run under the project the server says owns it (the innermost one).
13. **A long task key wraps on its card** instead of overflowing (found during the browser pass).
14. **Batch 6's item 18 (a re-asked parked question keeps its card) was left**, since its fix runs through the park path Batch 1 was changing ([[#Inbox]]). Checked again after Batch 1 (`fix/deferred-b6-item18`): the fix would also change what Slack shows, so it is now question 27 in [[#Questions for Alex]].
15. **`GET /api/runs` lists the runs with no owner when the projects list can't be read**, instead of answering 500, and looks a folder's owner up once per request (found by the review). If wrong: during a damaged `projects.json`, the board and project pages show no runs as theirs rather than an error.

### Checks no one has run

1. **The Electron window and quit dialog in the real desktop app**: the redirect guard, the webview refusal, the clipboard permission, and the dialog for an unread list. Only the unit tests ran.

### Worth knowing

- **Two package tests failed once under the load of parallel suites** and passed alone: *an app that never answers fails after the wait* and *a parked step's work is left in the worktree too*.

## Batch 8 review

What Alex should look at from `fix/deferred-b8-windows` (2026-12-14, cut from `integration/deferred-batches` at `cd25666`): four Windows fixes made in code, none run on Windows. Each entry stays in the list, marked *Fixed in <commit>, unconfirmed on Windows*. Remove an item once it is reviewed or done.

### Calls to review

1. **On Windows, `hostCommand` throws `ENOENT` for a bare name not on PATH**, which every git call and agent CLI start goes through, instead of a new return shape. If wrong: an agent step's start on a machine without its CLI fails by a throw, not an `error` event; that path hasn't run.
2. **`gh`, `docker`, `tar`, `powershell.exe` and the desktop app's `node` are left as bare names**: they start in Lamproom's own folder or a temp folder, and Docker and OpenSandbox are refused on Windows.
3. **The doctor's `docker` check is a `fail` on Windows when a project or flow needs a sandbox**, graded as before, an OpenSandbox flow included; the image, gVisor, token and OpenSandbox checks are skipped. Its fix offers Trusted for projects, and WSL2 or taking `sandbox:` out for a flow. If wrong: such a machine reads as not ready.
4. **The ssh program is read as git's shell reads it, not as Windows splits a command line** (the entry's suggestion): git hands the setting to `sh` on Windows too. An unquoted `C:\Program Files\…` stays unfixable, since git can't run it either.
5. **A given-up start is decided by a file both sides make with an exclusive create**; when it can't be made, the page stops `lr-run-flow` as before, on Windows too.
6. **On macOS and Linux the page still stops `lr-run-flow` at once**, and on every OS it now waits, up to 10 s of quiet, for a start that claimed its file first, instead of stopping a run that had just begun.
7. **A given-up start on Windows has no time limit**: it ends when its current setup step does, so a hung `git worktree add` keeps it running. A retry meanwhile is refused by the worktree's `locked` file. Bounding it would take a kill, which is what cuts the checkout off.

### Checks no one has run

1. **Everything on Windows**, each entry's *Confirm on Windows*: [[#Smaller Windows gaps]] (bare names, the ssh path), [[#Sandboxes on Windows]] (the doctor), [[#Run flow safety and leftovers]] (the given-up start).
2. **A missing agent CLI on Windows**: the throw from `hostExecHost.spawn` reaching the step's end line.

## Batch 7 review

What Alex should look at from `fix/deferred-b7-tests` (2026-12-15, cut from `integration/deferred-batches` at `6ee3e31`): the missing tests Deferred Work named, the test suite's temp folders, OpenCode's retry policy, and housekeeping in this list. Remove an item once it is reviewed or done.

### Calls to review

1. **The tests' temp folders are cleaned per test process,** not by an `after()` in each of the ~95 test files: `scripts/test-temp.mjs`, loaded by `pnpm test:packages` and `pnpm test:app`, gives each process a temp folder and removes it on exit. If wrong: a file run alone still leaves its folders ([[#Test suite]]); `pnpm test:live` doesn't load it.
2. **The app check's watchdog now ignores SIGTERM,** a fix beyond the entry, which asked only for a test: the check's own stop ended the watchdog, so a check killed during that stop left an app that ignores SIGTERM running.
3. **New run's Start wiring moved into `latched`, and the clone's follow-up into `cloneFollowUp`,** so plain Node can test them; the app has no React test library.
5. **OpenCode's retry policy was read from the 1.19.3 binary on this Mac,** not from its GitHub source.
6. **"Keying per step"** was read as each step's parked run counting its own pick-ups (`pickedUpBefore`, `flow-run.ts`): one step's pick-up must not make the next step's replay instead of fork.
7. **No test for a worktrees folder reached through a link:** `inWorktree`'s guard can't be reached through `--folder`, which is made a real path first ([[#Knowledge assets]]). The code review found that the first test passed with the guard deleted, so it was dropped.

### Checks no one has run

1. **Whether OpenRouter's 429 carries `retry-after`,** and how long a free model's daily-limit one is: it decides whether a draft step waits inside OpenCode until its 30-minute limit ([[#Draft mode]] item 3). It takes a live call.
2. **New run's Start in a browser:** a double click sends one start, and a refused start can be sent again.
3. **The two-starts test on Windows:** it races with a shell script, so it is skipped there.

## Leftovers from the deleted design notes

On 2026-12-15 the design notes for built features were deleted. These are the open items they held that no section above lists. The notes are still in git: `git show 5035cb8:"docs/Lamproom/<path>"` prints one.

### Known problems

- **A plugin's MCP servers never start on a Claude run.** The Claude adapter sets `strictMcpConfig: true`, and under `--strict-mcp-config` the CLI connects no plugin MCP servers. The skills library decided a plugin is mounted as-is, `.mcp.json` included (its decision D8). OpenCode mounts only a plugin's `skills/` folder.
- **OpenCode's server can run commands the guard never sees.** `POST /session/{id}/shell` and `/pty` skip the guard plugin and the permission ask, and the server password, `OPENCODE_CONFIG_CONTENT` and `LAMPROOM_GUARDS` are in the environment the agent's shell inherits.
- **The discard guard reads the command's text.** A commit message that quotes a discard command is refused, and `git checkout <path>` without `--` gets through, on the host and in Docker.
- **The guard refuses a file named `..foo` inside the folder** (`rel.startsWith('..')`, `packages/core/src/guard.ts`).
- **The Claude adapter** (`packages/adapters/src/agent/claude/provider.ts`): a CLI killed by a signal reports exit 1 (`code ?? 1`), so an out-of-memory kill looks like a plain failure; the plugin-loaded check compares paths without following links, so a relative or linked plugin folder fails a run that did load it; and its own abort listener sends a second SIGTERM and a SIGKILL that race the SDK's, so every stop waits about 2 s.
- **Importing `@lamproom/adapters` loads the Claude SDK** even when only the replay provider is used (`packages/adapters/src/index.ts`).
- **The OpenCode adapter:** the tool-server allow keys `<name>_*` skip OpenCode's name sanitizing (`opencode/permissions.ts`), so a server name with `.` or `:` never matches its rule; `partial_stream` is declared but text deltas are dropped, and a text part an abort cuts off is lost (`opencode/normalize.ts`); and with `max_turns: 1` the cut-off check never fires.
- **`streamRun`'s catch never awaits `run.result`,** so a result that rejects after the stream failed becomes an unhandled rejection (`packages/cli/src/run.ts`).
- **`lr-run-agent` rough edges:** an unquoted `folder: ~` is YAML null (`packages/cli/src/config.ts`); schema errors hide file and folder errors until a second run; pnpm prints its *Command failed* banner after every non-zero exit; the answer broker only checks that `questions` is a list (`packages/cli/src/ask/broker.ts`); a request racing `close()` can print a withdrawn line after `-- result`; and `NO_TIME_LIMIT_MS` is imported across adapters (`opencode/options.ts`).
- **Local Ollama models stop at 8,192 output tokens** (`limit.output`, `packages/cli/src/ollama.ts`), which cuts long replies off. A model without `num_ctx` gets no window warning.
- **Markdown task keys drift.** A task renamed without an `{#id}` gets a new key, so a re-import adds a card and keeps the old one; two tasks with the same title swap their `-2` keys when reordered; and a title of only non-Latin letters becomes `untitled`.
- **The wizard promises a Types page that doesn't exist.** The Tasks step says "the project's Types page flags the ones Jira is missing" (`app/projects/wizard/tasks-step.tsx`).
- **Parallel branches of one flow share one folder,** so their edits can conflict unless the run has `--max-runs 1`.
- **A dead host leaves its sandboxed check running.** No pid is logged for it, and Docker relies on `--rm` (`packages/cli/src/flow-exec.ts`).
- **The reason an agent gives with `set_outcome` doesn't reach the rework run.** Only an approval gate's message shows it (`packages/core/src/flow/engine.ts`).

Accepted while building, and not recorded elsewhere:

- `ANTHROPIC_BASE_URL` and the Bedrock and Vertex switches pass through to Claude runs on the host (C6).
- Nothing compares the Claude CLI's version with the SDK's; `lr-doctor` only prints them (C10).
- `~/.claude.json`, managed policy, OpenCode's admin config and `~/.opencode` still load into runs (O9).
- A Claude run never reads the project's `CLAUDE.md` (`settingSources: []`, `claude/options.ts`).
- Tool-policy patterns pass through to each provider as written (O11).
- The fake OpenCode server picks a random port, while the real `--port 0` tries 4096 first, so port contention is never tested.

Undecided: should Docker and OpenSandbox runs allow `bypassPermissions`? Lamproom refuses it on every tier today.

### Checks no one has run

- A real Claude run that hits its turn or budget cap: does it exit 0?
- Enter selects a focused step on the designer's canvas.
- `lr-run-agent` by hand: the answer keys (y/n, numbers, Space), a grill-me run on Claude, and one Ctrl+C through `pnpm lr-run-agent` on a real run.
- Run-flow scenario 20, a budget running out with real agents. Scenarios 13 and 17 ran only before the 2026-10-23 fixes.
- The free `listModels` live cases (`packages/adapters/test/claude-live.test.ts`, `opencode-live.test.ts`).
- Which OpenRouter key wins when OpenCode's own `auth.json` also holds one.
- Whether a resumed Claude run's viewer shows earlier messages again (C9). [[#Real runs]]' park-and-resume check covers part of it.

### Calls never reviewed

Calls Claude made while building, each marked open to Alex's review, that this note doesn't list. Paths are under `docs/Lamproom/` at `5035cb8`.

- `Agent Providers/Run Flow Reference.md`, *Rules this command settles*: D1–D22, Alex's three calls of 2026-10-23 and about 25 rulings marked "Claude's call, 2026-10-23". `Flow Orchestration Conformance Audit.md` covers the same ground.
- `Agent Providers/Provider Implementation Decisions.md`: C11, C13–C18 and O17–O19. `Agent Providers/Run Agent CLI Decisions.md`: R35–R39. `Agent Providers/Model Catalogue.md`: decision 5 asks Alex to confirm internal steps on classes, with the per-CLI `agents[cli].model` and `effort` dropped.
- `Execution/Run Engine Gaps Handoff.md`: decisions D1–D7 and rulings 1–11, 13 and 15–18.
- `Board/Board Handoff.md`: decisions 1–4 and rulings 1–7. Ruling 1 counts an epic's direct tasks and bugs, where Task Types And Statuses counts stories only. The sync queue for writing back to a provider was left out.
- `Flow Design/SDLC Flow.md`: four calls (one flow, not four; a gate on triage; Lamproom commits; step prompts, not skills).
- `Flow Design/Flow Design Screen.md` and `Flow Design/Flow Design API And Routes.md`: the designer's calls of 2026-10-24. Among them: plain CSS and native selects instead of shadcn/ui, against CLAUDE.md; no saved positions; Save keeps the YAML as written (422, 409); a blank field means the default; the API answers on localhost only.
- `Settings And Plumbing/Machine Doctor Handoff.md`: calls 1–12.
- `Projects/Projects Index.md`: decisions 1–5, 7 and 8 (2026-11-12). `Projects/Repository Trust And Sandboxing.md`: decisions 1–7 (2026-11-13).
- `Projects/Analysis Agent Handoff.md`: decisions 1–4 and rulings 1–11. `Projects/Isolation Enforcement Handoff.md`: rulings 1–29. `Projects/Knowledge Assets Handoff.md`: decisions 1, 2, 3 and 5 and rulings 1–22. `Projects/Project Budget Handoff.md`: decisions 1, 3 and 4 and rulings 1–14. `Projects/Project Memory Handoff.md`: decisions 2 and 4–7, rulings 1–11, minors m2 and m7. `Projects/Slack Escalation Handoff.md`: decisions 1–6 and 8 and rulings 1–15.
- `Sandboxing/Docker Egress Proxy Handoff.md`: decisions 1–23.
- `Deferred Fixes Handoff.md`: the 22 of its 30 calls that [[#Deferred fixes review]] doesn't list. The batch handoffs in `Deferred Work Fixes/`: Batch 2 calls 2, 8 and 10; Batch 3 calls 6–9 and 13; Batch 4 calls 7 and 14 (call 7: two local projects with the same name can share a preview for a minute).

## Ready for agent

Left over from stages 1 to 3 of the ready-for-agent plan (2026-12-15 and 2026-12-16). The plan, `docs/Lamproom/Board/Ready For Agent Plan.md`, and its mockup, `docs/mockups/ready-for-agent.html`, are in git at 461f198.

1. **The project page and the projects list warn only when there's no flow, or a flow without a check command.** A flow that's missing from the library, or that fails its check, still reads "starts on delivery" there. The board says why it won't run. The check-command case is a problem line on the project page, covering the default flow and each type's flow (stage 2).
2. **Every card in `ready-for-agent` repeats the strip's reason** when the project has no flow. With many cards that's noisy. A shorter line (*Won't run*), with the full reason only in the strip, may read better.
3. **Drag and drop has no keyboard path.** The sheet's Move to row is the accessible way to move a card, as before.
4. **No cap for the whole machine.** Each project has its own runs at once, so several projects that start by themselves can together move more cards to `in progress` than the machine runs: the app's **Runs at once** (`maxRuns`, default 4) still caps their steps, and the rest wait in the run queue. The plan named an app-wide cap. Stage 3, 2026-12-16.
5. **A held card is retried every 5 minutes, even for a problem the board already knows**, such as a flow that needs a check command when none is set. Each retry starts `lr-run-flow`, which refuses before any AI runs, so it costs no money. The dispatcher could check the flow's readiness first, as the board does.
6. **A turned-away card says only "triage turned it away: its run says why".** Triage's own words (its output file, or the note you gave with *Fail the flow*) aren't copied onto the card.
7. **A restart while a card is starting** sends the card to `backlog`. The run may have started anyway, unlinked from the card. Its note says to check Runs.
8. **The cap counts runs waiting on you.** Two runs paused at *Approve plan* hold both slots of a cap of 2, so nothing else starts until you answer one.
9. **The strip doesn't know the budget.** The plan had the strip turn ochre with *Raise the cap* when the project's budget is spent. As built, each card that tries to start is held with lr-run-flow's reason (*Held: …*), and the strip says nothing.
10. **No *Pause starting* on the board.** The mockup's strip paused and resumed starting. As built, *Wait for me to press Start* on the project's General settings page stops cards starting by themselves.

## Workspace preview

From `feature/workspace-preview` (2026-12-17). What is built: [[Running Agent Work#Workspace preview]].

- **A Trusted preview's own port isn't guarded.** The app runs on the Mac with `HOST=127.0.0.1` as a hint only; a dev server that ignores it listens on every address, so other machines on the network, or a website through DNS rebinding, can reach an app holding the project's secrets. Only the relay link refuses other names. Fix: start the app in a network namespace or behind a firewall rule, or refuse secrets to a Trusted app that listens beyond loopback.
- **The desktop app's quit dialog doesn't list previews.** Quitting stops the previews the app started (each one watches the app's pid, `LAMPROOM_APP_PID`), but `electron/quit.js` names only runs.
- **Not run on Windows.** There Stop writes `<data>/previews/<project id>/<task id>.stop` instead of sending SIGTERM, and a Trusted project's app starts through `posixShell`. Neither has run on Windows.
- **A refused land still stops the preview.** `lr-workspace land` and the Land page stop it before the land's own checks, so a land that is then refused (a conflict, uncommitted files) leaves it stopped. Start it again.
- **A secret shows in `docker inspect`.** Values go into the box by name, so they are on no command line, but Docker keeps the box's environment in its config while the box runs. Anyone who can use Docker on this machine can read it, as with a run step's `env`.
- **Removing a project.** `lr-project remove` stops the project's previews without a `-- stopped the preview` line, which `land` and `clean` print. They are stopped before the check that refuses a project with a run going, so a refused removal can still have stopped them. A preview started while the removal stops the others can outlive the project.
- **Races and leftovers of a start.** Two starts of one preview at once: the second can delete the first's log before `preview-main.ts` claims the state. A Stop during an image pull leaves the `docker pull` running until it ends.
- **The orphan sweep isn't tied to the data folder.** It finds boxes by the label `lamproom.preview=<project id>/<task id>`, so two data folders (two checkouts) with the same ids could sweep each other's boxes. The Docker tests use fixed ids (`p1/t1`), so two worktrees running them at once can collide.
- **Slow reads.** `previewOf` calls Docker synchronously when it finds a dead pid (the sweep), inside the page's 2-second poll, and spawns `ps` on every call to check the pid's start time (the page's poll, and Stop's wait loop every 100 ms). `watchStop` also polls a run's `stops` and `pause` files, which a preview never has.
- **A stop waits 10 seconds, fixed.** Slow Docker can take longer to remove the box. The stop then says the preview didn't stop (`running: true`), and a land, clean, run or project removal refuses; the wait can't be set.
- **A killed Trusted preview leaves its app running.** If `preview-main.ts` is killed outright (SIGKILL), a Trusted project's app keeps running on the Mac: the sweep on the next look finds boxes by label only.
- **`NODE_OPTIONS` as a secret** reaches the forwarder's own `node` in the box (`preview-box.ts`), not only the app.
- **Secrets can reach agents through files.** Lamproom never gives a secret to an agent step, but the app's code is agent-written: it can write its environment into the workspace or the project's home (both read-write), a later agent step can read it, and a run's `git add -A` commits the workspace. The Secrets page says "Lamproom never gives them to agents", which is true of Lamproom's own channels only.
- **The log.** `plainLog` (`packages/cli/src/preview.ts`) leaves the payload of an unterminated OSC or DCS escape. `GET /api/workspaces/<id>/preview?log=1` needs no key, like the app's other reads, though the app's output may print a secret.
- **The forwarder in the box** (`packages/cli/src/preview-box.ts`). A browser that disconnects before the app answers leaks the socket. An app that closes a connection without an error leaves the browser's side open. There is no `uncaughtException` handler, so a crash of the forwarder leaves the app running until the box goes. A process that leaves the app's process group (`setsid`) and keeps its output open keeps the forwarder from exiting.
- **The relay** (`packages/adapters/src/exec/preview-relay.ts`) drops `CONNECT`, and refuses a `Host` with no port (port 80; nothing uses it).
- **Workspaces page.** The row's hover tint stops short of the preview controls. The state text has no `role=status`. A note's colour can come from an earlier failed start. The Log dialog can flash the previous log. The link doesn't say it opens a new tab. The *Set the app command* hint ignores an `app:` that only the workspace's own `.lamproom.yaml` has; `lr-workspace preview` starts that workspace.
- **Tests not written.** The refusal when a preview won't stop, in `lr-project remove` (the order of the stand-in's calls isn't checked) and in the API (`409`); the run's stop line on `--resume`; a preview that stops when the desktop app's pid goes, the 5-minute ready limit, and a Stop during a pull; a browser that disconnects, and a close while a request is in flight, on the relay. The relay's 5 MB test doesn't prove it streams. The forwarder's `::1` test doesn't skip without IPv6, its `p.done` wait has no time limit, and its import test checks little. Test cleanup misses a Trusted app, and kills process 0 when the pid file is empty.
- **Services next to the app (Alex, 2026-12-17: later).** A preview first uses a database Alex already runs: its address is a project secret (`DATABASE_URL`) and its host goes on the project's Network list. Later: services listed in `.lamproom.yaml` (e.g. `postgres:16`) that Lamproom starts beside the preview box on the same closed network, a fresh empty copy per preview.

### Workspace preview rulings to review

What Claude decided on Alex's behalf while designing, building and reviewing `feature/workspace-preview`, in the order made: what was decided, why, and what it costs if wrong. Remove an item once it is reviewed. Alex's own calls (secrets reach the app on every trust level; a run and a preview never share a workspace; services later) are not listed.

Design calls (the spec stays out of git, so they are recorded here):

1. **`app:` comes from the workspace's `.lamproom.yaml`, else the base branch's.** The preview shows the app as it would land, and a workspace cut before the command was set can still preview. The sandbox settings and the Network list always come from the base branch, as for runs, so a branch can't widen its own preview's reach. If wrong: a branch that changes the app command previews with the old one.
2. **Files a preview leaves are not cleaned.** Stop says how many files Git now sees that it didn't at the start (`filesAtStart` in the state file); landing already refuses a dirty workspace and lists them. If wrong: build output the `.gitignore` doesn't cover has to be deleted by hand.
3. **The analyst proposes the app command**, accepted on the Overview like the check command, because Alex wants settings chosen from the analysis and only overridden in Settings. If wrong: one Overview row to drop.

Build and review calls:

4. **Quitting the desktop app stops its previews through their pid watch** (`LAMPROOM_APP_PID`), but the quit dialog doesn't list them (see above). If wrong: one small task on `electron/quit.js`.
5. **The Workspaces list carries the base branch's app command once** (`appCommand` beside the rows), which greys out Preview. It doesn't read each workspace's own file. If wrong: a workspace with its own `app:` can't be previewed from the page, only from the terminal.
6. **Secrets are their own page** (`/p/<slug>/settings/secrets`), like Task source, not one of the settings model's pages: the new-project wizard walks those with no project id yet, and each edits an inherited value. So there are no app-wide secrets and the wizard doesn't offer them. If wrong: move the page into the model.
7. **`lr-project secret set` drops one trailing line break** from standard input, as `echo` adds one, and refuses an empty value. If wrong: a value that must end in a line break can't be set from the terminal.
8. **There is no `lr-project` flag for the app command.** It is set in Settings → General, accepted from the analysis, or written in `.lamproom.yaml`. A new `app:` gets `paths: ['/']`, which the `app: true` step fetches. If wrong: one flag to add.
9. **Fixed ports in the box:** the app gets `PORT=3000`, and the forwarder listens on `9100`. If wrong: an app that also opens 9100 collides with the forwarder.
10. **The relay keeps the browser's `Host`,** so the app's links and redirects point at the relay. The proxy routes on Lamproom's own `x-lamproom-` headers only. If wrong: an app that checks `Host` against its own name refuses the preview.
11. **The relay refuses any `Host` but `127.0.0.1:<port>` and `localhost:<port>`** with `403`, so another website can't read a preview, which holds the project's secrets, through DNS rebinding. If wrong: a browser that names this machine another way is refused.
12. **A preview whose process is killed outright is swept**: its box carries `lamproom.preview=<project id>/<task id>`, and the next read of its state that finds the pid gone, or the next start, removes that box, its proxy and its network. If wrong: one Docker call per such read (see "Slow reads").
13. **A preview's pid counts only with its start time** (`pidStart`, as runs use `processStart`), so a pid reused after a reboot is never taken for the preview nor signalled. If wrong: none known.
14. **Only the project's subfolder of the workspace is mounted** in the box, as the box's folder and read-write mount. For a project at the top of its repo this is the whole workspace. If wrong: an app that reads files above its project folder can't.
15. **A refusal during the start's Docker checks** (Docker not ready, the image refused, the home) leaves no *failed* state: the start refuses with one line, as for every other refusal. If wrong: the refusal isn't on the page after a reload.
16. **"The app answered"** is any HTTP answer except the relay's own `502` (*the preview did not answer*) and the proxy's `lamproom_proxy` `502`. If wrong: an app whose own answer is one of those reads as not ready.
17. **The preview's log names only the proxy's refusals**, host and reason, never paths, because a query string can carry a token. If wrong: less to debug a refused request with.
18. **Stopping a failed preview, or one already gone, answers *not stopped*** and clears the failed state. If wrong: wording.
19. **A Trusted project's app gets `HOST=127.0.0.1` as a hint only.** Lamproom can't force where a dev server listens on the Mac. If wrong: a Trusted app that ignores `HOST` is reachable from the network while it runs.
20. **`lr-workspace preview` waits up to a minute**, then prints *starting… run again to see the address*. Run again while a preview is going, it prints the address instead of refusing. If wrong: wording.
21. **Stopping and the log take the repo folder** (`DELETE` and `GET ?log=1` with `?folder=`): a task id alone doesn't name the project. If wrong: none known.
22. **No answer carries the preview's pid start time, and the log comes back stripped** of control characters and escapes, on the page and in `--json`. If wrong: none known.
23. **Removing a project stops every preview of it first**, refuses while one won't stop, and deletes its `previews/` folder. If wrong: removal waits for the stops.
24. **With no app command, *Preview again* on a failed row is greyed out too**, by the same rule as Preview. If wrong: one condition.
25. **The page was checked on a copy of the branch** in a scratch folder with the API faked, because a second dev server under the repo stalls Alex's. The preview itself was checked from the terminal on a Python and a Node project (2026-12-17). If wrong: a visual fix after the merge, on Alex's server.

## Commands from the analysis

Built 2026-12-17: runs and previews use the analysis's check and app commands with no Accept; `.lamproom.yaml` overrides them. Calls Claude made, for Alex to review (remove each once reviewed):

1. **Network hosts still wait for Accept.** They widen what every box may reach, and the analyst read an untrusted repo; a command runs inside the sandbox the hosts define. If wrong: one more Accept to drop.
2. **A Trusted project runs the analysis's check command on this computer with no click.** Trusted already runs the repo's own scripts (`pnpm lint` runs `package.json`), so a hostile repo had that reach anyway. If wrong: Trusted projects need an Accept again.
3. **The analysis's app command fetches `/` only** in the flows' app check; `paths` needs `.lamproom.yaml`. If wrong: the app check misses pages until set.
4. **While an analysis runs again, or after it fails, its commands are not used**, and none from the run before it: the project points at its latest run only. A run started meanwhile without a command in `.lamproom.yaml` is refused. If wrong: keep the last finished analysis's commands.
5. **A `.lamproom.yaml` that does not pass is not filled in from the analysis**: runs refuse it as before.
6. **`lr-project` still prints only the file's check command**, not the analysis's. If wrong: one line in `project-cli.ts`.

## ui-sdk

Added 2026-12-17: `@ui-sdk/react` and `@ui-sdk/core` 0.1.0-beta.25 (pinned, both betas); `app/globals.css` starts with `layer.css`, Tailwind, then `web.css` in the components layer; the `ui-sdk` skill from `npx skills add vercel-labs/ui --skill ui-sdk` sits in `.claude/skills/`. Known problems and calls, for Alex to review (remove each once fixed or reviewed):

1. **`web.css` restyles the shadcn parts that share its `data-slot` names** (28 of them: `button`, `input`, `label`, `select-trigger`, `dialog-content`, `tooltip-trigger`, `tooltip-content`, `separator`…) wherever their classes leave a property unset: it sits above Tailwind's base styles, below the utilities. From the CSS: ghost and link buttons get a white background on the paper page, every button a pointer cursor, and the board column headers' `?` (a plain `<button>` under `TooltipTrigger asChild`) becomes a 2rem-tall white box with a grey border. Alex chose to import it as written: fix each part as it shows up, or drop the `web.css` line.
2. **`web.css` draws 11 icons of its own with CSS masks** (check, chevron, x…), where the app uses lucide-react only.
3. **Open: shadcn/ui or ui-sdk for new UI.** CLAUDE.md says to build UI from shadcn/ui; the `ui-sdk` skill says to use ui-sdk's components wherever `@ui-sdk/*` is installed.
4. **The skill is committed: the first tracked files under `.claude/`**, so `git status` lists that folder's other entries one by one. If wrong: untrack `.claude/skills/ui-sdk` and restore it with `npx skills install` from `skills-lock.json`.
5. **The skills CLI's Snyk check rated the skill medium risk (2 issues)**; Gen and Socket found nothing. Claude read it: filing a bug is a public GitHub issue only after a yes to the text, and pages with no build step load pinned scripts from ui-sdk.dev. Nothing else stood out.
