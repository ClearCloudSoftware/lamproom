---
tags: [lamproom, deferred-work, known-issues]
---

# Deferred Work

The one list of work left for later in the parts of Lamproom that are built: review findings not fixed, limits accepted while building, known problems, and questions left for Alex. Handoff notes link here instead of keeping their own lists.

- **Add** a new leftover under its area here, not in a handoff note. Start a new section for a new area.
- **Remove** an item when it is fixed or decided, and say so in the commit.
- **Not here:** features designed but never built. Those stay in each area's Roadmap and Open Questions.

Items were moved from their notes word for word on 2026-11-17 and not checked again against the code. Line numbers are at the commit each source note names.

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
- [[#Cost page]]
- [[#SDLC flow]]
- [[#Command line]]
- [[#App pages]]
- [[#Deferred fixes review]]

## Questions for Alex

Everything Claude can't settle alone, in plain words, sorted on 2026-12-08. Answer by number and letter, like "1a 3b 13c", or say "all picks" to take every pick below. Each question links to its entry, which has the details. An answered question goes, and so does its entry once the answer is built.

### 1. An agent can still wipe earlier steps' work

One git command gets past the guard. `git checkout <file>` throws away edits that aren't committed, and in a flow those edits are the earlier steps' work. Every other way of doing that is blocked, but this one looks like switching branches, so it slips through.

- **a.** Block `git checkout` for agents, except to make a new branch. Switching branches still works with `git switch`.
- **b.** Take a snapshot before every agent step, so a wipe can be undone.
- **c.** Leave it.

**Claude's pick: a.** It's one rule, and an agent inside a flow never needs to switch branches. More: [[#Run flow safety and leftovers]] (D-2).

My pick: B take a snapshot

### 2. "Edit any file" plus one allowed command lets an agent run anything

A project can let agents edit every file without asking, and also allow a saved command such as `pnpm test`. Together that's a back door: the agent rewrites what `pnpm test` does in `package.json`, then runs it.

- **a.** Even with "every file edit" on, ask before an agent edits the files that commands read: `package.json`, `Makefile`, `.husky/`.
- **b.** Only warn when both are switched on.
- **c.** Accept it. Trusted means trusted.

**Claude's pick: a.** It shuts the back door. The cost: a run stops to ask you when an agent wants to add a dependency. More: [[#Isolation enforcement]] (D-3).

My Pick: C accept it
### 3. A run that pauses over the end of a month: which month pays?

Today a run's whole bill goes to the month it started in. A run that paused on October 31 and resumes on November 2 is refused if October's budget is used up, even though it's November now. The Cost page also puts the whole bill on the run's first day.

- **a.** Keep it.
- **b.** Count money when it's spent. The resume checks November's budget, and the Cost page spreads the run over the days it ran.

**Claude's pick: b.** That's what anyone expects from a monthly budget. More: [[#Budget open questions]] item 1, [[#Cost page]] item 1 (D-4).

My Pick: b

### 4. After *Start anyway*, should the budget stay out of the way?

When a run hits the monthly budget, you can press *Start anyway*. Today that waves the run through until it next pauses. Only the flow's own budget still limits it.

- **a.** Keep it.
- **b.** Let it start, but stop and ask again at the next AI call.

**Claude's pick: a.** Asking at every AI call would nag you to death. More: [[#Budget open questions]] item 2 (D-5).

My Pick: a
### 5. Runs started from the terminal in another folder go missing

`lr-run-flow` started from another folder keeps the run's records there. The app never sees that run: it's not on the runs page or in the inbox, and its money doesn't count toward the budget.

- **a.** Keep it.
- **b.** `lr-run-flow` writes to the app's runs folder unless you name another folder on purpose. A folder you name stays uncounted.
- **c.** Keep a list of every runs folder ever used, and read them all.

**Claude's pick: b.** It's simple, and it fixes three entries at once: the budget, the skills library's *Used by*, and removing a project. More: [[#Budget open questions]] item 3 (D-6).

My Pick: b

### 6. Every new project spends up to 50 cents without asking

When you clone a repo into a new project, an AI reads it right away. That costs up to $0.50 each time.

- **a.** Keep it automatic.
- **b.** A checkbox in the wizard, ticked by default, that shows the price.
- **c.** Off unless you tick it.

**Claude's pick: b.** You still get the analysis, but you see the price and can skip it. More: [[#Analysis agent]] (D-8).

My Pick: b but if free model classes have been approved or ollama models ... it should use those if there are none approved, mention this to the user so he could first go approve free models to use and then create the project

### 7. Agents working on a task don't get the maps

Lamproom builds two maps of each repo, a knowledge graph and a code index, so agents can find their way around. But most real work happens in a task's own copy of the repo (a worktree), and agents there get neither map.

- **a.** Let them use the main repo's maps, read-only. The maps miss the task's own new edits, but they're close enough.
- **b.** Build fresh maps for every task's copy. Always current, but slow and heavy.
- **c.** Leave it.

**Claude's pick: a.** A slightly old map beats no map. More: [[#Knowledge assets]] (D-9).

My Pick:  a

### 8. The new-project wizard can keep you waiting for minutes

On a big repo, the wizard waits while the code index builds, for up to 20 minutes.

- **a.** Finish the wizard right away and build in the background. The project page shows the progress.
- **b.** Keep waiting in the wizard.

**Claude's pick: a.** Nobody wants to stare at a spinner. More: [[#Knowledge assets]] (D-10).
My Pick: a

### 9. The Scratch project downloads tools by itself

Scratch is the playground project Lamproom makes for you. Lamproom builds its maps on its own, which downloads a few tools from the internet once. It's free, but nobody asked for it, and it's only a playground.

- **a.** Never build maps for Scratch.
- **b.** Leave it.

**Claude's pick: a.** A playground doesn't need maps. More: [[#Knowledge assets]] (D-11).

My Pick: you can remove the scratch project

### 10. When does draft mode end?

Draft mode runs every AI step on free models, so trying Lamproom out costs nothing. It was always meant to be temporary.

- **a.** At the first packaged build of the app.
- **b.** Now.
- **c.** Another time. Say when.

And once it ends: delete it, or turn it into a "cheapest paid models" mode, as the original plan had it?

**Claude's pick: a, then the cheapest-models mode.** Free testing matters most while the app is being built. More: [[#Draft mode]] item 1 (D-12).

My Pick: C i will say when
### 11. Legal homework before the app ships

More a reminder than a question. Before a packaged app or a published Docker image goes out, two things need doing. The app has to carry the license notices of the libraries inside it (one of them, libvips, is LGPL). And someone has to read Anthropic's terms for the Agent SDK and the Claude Code CLI, which the image would hand out.

**What Claude needs:** an "ok" that you'll do the legal read when packaging starts. Claude can draft the notices file then, for you to check. More: [[#License]] item 1 (D-13).

My Pick: let's talk about this in more detail as later i want to also monetize this app somehow

### 12. The web app starts run processes itself

The design said the web server never starts processes. In practice, pressing **Start** or **Resume** makes it launch `lr-run-flow` in the background. That works: a run keeps going when the web server reloads, and quitting Lamproom stops it.

- **a.** Fine. Write it down as the official way.
- **b.** Move it behind a separate worker process, as the design said.

**Claude's pick: a.** It works, and a worker would add moving parts for nothing. More: [[#Run flow rough edges]].
My Pick:  a, but if a run is still going and the app is being close, a dialog should be shown to the user informing him what is still running 
### 13. Should a stuck AI step ever give up on its own?

AI steps have no time limit unless the flow sets one. The free models sometimes say "slow down" (a rate limit) again and again, and the step keeps retrying, all night if it has to.

- **a.** No limit, as today.
- **b.** A default limit for every AI step, such as 60 minutes.
- **c.** A default limit only in draft mode, where the free models are.

**Claude's pick: c.** The stalls come from the free models' limits, and a long real step shouldn't be cut off. More: [[#Draft mode]] item 3.
My Pick: C
### 14. Cleaning up a workspace deletes the run's artifacts

Artifacts, the reports and files a run produces, live in the task's workspace. Clean up the workspace and they're deleted with it.

- **a.** Copy them into the run's own folder when the run ends, so they stay.
- **b.** Read them back from the task's git branch.
- **c.** Leave it.

**Claude's pick: a.** It's cheap, and the run's record stays whole. More: [[#Artifacts page]] item 1.
My Pick: a
### 15. When a resumed run fails, should Retry remember your answers?

A run asked you something, you answered, it carried on, and then it failed. Today **Retry** starts that step from scratch, and you answer everything again.

- **a.** Keep it.
- **b.** **Retry** keeps your answers and carries on from there. If the old session is gone, it starts over with your answers as notes.

**Claude's pick: b.** Answering the same questions twice is annoying. More: [[#Run engine open questions]] item 1.
My Pick: b
### 16. If the database breaks, should Save still save?

Saving a flow writes the file and records a version in Lamproom's database. Today, if the database is broken, Save (and making a new flow) refuses and writes nothing, though opening and running flows still work.

- **a.** Keep it: no save without a version in the history.
- **b.** Save the file anyway and warn that no version was recorded. The next save that works puts it in the history.

**Claude's pick: b.** Losing your edit is worse than a gap in the history. More: [[#Run engine open questions]] item 2.
My Pick:  b
### 17. Two small things about manual steps

A manual step is one a person does by hand, then marks **Done** or **Not done**. This one takes two yes-or-no answers, like "17 yes yes".

- **17.1** The note you write on a manual step goes into the project's memory, which agents read later. Keep that?
- **17.2** An AI step that fails the same way twice gets flagged to you. A manual step marked **Not done** twice doesn't. Should it?

**Claude's pick: yes and yes.** The note is useful to agents, and **Not done** twice is worth a flag. More: [[#Run engine gaps]] item 18.
My Pick: yes and yes
### 18. Plugin tools that write files don't ask first

When a flow allows one of a plugin's tools by name, and that tool writes files, it runs without asking. Only the built-in edit and shell tools still ask.

- **a.** Fine, the flow named the tool on purpose. Say so in the docs.
- **b.** Ask before any tool that isn't on a known read-only list.

**Claude's pick: a.** Whoever wrote the flow already said yes. More: [[#Isolation enforcement]].
My Pick:  a
### 19. An agent could plant a git hook that runs on your real machine

When Lamproom commits by itself (landing a task, saving project settings), git runs the repo's hooks. Some repos keep their hooks inside the project folder; husky does. An agent in a sandbox could write a hook there, and it would then run on your machine, outside the sandbox.

- **a.** Turn hooks off for Lamproom's own commits.
- **b.** Leave it.

**Claude's pick: a.** The cost: a repo's pre-commit formatting won't run when Lamproom lands work, but the flow's own checks have run by then. More: [[#Isolation enforcement]].
My Pick:  a but document this so we can revisit later
### 20. A link can open the wrong app

Lamproom's default address is `http://localhost:3000`, but the server only listens on `127.0.0.1`. If another app holds port 3000, a Slack *Open in Lamproom* link can open that app instead.

- **a.** Change the default to `http://127.0.0.1:3000`, and update saved settings that still hold the old default.
- **b.** Leave it.

**Claude's pick: a.** It's the address the server really uses. More: [[#Slack escalation]].
My Pick: change the port number to an uncommon portnumber
### 21. On Windows, every new project starts out unable to run

New projects start at Normal trust. Normal needs a sandbox, and Lamproom can't run sandboxes on Windows yet, so a new project refuses to run until you switch it to Trusted.

- **a.** Keep Normal, and have the wizard on Windows explain this and offer Trusted.
- **b.** Make new projects Trusted by default on Windows.

**Claude's pick: a.** Trusting a project should be your choice, not a default. More: [[#Sandboxes on Windows]].
My Pick: b but document this so we can revisit later and maybe use a different sandbox
### 22. The SDLC flow only knows pnpm

The SDLC flow's coding step may only run `pnpm` commands. A project that uses npm or yarn can't run its scripts from there.

- **a.** Allow npm and yarn too.
- **b.** Leave it until a project needs them.

**Claude's pick: a,** once you've finished trying the flow out. More: [[#SDLC flow]] item 4.
My Pick: flowboard should be able to create more than just nodejs apps, python, rust, ... should also be allowed. Let's discuss this in detail later
### Features: yes, no or later

Each of these goes past what was designed, so Claude builds it only on your yes. Answer by name, like "lr-library yes, Mermaid no".

- **More terminal commands** for things only the app does today: workspaces (`lr-workspace`), the skills library (`lr-library`), settings (`lr-settings`), importing a markdown or Jira backlog, dismissing a run (`lr-runs dismiss`), the rest of `lr-project set`, and project memory. `lr-library` matters most: a flow that uses a library skill fails on a machine set up only from the terminal.
  
	 My Pick: yes
- **Artifacts page:** a diff when you compare two versions, a filter by type, and Mermaid diagrams. Diagrams are risky: agents write these pages, and a diagram is one more way to sneak a script in.
  My Pick: Later
- **Skills library:** install from a branch, tag or subfolder URL; let one step use a second plugin.
  My Pick: Later
- **Discard a run:** throw away one parked run by its id. It would also let you remove a skill that a never-resumed run still holds.
  My Pick: Later
- **Prices:** for Claude models beyond the three families Lamproom knows, and for the OpenCode models it can't price today.
  My Pick: Later
- **Counting spend at the sandbox's proxy:** the proxy is the only thing that sees model calls an agent makes outside its CLI.
  My Pick: Yes
- **A memory payoff meter:** does project memory actually help?
  My Pick: Later
- **Checking hand-offs for prompt injection:** look for planted instructions in what one step passes to the next.
  My Pick: Later
- **Answers only through Lamproom itself:** so a run can't fake your answers. One command-line decision waits on it.
  My Pick: yes
- **A packaged desktop app** with Node built in, which also fixes the Windows `nvm` problem. Question 11 comes with it.
  My Pick: Later
- **Sandboxes on Windows:** translate Windows paths for Docker, or tell Windows users to use WSL2.
  My Pick: Later
- **SDLC flow, after your trial:** open pull requests and update the backlog; let the board start runs; tasks that build on tasks not landed yet; a review step that runs the app.
  My Pick: yes
- **Claude's suggestion, not from the list:** a Windows runner in CI. It would check most Windows fixes without anyone needing a Windows machine.
  My Pick: Later

### Things only you have

These need your money, your accounts or a Windows machine. Say yes and Claude runs them, or run them yourself.

- **Your Claude subscription and some OpenRouter credit:** real park-and-resume runs with Claude and OpenCode (does a resumed run count the paused part twice?), project memory with a real agent, the backlog importer with a real `claude`, and what the importer and the analyst can reach inside a sandbox at each trust level.
- **Your OpenRouter key and OpenSandbox server, at no cost:** does OpenCode in a sandbox find the free models?
- **A Slack workspace:** the first real Slack setup, and whether both tokens can come from one Slack app.
- **A Windows machine, or the CI runner above:** confirm the Windows fixes: temp folders, named pipes, `.cmd` shims, process trees and console windows, Ctrl+C, the sandbox refusal and more.
- **Your eyes:** the desktop app's window guards from the security review, and the hand checks in [[#Checks no one has run]].

### Nothing to answer unless you disagree

These calls are already made, and they stand unless you overturn one: the inbox calls 1 to 14 ([[#Inbox]]), the command-line decisions 1 to 13 and the 7 calls in [[#Kept in the app]], "no flow-level status is stored" ([[#Run flow engine]]), and the 22 rulings in [[#Deferred fixes review]].

## Run flow engine

What `pnpm lr-run-flow` left for later, as of 2026-10-23: findings from its final review that were not fixed, limits accepted while building it, what the testing guide's scenarios turned up, and what the fixes after the [[Flow Orchestration Conformance Audit]] left open. The command is described in [[Run Flow Reference]], and how to try it is in [[Testing The Run Flow CLI]]. The scope the plan left out (the worker, dynamic fan-out, routing on labels and the rest) is the plan's *Left out* list, not here.

Code: `packages/core/src/flow/` and `packages/cli/src/flow-*.ts`. Paths in the tables are under `packages/`.

### Run flow safety and leftovers

| Issue | Effect | Where |
|---|---|---|
| A command that leaves its process group outlives every stop | On macOS and Linux, a check, and an agent CLI on this machine, runs in a process group of its own, and every stop goes to that group: a Stop, the end of its shell or CLI, and the next run's cleanup after a `kill -9`; for an agent CLI, its host's exit too. A command that moves itself into a session or group of its own (`setsid`, or a daemon that detaches, such as `ssh-agent`) is outside that group and keeps running after the run. In a Docker sandbox the container's end stops it | `adapters/src/exec/host.ts` (`hostExecHost`), `adapters/src/exec/terminate.ts` (`endWithProcess`); `cli/src/flow-exec.ts` (`execShell`). A cgroup per step would reach it on Linux; macOS has nothing like it |
| What a check left running can outlive a host that ends at once | When a check's shell exits, what it left in its group gets SIGTERM, then SIGKILL 2 s later on a timer that doesn't keep the host running. A host that ends inside those 2 s, as after a flow's last step or a Ctrl+C, never sends the SIGKILL, so a command that ignores SIGTERM keeps running. An agent CLI's group is killed at its host's exit | `cli/src/flow-exec.ts` (`execShell`'s `over`, `KILL_AFTER_MS`). Track a host check's group with `endWithProcess` (`adapters/src/exec/terminate.ts`) in place of that timer, as `hostExecHost` does |
| On Windows, what an agent CLI starts in the background outlives the CLI | Windows has no process groups. There a Stop ends an agent CLI's live tree (`taskkill /T`), and a host that ends, `lr-run-flow` or `lr-run-agent`, takes down the processes it started itself, through Node's job object, but not what they started. So a command a CLI started in the background and left running outlives the CLI, and its host too: `taskkill /T` needs a live root, and `--resume` stops only a CLI still running. A CLI installed by npm runs behind `cmd.exe` (its `.cmd` shim), so a host that is killed or crashes ends only that `cmd.exe`, and the CLI runs on. Not tried on Windows | `adapters/src/exec/host.ts` (`hostExecHost`), `adapters/src/exec/terminate.ts` (`killTree`, `endWithProcess`). A Job Object per CLI, without breakaway, would reach those commands |
| Runs going at once may each spend all that is left of the budget | An agent run may spend only what is left of the flow's `budget_usd`: its `limits.maxBudgetUsd` is capped there when it launches (Claude's call, 2026-10-23, open to Alex's review). What is left counts only the runs that have ended, so runs going at the same time, such as parallel branches, may each spend all of it and together pass the ceiling. The ceiling is checked as each run ends, and only then does the flow stop the rest and pause. A run whose cost is unknown, or one on an OpenCode model with no price, adds nothing to what is spent | `cli/src/flow-run.ts` (`launch`), a known ceiling marked `ponytail:` in the code. Share what is left among the runs going at once, if parallel runs overshoot |
| Agents' shell commands are not path-guarded | Path guards (`write_roots`, `deny_paths`) cover file-editing tools only. Every shell command meets `deny_commands` and the recursive-`rm` check, which keeps a recursive `rm` inside `write_roots`, and nothing else checks its paths. So on the host an agent's shell command, or a check, can delete `<folder>/.lamproom/` (the artifacts and the lock) or change files outside `write_roots`. The host takes a deleted lock back at its next save; deleted artifacts are lost. The sandbox tier is built ([[Providers And Sandboxing]]): a box sees only its mounts, with the project's git dir read-only and Lamproom's data folder hidden. What is left is `.lamproom/`, which sits inside the folder a box has read-write, and the owner's approvals on the host tier, where a Trusted run's agent asks before edits and shell commands | `cli/src/flow-run.ts` (`sandboxFor`); `cli/src/approvals.ts`. Guard `.lamproom/` in a box, if lost artifacts bite |
| Untracked files don't count as uncommitted changes | The dirty check protects tracked files only, so a check's `git clean`, or an agent's `rm`, can delete untracked work (agent steps may not run `git clean`). They don't count because the flow's own new files are untracked too | `cli/src/flow-run.ts` (the `git status` check). Count them, outside `runs/` and `.lamproom/`, if untracked work is lost |
| An agent's `git checkout <path>` can still discard edits (waiting on D-2) | Agent steps may not run the git commands that throw away uncommitted edits, which in a flow are the earlier steps' work (Claude's call, 2026-10-23): `git checkout` with `--`, `.`, `-f` or `--force`, `git switch` with `--discard-changes`, `-f` or `--force`, `git restore` other than a staged-only `--staged`, `git clean` other than a dry run, and `git stash` other than `list` and `show`. `git checkout <path>` without `--` looks like a branch switch and gets through, and so does `git checkout HEAD <path>`, the rules match anywhere in a command (a commit message quoting one is refused), and checks are not guarded at all | `cli/src/flow-run.ts` (`DISCARD_COMMANDS`); a pattern can't tell a path from a branch name |
| Three hosts starting together on a stale lock can let two in | A host that finds a stale lock moves it aside, checks it, and puts it back if it was a fresh lock another host had just taken. A third host that takes the folder between that move and the put-back gets in too, and two hosts then work in one folder | `cli/src/flow-run.ts` (`takeLock`), a known ceiling marked `ponytail:` in the code |
| Removing secrets can remove a variable a check needs | On the host, shell steps run without any variable ending in `_KEY`, `_TOKEN`, `_SECRET` or `_PASSWORD`. A check that needs `NPM_TOKEN` fails, though the removed names are printed at start. In a box a check gets no host variable at all, only `LAMPROOM_*` (`sandbox.env` is for agents) | `cli/src/flow-exec.ts` (`shellEnv`); `adapters/src/exec/docker.ts` (`dockerExecHost`); `cli/src/flow-run.ts` (`sandboxFor`). Add an allow list to `.lamproom.yaml` if it bites |
| On Windows, a start the page gives up on can still leave a half-made worktree | A start from the runs page that prints nothing new for 60 s has its `lr-run-flow` stopped, and `lr-run-flow` prints a line before each slow setup step, so only a step that alone runs over a minute meets the stop. Only `lr-run-flow`'s own process is stopped: on macOS and Linux a `git worktree add` it waits on finishes. On Windows, Node ends the processes a process started when that process ends, unless they were started detached, so the `git` it started can end with it, mid-checkout, and the next run with the same task id picks that worktree up again. Not tried on Windows | `cli/src/flow-start.ts` (`launch`). Better: the page leaves a file that `lr-run-flow` reads between setup steps, and it ends itself there |
| A quick retry can pick up a worktree still being made | On macOS and Linux, a start the page gives up on leaves the `git worktree add` it waited on running, so the worktree is finished rather than cut off. A start of the same task while that `git` still checks out finds the folder with its `.git` and `HEAD` in place, takes it for a worktree made earlier, and runs in a folder half checked out. It needs a checkout silent for over a minute, then a retry while it still runs | `adapters/src/workspace/worktree.ts` (`create`). Refuse while the worktree's `<gitdir>/locked` exists, which `git worktree add` writes until its checkout is done. Check that the file is there, not that it reads `initializing`: git writes that word in the user's language. This also refuses a worktree someone locked with `git worktree lock`. Or run that `git worktree add` with `LC_ALL=C` and match the word |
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
| A check's output has no live log | A shell run's log gets its output only when the shell exits, as the `result` line's `output` (the last 20,000 characters), and the terminal shows only the last line, `-- <step>: last output: …`. While a long check runs, neither shows what it prints | `cli/src/flow-exec.ts` (`execShell`): append the output to the run log as it arrives |
| A start that Node can't spawn at all leaves its log open | When Node throws from `spawn()` instead of emitting `'error'` (out of memory, ENOMEM), a start or resume from the runs page answers with the reason but leaves its log file open in the server: one handle per such try, held until the server stops. Found by the final re-review of `fix/deferred-batches-1-3`; older than that branch | `cli/src/flow-start.ts` (`launch`): close the log in a `finally` around `spawn` |
| Stopping an OpenCode step can be lost while its event stream connects | The SDK rebuilds the `/event` request and drops the first one, and Node's `fetch` reaches a stop only through that first request: if memory is freed before OpenCode answers, a stop in that moment never reaches the request, which waits up to five minutes. OpenCode answers `/event` at once, and once it has, the SDK's own listener ends the stream on a stop. A review lost the stop 5 of 5 times against a server that held the answer, and 0 of 5 with the fix below. Found while fixing the same fault in the model listing (`fix/deferred-batches-1-3`); older than that branch | `adapters/src/agent/opencode/provider.ts` (`launch`, `client.event.subscribe`): pass `fetch: (req) => fetch(req, { signal: streamAbort.signal })` in its options, as `listModels` does |
| No flow-level status is stored | `state.json`'s `status` is `running`, `done` or `failed`. A paused flow (a step at a gate, nothing live) and a stopped one (a step running with no live run) both read `running`, and only the summary line names them (Claude's call, 2026-10-23). A flow paused because its budget is spent reads as one or the other; only its spend reaching `flow.json`'s `config.budgetUsd` tells it apart | `core/src/flow/engine.ts` (`FlowState`). A reader works them out from the steps and runs in `state.json` |
| The app starts runs with a detached `lr-run-flow --page` | The design principle "routes never spawn" does not hold: `POST /api/runs` and `POST /api/runs/:run/resume` start a detached `lr-run-flow --page`, so a run outlives a dev-server reload. Nothing records this as a decision (Claude's call, open to Alex's review) | `app/api/runs/route.ts`, `app/api/runs/[run]/resume/route.ts`; `cli/src/flow-start.ts` (`spawn` with `detached: true`). Settle it as a decision, or move the start behind a worker |

## Projects and the wizard

What the projects server still leaves for later, after `fix/deferred-batches-1-3` (2026-12-08) fixed the section's earlier entries. Paths are under the repo root.

- **A clone outlives a server that is killed or loses its terminal.** On macOS and Linux a clone the new project wizard starts runs in a process group of its own, and the server ends that group when it exits, or when it gets SIGINT or SIGTERM: Ctrl+C on `pnpm dev`, or quitting the app. A server killed with SIGKILL runs nothing first, and nothing ends the group on SIGHUP, which the server gets when the terminal running `pnpm dev` closes. Either way the clone runs on until it finishes, even if it stalls (the stop for a quiet clone is a timer in the server, and goes with it), and so does a model listing the server started. `packages/adapters/src/exec/terminate.ts` (`endChildrenOnSignals`), `packages/cli/src/clone.ts`. Add SIGHUP to the signals it hooks; a SIGKILL needs something outside the server to end the clone, such as a watcher that polls the server's pid, as a run polls the app's (`LAMPROOM_APP_PID`).

## Isolation enforcement

From [[Isolation Enforcement Handoff]] (merged into dev 6b3d3a6).

- **No scan for a planted `.git` after a run.** A `.git` a box planted or rewrote stays on disk, and git you run in that folder uses it and runs its config (a shell prompt that runs `git status`, an IDE's git extension, a `git commit` you type). Lamproom refuses such a folder, but it does not remove the `.git` or warn after a run. Build a scan after each run that warns about such entries.
- **An agent can change the check that judges its next run.** A run in a task workspace reads `.lamproom.yaml` from the workspace, as the run starts (`flow-run.ts`, the second `loadFlow`, and `projectLimits(config.folder)`). Its agents may edit and commit that copy, so a later run of the same workspace uses their check command and sandbox limits; landing also carries the edit into the base branch, where a person sees it in the diff. Trust, network and budget are safe: they are on the project record. Read the file from the project's repo, at the base branch's commit, instead (found 2026-12-08).
- **Lamproom's own commits run the repo's hooks.** Landing and the commit of `.lamproom.yaml` go through `hostGit`, which runs hooks because they live in the git dir a box can't write. A repo with `core.hooksPath` in its work tree (husky's `.husky/_`) keeps them where a run without a task workspace writes, so a hook a box planted would run on this machine at the next landing or settings save. Turn hooks off for Lamproom's own commits (`core.hooksPath` pointing at an empty folder, set in `hostGit`); it changes landing too, so it waits for Alex (found 2026-12-08).
- **Untrusted projects can't run on macOS.** They need Docker with gVisor's `runsc` runtime, which Docker Desktop doesn't offer. So `isolationFor` refuses them, and the doctor says "not available on macOS". This fails closed. Ways forward: a Docker that has `runsc`, such as a Colima VM with gVisor installed (Lamproom finds `runsc` in any Docker through `docker info`); a Linux host; or a VM-per-container runtime as a new ExecHost. Alex decided 2026-12-06 to keep refusing for now.

The review's deferred findings, lower priority. Its full list is in the ledger.

- **Plugin tools.** On Claude, a plugin's tool that writes files passes without asking. Only the listed edit and shell tools ask. This applies only to a tool the flow's `permissions.allow` already lets run.
- **"Every file edit" plus a saved script prefix.** Waiting on D-3. Together, rules like "every file edit" and `pnpm test` let an agent run anything: it edits `package.json`, then runs the script. With a check step such as `pnpm test`, the edit rule alone is enough.
- **`projects.json` locking.** The app, lr-run-flow (`addApproval`) and the knowledge scheduler all write it with no lock, so a rare simultaneous write could be lost. Closes when projects move to SQLite.

### Run folder trust

- **`state.json` is unsigned.** It holds each gate's decision and each step's attempts, so whoever can write a run folder can mark a gate passed. Today only host processes can: a box never sees `runs/`. Sign it as `flow.json` is, if a box ever gets near the runs folder.
- **The `flow.json` signature covers its text only, not the run it belongs to.** A signed `flow.json` and `flow.json.sig` copied in from another run are accepted. Sign the run's name together with the text.
- **Two readers trust an unsigned `flow.json`.** `runFolders` in `packages/cli/src/workspace-git.ts` reads `config.folder` to decide whether a workspace counts as in use, and `packages/cli/src/flow-logs.ts` reads `pin.artifactsDir`, which decides which folder's `.md` files the artifact route serves. Check the signature there too, or take the values from somewhere a box cannot write.
- **A box can forge the project lock.** It can write `<folder>/.lamproom/lock` with any `runDir`, and a later run's stale-lock cleanup (`stopLeftovers`) reads pid logs from that folder and can signal a process group. This was true before the signed runs; the lock lives in a folder the box writes.
- **On a data folder without hard links, two first runs at once can read a half-written `run-key`** and refuse. The refusal is clean and the next run works.
- **A runs folder that is `--folder` itself** gives the docker box a tmpfs over its whole workspace, and its edits are lost silently. Refuse the run at start.
- **Env precedence differs between exec hosts.** The docker host lets a variable the caller set win over a profile name; the OpenSandbox relay lets the profile win. Harmless today, since nothing sets both.

### Saved shell rules and the guard

- **A saved shell rule is only as safe as the files its command reads.** Git hooks, aliases, `core.fsmonitor` in `.git/config`, `package.json` scripts and a Makefile all run when the command does, and an allowed edit can change them. Nothing denies edits under `.git/` in Trusted runs. `GIT_RUNNERS` is a deny-list and does not cover `instaweb`, `daemon` or `hook`. Deny edits under `.git/` and turn the list into an allow-list.
- **`guard.ts` looks up `WRITE_TOOLS[tool]` with a model-supplied name on a plain object.** Use `Object.hasOwn`.

### Settings file

- **An invalid `trust` or `budget` key in `settings.json` falls back to its default** (Normal, no cap), which quietly lowers protection. A key that guards something could refuse the run instead of falling back.
- **Bad `agents` or `internal` values are replaced by the defaults without a warning.** `upgradeOld` turns a value that is not an object into the defaults first, so the "must be an object" branch in `packages/cli/src/app-settings.ts` is dead.
- **Any settings key that falls back freezes two readers.** `budget()` in `packages/cli/src/flow-run.ts` keeps the last good value for the rest of the run, and `listAllAgentModels` (`packages/cli/src/agent-models.ts`) stops listing models, even when the key that fell back is not theirs. A key Lamproom does not know freezes neither.

### Electron window

- **`appUrl` is not origin-normalised.** With `LAMPROOM_PORT=80` the app's own links count as external.
- **`will-redirect` is not guarded.** An own-origin route that redirects out, such as the Jira auth start, loads inside the window.
- **`will-attach-webview` and `setPermissionCheckHandler` are not set.**

## Analysis agent

From [[Analysis Agent Handoff]]. Decision numbers refer to its *Decisions open to your review*.

### Set aside by the analysis review

The final review declined to judge these. I left each as it is.

1. **Whether the analyst's skill files can be reached inside a box.** The skill folder lives in the app, outside the repo, but the run copies it into the step's temp folder (`withAsking` in `run.ts`, since `6732849`), and every box gets that folder. What is left is one real run in each tier; a draft-mode run costs $0 and needs the OpenRouter key.
2. **The cost of an automatic analysis after every clone.** Waiting on D-8. Up to $0.50 each by default, set at `/settings/internal`. That is the mockup's design; see decision 2.

## Knowledge assets

From [[Knowledge Assets Handoff]]. Decision numbers refer to its *Decisions open to your review*; m-numbers to its *Review*.

- **Agents in a task worktree get neither map** (decision 6). Waiting on D-9. Most real work runs in a worktree, so this limits the value of the feature most.
- **The wizard can wait minutes** on a large repo's Serena index (decision 4). Waiting on D-10. The build's shell step stops at 20 minutes.
- **The seeded *Scratch* project gets built on its own.** Waiting on D-11. It is a Trusted Software project, so the scheduler's first pass builds its maps on this machine, which downloads graphify, Serena and its language servers through `uvx` once. Free, but it uses the network.
- **A file a run makes appear between a Trusted build's delete of `.lamproom/knowledge` and its write could still steer the write** (review m1), a scheduled build included. A symlink at `.lamproom` or at `.lamproom/knowledge` is covered: runs refuse the first, and the build deletes the second. Runs also refuse the maps when git tracks anything under `.lamproom/`, but the build itself doesn't check.
- **A Serena index outlives turning Serena off, only when both maps are off.** With either map on, the next build deletes the whole folder, so the index goes. With both off no build runs, so the files stay in `.lamproom/knowledge/` until removed by hand; runs stop getting Serena at once.

## Project budget

From [[Project Budget Handoff]]. Decision numbers refer to its *Decisions open to your review*. Its fourth open question, whether the analysis agent's cost counts, is answered: it does, since the analyst runs as an ordinary flow ([[Analysis Agent Handoff]]).

### Budget open questions

The final review set these aside as yours to decide.

1. **Which month does a resumed run spend against?** Waiting on D-4. Today, its start month (decision 1). A run that paused on Oct 31 and resumes in November is refused against October's cap until that cap is raised. The alternative is to check a resume against the current month, counting the run's earlier spend in October and its new spend in November.
2. **Should *Start anyway* lift the cap for the rest of that run?** Waiting on D-5. Today it does: after *anyway*, only the flow's own budget limits that run until it next pauses. The alternative is to let it through and then pause again at the next agent call.
3. **Should runs outside the app's `runs/` folder count?** Waiting on D-6. A run started from the command line in another folder, without `LAMPROOM_RUNS_DIR`, writes its run folder elsewhere. The app's runs never see it, so they leave its spend out of the cap, and its own cap check misses the app's runs the same way. The runs page never lists it either. The runs folder layout predates this branch.

### Budget deferred findings

Minor problems the review found and that were left unfixed.

- **Every check reads every run folder.** `listRuns` also checks each run's status (a second `state.json` read, `host.json`, a process probe), plus a `realpath` per run of the month, on every pass of `drive`'s loop. Fine at hundreds of runs; a lighter reader, or a cache by modification time, past that.
- **The project page's run list and the sidebar's scope count a nested project's runs under the outer project.** `inProject` (defined in `app/projects/api.ts`, used in `app/projects/project.tsx` and `app/sidebar.tsx`) is a path-prefix test, so a project inside another's folder shows its runs in both lists, while the card counts each run once, by its innermost owner (`ownerOf` in `cli/src/projects.ts`). Filter by the owner the server reports, if nested projects become common.

## Project memory

From [[Project Memory Handoff]]. m-numbers refer to its *Review*.

- **Keyword stuffing wins recall** (m3): ranking is a raw count of shared words, so a hostile note listing many common words still ranks first. A recall takes at most three notes from one run, so one run can no longer crowd the rest out; bm25 ranking waits for FTS5.
- **Forged answers** (m5): a Trusted agent's shell can write its step logs, so a forged question and choice is saved as *your answer*.
- **Keyword recall is crude.** No stemming (`test` and `tests` are different words), no synonyms, and a long preamble matches broadly. Fine for 500 short notes; Mem0 or FTS5 is the upgrade, and FTS5 is now one table away: the notes are rows of `memories` in `lamproom.db`.
- **There's no measure of whether memory pays** (Measuring Memory Payoff): no inbox-repeats meter, and part 7's tokens are billed inside the run.
## Slack escalation

From [[Slack Escalation Handoff]].

- **Two Lamproom servers on one data folder can both post.** The `globalThis` guard is per process, and each server records an ask as tried before it posts, so the other skips it for 60 s (`RETRY_MS`). A double post needs both servers' passes to read `escalations.json` before either records the ask (its read-modify-write in `update` isn't atomic), or a post that takes longer than the 60 s wait. The same holds for imports: at start each server fails every `running` import in the shared `lamproom.db`, so a second server starting mid-import ends the first one's import as failed.
- **Answers from Slack need the server's socket.** While it reconnects, a click or a submission is delivered again by Slack on the next connection, or lost after Slack's retries.
- **`escalations.json` keeps a secret-looking ask's prompt text for a week**, because the Slack repaint needs it. `looksSecret` knows only a few secret shapes. `askModal` still uses `stepOf` and is safe only because `escalation.ts` refuses secret asks before it builds one.
- **The default Lamproom address is `http://localhost:3000`** (`packages/cli/src/settings.ts`), but the server listens on 127.0.0.1 only. When another app holds port 3000 over IPv6, a Slack "Open in Lamproom" link reaches that app instead. The startup link moved to 127.0.0.1 on 2026-12-08; changing this default would change saved settings, so it waits for Alex.
- **Agents' questions in runs started without `--page`** (a terminal-only `pnpm lr-run-flow`) have no asks file and never escalate.

## Machine doctor

From [[Machine Doctor Handoff]] (`pnpm lr-doctor`, merged into dev 1988916) and the System status page (`/settings/status`, branch `feature/doctor-page`, 2026-11-17). Paths are under the repo root; bare file names such as `doctor.ts` are in `packages/cli/src/`. The calls made while building `lr-doctor` itself are in [[Machine Doctor Handoff#Calls made without asking]].

- **Packaging the Electron app** (unbuilt; option 2 of the doctor design) would drop `node` and `pnpm` from the doctor's list.

### System status page minor issues

Found by the page's final review and left unfixed. None blocks merging.

1. **Docker, gVisor and `gh` still run one after another before the other checks.** Accepted; named in the code (a
   `ponytail:` comment on the serial phase in `doctor.ts`). With Docker stuck the page waits about 20 s, plus `gh`'s time.
   The phase goes, with its test, once no blocking probe can be passed in.

## Markdown backlog import

What `feature/markdown-import-agent` (2026-11-27) left for later. It moved the importer-agent-first import from `feature/markdown-task-source` onto the task-source stack. How it works is in [[Backlog Importer Agent]].

| Issue | Effect | Where |
|---|---|---|
| The importer's run takes the repo's folder lock | While another run works in the repo, every markdown import is read by the parser instead, and the note says why | Same as the repo analyst; `startRun` |
| A group heading with only an HTML comment reads as a task | A `##` whose only content of its own, before its first `###`, is an HTML comment (a common way to annotate a group) is read by the parser as one task, with its `###` tasks folded into that task's text. A line holding only an `{#id ...}` block does the same. The importer agent, which runs first, may still read it right | `packages/adapters/src/ticket/markdown/normalize.ts` (`groupSpans`). Skip `html` nodes when looking for the first child. With that fix, also assert that *a ## with text keeps an unknown ### section* keeps the criteria out of the body, and pin a group task's `### Acceptance criteria` |

## Task source

Built on `feature/wizard-task-provider` (2026-12-14): a Tasks step in the new project wizard, and a Task source page in the project's settings; the mockup is `docs/mockups/new-project-task-source.html`. Left open:

1. **The repo file list shows sizes, not each file's task count.** The mockup shows counts; that needs one GitHub call per file.
2. **The Jira project list shows no open-issue count per project, and lists at most 100 projects.** The mockup shows the count.
3. **A notice is only raised for Markdown imports from a named file.** Jira imports raise none.
4. **The Jira-connected parts were never looked at in a browser.** Jira is not connected on the build machine, so the wizard's Tasks step and the Task source page (project list, JQL count, sync choices, `Save and sync now`, `Sync now`) were only tested in code.
5. **A Markdown source imported from a file on this machine reopens as a repo path.** In Settings → Task source, `taskDraftOf` knows only the label, so the page shows it as not in the repo.
6. **The Task source page's repo file list comes from the checkout's tracked files but is labelled with the base branch.**
7. **The wizard's repo file list ignores GitHub's `truncated: true`,** so a very large repo can hide `BACKLOG.md` from the list (`ghMarkdownFiles`, `packages/cli/src/github.ts`).
8. **When the repo file list fails or is still loading, the Tasks step lets Continue pass;** the clone log then says `-- import not started: … no such file`.
9. **A branch GitHub does not know gives 502 from `/api/github/files`, not 404.**
10. **`MD_PATH` only treats `/` as a separator,** so `..\x.md` passes the client check; the server's real-path check in `textOf` still refuses it (Windows).
11. **The backlog preview cache key in the Tasks step leaves out the repo owner.**
12. **`/api/jira/count` and `/api/jira/projects` read Jira settings before their `try`,** so a settings read error is not redacted or handled.
13. **`/api/import/markdown` and `/api/import/jira` have no UI caller any more;** kept as API entry points.
14. **A backlog import that gives up holds the folder.** The importer's run is not stopped when it passes its 10 minutes or waits at a gate, so after a clone the knowledge build and the analysis waiting for it are refused (`startBacklogImport`, `packages/cli/src/backlog-import.ts`).

### Task source rulings to review

What Claude decided on Alex's behalf while building and reviewing `feature/wizard-task-provider`, in the order made: what was decided, why, and what it costs if wrong. Remove an item once it is reviewed.

1. **Browser code imports values only from Node-free modules.** The shared task-source values (`EVERY`, `MD_PATH`, `MAX_BACKLOG_BYTES`, `TaskChoiceSchema`, `describeChoice`) moved into a new `packages/cli/src/task-source-rules.ts`, which `task-sources.ts` re-exports, because the plan had the wizard import them from modules that open the database. If wrong: one extra small file.
2. **The unseen Jira-connected screens count as a check Alex owes, not a code gap** (item 4 above). The reviewer checked their copy word for word against the plan, and connecting Jira needs Alex's own account. If wrong: a layout fix later.
3. **Settings → Task source drops the wizard's "after the clone" wording.** The sync note there says "The first sync runs when you save.", and the "import right after the clone" checkbox is hidden, because *Save and sync now* and *Sync now* cover it. If wrong: two copy edits.
4. **The settings page's Markdown preview adds "imported when you press Import"**, for the same reason as ruling 3. If wrong: one copy edit.
5. **Saving a task source still resets "last synced"**, as the plan says (`setTaskSource`). If wrong: re-saving an unchanged by-hand Jira source shows "never".
6. **A backlog import that gives up holding the folder was recorded, not fixed** (item 14 above). The final review's one fix wave made the build wait for the import and for the lock, which covers every import that finishes; the cheap fix for the rest is to stop the importer's run when it passes its 10 minutes or waits at a gate. If wrong: now and then a new project gets no analysis.

## Desktop app on Windows

What stops Lamproom working on Windows, found while making the Electron app (`feature/electron-app`, 2026-11-15). Items marked "Fixed in 9.x, unconfirmed on Windows" are fixed in code; the rest are not. Nothing has been run on a Windows machine either: every item comes from reading the code, so each fix needs a run on Windows to confirm it.

The app's own shell, `electron/`, is written for Windows. The rest of Lamproom assumes macOS or Linux. Paths below are relative to the repo root.

### What already handles Windows

- `electron/path.js` reads the current machine and user PATH from the registry (an app opened from Explorer gets Explorer's PATH, which misses tools installed since login), then adds the usual install folders that exist: Program Files `nodejs`, `Git\cmd`, `GitHub CLI` and `Docker\Docker\resources\bin`; `%USERPROFILE%\.local\bin` (Claude Code's installer); `%APPDATA%\npm`; Scoop's shims; Chocolatey's `bin`. Only the folder list is tested (`electron/path.test.js`). The registry read has never run.
- The page's Stop writes a `stop` file in the run folder (`stopRun`, `packages/cli/src/flow-logs.ts`), not a signal, so asking a run to stop works. What the run then does to its processes is fixed in 9.3, unconfirmed on Windows; see [[#Process control on Windows|process control]].
- Secrets live in `secrets.json` in the data folder, not the macOS keychain, as `CLAUDE.md` asks.
- `packages/adapters/src/credentials/env-file-resolver.ts` skips its `0600` check on `win32`, where file modes mean nothing.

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
- a start that names no run folder in time (`packages/cli/src/flow-start.ts`); on Windows it force-kills, as nothing follows its stop up.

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

- New projects default to Normal (`defaults.trust` in `packages/cli/src/settings.ts`; the New Project wizard and project settings only display it), so on Windows each new project refuses its runs until its trust is set to Trusted. Nothing defaults them to Trusted there.
- The doctor (`packages/cli/src/doctor-needs.ts`) still asks for Docker, the box image and gVisor for Normal and Untrusted projects and for flows with `sandbox:`, though no box can start on Windows. It should say boxes aren't available there instead.

**Confirm on Windows:** a Normal project's run stops at setup with the message above, and the same project set to Trusted runs on the host.

### Smaller Windows gaps

| Gap | Where | Effect | Fix |
|---|---|---|---|
| Failure fingerprints saw only POSIX paths. Fixed in 9.1, unconfirmed on Windows | `packages/core/src/flow/fingerprint.ts` (`ABSOLUTE_PATH`) | `C:\…` paths are now cut to their last segment, and the unit test passes | Confirm on Windows that the paths real tools print (`C:\…` and `C:/…`) are cut, so the same failure in two checkouts keeps one fingerprint |
| Env assignments in `package.json` scripts. Fixed in 9.1, unconfirmed on Windows | `package.json` `test:packages`, `test:live` | The scripts no longer set a variable inline; `test:live` reads `packages/live.env` through `--env-file` | Confirm on Windows that pnpm runs both scripts under `cmd.exe` |
| File modes are ignored. Documented in 9.9 | `packages/cli/src/secrets.ts` (`secrets.json`), `jira.ts` (`jira.json`), `flow-run.ts` (`sandbox.json`), all `0o600` | The files take the data folder's permissions. The user's profile is private by default, so this is acceptable unless the data folder is moved somewhere shared | `docs/Development.md` says to keep Lamproom, or `LAMPROOM_DATA_DIR`, under `%USERPROFILE%`; no code change unless the data folder can live outside the profile |
| The keychain message named macOS only. Fixed in 9.9 | `packages/cli/src/flow-run.ts` (the comment above the token refusal) | The message users see is platform-neutral; the comment now names both logins, the macOS keychain and `%USERPROFILE%\.claude\.credentials.json`, neither of which a container can read | None; this was wording only, so there is nothing to confirm on Windows |
| A bare command name runs from the spawn's cwd. Not fixed | `hostCommand`, `packages/adapters/src/exec/host.ts`; the bare `git` spawns in `packages/adapters/src/workspace/host-git.ts` (`hostGit`), `packages/cli/src/projects.ts` (the repo check and the `git` helper) and the `workspace-git` helpers | On Windows libuv searches the spawn's cwd before PATH, and these cwds are task worktrees, untrusted repos. `hostCommand` returns a bare name when PATH has none, so a `claude.exe` committed to a repo would run when `claude` isn't installed. The `git` spawns never go through `hostCommand`, so a committed `git.exe` or `git.com` would run even though Git is installed. This predates the Windows work (9.5 and 9.6 closed it for `cmd.exe` and `sh.exe` only) | Resolve `git` (and every bare-name host spawn) to an absolute path from the absolute PATH dirs, as `posixShell` does; on `win32`, refuse to spawn a bare name when that search found nothing, with a message that names the command and says to install it |
| The guard expands `~/` but not `~\`. Not fixed | `packages/core/src/guard.ts` (`checkToolCall`, about :140) | On Windows a write path `~\x` is resolved as `cwd\~\x`, a path inside the worktree, not under the home folder. 9.8 gave `expandHome` (`packages/cli/src/config.ts`) all three forms, but core can't import cli's | Give core its own small expansion that also reads `~\`, or move `expandHome` somewhere core can import |
| A run's folder under `.lamproom\worktrees`. Fixed in 9.8, unconfirmed on Windows | `packages/cli/src/workspace-git.ts` (run lookup), `owns` in `packages/cli/src/projects.ts` | The lookup uses the separator-aware `owns` instead of a hard-coded `/`; the unit tests pass | Confirm on Windows that a run under `C:\…\.lamproom\worktrees\task-x` shows as that worktree's last run. `owns` is a plain `startsWith` on the platform separator, so a `C:/…` repo path against a `C:\…` run folder doesn't match; both must come from the same source |
| `nvm` is not a fallback folder | `electron/path.js` (both platforms) | If the shell or registry read fails, a `node` from nvm or nvm-windows is not found | Bundle Node with the packaged app, which also removes the need for `node` on PATH |

### How to check a Windows fix

There is no Windows machine in the loop yet. For each fix:

1. Add a unit test that passes `'win32'` as the platform, as `electron/path.test.js` does, for anything that builds a command line or a path.
2. Run the app on Windows: `pnpm install`, `pnpm build`, `pnpm electron`. Then start `flows/review-loop.yaml` from the New run sheet, stop it from the run page, and confirm no `node`, `sh` or agent process is left (`tasklist | findstr /i "node sh claude opencode"`).

## License

Lamproom is under Apache-2.0 since 2026-11-19: `LICENSE` is the apache.org text, unchanged, `NOTICE` names Clear Cloud Software, Alex's company, as the copyright holder, and every `package.json` says `"license": "Apache-2.0"`. `CONTRIBUTING.md` says contributions come in under the same license. Left open:

1. **Third-party terms once builds ship** (waiting on D-13). `LICENSE` covers Lamproom's own code only. A packaged Electron app should ship third-party notices, including libvips (LGPL-3.0-or-later, through `sharp`). The Claude Agent SDK, and the Claude Code CLI that `docker/Dockerfile` installs, are Anthropic's, all rights reserved. Check the terms the SDK's `LICENSE.md` links to before redistributing them, for example in a published image.

## Model classes

Built on `feature/model-classes` (2026-11-27); the design is [[Model Catalogue]], with its departures listed there. Left open:

1. **App-start listing.** The listings run one CLI at a time, and `harnessStatus` (up to about 2 x 20 s) runs outside the 60 s list timeout, so a slow check delays the later CLIs; a `ponytail:` comment in `listAllAgentModels` names it. Run the CLIs in parallel, with `harnessStatus` under the timeout, if that is felt.
2. **Missing tests.** Claude's default list is untested: the SDK needs a CLI that speaks its control protocol.

## Draft mode

Built on `feature/draft-mode-free` (2026-11-30); the design is `docs/superpowers/specs/2026-11-30-draft-mode-free-router-design.md`. Left open:

1. **A testing aid** (waiting on D-12). Draft mode runs everything on OpenRouter's free router while Lamproom is being built. Once the app is stable, remove it or give it back its PRD meaning, the cheapest models.
2. **The router is a black box.** Accepted with approach C, which chose the free router knowing this. OpenRouter doesn't promise that `openrouter/free` picks only models that can use tools, the run doesn't say which model answered, and OpenCode's catalogue caps its output at 8k tokens.
3. **Free limits stall or end steps.** Past 20 requests a minute, or 50 a day on an account that has bought less than $10 of credit, OpenRouter answers 429. OpenCode retries provider errors itself, and the run log now shows each retry as a `warning` line, but a step stuck on 429s still does not fail: AI steps have no default timeout (open question: should they get one?). Not checked against OpenCode 1.19.3's retry policy. Set `timeout_minutes` on steps you try in draft mode.
4. **Not everywhere, by design.** `lr-run-agent`, `lr-run-flow --check` and the flow designer ignore draft mode (a test pins `--check` and `--mermaid`).
5. **The sandboxed tiers need Lamproom's key.** A Normal or Untrusted box gets only the key saved on the OpenRouter settings page or exported as `OPENROUTER_API_KEY`; OpenCode's own login (`~/.local/share/opencode/auth.json`) works only at the Trusted tier, on the host.
6. **What does not travel to OpenCode.** A Claude plugin's MCP servers, hooks and agents don't load in a draft run, and a `skill:` from a plugin not in `plugins:` runs without it (both as on OpenCode already). Whether OpenCode inside an OpenSandbox box knows `openrouter/free` when models.dev is blocked is under *Real runs*.

## Artifacts page

Built on `feature/artifacts` (2026-12-06); the design is `docs/superpowers/specs/2026-12-06-artifacts-design.md`. Left open:

1. **Artifacts go with their workspace.** Cleaning up a workspace deletes `.lamproom/<run>/` with it, and the page only counts such runs. Open question: keep a copy, read them from the branch, or leave it?
2. **Compare has no diff.** Two runs' plans are read side by side, not diffed.
3. **No type filter.**
4. **Mermaid blocks show as code.** The docs page draws them; artifacts don't.
6. **Nested projects on the project page.** Its run list and the rail's counts use `inProject`, a prefix test, so they include a nested project's runs; the Artifacts page uses `ownerOf` and doesn't.
7. **The renderer leans on marked's internals.** `renderArtifact` resets marked 16.4.2's `escaped` flag on text tokens (`walkTokens`), because text after an inline `<pre>`, `<code>`, `<kbd>` or `<script>` comes out raw otherwise. A `marked` upgrade needs the spike again.

## Skills library

Built on `feature/skills-library` (2026-12-06); the design is `docs/superpowers/specs/2026-12-06-skills-library-design.md`, and the page is under *Capability Library* in [[Running Agent Work]]. Left open:

1. **Old commit folders are never deleted.** An update keeps the folder it leaves, because a run may have mounted it. Delete one once no unfinished run's `flow.json` names it (`packages/cli/src/library.ts`).
2. **The URL takes no branch, tag or subfolder.** Install takes the remote's default branch. A repository whose only skill is a `SKILL.md` at its root doesn't install (`packages/cli/src/library.ts`, `library-git.ts`).
3. **Skills only (S1).** No agents, seeded skills, bundle packs or provider packs. A step's role stays its inline `system_prompt` ([[Capability Library Decisions]]).
4. **Used by is partial.** It sees the recipes in the flows folder and the runs in the app's runs folder. Recipes elsewhere on disk, and runs that `lr-run-flow` started in other folders, aren't seen, so Remove can pass while one of them still names the plugin (`packages/cli/src/library.ts`, `usedBy` and `removePlugin`).
5. **A step mounts one plugin.** D14's `extra_plugin_ids` isn't built, so a step can't mount a second plugin beside the one its `skill:` names (`packages/cli/src/config.ts`).
6. **No size limit on a clone.** A preview clones whatever the remote holds, one commit deep (`packages/cli/src/library-git.ts`).
7. **A trailing slash makes a second plugin.** A URL is compared exactly after trimming, so `https://h/a/x/` and `https://h/a/x` of one repository count as two. The second gets a `409` instead of an update (`packages/cli/src/library.ts`).
8. **Two processes can install one name at once.** The app and a CLI can both pass the URL check before the upsert. One process can't interleave with itself, because install is synchronous (`packages/cli/src/library.ts`).
9. **A stale preview rolls a plugin back.** A preview of a URL, confirmed after a newer install of the same URL, moves the plugin to its older commit without a warning (`packages/cli/src/library.ts`, `installPreview`).
10. **Git's own ssh settings are overridden.** `GIT_SSH_COMMAND` is always set, to keep ssh from prompting, so git's `core.sshCommand` and `GIT_SSH` are overridden; a user's own `GIT_SSH_COMMAND` is kept, with `-o BatchMode=yes` appended. The user's `~/.ssh/config` still applies (`packages/cli/src/library-git.ts`).
11. **`lr-doctor` doesn't see the library.** It builds its own rules without it, so it doesn't flag a step naming a plugin the library lacks (`packages/cli/src/doctor-needs.ts`).
12. **Remove knows two run statuses.** It counts a run as unfinished unless it is `done` or `failed`. A future terminal status would block Remove until it is added (`packages/cli/src/library.ts`, `removePlugin`).
13. **A pending confirm survives Cancel and Esc.** Its late `onOpenChange(false)` can close a dialog opened since (`app/library/install.tsx`).
14. **"Select a plugin." shows for a moment after an install.** The detail pane has no selection until the list refetches (`app/library/install.tsx`, `library.tsx`).
15. **Reopening the install dialog during its exit animation keeps the old state** (`app/library/install.tsx`).
16. **The page borrows the runs screen's `rn-list` class for its layout** (`app/library/library.tsx`).
17. **An unexpected error after the clone is answered `400`, not `500`** (`packages/cli/src/library.ts`).
18. **A URL holding credentials is shown as is.** `https://user:token@…` is stored in the `plugins` row and printed on the page (`packages/cli/src/library.ts`, `app/library/library.tsx`).
19. **A paused run blocks Remove until it ends.** A stopped, parked or crashed run can still be resumed onto the plugin's folder, so Remove waits for it (Alex's call, 2026-12-07). The app can't discard a run, so a run that will never be resumed has to be deleted from the runs folder by hand (`packages/cli/src/library.ts`, `removePlugin`).

## Run engine gaps

Built on `feature/run-engine-gaps` (2026-12-06): automatic retries, stop one run and pause, manual steps, a machine-wide run queue with **Runs at once**, park and resume, flow versions and the designer's new fields. The handoff is [[Run Engine Gaps Handoff]]. Left open:

1. **The retry classifier reads error text** (a `ponytail:` comment in `isTransient`, `cli/src/flow-exec.ts`). One pattern matches a rate limit, an overload or a network error (a status number only after `API Error`, `HTTP` or `status`), and a kill by a signal or another nonzero exit is not retried. Let each adapter classify its own failures.
2. **A reused pid keeps a dead host's queue rows** (a `ponytail:` comment in `sweep`, `cli/src/run-queue.ts`). Compare the process's start time (`processStart`) if it bites. Until then a killed host's slots stay held while another process has its pid.
3. **A queue that cannot be opened lets the run go uncapped** (a `ponytail:` comment in `drive`, `cli/src/flow-run.ts`): `-- run queue: not opened: <why>; this run starts without waiting its turn`. The cap is not kept then.
4. **Docker resumes a parked run only by replay.** The container took the session with it, so the answer starts a fresh run with the notes and the answers, not a fork. Keeping the session outside the container would let it fork.
5. **Approval questions are not parked.** A Trusted project's *ask before edits* never reaches the broker, so a run waiting on one holds its slot and its process however long it waits.
6. **An unreachable branch in `park`** (a `ponytail:` comment in `execAi`, `cli/src/flow-exec.ts`): the case where the broker parks with no batch open should never run. Delete it if a test proves it dead.
7. **Quitting the app on Windows does not park a waiting agent.** `taskkill /T /F` ends the tree, so the agent is cut off and `--resume` reruns it (D4 says quit parks it). On macOS and Linux the run sees `LAMPROOM_APP_PID` go and parks. Needs a graceful stop on Windows.
8. **A forked resume fails once an OpenSandbox box has expired.** The box lives 24 h unattended, and there is no replay fallback when the session is gone.
9. **A question asked during a Pause waits the full 20 minutes before it parks**, holding the pause until then.
10. **An over-budget stop parks too**, which spends one extra turn on the agent's notes. D4 lists only Stop, Pause and quit.
11. **The page cannot discard one parked run by its id.**
12. **An answer that races a run parking is dropped**, and the question is asked again; the person answers twice. Resume instead when the run ends parked.
13. **A resumed run that then fails for another reason goes to the *run failed* gate**, and a person's Retry starts fresh without the answers, so they answer again.
15. **A resume restarts the retry count.** A run cut off and resumed may retry a transient failure three more times (`resume` in `core/src/flow/engine.ts`). Not tested or stated.
16. **Stale files and a race in the stop and pause files.** A Pause clicked in the milliseconds between `host.json` being written and `watchStop` starting is removed with the stale files. `watchStop`'s file calls are not guarded inside its `setInterval`, as the old `stop` file's are not. A stale plain `stop` file is not cleaned at start.
17. **Pause takes down gate prompts while other runs still finish.** The gates are asked again at `--resume`, not meanwhile.
18. **A manual step's note is saved to project memory** as a non-agent step's output (`ai: false`) with an artifact; whether it should be is not decided. A failed manual run has no fingerprint, so the same **Not done** twice never escalates as *failed the same way twice*.
19. **A queue call that throws mid-run crashes the flow.** `release` or `claim` failing (`SQLITE_BUSY` after 5 s) is not caught, unlike the open-time warning in item 3.
20. **A knowledge-asset run's deadline counts its time in the queue** (`cli/src/knowledge-run.ts`), so a busy machine can time it out before it starts.
21. **A retry prints "waits its turn" again for each of its runs**.
22. **Saving can fail after the file is written.** If the second `recordVersion` fails after the write, Save answers 500 though the file is saved, and the next Save gets 409 (`saveFlow` in `cli/src/flow-files.ts`). A broken database blocks every Save, by design.
23. **A version is found by the file's absolute path,** so a flows folder reached through a symlink can show 0 runs on a version, and a renamed recipe starts at v1.
24. **Restore with an unsaved edit asks twice,** once for the discard and once for the load. Restored text goes through the draft, so its comments and layout may differ from the old version.
25. **Clearing a typed model does not bring back the class it emptied** (on a step and on the flow's defaults). A `sandbox:` that is not a mapping is dropped when the flow is edited, and the designer's **Image** field does not say it is required.
26. **The egress host pattern is in three places**: `cli/src/flow-config.ts`, `cli/src/flow-run.ts` and `app/flows/draft.ts` (`EGRESS_HOST`, copied because the loader cannot load in the client bundle). Move it to `packages/core`.
27. **Not checked on Windows:** the pid check, the stop and pause files, and the quit path in item 7. The test of two processes claiming the last slot at once (`cli/test/run-queue.test.ts`) has run on macOS only.
28. **A Stop and a Pause in the same 400 ms poll turn a stopped manual step into an interrupted one.** `watchStop` (`cli/src/ask/page.ts`) handles `stops/<id>` then `pause` in one tick; the pause loop still finds the stopped manual run live and records it interrupted, so `--resume` asks it again instead of opening the *run failed* gate. Skip runs that have already ended in the pause loop.
29. **`host.json` is now written by rename** (`publish` in `cli/src/pin.ts`). On Windows a rename refused by a handle opened without share-delete (an antivirus scan) throws inside `watchStop`'s unguarded interval and crashes the host; `save()` has the same exposure for `state.json`. Catch and retry the write, or guard the interval (see item 16).
30. **The new screens have not been seen in a browser:** **Stop this run**, **Pause** and **Resume**, the queued banner, a manual step's **Done** and **Not done** on the runs page, **History** with **View** and **Restore**, the inspector's new groups and the **Runs at once** field. They pass typecheck, lint and unit tests only. Check them against a copy of the data folder until the branch is merged ([[Run Engine Gaps Handoff#Merging]]).

### Run engine open questions

Two rulings from the build, set aside on 2026-12-07 as yours to decide. Both are in [[Run Engine Gaps Handoff#Rulings made on your behalf]].

1. **Should Retry keep the answers after a resumed run fails?** Ruling 12; the answer settles item 13. Today, when a resumed run fails and is not retried automatically, the *run failed* gate opens, and **Retry** starts the step fresh without the answers, so the person answers again. That includes a resumed run the person ended with **Stop this run**. The alternative is for **Retry** to resume the parked run again with the answers it already has (the Retry decision's `run_failed` branch in `advance`, `core/src/flow/engine.ts`, would pass on the failed run's `resumes`). Claude would keep the answers. Where resuming is what broke, as when the forked session has gone (item 8), the retry could replay with the notes instead of forking.
2. **Should a database error block Save?** Ruling 14; the answer settles item 22. Today Save answers 500 and writes nothing when `lamproom.db` cannot record the version, and since 2026-12-07 creating a recipe does the same: it removes the file it wrote. That keeps the history complete, but a broken database then blocks every Save and every new recipe, while opening a recipe and starting a run carry on without it (`readFlow`, and ruling 3 for the run queue). The alternative is to write the file anyway and warn that no version was recorded. The next Save with a working database records the file as a `disk` version first, so the text still reaches the history, marked as a hand edit. Claude leans toward the alternative, so that Save matches the rest.

## Real runs

Paths that have only run against fakes and stand-ins. Each needs one real run, which spends money or a subscription or needs a real account, so none is part of the test suites.

- **OpenCode in an OpenSandbox box may not know the free router.** Draft mode runs every AI step on `openrouter/free`. Nothing checked that OpenCode inside a box knows that model when models.dev is blocked. Run one draft step in an OpenSandbox box with outbound traffic limited to OpenRouter, and see whether OpenCode finds the model.
- **Park and resume have run only with scripted agents.** Run a real Claude and a real OpenCode through a question left unanswered for 20 minutes, then answer it, and check the notes file, the forked resume and the replay. Check too what a Claude run costs after a forked resume: the cost may include the parked session's earlier turns, counting them twice ([[Cost And Control Open Questions]] #16). Only a live run shows it.
- **Project memory has run only with scripted agents.** Run a real agent through the commit and recall paths once, and check the notes it commits and the ones a later run recalls.
- **Slack escalation has never run against a real workspace.** Everything was checked against a fake that follows Slack's documented shapes. The first real setup may find a Block Kit field Slack refuses; the post's error then shows as a problem on the Connections page.
- **The two Slack tokens are not checked to belong to the same app.** If the app-level token is another app's, the socket connects and **Answer** clicks on the bot's messages never arrive. A real workspace is needed to confirm which field names the bot's app; then the check is code.
- **The importer agent hasn't run with a real `claude`.** It is the main import path, but it is tested only with a stand-in `startRun` and run output (`packages/cli/src/backlog-import.ts`, `internal/backlog-importer/SKILL.md`). Import a real backlog once and check the tasks it makes.
- **The importer's credentials depend on the project's tier.** A Trusted project runs the importer on this machine with the `claude` login. A Normal or Untrusted project runs it in a container, which needs `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`) set where Lamproom runs; without it the run never starts and the parser reads every backlog, and the note says so. Draft mode or an OpenCode importer in a container needs the OpenRouter key instead (on a Trusted project OpenCode's own login works on the host). Check each once.

## Inbox

`/inbox`, built 2026-12-06 on `feature/inbox` from the plan `docs/superpowers/plans/2026-12-06-inbox.md`. These are Claude's calls from that plan, settling questions in [[Human In The Loop Open Questions]], and are open to Alex's review.

1. **The inbox stores nothing.** It reads the asks the run hosts already write and answers through the run's answer route. There's no `questions` table: the SQLite rule covers project data, and the inbox keeps none.
2. **Five card kinds, one card per ask** (OQ #1, #3): `question`, `batch`, `gate` (a verdict gate), `failure` (an `escalation` or `run_failed` gate) and `paused` (a gate in a run whose host is gone, which opens the run page).
3. **Oldest first** (OQ #2), with paused cards after the live ones.
4. **No *Waiting on me / Everyone*** and no *waiting on <who>* (OQ #4). Lamproom has no people.
5. **`↵` never spends money** (OQ #29). It sends a question or batch and opens a paused card's run. A gate takes `a` and `r`; Retry and Fail are buttons you Tab to.
6. **Send back needs a reason** (OQ #27). The button stays off until the note has text. `↵` in the note sends back only after `r` opened it; a note you clicked into and typed (meant for an approval, say) never sends back on `↵`. The plan had any `↵` there send back, which broke call 5.
7. **`⌘↵` or `Ctrl+↵` sends from inside a field, and `esc` leaves the field** (OQ #30).
8. **The side panel shows only *running now*** (OQ #32). *Costing you*, *next decision*, *answered today* and *recently answered* need figures Lamproom doesn't keep; the costs page (not built) brings the burn rate.
9. **An *escalated* chip, but no countdown.** A card shows *escalated* once Slack has it.
10. **No number default, unit or placeholder** (OQ #12). `Question` has no such fields.
11. **Runs started without `--page`** write no asks, so they don't reach the inbox, just as they don't escalate.
12. **A paused card has *Dismiss*** (second review). It writes an empty `dismissed` file in the run folder (`POST /api/runs/[run]/dismiss`, paused runs only), and the run's paused cards stay out of the inbox and the rail count while that file is newer than `state.json`. A resume rewrites `state.json`, so a gate the run stops at again comes back. The run page still shows the run.
13. **The host to allow is offered, never filled in** (second review), on the inbox and the run page alike. The step's output names it, and an agent writes that output; allowing it opens the box's egress. *Use <host>* fills it in with one click.
14. **Keys on a button or link outside the open card are the browser's**, except `esc` (second review). Tabbing to another card's header or the rail and pressing `a`, `r` or a digit no longer decides the open card. When a card opens because the queue changed, focus moves to it only from the queue or from nowhere.

Known limits, and the final review's minor findings, not fixed:

- A dismissed paused run comes back if anything rewrites its `state.json` without resuming it.
- An agent's question left unanswered for 20 minutes parks, and its run asks it again under a new ask id: its card moves down the queue as if newly asked, and an answer typed into it but not sent is lost (the page keeps what you type by card key).

## Docker egress proxy leftovers

From [[Docker Egress Proxy Handoff]] (feature/docker-egress-proxy, 2026-12-06).

- **OpenCode's cold start is refused every step.** A box starts with an empty cache, so each OpenCode step asks `models.opencode.ai` for its model list and `registry.npmjs.org` for a package, and each run prints three `-- sandbox: refused` lines for them. OpenCode works without both (live run, 2026-12-08), but the lines hide the refusals that matter. Try `OPENCODE_DISABLE_MODELS_FETCH=1` in the box env (`run-proxy.ts`), and find what it fetches from npm ([[Docker Egress Proxy Spike]]).
- **An allowed tunnel leaves no line in `egress.jsonl`.** Route calls and refusals are logged; a CONNECT the list allows is not, so the log can't show that a box reached `example.com`. Log the host and the bytes each way when a tunnel closes.
- **Metering at the proxy.** Only the proxy sees model calls an agent makes outside its CLI. Count spend there: price calls from the approved models' price snapshot, refuse a model with no price, and stop a spent run with a status the CLIs don't retry (they retry a 429).
- **The proxy has no timeouts.** No idle or connect timeout on a tunnel or a route call. And `run-proxy.ts` doesn't guard the caller's `onEvent`: a throw there ends `lr-run-flow` (`flow-run.ts` guards its own).
- **Duplicate JSON keys.** The body checks use `JSON.parse`, which keeps the last copy of a repeated key. An upstream that keeps the first copy could act on a `model`, `tools` or `mcp_servers` the proxy never checked. Refuse a body with a repeated key if an upstream is found to keep the first.
- **The real keys show in `docker inspect`.** The proxy container gets them by name (`-e NAME`), so its `Config.Env` holds the values. A box can't run `docker inspect`, but anyone with Docker access on this machine can.
- **The Ollama forward goes around `egress: []`.** It is raw TCP to this machine's Ollama, so a box in a run with a local-model step can make Ollama `pull`, `push` or `create` against any registry. Fix: an HTTP route with no credential and an allow-list of the Ollama calls OpenCode makes, once they are recorded (the spike covered OpenRouter only) (`run-proxy.ts`, `flow-run.ts` `proxyFor`).

## Cost page

Built on `feature/costs-page` (2026-12-08); the design is `docs/superpowers/specs/2026-12-06-costs-page-design.md`. Left open:

1. **A run's whole cost counts on the day it started.** A run that paused for days books its later spend on its first day, as the budget books it in its first month (Budget open question 1, D-4).
3. **Claude's live price is a list price by family.** A Claude model outside `haiku`, `sonnet` and `opus` shows as without a live price, and the burn rate leaves it out. The Pricing Service design is the fix.
4. **Each poll reads every run folder**, plus the whole log of each live agent run, every 10 s. This is fine at hundreds of runs and logs of a few MB (Budget deferred findings).
5. **OpenCode's $0 for a model it can't price counts as free**, in spend and in the burn rate. The run warns about it as it ends (`flow-exec.ts`). A rate table, or OpenRouter's own price list, would fix it.
8. **From the final review (minors, left as they are):**
   - A `state.json` record without `id`, `step` or `attempt` adds its cost to the budget (`listRuns`) but not to `/costs` (`spendOf`). The engine never writes one, and an agent that can write the file can lower a cost anyway.

## SDLC flow

What `feature/sdlc-flow` (2026-12-08) left for later. How the flow works is in [[SDLC Flow]].

1. **A finished task ends at a branch, not a pull request.** Lamproom doesn't push or open PRs, and nothing writes back to the backlog or the issue, so `BACKLOG.md` keeps its boxes unticked. Alex chose landing for the demo (2026-12-08).
2. **Every task is started by hand.** **New run** takes the task's text, not the task, and the board can't start runs yet, so the task's status doesn't follow its run.
3. **Tasks must run one at a time.** A task workspace branches from the base when it is made, so a second task started before the first lands doesn't see the first one's code.
4. **`implement` may run only `pnpm`.** A project on npm or yarn needs its own `Bash(...)` pattern in the flow.
5. **The review is read-only.** It reads the diff and the check's output; nothing runs the app or its UI. On a repo without tests, such as the demo app, the check is only lint and a typecheck.
6. **The review's base branch is `main` unless the agent works out another.** The flow doesn't know the project's base branch, so the prompt names `main` and asks for the branch the task's branch started from otherwise.

## Command line

What the app can do that the `lr-*` commands can't, from a review of the app's 59 API routes on 2026-12-08. Every route wraps a function in `packages/cli/src/`, so each item below is a thin command once a use for it appears. The first group, `lr-project`, `lr-runs` and `lr-inbox`, is built on `feature/cli-projects-and-runs` (plan: `docs/superpowers/plans/2026-12-08-cli-projects-and-runs.md`). Alex left the rest for later.

### Decisions in lr-project, lr-runs and lr-inbox

These are Claude's calls while building, open to Alex's review.

1. **Three scripts with subcommands.** `lr-project add | list | set | remove`, `lr-runs list | show | stop | pause | answer`, and `lr-inbox`, with no `lr` dispatcher. The code is in `packages/cli/src/project-cli.ts` and `runs-cli.ts`.
2. **Exit codes as `lr-doctor` uses them.** 0 done, 1 refused (one line, `lr-<name>: <why>`, on stderr), 2 a bad argument, 130 Ctrl+C at a question.
3. **Reads print text, or with `--json` what the code behind the app's pages returns.** That is `listRuns`, `readRun` and `readInbox`. `lr-project list --json` prints each project record with its resolved `settings`. Writes print `-- ` lines.
4. **Every row prints on one line, through `printableLine`.** Agents in Trusted runs can write run folders and `projects.json`. Text from them can't drive the terminal, or start a line that looks like one of the commands' own `→ pnpm …` hints. JSON output keeps its own line breaks.
5. **A project is named by its slug or its id.**
6. **`add` registers software projects only**, the one type offered. A project is named after its repo folder unless `--name` gives a name.
7. **`set` covers trust, the monthly budget and the check command.** It writes the project's other overrides back unchanged, because `updateProject` replaces the whole set. `inherit` drops the project's own value. A new budget keeps the alert and on-limit values it resolves to now.
8. **`remove` needs `--yes`**, because it forgets the project's memory. It never removes a project while one of its runs is going in the runs folder it reads; that check moved from the route into `removeProject`.
9. **Where runs are.** `LAMPROOM_RUNS_DIR`, taken from where pnpm ran, else the app's `runs/`. A run argument that holds a `/` is a run folder's path. `lr-runs list`, and `lr-inbox` when nothing waits, name the folder they read.
10. **`answer` asks in the terminal**, the oldest open question unless you name one. `--answers '<json>'` needs the ask id and asks nothing. With no terminal and no `--answers`, it exits 2 at once and never waits on stdin. In `show` and `answer`, an ask counts as open as the inbox counts it: only while the run is `waiting` and takes the page's answers. A paused run's leftover ask files get no answer hint, because `answerAsk` would refuse an answer to them.
11. **Answers go through the answer files**, through `answerInLamproom`, which the page's route also calls, so Slack's message says *Answered in Lamproom*. Gap 19 of the software-factory note (answers only through the host's broker) would change this.
12. **No `start` or `resume` in `lr-runs`.** `show`, `stop`, `pause`, `answer` and `lr-inbox` print `pnpm lr-run-flow --resume <run folder>`, quoted the way `lr-run-flow` quotes it.
13. **A Trusted run's agent can answer its own gate.** `lr-runs answer --answers` is made for scripts and agents, and nothing tells an agent from a person. Such an agent could already write the answer file itself, so the command opens no new way in. A gate holds against a Trusted agent only once answers go through the host's broker (gap 19).

Known limits:

- **Two processes write `escalations.json`.** `lr-runs answer` closes the ask's Slack record from its own process, while the app's escalation tick writes the same file. Each write reads the file, changes it and renames a new copy into place, with no lock. The file is never torn, but in the instant both write, one update can be lost. At worst, Slack says *No longer waiting* instead of *Answered in Lamproom*, or posts another waiting question twice.
- **`LAMPROOM_DATA_DIR` and `LAMPROOM_FLOWS_DIR` resolve from the repo root**, as in `lr-doctor` and `lr-run-flow`, while `LAMPROOM_RUNS_DIR` resolves from where pnpm ran. A relative data folder given in a subfolder points into the repo root.
- **`projects.json` has another writer.** `lr-project add`, `set` and `remove` read, change and rewrite it, with no lock, while the app's scheduler may do the same. The list of writers at `projects.ts:71` doesn't name them. A `set` that races a knowledge build can be lost after it printed success.
- **`remove` sees only the runs in the folder it reads**, as the app's **Remove** does. A run that `lr-run-flow` keeps in another runs folder doesn't stop the removal.
- **Suggested commands quote paths for POSIX shells.** A path with a space prints in single quotes, as in `lr-run-flow`'s own hint. cmd.exe doesn't understand single quotes, so on Windows you quote such a path yourself.

Minor findings from the branch's final review (2026-12-08), left for later:

- **An early `lr-project add` means Scratch is never seeded.** The app seeds the Scratch project only while `projects.json` doesn't exist (`seedOnce`, `projects.ts`), and `add` creates that file. Step 2 of *Running Agent Work* still offers Scratch. Either `lr-project` seeds first, or step 2 says that only the app's first look makes Scratch.
- **`add --check-command` is dropped without a word** when the repo's `.lamproom.yaml` doesn't parse, because `createProject` skips the write. `add` never prints the check command. It could print `-- check command: …` afterwards, as `set` does.
- **`add` expands only `~/`.** `~\code\app` (cmd.exe) and a bare `~` are taken as folder names; `expandHome` (`config.ts`) handles all three.
- **Wrong advice when a run's host dies while you answer.** You get `answerAsk`'s "start it with --page"; the paused run's `--resume` hint would be right.
- **`answer` waits for Slack's repaint** before it prints `-- answered`, although the answer is already written. When Slack is unreachable, that's up to 15 seconds. It could print first, then wait.
- **`docs/Development.md` overstates `--json` for projects.** `lr-project list --json` prints project records with their `settings`, not what the projects route returns.
- **Small duplications.**
  - `shown` in `runs-cli.ts` copies `arg` in `flow-run.ts`.
  - The live-status set is in `projects.ts`, `flow-logs.ts` and `inbox.ts`.
  - `openAsks` sorts an ask without a time as `NaN`, where the inbox ranks it.

### Commands to add when needed

- **Workspaces.** `lr-workspace list | diff | update | land` over `listWorkspaces`, `diffOf`, `updateFromBase`, `dryRun` and `land` (`packages/cli/src/workspace-git.ts`), with `lr-clean-workspace` folded in as `clean`. Landing checks what plain git doesn't, such as no run still going in the workspace and a clean tree. That matters once landing is automated.
- **Skills library.** `lr-library list | add <git url> | check | remove <name>` over `listPlugins`, `previewPlugin` then `installPreview`, `checkUpdates` and `removePlugin` (`library.ts`). Without it, a flow that names a library skill fails on a machine set up without a browser.
- **App settings.** `lr-settings show | set '<json>'` over `readAppSettings` and `updateAppSettings` (`app-settings.ts`), for *Runs at once*, the default trust, the approved OpenCode models and draft mode.
- **Markdown backlog import.** `lr-import markdown <file> --project <project>` over `startBacklogImport` (`backlog-import.ts`). There are two catches. The server marks every running import as failed when it starts (`failRunningImports`, `instrumentation-node.ts`), so a restart would cut off an import a command is running. And the command must wait on its importer run, as the page polls `GET /api/imports/<id>`.
- **Jira import.** It needs the API-token credential (`POST /api/jira/credentials`) first. Its guard against importing one project twice at once (`runningImports`, `app/api/import/jira/route.ts`) lives in the server process, so a command and the app could both import at the same time.
- **Dismissing a paused run.** `lr-runs dismiss` over `dismissRun` (`flow-logs.ts`) would take its gates out of the inbox, as the inbox page's **Dismiss** does.
- **The project settings `lr-project set` leaves out.** Escalation, memory, knowledge, draft, limits, network hosts and saved approvals (`updateProject`, `projects.ts`).
- **Project memory.** Listing and forgetting a project's memories (`readMemories`, `forgetMemory` and `forgetAll` in `memory.ts`).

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

1. **No request from a page has a time limit.** `call()` (`app/flows/api.ts`), which most pages' requests go through, and the settings, Jira and workspace pages' own `fetch` calls wait as long as the server takes. A server that never answers leaves the page waiting with no message, and an inbox card sent then stays away until the page reloads. Give `call()` a deadline (`AbortSignal.timeout`) and say that the server didn't answer.
2. **At 1280 px the run log shows only its first tab.** With the runs list and the side panel open, the log's tab strip shrinks to about 55 px beside its filter chips and scrolls sideways, so only the first tab shows; at 1900 px all four show. The strip's styles (`.lg-tabs`, `app/flows/flows.css`) predate `fix/deferred-batches-1-3`. Let the tabs wrap, or keep the strip's width and let the chips give way.
3. **An unreadable prompt file empties the flow library.** The library checks every flow, and a check reads each step's prompt file (`loadFlow`, `packages/cli/src/flow-config.ts`), so one prompt file Lamproom may not read fails the whole list: GET `/api/flows` answers a 500 with no body, the library says "GET /api/flows answered HTTP 500 with no reason", and its footer counts 0 flows. Opening that prompt fails the same way (GET `/api/prompts`, `readPrompt` in `packages/cli/src/flow-files.ts`). Both predate `fix/deferred-batches-1-3`. Wrap both routes in `withReason` (`app/api/flows/local.ts`) so a failure says why, and have the check count an unreadable prompt as a problem of its flow, as it does a missing one, instead of failing the list.
4. **The run routes' error wrapper would also catch Next's own throws.** `withReason` (`app/api/flows/local.ts`) answers any error a run route throws as a 500 with its message, and that would include the errors Next throws to steer a request: `notFound()`, `redirect()`, and a build's prerender stopped at request data. None reaches it today: no wrapped route calls `notFound()` or `redirect()`, and `next build` runs none of them, as each takes a run's name or, like GET `/api/runs`, shares its file with a POST, which Next never prerenders. Its build log is clean (checked 2026-12-09). Before a wrapped route can meet one, call `unstable_rethrow(e)` first in the catch, imported in a way both runners accept: `next/navigation` doesn't load in the app's tests, which run in plain Node (`next` has no `exports` map), and `next/navigation.js` fails `next build` ("Could not parse module … app-router-context.js").

## Deferred fixes review

What Alex should look at from `fix/deferred-batches-1-3` (2026-12-08/09): the rulings Claude made on his behalf while building and reviewing it, the checks no one has run, and what is worth knowing about how it was checked. Remove an item once it is reviewed or done. Rulings marked *(handoff)* are explained in full in [[Deferred Fixes Handoff#Calls made without asking]].

### Rulings to review

Each says what was decided, why, and what it costs if wrong, in the order they were made.

1. **Task 23 stops only `lr-run-flow`'s own process, not its process tree, on every platform** *(handoff)*. The plan's constraints say a tree on Windows stops through `killTree`, but the point was to let a `git worktree add` it waits on finish. If wrong: on Windows, a start that goes quiet leaves its git or Docker child to finish on its own.
2. **Task 22 gave Task 2's new stop call, for an OpenCode server still starting, the process-group stop too.** If wrong: a stop while OpenCode's server starts would leave that server's background children running.
3. **Task 14: a `###` under a `##` that has its own text stays part of that task's body** *(handoff)*. The triage said to read `###` headings as tasks, but that would turn sections like *Notes* into tasks. If wrong: such a `###` task isn't split out; nothing is lost.
4. **Task 2's Windows TEMP/TMP test fix went in with Task 5**, which edited the same test file for lint. If wrong: only that test's isolation on Windows.
5. **From Task 4 on, each commit's co-author line names the model that wrote it**; Tasks 1–3 keep Opus 5.5, as history was not rewritten. If wrong: mixed attribution lines, cosmetic.
6. **Lint keeps `argsIgnorePattern: '^_'`**, the repo's convention for parameters a stub must accept; the alternative is a `void` line per parameter. If wrong: lint lets any `_arg` through.
7. **Task 9 removes `host.json` on the two early refusals without checking that it still holds this run's pid.** The plan asked for the check, but the run lock is held by this pid before the pin, so nothing else can have written it. If wrong: a refused run could delete another process's `host.json`, which needs a second process inside the lock.
8. **Task 14: a `##` with no text but an id block (`{#id …}`) stays a task, and its `###` headings are tasks too** *(handoff)*. Dropping it would lose a board item and leave `parent=` pointing at nothing; the documented epic shape has no `###` and is unaffected. If wrong: a group heading someone tagged with an id shows up as an empty task, visible and deletable on the board.
9. **Task 17's removal of the `data-open:`/`data-closed:` styles was reverted whole** *(handoff)*. They were in use: shadcn's variants match Radix's `data-state`. The entry that called them dead was removed as wrong, not as fixed. If wrong: nothing visible.
10. **Task 21: the server's signal hook stops clones, then, if it is the only listener, removes itself and sends the signal again** *(handoff)*, so it never swallows Ctrl+C. If wrong: Ctrl+C on `pnpm dev` leaves a clone running, or a quit during startup leaves the server running.
11. **Task 22: one shared registry for the process groups that must end with the server**: host agent CLIs and clones (`endWithProcess` and `endChildren`, `packages/adapters/src/exec/terminate.ts`). Only the server hooks SIGINT and SIGTERM, and `lr-run-flow` is never registered, as runs outlive the server. If wrong: a second registry appears, or a model-listing CLI is missed on Ctrl+C.
12. **The handoff's Runs line says "on macOS and Linux"**, against the plan's wording, so the user guide's source stays true on Windows. If wrong: one slightly longer line.
13. **Task 23's partial fix on Windows was accepted** *(handoff)*: the Deferred Work row now covers only the Windows remainder. If wrong: Windows users read a narrower promise than they get.
14. **Task 23's tests wait up to 10 s instead of 3 s** *(handoff)*, because starting a process took up to 8 s under the full suite; both tests still fail against the old code. If wrong: a failing run takes 7 s longer.
15. **The final review's 14 "drop" verdicts were accepted**: style, report-only, hidden by the exit hook, older than the branch, or harmless. If wrong: a small style or test-coverage gap stays.
16. **The 14 items the final review declined to judge were taken as older than the branch or outside its tasks**; one, no time limit on the app's requests, was recorded ([[#App pages]] item 1). If wrong: an older gap stays unrecorded.
17. **One round of fixes took all 22 findings of the final review**, two of them recorded instead (a quick retry picking up a worktree still being made, and a group heading with only an HTML comment), with the documentation pass and both browser findings (run routes say why they failed; the 1280 px tab strip, recorded). If wrong: a wider round to re-review.
18. **The re-review's five small items and the "0 flows" finding went into one last commit with no further review round**: comments, wording and Deferred Work rows. If wrong: one small commit landed unreviewed.
19. **`unstable_rethrow` was left out of the run routes' error wrapper** ([[#App pages]] item 4). A real `next build` showed no error, and neither import spelling works in both the app's tests and the build. If wrong: a later run route that calls `notFound()` or `redirect()`, or gets prerendered, answers a 500 instead of Next's own response.
20. **The OpenCode model-listing bug found at the finish was fixed on this branch, not only recorded** *(handoff)*. Batch 1 is about a test suite that tells the truth, and the bug was real in the app; the fix had its own review. If wrong: one more small change outside the plan.
21. **The OpenCode event stream's same weak link was recorded, not fixed** ([[#Run flow rough edges]]). OpenCode answers `/event` at once, so the window is tiny. If wrong: a stop in that instant waits up to five minutes.
22. **The browser checks were written into the handoff by Claude alone** (`3c5ba03`, docs only, not reviewed), because the handoff said two fixes had not been seen in a browser when they had. If wrong: a wording slip in the record.

### Checks no one has run

1. **Windows, for Tasks 21–23**: clones and agent CLIs in process groups of their own, the server's signal hook, and a start the page gives up on. [[#How to check a Windows fix]] says how.
2. **Ctrl+C in a real terminal with the real agent CLIs.** The checks sent SIGINT to the dev server's process group, with stand-ins for `gh` and `opencode`.
3. **Quitting the desktop app while a clone runs.**
4. **The tooltip's and the sheet's exit animations.** A headless browser has no hover, and a sheet's close was not seen.
5. **Task 21's stop tried on `dev` for comparison**, to see the clone left running there.

### Worth knowing

- **The real `gh` ran once during the browser checks**, because the stand-in wasn't executable: `gh repo clone acme/widgets`, a repo that doesn't exist, so it only looked it up and failed. The same checks fetched OpenRouter's public model list, with no key, and stopped their knowledge-build runs before any AI step.
- **Bugs older than the branch were recorded, not fixed**: the entries listed under [[Deferred Fixes Handoff#Left for later]], an unreadable prompt file emptying the flow library among them.
- **The local triage note** (`docs/Lamproom/Deferred Work Triage.md`, uncommitted) still lists batches 1–3 as to do.
- **The build's working folder is gone.** Its log, briefs and reports were deleted at the finish, as the process requires; the rulings above are the complete list from that log.
