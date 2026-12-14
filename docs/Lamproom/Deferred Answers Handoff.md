---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Deferred Answers Handoff

What `feature/deferred-answers` built, cut from dev 34296f3 on 2026-12-09. It builds Alex's answers to the 22 questions in [[Deferred Work#Questions for Alex]], and three of the four feature groups he said yes to: more terminal commands, counting spend at the sandbox's proxy, and the SDLC flow after his trial. The fourth, answers only through Lamproom, wasn't built: see the note under the table below. The plan was `docs/superpowers/plans/2026-12-09-deferred-answers.md`, in six parts:
- A: the address, git hooks and the quit dialog;
- B: projects and the wizard;
- C: runs;
- D: spend and the budget;
- E: terminal commands;
- F: the SDLC flow.

After the tasks came a browser pass in four parts, six sweeps of the leftovers (S1, S2a to S2d, S3), and a final review of the whole branch, whose findings were fixed or listed for later. What still waits on Alex is in [[Deferred Work#Questions for Alex]] and [[Deferred Work#Deferred answers review]].

## Your answers, and where they went

| Question | Your pick | Built in |
|---|---|---|
| 1. An agent can wipe earlier steps' work | b, a snapshot | C5, C6 |
| 2. "Edit any file" plus an allowed command | c, accept it | C9 (docs) |
| 3. Which month pays for a resumed run | b | D1, D2 |
| 4. *Start anyway* and the budget | a, keep it | D2 (kept, documented) |
| 5. Runs started from the terminal go missing | b | D3 |
| 6. The analysis spends without asking | b, free models first | B4, B5 |
| 7. Task worktrees get no maps | a | B6 |
| 8. The wizard waits for the maps | a | B3 |
| 9. Scratch downloads tools | remove Scratch | B1 |
| 10. When draft mode ends | c, you'll say when | Nothing to build: draft mode stays ([[Draft Mode]]) |
| 11. Legal homework before shipping | talk later | A discussion item in [[Deferred Work#Questions for Alex]] |
| 12. The web app starts runs itself | a, with a quit dialog | A3 |
| 13. A stuck AI step | c, a limit in draft mode | C1 |
| 14. Clean up deletes artifacts | a | C3 |
| 15. Retry and your answers | b | C4 |
| 16. Save with a broken database | b | C2 |
| 17. Manual steps | yes and yes | C7, C8 |
| 18. Plugin tools that write | a | C9 (docs) |
| 19. Git hooks | a, documented | A2 |
| 20. A link opens the wrong app | an uncommon port | A1 |
| 21. Windows projects can't run | b, documented | B2 |
| 22. The SDLC flow knows only pnpm | talk later | A discussion item in [[Deferred Work#Questions for Alex]] |
| Feature: more terminal commands | yes | E1 to E12 |
| Feature: counting spend at the proxy | yes | D4 to D7 |
| Feature: answers only through Lamproom | yes | **Not built** (C9): no broker; see below |
| Feature: the SDLC flow after your trial | yes | F1 to F14 |

**One yes wasn't built: answers only through Lamproom.** The plan was an answer broker: one Lamproom process that takes every answer, so nothing else can give one. C9 dropped it (ruling 36). A Normal project's agents run in a Docker box, which already can't answer for you. A Trusted project's agents run on your Mac as you, and have six ways to answer in your place; a broker would have closed one of them. The way left, for Trusted runs on a Mac, is a fence around the agents. Question 23 in [[Deferred Work#Questions for Alex]] asks whether to build it, with what each choice costs.

## What changed for you

### The address and the desktop app

- Lamproom opens at `http://127.0.0.1:5267`, in the browser and in the desktop app. Slack's *Open in Lamproom* link points there by default.
- A saved address of `http://localhost:3000` or `http://127.0.0.1:3000`, the old default, reads as the new one. Any other saved address is kept.
- To keep signing in to Jira with Atlassian, add `http://127.0.0.1:5267/api/jira/auth/callback` to Lamproom's app in the Atlassian developer console.
- Quitting the desktop app while runs it started are going shows a dialog. It lists those runs: the flow, the project folder and the status, up to six, then "and N more". Quitting stops them; **Resume**, on each run's page, continues it later.
- A run started outside the app, from a terminal (`pnpm lr-run-flow`) or by another Lamproom server such as `pnpm dev`, keeps going when the app quits. The dialog doesn't list such runs. It says how many there are, in one line: "1 other run keeps going after you quit".
- Choose **Stop them and quit**, or **Cancel** to keep the app and its window open. Closing the window asks the same way.
- With none of its own runs going, the app quits at once, even while runs started elsewhere go on.
- `pnpm dev` has no dialog: stopping the server leaves its runs going.

### Git hooks and your `PATH`

- No git command Lamproom runs in a project's repo runs the repo's hooks. That covers landing a task, updating a workspace, adding a worktree, saving `.lamproom.yaml`, the step and tick commits, and the push for a pull request.
- So a hook that formats or checks a commit doesn't run on them, and a hook that fails no longer stops them.
- If your `PATH` holds a relative entry, such as `.` or `node_modules/.bin`, Lamproom no longer looks there for its own git. Nor do the programs git starts (a filter, a credential helper, ssh), or the clone `gh` makes for a new project.
- They are found in the absolute entries only, so a `git` a sandboxed step planted in the folder, or one a plugin repo ships, doesn't run as you.
- A Trusted run's agent CLI is found the same way. What that CLI starts still uses your `PATH` as it is.
- An absolute entry inside the project folder still counts: keep those out of your `PATH`.
- Windows is unchanged.

### Projects and the new-project wizard

- Lamproom no longer makes a Scratch project the first time you open it. Add your own repo with **New project**, or `pnpm lr-project add <repo folder>`.
- A Scratch project already on your machine stays until you remove it, and so does its folder `<data>/scratch`.
- On Windows, a new project starts Trusted, because Windows has no sandbox yet. Before, every run of a new project there was refused until you switched it.
- The wizard shows Trusted as the project's own setting, and you can still pick Normal. A Windows project that isn't Trusted shows a warning on its Sandbox page.
- Projects that already exist keep the trust they have.
- The wizard finishes as soon as the clone is registered. The code maps build in the background, and the analysis starts after them.
- The project page's Knowledge card shows *building…* with the time the build started. If Lamproom restarts during the build, press **Analyse** on the project page.
- The wizard's review step has a checkbox, *analyse the repo after cloning*, ticked by default, with the price next to it.
- With a local (Ollama) or free OpenRouter model approved, it says the analysis is free and names the model. Without one, it says the analysis costs up to the analyst's budget, and links to where you approve a free model first.
- The analyst uses the first approved local model, else the first approved free one, else Claude up to its budget, as before. If you set the analyst to OpenCode yourself, your choice is kept.
- A free or local analysis that can't start stays stopped. It never switches to a paid model.
- Unticked, the clone skips the analysis. The done card says no analysis runs and points at the **Analyse** button, and the clone log reads "analysis not started: unticked in the wizard".
- The done card shows **Analyse** as soon as the clone is done. While the code maps build, it stays greyed, with *after the knowledge build* beside it: 69 seconds for a small repo in the browser pass. So a click can't race the automatic analysis, or be refused because the build holds the project's folder.
- With no maps to build there is nothing to wait for: Analyse can be pressed at once, or the analysis has already started.
- Only the done card, which knows the box was ticked, says the analysis starts on its own. The project page never promises an analysis that won't come.
- When the analysis or a knowledge build can't start, the clone log and the scheduler give the real reason, such as `CLAUDE_CODE_OAUTH_TOKEN` not being set.
- The server's log of a clone no longer doubles its dashes (`-- clone x: -- analysis`).
- The project page and the Internal steps settings describe the analysis price the same way the wizard does.

### Settings pages

- The app-wide Sandbox page speaks of "the projects that inherit this", not "this repo". A project's own Sandbox page keeps its wording.
- The Windows line about new projects starting Trusted shows only on a project's own Sandbox page.
- The flow designer's warning that a save recorded no version shows the error's first line, at most 200 characters.

### The code maps in task worktrees

- A run in a task's worktree gets the main repo's maps, read only.
- On this machine the agent gets Serena and graphify's report. In a Docker box it gets graphify's report only.
- The agent is told the map is the main checkout's, that it misses the task's own edits, and to edit files only in the task's worktree.

### Runs

- In draft mode, an AI step that sets no `timeout_minutes` stops after 30 minutes and waits at the *run failed* gate. A step stuck on the free models' rate limits no longer retries all night.
- A step's own `timeout_minutes` always wins. Outside draft mode nothing changes.
- Before each agent step that runs on this machine or in Docker, Lamproom records your project folder as a git snapshot. New files are included, ignored ones are not.
- The snapshot touches nothing of yours: not your staged changes, your stash or your branches.
- The step's launch line ends with the snapshot's first 7 characters. The first one also prints how to bring a file back: `git restore --source=<snapshot> -- <file>`.
- A snapshot lasts at least two weeks, git's default (`gc.pruneExpire`). After that, git may remove it the next time it cleans up (`git gc`, which git also runs on its own now and then).
- A folder outside git, and an OpenSandbox step, get no snapshot. A snapshot that fails prints a warning, and the step starts anyway.
- When a run ends, a pause included, Lamproom copies its artifacts into the run's own folder. Cleaning up a workspace no longer deletes them.
- The kept copy keeps each file's time, so the Artifacts page sorts as it did. A file the agent deleted is dropped from the copy the next time artifacts are kept.
- A cleaned-up worktree whose artifacts folder is empty still shows the kept copy. Runs that ended before this update still show as lost.
- When a run that picked up your answers fails and you press **Retry**, it carries on with the answers you already gave, and takes the note you type with it.
- That retry starts the agent afresh, with your answers as notes. If the earlier session is gone, the step starts over the same way.
- When the first pick-up of your answers fails for a reason that isn't its own (a rate limit, an overload, a network error), the automatic retry continues the agent's earlier session again, as the pick-up did.
- A manual step marked **Not done** the same way as its last failure is flagged to you, like a check that fails the same way twice. The step it sends back to stops at a gate reading `<step> failed the same way twice`. What you write in the note doesn't matter.
- If the database can't record a version, Save and a new flow still write the file. The notice says "saved, but no version was recorded", and the next save that works puts that text in History.
- A `.lamproom.yaml` with nothing in it (empty, or only comments) counts as no project settings, the same as no file. Before, it was refused, and an app step in that project failed to load.
- Dismissing a paused run, and keeping a run's artifacts, never write through a link an agent planted. A `dismissed` file or a kept artifact that is a link is replaced by a plain file.
- A run folder whose `artifacts` is a link keeps nothing, and says so in a warning. An artifact swapped for a link while the copy runs is skipped.

### Memory and the Trusted tier

- Project memory keeps your answers, and the notes you write at manual steps, from Lamproom's own record of what you answered, not from the step logs an agent can write.
- A run paused before this update keeps none of its earlier answers.
- Notes you wrote at manual steps appear on the Memory card as your answer.
- The Trusted choice on a project's settings page says that agents run as you, and that a command you allow can do anything you can, including answering Lamproom's questions.
- The docs say the same: only a sandbox stops an agent from answering for you, and boxed runs can't, as long as nothing on this machine runs a `.git` the box planted (an open gap: *No scan for a planted `.git` after a run*, in [[Deferred Work#Isolation enforcement]]).
- The docs also say that a Trusted agent may edit `package.json` or a `Makefile` without asking, and that a plugin's tool a flow allows by name runs without asking.

### Spend and the budget

- A step's cost counts on the day it was spent, not the day its run started.
- The Costs page spreads a run over the days it ran. A project's week figure and month spend use the same days.
- A run from before this update, or a step with no recorded time, still counts on the day its run started.
- A run you resume in a new month is checked against that month's budget. A refusal says to raise the monthly cap or wait for the next month.
- What a run spent in an earlier month doesn't count against the new one.
- *Start anyway* still lasts until the run next pauses, even if the run crosses into a new month.
- A run the monthly cap paused no longer ends with `$-Infinity` when the cap is removed or set to 0 meanwhile. It says what was spent, and that the project has no monthly cap now.
- A cap raised meanwhile is named as the cap now (`… was spent: $1.05; the project's monthly cap is $5.00 now`).

### Spend in Docker runs

- A Docker run counts what its agents' model calls cost as they are spent. Once the flow's budget or the project's cap is spent, the proxy refuses their model calls, and the run stops and pauses.
- The call that crosses the line still finishes, and so does one call for each other step running at the same time. An agent waiting on a question may spend a little to save its place.
- A step's cost is the higher of what the proxy counted and what its agent reported. The step's end line shows that figure.
- This doesn't cover Trusted runs, OpenSandbox runs, Ollama, or a box with a real key of its own.
- A boxed run refuses a model call whose model has no price, and names the model.
- Claude models are priced at Anthropic's list price for each model, cache reads included: Opus 5.5 at $4 per million tokens in and $20 out, for example (call 88). A Claude model Lamproom doesn't list gets its family's newest price. OpenRouter models are priced at the price saved when you approved them.
- A Claude step on Fable or Mythos runs in Docker; before the price fix, the proxy refused it.
- An OpenCode step in Docker no longer warns that its model has no price, because the proxy prices it.
- A run's boxes together can have at most 16 model calls going at once. The next one is told to retry.
- Each step's calls carry that step's tag in their address, and `egress.jsonl` records their spend per step. A call with no valid tag is refused.
- A step fails at its first call if Claude Code doesn't accept the tagged address. One live Docker run would show it; none has been made.
- A model route refuses a body sent compressed (gzip, br or anything but `identity`) with 415, before it is counted or sent on.
- A call still sending its body when the budget runs out gets 402 too.
- Lamproom waits 5 seconds at most for each answer from the proxy, so a proxy that is up but silent can't hold up a step's end or a stop. It prints `-- sandbox: the egress proxy did not answer <op> in time; Lamproom stopped waiting for it`.
- After a `flush`, that line adds `, so a step's cost may be short: egress.jsonl holds every call the proxy priced`.
- A port the proxy was opening for the boxes, which Lamproom stopped waiting for, is closed again, so no box can reach it later.

### Where runs live

- `pnpm lr-run-flow` puts its runs in the app's runs folder, from whatever folder you start it, so the app lists them and counts their spend toward the project budget.
- When the run folder is outside the folder you started in, the command prints its whole path. `--resume` takes that path from anywhere.
- To keep a run elsewhere, set `LAMPROOM_RUNS_DIR`. The command then warns that the app counts that run only if it reads that folder too.

### The board

- A task or bug in Backlog, Ready for agent or Ready for human has a **Start** button on its sheet.
- It opens **New run** filled in: the project's default flow and folder, a task workspace named after the card, and the card's title, description, acceptance criteria and non-goals.
- A started run moves the card to In progress. The card shows one line that opens the run, or the **Land** page once the run is done.
- When the run ends (done, failed, dismissed, or its folder gone), the card goes back to Ready for human the next time the board or a move reads it.
- A start is refused, with a plain message in the sheet, for any other card, or outside the project's own folder.
- Moving a card into In progress by hand is refused: `Only a run puts a card in progress: press Start.`
- **Start run** is off while a start is going. Pressing it twice quickly, or Enter twice, starts one run.
- A second Start on a card that is starting already is refused: `This card is starting already.`
- A run that dies before its first step frees its card the same way.
- Landing the card's workspace marks the card done, even one you had set to wontfix. So does landing from a folder typed as `~/…`.
- A card a run moves sorts by that activity.
- A task remembers the workspace and run it was started in, and its pull request. A re-import of the backlog keeps all three.
- Once a pull request opened for a task, its card shows a pull request line with the pull request icon, and its sheet shows the address. Both are links only for an `https://` address.

### The inbox and the run page

- `pnpm lr-runs dismiss <run>` takes a paused run's gates out of the inbox, the same as **Dismiss** on the inbox page. It refuses a run that isn't paused.
- A gate the run stops at again after you continue it comes back.
- The inbox shows `→ or pnpm lr-runs dismiss <run>` under each paused run.
- An open gate or failure card shows its summary once, not in its header and again in its body.
- The run page labels an app step's cell `app`, not `shell`.

### Step commits

- In a task workspace, Lamproom commits each agent step's work when the step ends, on the task's branch, in every trust tier.
- OpenSandbox runs are the exception: their work comes back as `changes.patch`, uncommitted.
- The message is the step's name and the task's first line, cleaned and cut at 100 characters.
- The commits are unsigned. The agent is told not to commit.
- A step that was stopped, interrupted or is waiting on a question isn't committed. Neither is a run in your own folder, or anything in `.lamproom`.
- A workspace whose `.git` a step deleted is refused.
- Steps running at once share a commit.
- Junk that `.gitignore` misses, such as build output, is committed too.
- If git refuses, the run prints `-- <step>: Lamproom could not commit: <why>` and carries on.

### Landing and pull requests

- The Land page has a fourth way, **Pull request**. It pushes the task's branch to your GitHub repo with your own git login, and opens a draft pull request with your `gh` login.
- You edit the title (the first line) and the description first. The description starts with the commits, the run's review and the task line.
- The page shows the two commands it runs. When it works, it links the pull request and marks the task's card done with that link.
- Before pushing, it checks that `gh` is installed and signed in, and that the push address is the project's own GitHub repo.
- It never asks for a password, never goes into submodules, never takes a fork's pull request for the task's, and never overwrites commits someone else pushed to the branch.
- An Untrusted project is refused.
- A branch that changes files under `.github/` lists those files once, and waits for your tick. GitHub runs workflows from the pushed branch with the repo's secrets. A deleted or moved file, or a submodule there, counts.
- Each push of such a branch asks again.
- The pushed branch holds Lamproom's unsigned step commits.
- The workspace stays until the pull request merges, so Clean up offers no button after one.
- On the Land page, the commit message follows the branch until you edit it. After an **Update**, it lists only the task's own commits.
- The review says "1 commit", not "1 commits".
- A diff the page says was cut at N lines uses the same number the server cuts at.
- A link to another task's Land page opens that task on Review, with none of the first task's choices.
- Every path and file name in a command the Land and Workspaces pages show, or that `pnpm lr-workspace list` gives to fix a broken workspace, is quoted as `pnpm lr-workspace` quotes it. A file name an agent chose, such as `$(…)`, pastes as one safe word.
- The command that deletes a branch Clean up kept names the repo and quotes both (`git -C <repo> branch -D <branch>`), on the pages and in `pnpm lr-workspace clean`, so it works from any folder.
- On Windows every path in these commands prints in single quotes, which cmd.exe doesn't read.

### Backlog ticks and Jira comments

- When a task started from a markdown backlog card lands, Lamproom ticks that card's box in the backlog file.
- After a land, the tick goes on the base branch, in a commit of that file alone (`backlog: tick <key>`).
- When a pull request opens, the tick goes on the task branch before the push, so it is part of the pull request.
- The file is the one the backlog was imported from, when the import recorded a path (`pnpm lr-import markdown <file>` does; an import from the app doesn't). Otherwise it is `BACKLOG.md` at the top of the repo.
- A tick is skipped, with `the backlog box for <key> was not ticked: <why>`, for:
  - a file outside the repo, or one that is missing, untracked or not UTF-8;
  - a backlog under `.github/` on a pull request, unless you allowed that change;
  - no matching task.
- A box that is ticked already is left alone, without a note.
- The Land page shows the notes, and `pnpm lr-workspace land` prints them.
- A failed tick commit leaves nothing staged. A skipped tick never stops the land or the pull request.
- Jira cards are left alone. A ticked box now imports as done, and a re-import never moves a card you moved.
- When a task that came from Jira lands, or a new pull request opens for it, Lamproom adds one comment to its Jira issue:
  - `Lamproom landed lr/task-<id> in <base> at <sha>`, with the commit the land made;
  - or `Lamproom opened <url>`, with the address as a link.
- This holds on the Land page and in `pnpm lr-workspace land`.
- Pushing more commits to an open pull request adds no comment. A task from a markdown backlog gets none.
- A comment goes only to the Jira site the task was imported from. A task imported from another site is skipped, with `it was imported from another Jira site`. One imported before sites were recorded is commented on as before; import it again to record its site.
- A comment fails when Jira isn't connected, doesn't answer within 10 seconds, or refuses. It is a note on the Land page and a `-- Jira <key> was not commented on: <why>` line in the terminal. It never undoes the land or the pull request.
- The note fits the connection: an API-token 401 says to save the token again, and an OAuth refusal says to connect Jira again and that the Atlassian app must allow `write:jira-work`. A timeout says the comment `may not have been` made.
- To allow comments, connect Jira again. Sign in with Atlassian now asks for `write:jira-work`, so Lamproom's Atlassian app must allow it. An API-token connection needs only a Jira user who may comment.
- When Atlassian turns a sign-in down, the Jira settings page says `Atlassian refused the sign-in: <code>. Lamproom's Atlassian app may not allow write:jira-work yet.`
- A failed token refresh is reported in fixed words (`the Jira sign-in could not be refreshed (status N); connect Jira again`), never with Atlassian's answer or the client secret.

### Stacked tasks

- A new task workspace can start from another task's branch, so a task can build on work that hasn't landed yet.
- In **New run**, the **Builds on** select lists the other task workspaces that have commits and haven't landed. One with a run in it, uncommitted changes or a broken folder is greyed out with the reason.
- The default, **None**, starts from the base. The preview says `builds on lr/task-<id>` when you pick one.
- The select is greyed out, with *the workspace exists; it keeps its own start*, when the task already has a workspace.
- From a terminal: `pnpm lr-run-flow --workspace <id> --from <other task id> …`. It prints `-- workspace <path> on branch lr/task-<id>, new, building on lr/task-<other>`, and the new branch tracks the other one.
- `--from` needs `--workspace` (exit 2 without it), and refuses a task building on itself.
- A task with no branch is refused (`task <id> has no branch lr/task-<id> to build on`) before Lamproom writes anything in the repo.
- A workspace that exists ignores `--from` and says so: `picked up again (--from ignored: the workspace exists)`.
- A tag with the same name as a task branch no longer gets in the way of starting, of the landed check, or of Update.
- A start that fails while git adds the workspace no longer leaves the new branch behind, so the next start cuts it again. It never deletes a branch another start made at the same moment.
- A stacked task lands after the task it builds on. Until then, Land says `builds on lr/task-<A>, which hasn't landed; land it first`, with a link to the first task's Land page.
- Once the first task has landed, Land says `lr/task-<A> landed; update this branch first`. A first task that landed outside Lamproom, such as a pull request merged on GitHub and pulled, counts too.
- Lamproom records each land in the repo's git config. If git refuses the record, for example while another git command is changing that config, the land still stands, and a warning says it wasn't recorded. The stack's checks then use `git merge-tree` to tell whether the task landed, as for a land made outside Lamproom.
- If the first task's branch is gone, Land says `lr/task-<A> is gone; update this branch first`.
- A first task that gained a commit after it landed counts as not landed, and must land again.
- **Update** follows the stack:
  - while the first task hasn't landed, it replays the second task on the first task's branch, so its new commits arrive;
  - once it has landed, it replays only the second task's own commits on the base and takes it off the stack;
  - if the first task's branch is gone, it replays the whole branch on the base.
- The Land page offers **Update** once the first task has landed or is gone, and on a conflict; its pull request way offers it once the first task has landed or is gone. The label and the commands beside it say what it does.
- While the first task is open, Update shows only when the branch also conflicts. Then it replays the branch on the first task's branch, and the note beside it says this brings in the first task's new commits but doesn't fix a conflict that comes from the base moving: land the first task first, then update.
- Where Update would be refused (a run in the workspace, uncommitted work, a broken or removed folder), the page gives the reason in place of the button. After Update, the dry run runs again.
- A conflict during Update leaves the workspace as it was.
- Update follows a first task that was rewritten (amended or rebased), whatever your `rebase.forkPoint` setting says. If git no longer remembers the old commits, it refuses and prints the `rebase --onto` command to run by hand, followed by `git branch --unset-upstream` once the first task has landed. The command quotes a path that holds a space.
- A pull request for the second task goes into the first task's branch while that one's pull request is open, and into the base otherwise. The page names both possible bases before you push, and the success line says which one a new pull request went into.
- Once the first task has landed or is gone, the pull request is refused with the same texts until you update, and nothing is pushed.
- The SDLC flow's review compares a stacked task with the branch it builds on, not with `main`.

### The app check and the SDLC flow

- A project's `.lamproom.yaml` can have an `app:` key: `{ command, paths }`.
- The app check starts that command on a free port (`$PORT`), waits up to 120 seconds for it to answer, and fetches each path (default `/`; up to 20, each starting with `/`).
- It prints a table of path, status, time and page title, with the app's last 80 lines of output, and stops the app before it prints.
- It fails when the app never answers or stops first, or a page answers 400 or more. A sixth redirect inside the app fails it too.
- A redirect to another site is reported and never followed.
- The app never outlives the check. If the check is stopped or killed, the app's whole process group ends within a second or two. On Windows that isn't guaranteed for a killed check.
- Run it by hand from the project's folder: `node <Lamproom>/packages/cli/src/app-check.ts '{"command":"pnpm dev --port $PORT"}'`.
- A flow step can be `app: true`. It runs the app check, and its output is the report.
- It takes the shell step's `timeout_minutes`, `gate`, `requires` and `produces` (one artifact). Combined with shell, manual or agent keys, the flow is refused, naming the step.
- In a box (the default, `runtime: docker`) it runs in the step's sandbox, with Lamproom's code mounted read-only. With no box (a Trusted project) it runs on this machine. It is refused under `runtime: opensandbox`.
- In a project with no `app:`, the step prints `no app: in .lamproom.yaml; not run` and passes, and the flow check warns.
- The flow designer's **Runs** select gains **the project's app**.
- The SDLC flow has a new `run_app` step between the check and the review.
- The review reads the report: a failed page, a server error or an app that never started is a finding. A project with no `app:` skips the step with no finding.
- A failed app check goes back to the implementer with the report, like a failed check, under the same limit of attempts. The check, the app and the review share it: 3 by default, the first run and two reworks. The same app failure twice comes to you at once.
- Files the app writes that `.gitignore` doesn't list are committed onto the task's branch, so a project should ignore its build, log and data output.
- In a box the step is offline and installs nothing, so an app that needs the network or a service to start fails.
- A flow's own `sandbox.image` needs Node 22.18 or later to run the check.

### Terminal commands

The full reference is [[Running Agent Work#Command line]]: each command's usage lines, as `--help` prints them, and what its exit codes mean. The new commands print `-- ` lines for what they did, and show control characters in text an agent wrote as `?`.

- **Help.** `lr-project`, `lr-runs`, `lr-inbox`, `lr-doctor`, `lr-run-flow`, `lr-run-agent` and the new commands answer `--help` or `-h` with their usage and exit 0, wherever it is in the command, even next to a mistake. Before, `--help` was an error.
- **`lr-settings`.**
  - `pnpm lr-settings show [<key>] [--json]` lists Lamproom's settings.
  - `pnpm lr-settings set '{"maxRuns":8}'` changes them under the Settings page's rules. A setting that holds several fields, like the budget, is replaced whole.
  - It never touches your tokens or keys. Approving OpenCode models stays on the Models page.
  - `set '{}'` says `nothing to set; give at least one key`.
- **`lr-library`.**
  - `list`, `add`, `check` and `remove` manage the skills library, so a machine set up without a browser can install the skills its flows use.
  - `add <git url>` fetches the plugin, shows its name, source, skills with their allowed tools, and any hooks or MCP servers, and asks before it installs. The URL of an installed plugin updates it: it shows the commit installed now and its skills, then the new commit's.
  - With no terminal it needs `--yes`. With `--yes`, a plugin that ships hooks also needs `--allow-hooks`.
  - Saying no, or Ctrl+C at the question, installs nothing and deletes the fetched files. A Ctrl+C while it fetches leaves them for the hourly clean-up.
  - `check` asks each remote for its latest commit, gives up on one after 30 seconds, and exits 1 when one can't be reached.
  - `remove <name> --yes` refuses while a flow uses the plugin or an unfinished run has it mounted.
- **`lr-workspace`.**
  - It lists, diffs, updates, lands and cleans task workspaces, with the same checks as the Workspaces and Land pages.
  - Every command takes `--folder <dir>` (default: where you ran `pnpm`) or `--project <slug|id>`, not both.
  - It refuses a checkout with uncommitted changes, a workspace a run works in or that holds uncommitted work, nothing to land, a broken workspace, and a conflict (undone in full, with the files named).
  - `diff --patch` prints the patches, with control characters shown as `?`.
  - `land` needs `--strategy merge|squash|ff`, uses the page's commit message unless you give `--message`, and with `--dry-run` prints the checks and changes nothing.
  - The dry run checks what the strategy needs, as the land does. It refuses `ff` for a workspace whose folder is gone, an empty `--message` for `merge` or `squash` (`ff` makes no commit of its own, so it uses no message), and a squash whose changes cancel out.
  - `land` also ticks the backlog box, comments on Jira, finishes the card, and takes `--json`.
  - `list` shows a workspace whose work is already in the base as `landed`. With `--json`, every such row gets `landed: true`, whatever its state, `branch-only` included.
  - It replaces `lr-clean-workspace`, with no alias: use `pnpm lr-workspace clean <task id> [--force]`.
  - `clean`, here and on the pages, also refuses while a live run works in a subfolder of the workspace.
  - A refusal exits 1, as does a `--folder` outside every registered project. A malformed task id is a bad argument (exit 2).
- **`lr-project set`.** It now changes everything the project's settings pages change, except the name, the default flow and the base branch, with the pages' rules.
  - Memory and draft mode: `--memory on|off|inherit`, `--draft on|off|inherit`.
  - Escalation: `--escalation-channel`, `--escalation-nudge-min`.
  - The code maps: `--knowledge-serena`, `--knowledge-graphify`, `--knowledge-rebuild push|daily|manual`.
  - The budget: `--budget-alert-at`, `--budget-on-limit pause|ask` (the project needs a monthly cap).
  - `inherit` drops the project's own value. `--escalation inherit`, `--knowledge inherit` and `--budget-usd inherit` do it for a whole group.
  - A field of a group that you don't give keeps its value. If that value was inherited, it is now saved in the project, as the page does when you turn an override on.
  - The sandbox limits: `--memory-mb <n>|none` (64 or more) and `--cpus <n>|none` (more than 0), saved in the repo's `.lamproom.yaml`. `none` removes one limit and leaves the other. It prints `-- limits: 2048 MB · 1.5 CPUs`.
  - A `.lamproom.yaml` that doesn't pass refuses a limits change, and says why.
  - The file is committed when the base branch is checked out. If git refuses that commit, the command prints `-- .lamproom.yaml is not committed: <git's reason>`. On another branch it is left uncommitted, and the command prints `-- warning: .lamproom.yaml is not committed; runs in a task worktree won't see its check command or limits`. `--check-command` warns the same two ways.
  - The hosts a sandbox may reach: `--allow-host` and `--drop-host`, repeatable. Hosts are kept in lower case, once each, at most 20. It prints `-- network hosts: a.com, b.org (2 of 20)`.
  - Saved approvals: `--allow-edits`, `--revoke-edits`, `--allow-shell <prefix>`, `--revoke-shell <prefix>`, and `--clear-approvals`, which can't go with another approvals flag.
  - A rule the app wouldn't save is a bad argument (exit 2), with the reason and the rule named.
  - It prints only what is saved, such as `-- approvals: every file edit; commands starting "pnpm test", without options`. A saved rule that no longer passes is named in a `-- warning: dropped …` line.
  - Naming a host or a rule both to add and to remove, or `--allow-edits` with `--revoke-edits`, is a bad argument.
  - A bad value is a bad argument (exit 2) even when the project name is wrong.
  - `--trust` prints the page's warnings for that tier on this machine. Trusted: agents stop before each file edit and shell command until you allow it. Untrusted, on a machine that isn't Linux: every run is refused. On Windows, any tier but Trusted: every run is refused.
  - Each change prints a `-- <setting>: <value> (where it comes from)` line, in the settings pages' words.
  - The `-- budget:` line that `set` always prints now gives the alert and what happens at the limit: `$20 a month · alert at 50% · then ask me first`. With no cap it says `no cap: only each flow’s own budget`.
- **Project memory.**
  - `pnpm lr-project memory <project> [--json]` lists what runs saved about a project, newest first: each memory's short id, date, run and whole text. `--json` prints them as the app does.
  - The first line says how many there are, and whether memory is on for the project and why: `3 memories of demo; memory is off for this project (Lamproom settings)`.
  - `pnpm lr-project forget <project> <memory id>` removes one, by its id or its first 8 or more characters. Fewer is a bad argument (exit 2). An id that matches several memories, or none, is refused.
  - `pnpm lr-project forget <project> --all --yes` removes them all, and the files memory was kept in before the database, which can't be undone. Without `--yes` it says how many it would forget and stops.
  - The project stays. With no memories, `--all` says `nothing to forget` and exits 0.
- **Markdown imports.**
  - `pnpm lr-import markdown <file> --project <project> [--json]` imports a markdown backlog file, as the app's dialog does, and records the file's path for ticks. The file can be anywhere on this machine.
  - It refuses, naming the file, one that is missing, can't be read, is empty or is over 256 KB.
  - It prints `-- importing <file> into <project> (import <id>); the importer agent reads it first, the parser if it can't`, then `-- imported: <n> created, <n> updated`. When the importer says why the parser read the file, that note follows as a `-- ` line.
  - A failed import exits 1 with its error.
- **Jira from the terminal.**
  - `pnpm lr-import jira-login --base-url https://<site>.atlassian.net --email <email> [--jql <default query>]` saves a Jira API token, in the file the app's Jira page uses. `--jql` saves a default query.
  - An address that breaks the rule in [[#Imports in the app]] is refused before the token is asked for.
  - The token is never an argument, so it stays out of the process list. Type it at the hidden prompt (shown as `*`) to keep it out of your shell history too. It is printed nowhere, not even in an error.
  - `LAMPROOM_JIRA_TOKEN` is for scripts that read the token from a secret store. Typed by hand, as in `LAMPROOM_JIRA_TOKEN=… pnpm lr-import jira-login …`, it goes into your shell history, and the same user can read a process's environment.
  - With neither a terminal nor `LAMPROOM_JIRA_TOKEN`, it exits 2 and asks for nothing. Ctrl+C at the prompt saves nothing.
  - Once saved, it prints `-- Jira credentials saved for <email> at <site>`.
  - `pnpm lr-import jira --project <project> [--jql <query>] [--json]` imports Jira issues, with `--jql` or the default query saved. It prints `-- importing Jira issues into <project> (import <id>); JQL: <query>`, then `-- imported: <n> created, <n> updated`.
  - With no credentials saved it exits 1: `no Jira credentials saved; pnpm lr-import jira-login …, or connect Jira in the app`. With no `--jql` and no default saved, it exits 1 too.
  - If refreshing a Jira sign-in fails because no OAuth client secret is saved, the error says to save it on the app's Jira page.
- **Both imports.**
  - A project that doesn't exist is refused.
  - `--json` prints only the final import row, with none of the `--` lines.
  - Ctrl+C marks your import failed (`interrupted from the terminal`) and exits 130. A markdown importer's run keeps going, and can still spend up to its budget; `pnpm lr-runs list` shows it.

### Imports in the app

- A project runs one import per source at a time. A Jira import and a markdown import can run together.
- A second start of the same source shows the import that is running instead of starting another. The dialog closes and keeps what you typed, and the toast says yours was not started. Import again when it ends.
- A terminal start in the same case doesn't wait: it exits 1, naming the process and the import.
- After a second markdown start, Lamproom watches the import that was running. If its process dies, that import is failed within seconds, with `its process is gone`, and the toast shows it. A second Jira start doesn't watch it ([[Deferred Work#App pages]] item 18).
- Restarting the app no longer fails an import that another process is still running. Only imports whose process is gone, or that started more than an hour ago, are failed, with `its process is gone`.
- Imports that were running before this update count as gone.
- An import failed that way stays failed when its process finishes later.
- The Jira address must be exactly `https://<site>.atlassian.net`, on the Jira page and in the terminal, so the token can only ever go to an Atlassian site. `http:`, another host, a user part (`https://x@evil.example`), a path, a port and a trailing dot are refused.
- An address saved earlier that breaks the rule is refused when you import and in the Jira page's preview: `the saved Jira address is not https://<site>.atlassian.net; save the credentials again`.
- A Jira sign-in saved earlier whose site id isn't an Atlassian one is refused the same way: `the saved Jira cloud id is not an Atlassian site id; connect Jira again`.
- A token refresh during an import no longer overwrites credentials you saved meanwhile.

### The machine check

- `lr-doctor` and the System status page warn when git is older than 2.38, which landing a workspace needs, and say to install 2.38 or later.
- `pnpm lr-doctor --help` prints its usage with `pnpm`, as the other commands do.

## Calls made without asking

Each choice made on Alex's behalf that decides what Lamproom does, what a person sees, what something costs, what is safe, or what the docs promise: what was decided, why, and what it costs if wrong. The ones that reach your users, data or money come first. The same numbers are in [[Deferred Work#Deferred answers review]].

Left out: the process rulings (which minors joined a fix round, which model reviewed, how commits were grouped, and when each pass ran). They decide nothing a person sees. The build's ledger, which held them, was deleted after the final review. Every ruling it logged, these included, is kept word for word and in order in [[Deferred Answers Ruling Log]].

### Money

1. **A step's cost is the higher of what the proxy metered and what its CLI reported, never the sum** (D7). The two count the same calls, so a sum would charge twice. If wrong: a step whose CLI and proxy each miss different calls is charged a little too little.
2. **The proxy's budget stop covers Docker runs only** (D7). Trusted runs, OpenSandbox runs, Ollama and a box with a real key of its own go around Lamproom's proxy. If wrong: those runs still rely on each CLI's own budget cap and can overshoot the flow's budget.
3. **On an over-budget stop where an agent parks, the proxy isn't told the budget is spent** (D7). The other boxes are stopped and their tags ended, and the parking agent may spend during its park grace to save its place. Saving a place costs a few calls; redoing the step from scratch on `--resume` costs more. If wrong: the run overshoots by what that agent spends in its grace.
4. **A call whose answer names an unpriced model is priced at the dearest of the request's model and its fallbacks** (D5). OpenRouter's fallback list can answer with any of them, and erring high pauses early rather than late. If wrong: such a call is booked above its real price.
5. **A model call whose `stream` isn't true or false is refused** (D5). OpenRouter might stream on `"stream": 1` without reporting usage. If wrong: a client that sends `1` is refused; neither agent CLI does.
6. **At most 16 metered calls at once per run; the 17th gets 429 with `retry-after: 1`** (D5). A count is the smallest bound on what the proxy holds in memory. If wrong: a run with many parallel steps slows down. Whether both CLIs retry the 429 is unverified.
7. **The meter reads at most 2 Mi characters of a line or of a non-streaming answer; a larger answer books $0 at the proxy** (D4). That still covers about 128k output tokens, and the CLI's own report stays the floor (call 1). If wrong: a box that aims for a huge answer is charged only what its CLI reports.
8. **A step's tag rides in the address path, not in a fake key** (scan, D6). A path in `ANTHROPIC_BASE_URL` is a known pattern; a fake key with a tail is not. If wrong: Claude steps in Docker fail at their first call. One live Docker run finds out.
9. **An ended step's tag gets 403** (D6). A box that outlives its step must not keep spending. If wrong: nothing known.
10. **A metered body is sent on as the proxy parsed it** (D5). A repeated key then can't show the proxy one value and the API another. If wrong: an integer above 2^53 in a body, such as a `seed`, loses its last digits.
11. **No clamp on a forged far-dated `costAt`** (D1). Whoever can write the unsigned `state.json` can already zero a cost, so a clamp closes nothing. If wrong: a forged date moves spend to another day or month.
12. **A run folder name with no time counts in the current month** (D2). It can't be placed, and counting it is the safe side. If wrong: an odd folder counts against this month's cap.
13. **After *Start anyway*, a run that crosses into a new month has no project cap until it next pauses** (D2, your Q4 pick). *Start anyway* waves a run through until it pauses, whatever the month. If wrong: one run spends past the new month's cap.
14. **No `--runs-dir` flag; the app passes its runs folder to the runs it starts** (D3). `LAMPROOM_RUNS_DIR` already names another folder on purpose, and an app-started run must land where the app reads. If wrong: nothing for the app; a terminal user sets the variable.
15. **A runs folder named with `LAMPROOM_RUNS_DIR` stays uncounted unless the app reads it too** (D3, your Q5 pick). If wrong: spend there misses the project's cap. The command warns.
16. **Lamproom waits 5 s at most for each proxy answer; a late `allow` stays, a late `forward` is closed** (S1). A silent proxy must not hold a step's end or a stop. If wrong: a host allowed at a gate stays reachable for the rest of the run, and spend booked after a given-up flush misses the step's cost.
17. **The analyst picks the first approved local model, else the first approved free one, else Claude, and never falls back to a paid model** (B4, your Q6 pick). If wrong: a free analysis that can't start stays stopped instead of paying.

### Your code, commits and git

18. **An agent step's work is committed when the step ends, whatever its exit status, but never when it was stopped, interrupted or parked** (F1). A failed step's edits are what the rework starts from, and a parked step isn't finished. If wrong: a failed step's broken edits sit in a commit on the task branch.
19. **A Trusted step that its own CLI budget cap cut off is committed** (F1). The engine sees a step that ended, and the docs say so. If wrong: half-done work lands in a commit.
20. **Steps running at once in one workspace share a commit** (F1). They share one worktree. If wrong: one step's commit holds another live step's partial work.
21. **Step commits are unsigned; Land's own commits and the tick on the base are signed as you set** (F1, F7). An unattended commit can't wait on a signing prompt. If wrong: a repo that requires signed commits rejects a pull request of the task branch; land by squash or merge instead.
22. **The step commit leaves out `.lamproom` with a glob pathspec, on top of `info/exclude`** (scan, F1). The plain form makes `git add` fail, and `info/exclude` is best effort. If wrong: nothing known.
23. **A run counts as in a workspace when its folder is under `<repo>/.lamproom/worktrees/`, whether or not `--workspace` was given** (F1). That is the check the rest of Lamproom uses. If wrong: a run started with `--folder` on a task worktree is committed like a workspace run, as the docs say.
24. **A folder under `.lamproom/worktrees/` with no gitfile of its own is refused, never sent to the main repo** (F1). A box that deleted that file could otherwise aim host git, land's rebase included, at your own checkout. If wrong: a damaged worktree needs repair by hand.
25. **Every host git call runs with submodule recursion off** (F5). With a global `submodule.recurse=true`, a box-planted submodule's config ran on the host during a push; this was verified. If wrong: a repo that relies on recursing into submodules on land or push does that step by hand.
26. **No hooks for Lamproom's own git calls, but no flag on `gh repo clone` or the skills library's git** (A2, your Q19 pick). On `gh repo clone` the flag would be written into the new repo's own config, so your own git there would skip hooks too; the library's git only fetches into Lamproom's own folder. If wrong: a hook your global git settings name can run during a new project's clone or a library fetch. The docs say hooks are off, so it can be revisited.
27. **Only absolute `PATH` entries are searched for Lamproom's git, what git starts, and a Trusted agent's CLI; Windows is unchanged** (S1). A relative entry such as `.` would find a planted `git`. What the agent CLI starts, and an absolute entry inside the project folder, are left as they are and documented. If wrong: a person who relies on a relative entry for git finds it ignored.
28. **The snapshot is a git tree with no branch, kept at least two weeks by git's default, taken before agent steps only, and never stops a step** (C6, your Q1 pick). A tree is cheap and touches nothing of yours; a failed snapshot warns. If wrong: once two weeks have passed, git's next clean-up may remove a snapshot, and a step whose snapshot failed can't be undone.
29. **The snapshot includes untracked files but leaves out the run's own folder and the runs folder** (C6). Untracked work is what an agent's `rm` can wipe. If wrong: large untracked files are hashed before each agent step.
30. **Each run keeps its own snapshot index** (C6). A shared index would collide on its lock when two runs share a folder. If wrong: each run hashes the folder from scratch once.
31. **The restore hint prints `<snapshot>` literally, once, and each step's line ends with its own** (C6). A concrete sha would be the first step's only. If wrong: you copy the sha from the step's line.
32. **The pinned git folders win over a `GIT_DIR` or `GIT_WORK_TREE` a caller passes** (C5). A stray variable must never point Lamproom's git at another repo. If wrong: nothing known.
33. **A backlog tick commits that one file by a literal pathspec, leaves nothing staged when it fails, and skips a file that isn't UTF-8; the page and `lr-workspace land` share what happens after a land** (F7). The tick must not sweep in your other changes. If wrong: a tick is skipped where a looser rule would have made it.
34. **Ticks go on the base after Land, and on the task branch before a pull request is pushed** (Part F). So the tick is in the pull request. If wrong: a declined pull request leaves its tick on the task branch only.
35. **The stack's checks and Update name task branches in full; a failed start deletes only the branch it made** (S2a). A tag of the same name made those calls fail or look landed. If wrong: nothing known; the places that still use the short name are in Deferred Work.

### Answers, memory and trust

36. **No answer broker; `lr-runs answer --answers` stays** (scan, C9). Boxed runs already can't answer for you, and a broker closes one of a Trusted agent's six ways in. If wrong: a Trusted agent can still answer for you. The macOS fence is the question that would close it.
37. **No Trusted chip on runs; the Trusted choice and the docs say plainly what Trusted means** (C9). The choice is made per project, on its settings page. If wrong: a run's page doesn't remind you its agents ran as you.
38. **Memory takes answers from Lamproom's own record in `state.json`: parked answers yes, gate decisions and approvals no, and no fallback to the step logs** (C7, your Q17.1 pick). An agent can write its logs, not what Lamproom recorded. If wrong: a run paused before the update keeps none of its earlier answers.
39. **A question whose id is `note` is left out when answers become memory** (C7). Only a manual step's note should become a note. If wrong: an agent question named `note` isn't kept.
40. **A parked run is forked only on its first pick-up and the automatic retries of it; any later pick-up replays with the answers** (C4, S2c, your Q15 pick). A replay always gets past a broken or missing session, and doesn't rely on an unverified order in Claude's start-up. If wrong: a later pick-up redoes the work before the question, which costs tokens and time, never a dead end.
41. **The start-over fallback runs only when the first launch spent nothing** (C4). A launch that spent must not be overwritten. If wrong: a resume whose session is gone after it spent fails instead of starting over.

### Runs and artifacts

42. **Artifacts are copied at every end, a pause included; a crash makes no copy, and a resume doesn't copy back** (C3, your Q14 pick). A copy at each end covers Clean up. If wrong: a run that crashed and was then cleaned up loses its artifacts.
43. **A kept file the agent deleted is dropped; an empty or missing live folder keeps the copy** (S2c). The copy follows the run, but a cleaned-up worktree mustn't erase it. If wrong: an agent that empties its artifacts on purpose still shows the old copy.
44. **The designer's version is recorded only after the file's own record works** (C2, your Q16 pick). The file is what runs. If wrong: History has a gap until the next good save.
45. **Worktree runs get the base repo's maps by tier: Serena and graphify's report on this machine, the report only in a box** (B6, your Q7 pick). Serena in a box would need the base checkout's untracked files, `.env` included. If wrong: boxed worktree runs miss Serena.
46. **The draft-mode limit is 30 minutes, for AI steps with no `timeout_minutes` only** (C1, your Q13 pick). Long real steps outside draft mode mustn't be cut off. If wrong: a slow but honest free-model step is cut at 30 minutes and waits at the *run failed* gate.
47. **A manual step's Not done counts toward "failed the same way" whatever its note says** (C8, your Q17.2 pick). The note is free text; the outcome is what repeats. If wrong: two different reasons for Not done are flagged as the same failure.
48. **The app check reports a redirect to another site but neither follows nor fails it; it follows up to 5 redirects inside the app** (F12). A redirect to a login page is normal, and the review judges the report. If wrong: an app that sends every page away passes the check.
49. **When the app check ends, the app's process group ends within about a second; on macOS and Linux a watchdog does it even if the check is killed; Windows has none** (F12). Your rule: leftover processes are stopped. If wrong: on Windows a killed check can leave the app running.
50. **In a box, the app check runs from Lamproom's code mounted read-only, gets its settings as base64url, and has its command rebuilt when it runs; OpenSandbox refuses an app step** (F13). The box gets nothing it can change, and the argument survives every shell. If wrong: an OpenSandbox project can't use the SDLC flow's app step.
51. **`run_app` sits between the check and the review, offline, shares their 3 attempts, waits a fixed 120 s, fails on 400 or worse, and passes when there is no `app:`** (Part F, F14). A fixed wait keeps the flow simple. If wrong: an app that needs the network, or more than 120 s, to start fails the step.
52. **Files a check or app step writes that `.gitignore` misses are committed by the next AI step** (F14). That is the rule for every step's output, and the docs tell projects to ignore their build output. If wrong: build output lands on task branches until you answer the question in Deferred Work.

### The board, landing and pull requests

53. **A pull request opens as a draft, only on your click, with your own git and GitHub logins** (Part F). Nothing goes public without you. If wrong: you mark it ready by hand.
54. **The Untrusted refusal lives inside `openPullRequest`** (scan, F5). Every caller gets it. If wrong: nothing known.
55. **A branch that changes `.github/` needs your tick on every push; the check compares with the merge-base and counts a move as both paths** (F5, F6). GitHub runs workflows from the pushed branch with the repo's secrets. If wrong: a stacked task's refusal also names its parent's `.github/` files, which pushing it would push too.
56. **The push goes only to the project's own GitHub repo, checked against every push address of `origin`** (F5). Nothing is pushed that can't become this project's pull request. If wrong: a fork-based workflow can't push from Lamproom.
57. **A stacked task lands after its parent; a parent landed outside Lamproom counts; a parent that gained a commit after landing must land again** (F10). The order keeps a parent's commits from landing twice or out of order. If wrong: a parent merged on GitHub and then changed on the base can block the child (Deferred Work, SDLC item 11).
58. **`--from` needs `--workspace` and an existing task branch; a workspace that exists ignores it** (F9). An existing workspace keeps its own start. If wrong: you remove and remake a workspace to restack it.
59. **Builds on greys out a busy, dirty or broken workspace in the page only, and the workspace list works out which have landed only when New run asks** (F11). The terminal refuses those at start anyway, and the landed check is slow. If wrong: nothing known.
60. **The SDLC review compares a stacked task with the branch it tracks, and may run `git rev-parse`** (F11). Comparing with `main` would show the parent's commits as the task's. If wrong: nothing known.
61. **A finished run sends its card to Ready for human; Land finishes every card linked to its workspace, even a wontfix one; only Start links a run to a card** (F2, F3). Landing puts the work in, whatever the card said. If wrong: a wontfix card you landed anyway is marked done.
62. **The card links `/runs?run=<name>`** (F4). There is no page for one run. If wrong: nothing.
63. **Promote and demote, and the `task_types` table, are written up as not built** (F4). They are outside the features you said yes to. If wrong: they wait.
64. **A box already ticked is left without a note** (S2b). On a second push it read like a problem. If wrong: a box someone ticked by hand isn't mentioned either.

### Jira

65. **A Jira task gets one comment, on land or on a new pull request, and only on the site it was imported from** (F8). A reconnect may pick another site, where the same key is another issue. If wrong: a task imported before sites were recorded is still commented on.
66. **Sign in with Atlassian asks for `write:jira-work`** (F8). Commenting needs it, and reconnecting is the opt-in. If wrong: signing in fails until the scope is added to Lamproom's Atlassian app, the first thing for Alex.
67. **A saved Jira address must be exactly `https://<site>.atlassian.net`** (E11). API tokens work only with Jira Cloud, and the rule closed a leak: `https://x@evil.example` passed the old check, and the token would have gone there. If wrong: a Jira site with another address, such as `<site>.jira.com` if any are still in use, can't save a token. This is question 25 for Alex.

### Terminal commands and imports

68. **Every command answers `--help` and `-h` with exit 0; `lr-clean-workspace` is gone, with no alias** (E1, E5). One rule for every command. If wrong: a script that called `lr-clean-workspace` breaks.
69. **`lr-workspace` refuses what the pages refuse with exit 1; a bad task id is exit 2** (E5). The commands' shared exit codes. If wrong: a script that expected exit 2 for a held workspace misreads it.
70. **A running import of the same source refuses a terminal start with exit 1, and doesn't wait** (E10, E11). A terminal shouldn't hang on another process's import. If wrong: a script retries by itself.
71. **An import's owner counts as gone after 1 hour, whatever its pid says** (E9). A recycled pid would otherwise block imports for good. If wrong: a real import that runs over an hour is failed.
72. **The import dialogs' behaviour the browser pass flagged is not a defect** (E9): they show a running import only after you press Import, Cancel keeps your text, and nothing says one import runs at a time. The server refuses safely, and the toast says why. If wrong: the three are listed under App pages to change.
73. **`lr-project set` covers every setting except the name, the default flow and the base branch** (E12). The plan's "every setting" was false against the code. If wrong: three flags to add later.
74. **`--trust` prints the page's warnings for that tier on this machine; `add --trust` doesn't** (E7). `set` is where trust is changed. If wrong: a terminal user adding a Trusted project sees no warning.
75. **Counts agree in number ("1 memory", "2 memories")** (E8). If wrong: nothing.
76. **Git older than 2.38 is a warning, not a problem that stops runs** (S2a). Only landing needs 2.38. If wrong: a person lands and gets git's own error.
77. **Hints and page commands keep POSIX quoting; the docs say PowerShell and Git Bash take them and cmd.exe doesn't** (S2a). Windows hasn't been run. If wrong: a command pasted into cmd.exe fails.

### Projects, the wizard, the address and the desktop app

78. **The port is 5267, and the address is `http://127.0.0.1:5267`** (A1, your Q20 pick). It is uncommon and spells LAMP on a phone keypad; the server listens on 127.0.0.1, so the key cookie's origin matches. If wrong: links show the IP instead of `localhost`, and Windows may reserve the port on some machine (a check no one has run).
79. **A saved address that is exactly the old default reads as the new one, without rewriting `settings.json`** (A1). Your saved settings shouldn't keep a dead address. If wrong: nothing; any other address is kept.
80. **The quit dialog lists the runs this app started, which quitting stops, and says how many others keep going; it has no "keep running" button** (A3, your Q12 pick; corrected after the final review). A run started from a terminal or by another Lamproom server doesn't watch the app, so quitting can't stop it, and the dialog says it goes on. With none of the app's own runs going, there is no dialog. If wrong: you can't quit the app and keep its own runs going.
81. **A Scratch project already on a machine is left alone** (B1, your Q9 answer). It may hold work. If wrong: you remove it yourself.
82. **On Windows, a new project records Trusted as its own setting at creation** (B2, your Q21 pick). A default that changed later would flip old projects. If wrong: a Windows project stays Trusted after Windows sandboxes arrive, until you change it.
83. **The analysis still waits for the maps' build; the card shows no percentage; the done card's maps line shows only when a map is on** (B3, your Q8 pick). The analyst reads the maps. If wrong: on a big repo the analysis starts later.
84. **The wizard's analysis box is a plain checkbox; `/settings/llm-providers` redirects to its first page** (B5). The shadcn checkbox comes with another branch, `feature/remove-project-purge`, and the plan's link had no page. If wrong: cosmetic.
85. **Only the wizard's done card promises an analysis; Analyse stays greyed for the whole knowledge build; the folder lock stops a second analysis** (S2b, S2d). The project page can't know the box was ticked. In the wizard, Analyse is greyed as soon as the clone is done, before the build is even recorded. If wrong: nothing known for the promise. The wait is longer than it looks: with the maps on, the build takes about a minute ([[Deferred Work#App pages]] item 17).

### Added after review: the board and landing

Two calls the list above missed, numbered after it so the numbers cited elsewhere stay.

86. **A card's run counts as ended when it is done, failed, dismissed or its folder is gone; "dismissed" follows the inbox's rule** (F2, F3). A run is dismissed while its `dismissed` file is at least as new as its `state.json`, so a run resumed after a dismiss is live again, and its card stays in progress. A run that died before its first `state.json`, with no live host, counts as failed, so its card goes back to Ready for human; the runs page still shows it paused. The inbox already worked this way. If wrong: the board and the runs page disagree about such a run ([[Deferred Work#Run engine gaps]] item 34).
87. **Lamproom records each land in git config, and finds a land made elsewhere with `git merge-tree`** (F10). A land writes `branch.lr/task-<id>.lamproomLanded`: the land's commit and the branch's tip. The stack's checks trust that record while the base still holds the land and the branch hasn't moved. Otherwise they merge the branch with the base in memory, which also finds a pull request merged on GitHub and pulled. The merge check alone would say "hasn't landed" once the base changed the same lines. If wrong: a parent landed outside Lamproom, whose lines the base then changed, can still block its child ([[Deferred Work#SDLC flow]] item 11).

### Added before the merge: Claude's prices

The final review left one load-bearing problem: Lamproom priced Claude by family, at the older models' rates. Since this branch, the Docker proxy's count holds a flow's budget and the project's cap, so Docker runs counted the newest models high: Opus 5.5 by a quarter, Sonnet 5.5 by half, and Haiku 5.5 up to ten times. That paused runs early, and the proxy refused Fable and Mythos outright. Fixed on 2026-12-11, at your request.

88. **Claude is priced per model, by its whole id, at Anthropic's list prices of November 2026, cache reads included.** `CLAUDE_PRICES` (`packages/cli/src/live-cost.ts`) lists every model Anthropic serves: Fable and Mythos 5.2 at $8/$40 per million tokens in and out, 5.1 and 5 at $10/$50; Opus 5.5 at $4/$20, Opus 5 and 4.5 to 4.8 at $5/$25; Sonnet 5.5 and 5 at $2/$10, Sonnet 4.6 at $3/$15; Haiku 5.5 at $0.10/$0.50 and Haiku 4.5 at $1/$5. A cache read costs a tenth of the input price, except on Opus 5.5 and Sonnet 5.5 (a twentieth) and on Fable and Mythos 5.1 and 5.2 (a fortieth). The run page's estimate now calls the proxy's own lookup and formula, so the two can't drift apart. If wrong: a model counts at the wrong price until its entry is fixed.
89. **An id the list doesn't hold gets the newest price of the family it names.** The CLI's alias, such as `opus`, runs the newest model of its family, so the run page prices it that way. In Docker the request names the full model id, so the proxy prices the model the CLI really runs. A model newer than the list, such as a made-up `claude-opus-5-6`, also gets its family's newest price: a new release more likely costs what the newest does than what an older generation did. The first version of this fix matched by part of the id, so it would have priced that release as Opus 5, a quarter high; the fresh review caught it. If wrong: a newer model that costs more counts low until its step ends, when the CLI's own figure sets the cost right ([[Deferred Work#Cost page]] item 3).
90. **Haiku 5.5's rate for a prompt over 100K tokens ($0.50/$2.50) counts the prompt's cache reads and writes, and covers the whole call.** That is how Anthropic bills long prompts; the model notes say only "a prompt over 100K tokens". The proxy prices each call at its own rate. The run page and the burn rate see only a step's running totals, so they use the lower rate. If wrong: the proxy prices a call near the line at the wrong rate.

## How it was checked

- **Every task:** tests written first and seen failing, then the four checks: `pnpm typecheck:packages`, `pnpm test:packages`, `pnpm test:app` and `pnpm lint`, plus the app's TypeScript check when app code changed.
- **Code first in a few:** E5, E10, E11, F5, F6, F7 and S2b's commands wrote the code before the failing test. A mutation check, breaking the code and seeing a test fail, stood in for the failing run.
- **Reviews:** every task and every sweep had a spec review and a quality review, and a re-review after each round of fixes. Most needed one round; C6, S1 and S2c needed two. A final review of the whole branch came last: see below.
- **Counts at b4e9f5c:** `pnpm test:packages` 1719 tests, 1711 pass, 0 fail, 8 skipped (the OpenSandbox tests, which need its server); `pnpm test:app` 171.
- **Counts after S2d (61bad93):** `pnpm test:packages` 1720 tests, 1712 pass, 0 fail, 8 skipped; `pnpm test:app` 172. Run again with this note (docs only): the same counts, all passing, and `pnpm lint` clean.
- **The final review of the whole branch, 2026-12-10,** found one Important problem and five minors.
  - The Important one: the desktop app's quit dialog offered to stop runs started from a terminal or by another Lamproom server, which quitting can't stop. It now lists only the app's own runs, and says how many others keep going (ruling 80).
  - Four minors were fixed: two cards could share one workspace; a bad `LAMPROOM_PORT` left the desktop app with no window and no error; a land git couldn't record went unmentioned; and a malformed test-only variable could break every app step.
  - The fifth, `lr-settings set` writing `settings.json` alongside the app, is listed in [[Deferred Work#Command line]].
  - The fixes were written test first. The port check has no test: `node --test` can't load `electron/main.js`, which needs Electron.
- **`pnpm build`** passed twice: at 6558e12, before the final review's fixes, and at eea00c3, after them. Both runs print 14 tracing warnings, noted in [[Deferred Work#Desktop app]].
- **Counts after the final review's fixes:** `pnpm test:packages` 1724 tests, 1716 pass, 0 fail, 8 skipped; `pnpm test:app` 176. `pnpm typecheck:packages`, `pnpm lint` and the app's TypeScript check pass.
- **The browser pass, 2026-12-10,** ran against a dev server on 127.0.0.1:5267 with a scratch data folder, a stand-in `gh`, and scratch repos. No AI ran and no outside network was reached. A real Docker box did run, for the app step in Part 2.
  - **Part 1** (the address, the designer, the docs page, the import dialogs): 17 PASS, 3 FAIL, 6 NOT CHECKED. The three FAILs were the import dialogs' wording, ruled not defects (call 72). Of its NOT CHECKED, the wizard steps behind GitHub were walked in Part 4. Pressing Import, and the Costs page's spend by day with real spend, were checked nowhere.
  - **Part 2** (the board and runs): 27 PASS, 2 FAIL, 2 NOT CHECKED. The browser's container died partway, which left one check of the knowledge build unread. Part 4 checked both NOT CHECKED items.
  - **Part 3** (pull requests, stacks, ticks), scripted with Playwright: 44 PASS, 1 FAIL.
  - The three FAILs of Parts 2 and 3 (a double Start, the wizard's unticked done card, and the card's missing pull request line) were fixed in S2b.
  - **Part 4** (the pages the sweeps fixed): 13 PASS, 0 FAIL, 0 NOT CHECKED. A pasted per-file command with `$(…)` in a file name made no `PWNED` file. The status page with git 2.30 warns, and doesn't count it as a problem that stops runs: PASS.
  - **Part 4b** checked S2d's three wizard and project page changes: all PASS.
- **A slip in Part 4:** a script misread a wizard step and cloned a scratch repo into `~/Lamproom/projects/demo-wiz-a`, with the analysis ticked. The analyst was refused before it started (`CLAUDE_CODE_OAUTH_TOKEN is not set`), so no AI ran. The folder and the scratch project were removed. Alex's `flowboard-demo-app` and real data were untouched, no global git setting changed, and no model was called.
- **The price fix, 2026-12-11** (calls 88 to 90):
  - Written test first: a test pins every model id Anthropic serves, and each family's alias, to its list price. It was seen failing on the old table.
  - A fresh review checked every price against Anthropic's model notes. It found no wrong price, but one Important problem: a future point release would have been priced as its older generation. That was fixed by listing whole ids (call 89). It also found four minors: a commit that failed a test on its own, stale doc lines, extras the token counts don't show, and an id's price losing its cache and long-prompt fields. All were fixed.
  - A second review approved the fixes.
  - **Counts after the price fix:** `pnpm test:packages` 1725 tests, 1717 pass, 0 fail, 8 skipped; `pnpm test:app` 176. `pnpm typecheck:packages`, `pnpm lint`, the app's TypeScript check and `pnpm build` pass. The build still prints the same 14 tracing warnings.
- **Not run:** `pnpm test:live`, Windows, the desktop app's window and quit dialog, a real Jira comment, a real GitHub pull request, Jira sign-in on 5267, Slack, any real agent run, and the Costs page's spend by day with real spend (no run in the browser pass spent anything). The list is in [[Deferred Work#Deferred answers review]].

## Left for later

Entries of [[Deferred Work]] this branch added or rewrote:

- [[Deferred Work#Questions for Alex]]: a fence around Trusted agents on macOS, files a check or app step leaves behind, Jira sites outside atlassian.net, and two things to talk through (rewritten) (G1); question 23 now says your yes to answers only through Lamproom wasn't built (rewritten) (final review).
- [[Deferred Work#Run flow safety and leftovers]]: "Runs going at once may each spend all that is left of the budget, outside Docker" (rewritten) (D7); "Untracked files don't count as uncommitted changes" (rewritten) and "OpenSandbox steps get no snapshot" (added) (C6).
- [[Deferred Work#Run flow rough edges]]: minor findings from this branch (added) (G1).
- [[Deferred Work#Projects and the wizard]]: minor findings from this branch (added) (G1).
- [[Deferred Work#Isolation enforcement]]: no hooks (rewritten) (A2); a relative `PATH` entry (added) (S1); a Trusted run's agent can answer for you (added) (C9, G1); `state.json` is unsigned (rewritten) (C7); a saved shell rule, with the broad prefixes a terminal can save (rewritten) (G1).
- [[Deferred Work#Analysis agent]], [[Deferred Work#Knowledge assets]] and [[Deferred Work#Project memory]]: B6's two map entries (added), C7's Trusted choice question (rewritten), and minor findings, among them a single forget that leaves the note in an old file (added) (G1).
- [[Deferred Work#Slack escalation]]: the half about imports, which E9 fixed, is gone (rewritten) (G1).
- [[Deferred Work#Desktop app]]: a slow server skips the quit dialog (added) (G1); a busy port 5267 goes unnoticed, and `pnpm build` warns that it traces the whole project (added) (final review).
- [[Deferred Work#Smaller Windows gaps]]: "Suggested commands quote paths for POSIX shells" (added) (S2a), and an unquoted ssh path (added) (G1).
- [[Deferred Work#Draft mode]]: item 1, draft mode stays until Alex says it ends (rewritten) (G1); item 3 (rewritten) (C1).
- [[Deferred Work#Artifacts page]]: items 8 and 9 (added) (C3, S1).
- [[Deferred Work#Skills library]]: item 4 (rewritten) (D3); item 6 (rewritten) and item 20 (added) (G1).
- [[Deferred Work#Run engine gaps]]: items 8 (rewritten) (C4) and 31 (added) (C2); item 30 (rewritten) and items 32 to 37 (added); item 34 took in a near-duplicate from SDLC flow (G1).
- [[Deferred Work#Real runs]]: park and resume (rewritten) (C4); the Import markdown dialog (rewritten) (G1).
- [[Deferred Work#Docker egress proxy leftovers]]: six entries (added) and the timeouts entry (rewritten) (D5 to D7, S1); the tunnel entry (rewritten) and minor findings (added) (G1).
- [[Deferred Work#Cost page]]: items 4 and 5 (rewritten) (D1, D7); item 9 (added) (G1); item 10 (added) (final review), fixed and removed before the merge, with item 3 (rewritten) (price fix).
- [[Deferred Work#SDLC flow]]: items 6 to 17 (rewritten, added) (F1 to F14); items 4, 15 and 17 (rewritten) and minor findings (added) (G1); item 11's last sentence (rewritten) (final review).
- [[Deferred Work#Command line]]: decisions 1, 7, 9, 11 and 13 (rewritten); its known limits and [[Deferred Work#Known problems]] (rewritten, added) (E1 to E12, S2a); two of them (rewritten) and minor findings (added) (G1); `settings.json` has another writer (added) (final review).
- [[Deferred Work#App pages]]: items 5 to 18 (added) (G1).
- [[Deferred Work#Test suite]]: a new section (added) (G1).
- [[Deferred Work#Deferred answers review]]: the rulings to review, the checks no one has run, and what is worth knowing (added) (G1). Checks 6 to 10 of [[Deferred Work#Deferred fixes review]], which came from this branch, moved there. Rulings 80 and 85, and check 5 (rewritten) (final review). Rulings 88 to 90 (added) (price fix).
