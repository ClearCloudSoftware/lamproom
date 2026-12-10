# Changes for the handoff note

Each task that changes what a person sees or does adds one line here, under its task id: what changed for the person, in plain words, not how it was built. Task G1 moves these lines into `docs/Lamproom/Deferred Answers Handoff.md` and then deletes this file.

## A1

Lamproom now opens at `http://127.0.0.1:5267` in the browser and in the desktop app, and the Slack link points there by default; add `http://127.0.0.1:5267/api/jira/auth/callback` to the Jira app in the Atlassian console to keep signing in. A saved address of `http://localhost:3000` (the old default) now reads as the new one.

## A2

Lamproom's own git commands (landing a task, updating a workspace from its base branch, adding a worktree, saving `.lamproom.yaml`) no longer run your repo's git hooks, so a hook that formats or checks a commit does not run on them; a hook that fails no longer stops them.

## A3

Quitting the desktop app while runs are going now shows a dialog that lists what is still running (flow, project folder and status; up to six, then "and N more"). Choose **Stop them and quit**, or **Cancel** to keep the app and its window open. Closing the window asks the same way. With no runs going, it quits at once. `pnpm dev` has no dialog: stopping the server leaves its runs going.

## B1

Lamproom no longer makes a Scratch project the first time you open it. Add your own repo with **New project**, or `pnpm lr-project add <repo folder>`. A Scratch project already on your machine stays until you remove it, and its folder `<data>/scratch` stays on disk.

## B2

On Windows, a new project starts Trusted, because Windows has no sandbox yet; before, every run of a new project there was refused until you switched it. The wizard shows Trusted as the project's own setting, you can still pick Normal, and a Windows project that is not Trusted shows a warning on the Sandbox page. Projects that already exist keep the trust they have.

## B3

The new-project wizard now finishes as soon as the clone is registered. The code maps build in the background, and the analysis starts after them; the project page's Knowledge card shows *building…* with the time it started. If Lamproom restarts during the build, press **Analyse** on the project page.

## B4

The repo analyst now runs for $0 when you have approved a local (Ollama) model or a free OpenRouter model: it uses the first approved local one, else the first approved free one. If none is approved, it runs on Claude as before, up to its budget. A free or local run that cannot start stays stopped; it never switches to a paid model. If you set the analyst to OpenCode yourself, your choice is kept. The new-project wizard can also skip the analysis.

## B5

The new-project wizard's review step shows what the analysis will cost next to a checkbox, *analyse the repo after cloning*, ticked by default. If you have approved a local or free model, it says the analysis is free and names the model; if not, it says the analysis costs up to the analyst's budget and links to where you approve a free model first. Unticked, the clone skips the analysis, and the project page has an **Analyse** button. The project page and Internal steps settings say the same.

## B6

A run in a task's worktree now gets the main repo's maps, read only. On this machine the agent gets Serena and graphify's report; in a Docker box it gets the report only. The agent is told the map is the main checkout's, that it misses the task's edits, and to edit files only in the task's worktree.

## C1

In draft mode, an AI step that sets no `timeout_minutes` stops after 30 minutes and waits at the *run failed* gate, so a step stuck on the free models' rate limits no longer retries all night. A step's own `timeout_minutes` always wins, and outside draft mode nothing changes.

## C2

If the database cannot record a version, Save and a new flow still write the file, and the notice says "saved, but no version was recorded". The next save that works puts that text in History.

## C3

When a run ends (a pause too), Lamproom copies its artifacts into the run's own folder, so cleaning up a workspace no longer deletes them. Runs that ended before this still show as lost.

## C4

When a run that picked up your answers fails and you press **Retry**, it carries on with the answers you already gave instead of asking again, and takes the note you type with it. The agent starts that retry afresh, with your answers as notes, rather than continuing the session that failed. If its earlier session is gone, the step starts over with your answers in the same way.

## C5

Lamproom can now record every file in a project folder, new ones too but not ignored ones, as a git snapshot without touching your staged changes, stash or branches. This is the building block for the snapshot taken before each agent step.

## C6

Before each agent step that runs on your machine or in Docker, Lamproom records your project folder as a git snapshot, new files included but not ignored ones. The step's launch line ends with the snapshot's first 7 characters, and the first one prints how to bring a file back: `git restore --source=<snapshot> -- <file>`. Git removes a snapshot after about 2 weeks. A folder outside git, and an OpenSandbox step, get none, and a snapshot that fails prints a warning and the step starts anyway.

## C7

Project memory now keeps your answers and the notes you write at manual steps from Lamproom's own record of what you answered, not from the step logs an agent can write. A run paused before this update keeps none of its earlier answers, and notes you wrote at manual steps appear on the Memory card as your answer.

## C8

A manual step marked **Not done** twice is now flagged to you like a check that fails the same way twice: the step it sends back to stops at a gate reading `<step> failed the same way twice`. What you write in the note doesn't matter.

## C9

The Trusted choice on a project's settings page now says that agents run as you and that a command you allow can do anything you can, including answering Lamproom's questions. The docs say the same: only a sandbox stops an agent from answering for you, and boxed runs can't, as long as nothing on this machine runs a `.git` the box planted; see Deferred Work, "No scan for a planted `.git` after a run". They also state that a Trusted agent may edit `package.json` or a `Makefile` without asking, and that a plugin's tool a flow allows by name runs without asking.

## D1

A step's cost now counts on the day it was spent, not on the day its run started. The Costs page spreads a run that ran over several days across those days, and a project's week figure and month spend use the same days. A run from before this update, or a step with no recorded time, still counts on the day its run started.

## D2

A run you resume in a new month is checked against that month's project budget, not the month it started in, and a refusal there tells you to raise the monthly cap or wait for the next month. What the run spent in an earlier month does not count against the new one. *Start anyway* still lasts until the run next pauses, even if the run crosses into a new month.

## D3

`pnpm lr-run-flow` now puts its runs in the app's runs folder, from whatever folder you start it, so the app lists them and counts their spend toward the project budget. When the run folder is outside the folder you started in, the command prints its whole path, and `--resume` takes that path from anywhere. To keep a run elsewhere, set `LAMPROOM_RUNS_DIR`; the command then warns that the app counts that run only if it reads that folder too.

## D5

A boxed run now refuses a model call whose model has no price, with a message that names the model, instead of letting it through uncounted. Claude models are priced by family (haiku, sonnet, opus), and OpenRouter models by the price saved when you approved them. A run's boxes together can have at most 16 model calls going at once; the next one is told to retry. The box's calls are now counted per model call in the run's `egress.jsonl`; they don't yet count toward a run's budget.

## D6

In a boxed run, each step's model calls now carry that step's tag in the address they go to, and the proxy counts their spend per step in `egress.jsonl`. A call with no valid tag is refused. A step run in a box fails at its first call if Claude Code does not accept the tagged address; that check needs one live Docker run, which has not been done.

## D7

A Docker run now counts what its agents' model calls cost as they are spent, and once the budget (or the project's cap) is spent, the proxy refuses their model calls and the run stops and pauses. The call that crosses the line still finishes, as does one call for each other step running at the same time, and an agent waiting on a question may spend a little to save its place. A step's cost is the higher of what the proxy counted and what its agent reported. This does not cover Trusted runs, OpenSandbox runs, Ollama, or a box with a real key of its own. An OpenCode step in Docker no longer warns that its model has no price, because the proxy counts it at the price saved when you approved the model.

## E1

`lr-project`, `lr-runs`, `lr-inbox`, `lr-doctor`, `lr-run-flow` and `lr-run-agent` answer `--help` (or `-h`) with their usage lines on screen and exit 0, wherever you type it in the command, even next to a mistake. Before, `--help` was an error. `lr-workspace`, which has replaced `lr-clean-workspace` (see E5), answers it too.

## E2

`pnpm lr-runs dismiss <run>` takes a paused run's gates out of the inbox, the same as Dismiss on the inbox page; it refuses a run that is not paused, and a gate the run stops at again after you continue it comes back. The inbox shows `→ or pnpm lr-runs dismiss <run>` under each paused run. Usage line: `pnpm lr-runs dismiss <run>`.

## E3

`pnpm lr-settings show` lists Lamproom's settings (runs at once, default trust, budget, draft mode, the approved OpenCode models and the rest) from a terminal, and `pnpm lr-settings set '{"maxRuns":8}'` changes them under the same rules as the Settings page: anything the page refuses, the command refuses. A setting that holds several fields, like the budget, is replaced whole, so give all of its fields. It never touches your tokens or keys; those stay in their own file. Approving OpenCode models stays on the Models page. Usage lines: `pnpm lr-settings show [<key>] [--json]` and `pnpm lr-settings set '<json>'`.

## E4

`pnpm lr-library list`, `add`, `check` and `remove` manage the skills library from a terminal, so a machine set up without a browser can install the skills its flows use. `add <git url>` fetches the plugin, shows its name, source, skills with their allowed tools, and any hooks or MCP servers, and asks before it installs; it applies the same rules as the Library page, and the URL of an installed plugin updates it. With no terminal it needs `--yes`, and a plugin that ships hooks also needs `--allow-hooks`. Saying no or pressing Ctrl+C installs nothing and leaves no fetched files. `check` asks each remote for its latest commit (each gives up after 30 seconds) and exits 1 when one cannot be reached. `remove <name> --yes` refuses while a flow uses the plugin or an unfinished run has it mounted. Usage lines: `pnpm lr-library list [--json]`, `pnpm lr-library add <git url> [--yes] [--allow-hooks]`, `pnpm lr-library check [--json]` and `pnpm lr-library remove <name> --yes`.

## E5

`pnpm lr-workspace` lists, diffs, updates, lands and cleans task workspaces from a terminal, with the same checks as the Workspaces and Land pages: it refuses a checkout with uncommitted changes, a workspace a run is still working in or that holds uncommitted work, nothing to land, and a conflict (undone in full, with the conflicting files named). `land` needs `--strategy merge|squash|ff`, uses the page's commit message unless you give `--message`, and `--dry-run` prints the checks and conflicts and changes nothing. `diff --patch` prints patches with control characters shown as `?`. It replaces `lr-clean-workspace`, with no alias: `clean` is now `pnpm lr-workspace clean <task id> [--force]`, and a refusal because a run holds the workspace now exits 1, not 2, and so does a `--folder` outside every registered project (it was 2). A malformed task id is a bad argument (exit 2). `land` also refuses a broken workspace, and `clean`, here and on the Workspaces and Land pages, now also refuses while a live run works in a subfolder of the workspace. Every command takes `--folder <dir>` (default: where you ran pnpm) or `--project <slug|id>`. Usage lines: `pnpm lr-workspace list [--folder <dir>] [--project <p>] [--json]`, `pnpm lr-workspace diff <task id> [--commit <sha>] [--patch]`, `pnpm lr-workspace update <task id>`, `pnpm lr-workspace land <task id> --strategy merge|squash|ff [--message <text>] [--dry-run]` and `pnpm lr-workspace clean <task id> [--force]`.

## E6

`pnpm lr-project set` now changes the project settings the Memory, Draft mode, Escalation, Knowledge and Budget pages change, with the same rules as the pages: anything a page refuses, the command refuses. `--memory on|off|inherit` and `--draft on|off|inherit` switch those two; `--escalation-channel` and `--escalation-nudge-min` set where an unanswered question goes and after how many minutes; `--knowledge-serena`, `--knowledge-graphify` and `--knowledge-rebuild` set the code maps and when they rebuild; `--budget-alert-at` and `--budget-on-limit` set the budget alert and what happens at the limit (the project needs a monthly cap). `inherit` drops the project's own value, and `--escalation inherit`, `--knowledge inherit` and `--budget-usd inherit` do it for a whole group. A field of a group that you do not give keeps the value it has now, which for an inherited value saves it into the project, as the page does when you turn an override on. Each change prints a `-- <setting>: <value> (where it comes from)` line, in the words the settings pages use. The `-- budget:` line that `set` always prints now says the alert and what happens at the limit too (`$20 a month · alert at 50% · then ask me first`), and with no cap it says `no cap: only each flow’s own budget`. A bad value is a usage error (exit 2) even when the project name is wrong. Usage lines: `pnpm lr-project set <project> [--memory on|off|inherit] [--draft on|off|inherit]`, `[--escalation-channel <#channel>] [--escalation-nudge-min <1-120>] [--escalation inherit]`, `[--knowledge-serena on|off] [--knowledge-graphify on|off] [--knowledge-rebuild push|daily|manual] [--knowledge inherit]` and `[--budget-usd <dollars>|inherit] [--budget-alert-at <1-100>] [--budget-on-limit pause|ask]`.

## E7

`pnpm lr-project set` now also changes a project's sandbox limits, the hosts its sandbox may reach and its saved approvals, through the same save the settings pages use, so a rule, host or limit a page refuses is refused here too. `--memory-mb <n>|none` and `--cpus <n>|none` set the repo's limits in its `.lamproom.yaml` (64 MB or more, and more than 0 CPUs) and commit that file when the base branch is checked out, as the page does; on another branch the file is left uncommitted and the command prints `-- warning: .lamproom.yaml is not committed; runs in a task worktree won't see its check command or limits` (so does `--check-command`); `none` removes one limit and leaves the other. `--allow-host <host>` and `--drop-host <host>` add and remove hosts (repeat either flag); hosts are kept in lower case, once each, at most 20, and the command prints `-- network hosts: a.com, b.org (2 of 20)`. Saved approvals let an agent edit files or run commands without asking: `--allow-edits` and `--revoke-edits` switch the "every file edit" rule, `--allow-shell <prefix>` and `--revoke-shell <prefix>` (repeat them) add and remove a command rule, and `--clear-approvals` removes them all (it cannot go with another approvals flag). A command rule the app would not save, such as one starting with a shell or a program that runs what it is given, or holding a line break, is refused with the reason and the rule named. The `-- approvals:` line lists only what is saved, and a saved rule that no longer passes is named in a `-- warning: dropped …` line. Asking for a host or a rule both added and removed, or `--allow-edits` with `--revoke-edits`, is a usage error. The command prints `-- limits: 2048 MB · 1.5 CPUs`, `-- approvals: every file edit; commands starting "pnpm test", without options`  `--trust` now prints the page's warnings for that tier on this machine: Trusted agents stop before each file edit and shell command until you allow it; Untrusted on a machine that is not Linux refuses every run; on Windows every tier but Trusted refuses every run. A `.lamproom.yaml` that does not parse refuses a limits change and says why. Usage lines: `[--memory-mb <n>|none] [--cpus <n>|none]`, `[--allow-host <host>]... [--drop-host <host>]...` and `[--allow-edits] [--revoke-edits] [--allow-shell <prefix>]... [--revoke-shell <prefix>]... [--clear-approvals]`.

## E8

`pnpm lr-project memory <project>` lists what runs saved about a project, newest first, from a terminal: the first line says how many memories there are and whether memory is on for the project and where that comes from (`3 memories of demo; memory is off for this project (Lamproom settings)`), then each memory with its short id, date, run and its whole text; `--json` prints them as the app does. `pnpm lr-project forget <project> <memory id>` removes one, by its id or the first 8 or more characters of it (fewer is a bad argument; one that matches several memories, or none, is refused), and `pnpm lr-project forget <project> --all --yes` removes them all, which cannot be undone; without `--yes` it says how many it would forget and stops. The project stays. Memory text comes from what agents wrote, so control characters in it show as `?`. Usage lines: `pnpm lr-project memory <project> [--json]` and `pnpm lr-project forget <project> <memory id> | --all --yes`.

## E9

A project runs one import per source at a time (a Jira import and a markdown import can run together): a second start of the same source shows the import that is already running instead of starting another, and the markdown import now has that guard too. In the app, the dialog closes, keeps the backlog or JQL you typed, and the progress toast says an import was already running and yours was not started; import again when it ends. A start that waits on a running import stops waiting if that import's process dies. Restarting the app no longer marks an import that another process is still running as failed; only imports whose process is gone, or that started more than an hour ago, are failed, with the error `its process is gone`. Imports that were running before this update count as gone. The terminal commands that start imports (`lr-import`) come with later tasks.

## E10

`pnpm lr-import markdown <file> --project <project>` imports a markdown backlog file into a project from a terminal, as the app's import dialog does: the importer agent reads it first, the parser if it can't. The file is read by the command, so it can be anywhere on this machine; it is refused, with the file named, when it is missing, can't be read, is empty or is larger than 256 KB, and when the project is unknown (exit 1). It prints `-- importing <file> into <project> (import <id>); the importer agent reads it first, the parser if it can't`, then `-- imported: <n> created, <n> updated`, and `-- <note>` when the importer says why the parser read the file. A failed import exits 1 with its error. `--json` prints only the final import row (id, state, counts, note, error), with none of the `--` lines. If an import of that project's backlog is already running, in the app or in another terminal, the command does not wait: it exits 1 naming the process and the import (`an import of Demo was already running (process 4242, import <id>); yours was not started. Import again when it ends`). Ctrl+C marks your import failed (`interrupted from the terminal`) and exits 130; the importer's run keeps going, so it can still spend up to its own budget, and `pnpm lr-runs list` shows it. Usage line: `pnpm lr-import markdown <file> --project <project> [--json]`.

## E11

`pnpm lr-import jira-login --base-url https://<site>.atlassian.net --email <email> [--jql <default query>]` saves a Jira API token from a terminal, in the same file the app's Jira page uses. The token is never an argument, so it stays out of the process list. Type it at the hidden prompt (shown as `*`) to keep it out of your shell history too. `LAMPROOM_JIRA_TOKEN` is for scripts that read the token from a secret store: typing `LAMPROOM_JIRA_TOKEN=… pnpm lr-import jira-login …` puts the token in your shell history, and the same user can read a process's environment. With neither a terminal nor the variable the command exits 2 and asks for nothing. The token is printed nowhere, not even in an error; the command prints `-- Jira credentials saved for <email> at <site>`. The app's Jira page and this command now share one rule for the address: it must be exactly `https://<site>.atlassian.net`, so the token can only ever be sent to an Atlassian site. `http:`, another host, an address with a user part (`https://x@evil.example`), a path, a port and a trailing dot are refused. An address saved earlier that breaks the rule is refused when you import (`the saved Jira address is not https://<site>.atlassian.net; save the credentials again`) instead of being used. A Jira sign-in saved earlier whose site id is not an Atlassian site id is refused the same way (`connect Jira again`). A token refresh during an import no longer overwrites credentials you saved in the meantime. If the refresh fails because no OAuth client secret is saved, the error says to save it on the app's Jira page. `pnpm lr-import jira --project <project> [--jql <query>] [--json]` imports Jira issues into a project, as the app's Jira import does, with `--jql` or else the default query saved with the login or in the app: it prints `-- importing Jira issues into <project> (import <id>); JQL: <query>`, then `-- imported: <n> created, <n> updated`. With no credential saved it exits 1 (`no Jira credentials saved; pnpm lr-import jira-login …, or connect Jira in the app`); with no query and no default it exits 1. If a Jira import of that project is already running, in the app or in another terminal, it does not wait: it exits 1 naming the process and the import. `--json` prints only the final import row. Ctrl+C marks your import failed (`interrupted from the terminal`) and exits 130. Usage lines: `pnpm lr-import jira-login --base-url https://<site>.atlassian.net --email <email> [--jql <default query>]` and `pnpm lr-import jira --project <project> [--jql <query>] [--json]`.

## F1

In a task workspace, Lamproom now commits each agent step's work on your machine when the step ends, on the task's branch, in every trust tier (OpenSandbox runs excepted: their work comes back as `changes.patch`, uncommitted). The message is the step's name and the task's first line, cleaned and cut at 100 characters, and the commits are unsigned. The agent is told not to commit. A step that was stopped, interrupted or is waiting on a question is not committed, and neither is a run in your own folder or anything in `.lamproom`; a workspace whose `.git` a step deleted is refused. Steps running at once share a commit, and junk that `.gitignore` misses, such as build output, is committed too. If git refuses, the run prints `-- <step>: Lamproom could not commit: <why>` and carries on.

## F2

A task now remembers the workspace and run it was started in and its pull request, and a re-import of the backlog keeps all three; nothing shows them yet. The board Start button and the card following its run come with later tasks.

## F3

The board can now start a run for a task or bug card and follow it: the start is accepted only for a task or bug in Backlog, Ready for agent or Ready for human, in the project's own folder, otherwise it is refused with a plain message and nothing starts. While the run is going the card stays In progress; when the run ends (done, failed, dismissed, or its folder gone) the card goes back to Ready for human the next time the board or a move reads it, and landing the card's workspace marks the card done (even one you had set to wontfix). A move into In progress by hand is refused with `Only a run puts a card in progress: press Start.` A card a run moves now sorts by that activity. A run that dies before its first step is recorded frees its card the same way, a second Start on a card that is already starting is refused (`This card is starting already.`), and landing a workspace from a folder typed as `~/…` finishes its card too. The Start button itself comes with the next task.

## F4

A task or bug in Backlog, Ready for agent or Ready for human now has a **Start** button on its sheet. It opens **New run** filled in with the project's default flow and folder, a task workspace named after the card, and the card's title, description, acceptance criteria and non-goals; a started run moves the card to In progress, and the card shows one line that opens the run, or the **Land** page once the run is done. A refused Start shows the reason in the sheet, and **Start run** is off while a start is going. Promote and demote, and the `task_types` table, are written up as not built.

## F5

A finished task's branch can be pushed to GitHub and opened as a draft pull request from the server side (the Land page option comes with the next task). It uses your own git and GitHub CLI logins and never asks for a password. It is refused for Untrusted projects, and for a branch that changes files under `.github/` (a deleted or moved one, or a submodule there, included) unless that is allowed. It checks first that `gh` is installed and signed in, and that the push address is the project's own GitHub repo, so nothing is pushed that cannot become a pull request. It never goes into submodules, never takes a fork's pull request for the task's, and never overwrites commits someone else pushed to the branch. The pushed branch holds the step commits Lamproom made, which are unsigned.

## F6

The Land page has a fourth way, **Pull request**. Instead of landing the branch here, it pushes it to your GitHub repo with your own git login and opens a draft pull request with your `gh` login. You edit the title (the first line) and the description first; it starts with the commits, the run's review and the task line. It shows the two commands it runs, and when it works it links the pull request and marks the task's card done with that link. A branch that changes `.github/` lists those files and waits for your tick, because GitHub runs workflows from the pushed branch with the repo's secrets. An Untrusted project is refused, and the pushed commits are unsigned. The workspace stays until the pull request merges, so the Clean up stage offers no Clean up button after one.

## F7

When a task started from a markdown backlog card lands, Lamproom ticks that card's box in the backlog file: on the base branch after a land, in a commit of that file alone (`backlog: tick <key>`); and on the task branch before the push when a pull request opens, so the tick goes into the pull request. The file is the one the backlog was imported from when the import had a path (`pnpm lr-import markdown <file>` records it; an import from the app has none), else `BACKLOG.md` at the top of the repo. A file outside the repo, a missing, untracked or non-UTF-8 file, a backlog under `.github/` on a pull request unless that change was allowed, no matching task, or a box already ticked is skipped with `the backlog box for <key> was not ticked: <why>`, shown by the Land page and printed by `pnpm lr-workspace land`, which now also finishes the card and takes `--json` (also with `--dry-run`); the tick commit holds that one file, and a failed tick commit leaves nothing staged; a skipped tick never stops the land or the pull request. Jira cards are left alone. A ticked box now imports as done, and a re-import never moves a card you moved.

## F8

When a task that came from Jira lands, or a new pull request opens for it, Lamproom adds one comment to its Jira issue: `Lamproom landed lr/task-<id> in <base> at <sha>` (the commit the land made), or `Lamproom opened <url>` with the address as a link. This holds on the Land page and in `pnpm lr-workspace land`. Pushing more commits to a pull request that is already open adds no comment, and a task from a markdown backlog gets none. A comment that fails (Jira not connected, no answer in 10 seconds, or refused) is a note on the Land page and a `-- Jira <key> was not commented on: <why>` line in the terminal, and never undoes the land or the pull request. To allow comments, connect Jira again: Sign in with Atlassian now asks for `write:jira-work`, so the Atlassian app must allow it; an API-token connection needs only a Jira user who may comment.

## F8 (fix round 1)

A Jira comment goes only to the Jira site the task was imported from: a task imported from another site is skipped with `it was imported from another Jira site`, and one imported before sites were recorded is commented on as before (import it again to record its site). A failed token refresh is reported in fixed words (`the Jira sign-in could not be refreshed (status N); connect Jira again`), never with Atlassian's answer or the client secret. Notes now fit the connection: an API-token 401 says to save the token again, an OAuth refusal says to connect Jira again and that the Atlassian app must allow `write:jira-work`, and a timeout says the comment `may not have been` made. If the Atlassian app does not allow `write:jira-work`, signing in can fail; when Atlassian turns the sign-in down, the Jira settings page now says `Atlassian refused the sign-in: <code>. Lamproom's Atlassian app may not allow write:jira-work yet.`

## F9

A new task workspace can start from another task's branch instead of from the repo's current commit, so a task can build on work that has not landed yet. Terminal: `pnpm lr-run-flow --workspace <id> --from <other task id> …` prints `-- workspace <path> on branch lr/task-<id>, new, building on lr/task-<other>`; the new branch tracks the other one. The other task must have its branch (`task <id> has no branch lr/task-<id> to build on` otherwise), a task cannot build on itself, `--from` without `--workspace` is a usage error (exit 2), and a workspace that already exists ignores `--from` and says so (`picked up again (--from ignored: the workspace exists)`). The New run form's "Builds on" choice comes with a later task; landing and updating a stacked task follow in F10. USAGE: `pnpm lr-run-flow --folder <dir> --task <file> [--workspace <task id> [--from <task id>]] [--budget-usd <n>] [--max-runs <n>] [--allow-dirty] [--page] [--over-project-budget] <flow.yaml>`.

## F10

A task that builds on another task's branch lands after it, and Update follows the stack. Land is refused with `builds on lr/task-<A>, which hasn't landed; land it first` until the first task has landed, then with `lr/task-<A> landed; update this branch first` until you update the second task (a first task that landed outside Lamproom, such as a pull request merged on GitHub and pulled, counts too). While the first task hasn't landed, Update replays the second task on the first task's branch, so its new commits arrive; once it has landed, Update replays only the second task's own commits on the base and takes it off the stack, and then it lands and cleans up like any task. If the first task's branch is gone, Land says `lr/task-<A> is gone; update this branch first`, and Update replays the whole branch on the base. A conflict during Update leaves the workspace as it was. A pull request for the second task goes into the first task's branch while the first task's own pull request is open, and into the base otherwise; once the first task has landed or is gone, the pull request is refused with the same two texts until you update the second task, and nothing is pushed. A first task that got a new commit after it landed counts as not landed and must land again. Update follows a first task that was rewritten (amended or rebased), whatever the person's `rebase.forkPoint` setting says; if git no longer remembers the old commits it refuses and prints the `rebase --onto` command to run by hand. The Land page has no Update action yet; F11 adds it.

## F11

New run has a **Builds on** select when it works in a task workspace. It lists the other task workspaces that have commits and haven't landed; one with a run in it, uncommitted changes or a broken folder is greyed out with the reason. Pick one and the new task starts from that task's branch (the preview says `builds on lr/task-<id>`); the default, **None**, starts from the base. The select is greyed out, with *the workspace exists; it keeps its own start*, when the task you named already has a workspace. The Land page and its pull request way now offer **Update** whenever the refusal is `lr/task-<A> landed; update this branch first` or `lr/task-<A> is gone; update this branch first`, as well as on a conflict. Its label and the commands beside it say what it does: replay the task's own commits onto the base once the first task has landed, replay the branch onto the base when the first task's branch is gone (both also take the task off the stack, which is a second command shown beside the first), or replay it onto the first task's branch while that is still open (with a note that this doesn't fix a conflict that comes from the base moving: land the first task first). Where Update would be refused (the workspace has a run in it, uncommitted work, is broken, or its folder was removed) the page gives that reason in place of the button. After Update the dry run runs again. For `builds on lr/task-<A>, which hasn't landed; land it first` there is no Update, only a note and a link to the first task's Land page. The SDLC flow's review compares a stacked task with the branch it builds on, not with `main`.

## F12

A project's `.lamproom.yaml` can have an `app:` key, `{ command, paths }`, and `app-check.ts` starts that command on a free port (`$PORT`), waits up to 120 seconds for it to answer, fetches each path (default `/`; up to 20, each starting with `/`), prints a table of path, status, time and page title with the app's last 80 lines of output, and stops the app. It fails when the app never answers or stops first, or a page answers 400 or more; a redirect to another site is reported and never followed. It stops the app before it prints, and a sixth redirect inside the app fails the check. The app never outlives the check: if the check is stopped or killed, the app's whole process group ends within about a second or two (not guaranteed on Windows for a killed check). Run it by hand from the project's folder with `node <Lamproom>/packages/cli/src/app-check.ts '{"command":"pnpm dev --port $PORT"}'`; a flow step for it comes later.

## F13

A flow step can be `app: true`: it runs the project's app check, so the flow starts the app from `.lamproom.yaml`'s `app:` and fetches its pages, and the step's output is the report. It takes the shell step's `timeout_minutes`, `gate`, `requires` and `produces` (one artifact), and no shell, manual or agent keys: combined with them the flow is refused, naming the step. In a box (the default, `runtime: docker`) it runs in the step's sandbox, with Lamproom's code mounted read-only; with no box (a Trusted project) it runs on this machine. It is refused under `runtime: opensandbox`. In a project with no `app:` the step prints `no app: in .lamproom.yaml; not run`, passes, and the flow check warns. The flow designer's **Runs** select gains **the project's app**. The SDLC flow uses it (see F14).

## F14

The SDLC flow now starts the project's app and fetches its pages between the check and the review (a new `run_app` step). The review reads the report: a failed page, a server error or an app that never started is a finding, and a project with no `app:` in `.lamproom.yaml` skips the step with no finding. A failed app check goes back to the implementer with the report, like a failed check, under the same limit of attempts, which the check, the app and the review share (3 by default: the first run and two reworks); the same app failure twice goes to you at once. Files the app writes that `.gitignore` doesn't list are committed onto the task's branch, so a project should ignore its build, log and data output. In a box the step is offline, and it installs nothing, so an app that needs the network or a service to start fails; the notes say so (SDLC Flow, Project Settings, Run Flow Reference). A flow's own `sandbox.image` needs Node 22.18 or later to run the check. The "SDLC flow, after your trial" item and the Deferred Work item about a read-only review are gone, since all four things on that list are built.

## Sweep S1

If your `PATH` holds a relative entry, such as `.` or `node_modules/.bin`, Lamproom no longer uses it for its own git calls (a step's commit, the snapshot, landing, registering a repo, adding a plugin to the skills library, and the clone `gh` makes for a new project) or for the programs git starts (a filter, a credential helper, ssh). They are found in the absolute entries only, so a `git` or a filter program that a sandboxed step planted in the folder, or that a plugin repo ships, doesn't run as you. An absolute entry inside the project folder still would: keep those out of your `PATH`. A Trusted run's agent CLI is found the same way, but what the CLI starts still uses your `PATH` as it is. Windows is unchanged.

A Docker run's model routes refuse a call whose body is sent compressed (`Content-Encoding` gzip, br or any other than `identity`) with 415, before it is counted or sent on; before, a gzip body was refused as not JSON and a plain one claiming gzip went on with a false header. A call still sending its body when the run's budget runs out is refused with 402 too, instead of going on to the model.

In a Docker run, a step's end line now shows the cost the run records: the higher of what the egress proxy priced and what the agent's CLI reported. Before, it showed the CLI's figure, which could be lower than the total the flow printed at the end. A proxy that is up but not answering no longer holds up a step's end or a stop: Lamproom waits 5 s at most for each answer, prints `-- sandbox: the egress proxy did not answer <op> in time; Lamproom stopped waiting for it`, and goes on. After a `flush`, the line adds `, so a step's cost may be short: egress.jsonl holds every call the proxy priced`, since a spend line that comes later is not counted. A forward Lamproom stopped waiting for is closed again, so no box can reach that port later.

Dismissing a paused run, and keeping a run's artifacts in its run folder, never write through a link an agent planted: a `dismissed` file or a kept artifact that is a link is replaced by a plain file, and a run folder whose `artifacts` is a link keeps nothing and says so in a warning. An artifact swapped for a link while the copy runs is skipped, not followed.

A run the project's monthly cap paused no longer ends with `$-Infinity` when the cap is taken off, or set to 0, before its end line: it says what was spent and that the project has no monthly cap now. A cap raised above the spend meanwhile is named as the cap now (`… was spent: $1.05; the project's monthly cap is $5.00 now`), not as spent.

## Sweep S2a

A task workspace started with **Builds on** (or `--from`) starts from the other task's branch even when a tag has the same name; before, the start failed with "ambiguous". Such a tag no longer makes the other task look landed or hides that the task builds on it, and Update replays the task onto the other task's branch, not onto the tag. A start that fails while git adds the workspace no longer leaves the new branch behind, so the next start cuts the branch again instead of picking it up as earlier work, and it never deletes a branch that another start made at the same moment. A `--from` that names no task branch is refused before Lamproom writes anything in the repo.

When Update can't tell a stacked task's own commits from its rewritten parent's, the command it prints to run by hand quotes a workspace path that holds a space, and once the parent has landed it ends with `git branch --unset-upstream`, without which Land keeps refusing. The fix commands on the Workspaces page and in `lr-workspace list` quote such paths too.

`lr-doctor` and the System status page warn when git is older than 2.38, which landing a workspace needs, and say to install 2.38 or later. `pnpm lr-doctor --help` prints its usage with `pnpm`, as the other commands do.

`lr-workspace land --dry-run` checks what the chosen strategy needs, as the land itself does: it refuses `ff` for a workspace whose folder is gone, an empty `--message`, and a squash whose changes cancel out, instead of saying the land would go through. `lr-workspace list` shows an unmerged workspace whose work is already in the base as `landed`, where a squash land used to leave it reading `unmerged`. A workspace whose folder is gone still reads `branch-only`; with `--json`, any such row, `branch-only` included, gets `landed: true`.

`lr-project forget <project> --all --yes` deletes the files a project's memory was kept in before the database even when no memory is left, as removing the project does.

An import that Lamproom marked failed while it ran (after a restart, or when its process looked gone) stays failed in the import history when that process finishes later, instead of turning to done.

`lr-settings set '{}'` says `nothing to set; give at least one key`. Updating a plugin with `lr-library add` names the commit installed now and its skills as `-- <commit> has: a, b`. The Jira settings page's preview refuses a saved address that isn't `https://<site>.atlassian.net` as a bad request, as the import does, rather than as a failure on Jira's side.

## Sweep S2b

On the Land page the commit message follows the branch until you edit it, so after an Update it lists only the task's own commits, not a parent's that already landed. A link to another task's Land page opens that task on Review, with none of the first task's choices. A pull request for a task that builds on another names both possible bases before you push (the parent's branch while its pull request is open, otherwise the base), and the success line says which one a new pull request went into. Pushing a second time no longer reports "the box is already ticked" as a skipped backlog box. The `.github/` refusal lists its files once. The review says "1 commit", not "1 commits".

Every path and file name in a command the Land and Workspaces pages show to run by hand is quoted as `pnpm lr-workspace` quotes it, so a file name an agent chose, such as `$(…)`, is one safe word when pasted. A diff the page says was cut at N lines uses the same number the server cuts at.

A task's card on the board shows a pull request line, with the pull request icon, once a pull request opened for it, and its sheet shows the address; both are links only for an `https://` address. Pressing Start run twice quickly, or pressing Enter twice, starts one run and no longer flashes "This card is starting already." An open gate or failure card in the inbox shows its summary once, not in its header and again in its body. The run page labels an app step's cell `app`, not `shell`.

In the New project wizard, with *analyse the repo after cloning* unticked, the done card says no analysis runs and points at the Analyse button, and the Analyse button no longer says it "starts on its own". On the done card Analyse waits until the clone has started the knowledge build, so a click does not race the automatic analysis. The clone log no longer doubles its dashes ("-- clone x: -- analysis"), and an analysis you unticked reads "analysis not started: unticked in the wizard". On the app-wide Sandbox settings page the warnings speak of "a project that inherits this", and the Windows line about new projects starting Trusted shows only on a project's own page. The flow designer's warning that a save recorded no version shows the error's first line, at most 200 characters.

The command that deletes a branch Clean up kept now names the repo (`git -C <repo> branch -D <branch>`) and quotes both, so it works from any folder. On Windows every path in these commands prints in single quotes, which cmd.exe does not read. On the wizard's done card, Analyse waits until the clone has said it started the knowledge build, and the page keeps reading the clone until then.

## Sweep S2c

When a parked run's resumed pick-up fails for a reason that is not its own (a rate limit, an overload, a network error), the automatic retry continues the agent's earlier session again, as the first pick-up did, instead of starting over from the task and notes; a Retry you press after a failed resume, or a restart, still starts over with the answers.

A run's kept artifacts now keep the time each file was last changed, so the Artifacts page sorts them as it did while the worktree lasted; a task whose worktree is cleaned up with its artifacts folder left empty still shows the kept copy; and a file the agent deleted is dropped from the kept copy the next time artifacts are kept.

A `.lamproom.yaml` with nothing in it (empty, or only comments, as removing its only key leaves it) counts as no project settings, the same as no file; before, it was refused with "(root): must be a mapping" and an app step in that project failed to load instead of saying "no app: in .lamproom.yaml; not run".

`pnpm lr-workspace clean` now prints the command that deletes a kept branch as the Workspaces and Land pages do: `git -C <repo> branch -D <branch>`, quoted, so it works from any folder.

## Sweep S2d

When the analysis or a knowledge build cannot start, the clone log and the scheduler's report now give the real reason (for example that `CLAUDE_CODE_OAUTH_TOKEN` is not set) instead of lr-run-flow's progress line `-- checking Docker`.

The project page's Analysis card no longer says "starts on its own" while a knowledge build runs; only the wizard's done card, which knows its box was ticked, says it. After an unticked clone, or a later Rebuild, nothing promises an analysis that does not come.

The wizard's done card shows the Analyse button (greyed until it can be used) as soon as the clone is done, so "Press Analyse below" never points at nothing.

The app-wide Sandbox settings page now says "How far you trust the projects that inherit this decides how their steps are boxed in." instead of talking about "this repo", where there is no repo; a project's own Sandbox page keeps its wording.
