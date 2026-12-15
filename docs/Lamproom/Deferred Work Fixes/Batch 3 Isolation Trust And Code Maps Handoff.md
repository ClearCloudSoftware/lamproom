---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Batch 3: Isolation, Trust And Code Maps Handoff

Branch `fix/deferred-b3-isolation` (from `dev` at `100b616`, 2026-12-14) works through Batch 3 of the Deferred Work
batches (a local plan that split [[Deferred Work]] into sessions): what a run is allowed to see and change, how far
Lamproom trusts the files a run leaves, and the knowledge maps.

This note is the record of what changed, written for the user guide that will come later: each fix as a person using
Lamproom meets it, the calls made without asking, and how each was checked. Each fixed entry is gone from
[[Deferred Work]]; what is left of an entry is still there. The calls Alex should review and the checks no one has run
are listed in [[Deferred Work#Batch 3 review]].

## What changed for you

### Execution

- **A task's agents can't change the check that judges the task's next run.** A run in a task workspace (`--workspace`, or a task started from the board) reads `.lamproom.yaml` as the project's base branch has it at its last commit, not the copy in the task's worktree. The check command, the app check and the sandbox limits all come from there, so an agent that edits that file and commits it on the task's branch changes nothing for the task's later runs; the edit still shows in the task's diff when you land it. The base branch is the project's own, or the branch the repo has checked out when the project names none. If that branch isn't a commit, the run is refused: `<flow.yaml>: --workspace: .lamproom.yaml is read from the base branch <branch>, which is not a commit in <repo>`. A run in the repo's own folder reads the file in that folder, as before. Code: `baseProjectFile` in `packages/cli/src/project.ts`, called from `runFlow` in `packages/cli/src/flow-run.ts`; `loadFlow` takes the text as `projectFile`.
- **A manual step's note question says when the note is remembered.** While the project's memory is on, the note question ends with *; once the run is done, the project's memory keeps it for later runs*. With memory off it reads as before. Code: `execManual` in `packages/cli/src/flow-exec.ts`, through the new `remembers` hook that `drive` sets.

### Sandboxing

- **A `.git` that a box leaves behind is reported.** After a run with Docker boxes ends (done, failed, paused or stopped), Lamproom looks through the run's folder for every `.git` and checks each the way it checks the folder before a run. Each one Lamproom would refuse, such as a `.git` file a box planted in a subfolder, is printed before the run's last line as `-- warning: <path>/.git was not made by git for <repo>: a sandboxed step may have written it, or it is a repo of its own; check it before you trust the repo, as git run there uses its config`. A submodule's `.git` (a file naming a folder in `<repo>/.git/modules/`, which a box can't write) is git's own and isn't named; a nested clone is, as Lamproom can't tell it from a planted one, so the warning doesn't tell you to remove it. Your own git, a shell prompt or an IDE run in that folder would use such a `.git` and its config. Lamproom doesn't remove it and the run's result doesn't change. `node_modules` isn't searched, and links to folders aren't followed. Code: `plantedGits` in `packages/adapters/src/workspace/host-git.ts`, called at the end of `drive` in `flow-run.ts`.
- **Lamproom's own git calls no longer find programs inside the repo through an absolute `PATH` entry.** Before, only relative entries (`.`, `node_modules/.bin`) were dropped from the `PATH` git gets; an absolute entry inside the repo, such as the one direnv's `PATH_add node_modules/.bin` adds, still found a `git` or a filter program planted there. Now entries under the repo, its task worktree, a fresh clone (the wizard's and the skills library's) or the folder being registered are dropped too, by their path or their real path. Windows is unchanged. Code: `absolutePath` in `packages/adapters/src/exec/host.ts`, and its callers in `host-git.ts`, `clone.ts`, `projects.ts` and `library-git.ts`.
- **A Windows write to `~\x` counts as a write under your home folder.** The guard on agents' file edits read `~\x` as a file named `~\x` inside the worktree; now `~`, `~/` and `~\` all mean the home folder, as they do for Lamproom's own paths. Not yet confirmed on Windows. Code: `expandHome` in `packages/core/src/guard.ts`.

### Workspaces

- **A run's `flow.json` belongs to its run.** Its signature now covers the run folder's name as well as the text, so a signed `flow.json` and its `.sig` copied into another run's folder no longer let `--resume` carry on there; it refuses with `flow.json is not the one this run wrote`. A run paused before this change still resumes: a signature of the text alone is still accepted from a run whose folder name says it started before 2026-12-14, and the resume signs the pin again with its name. A run started since (or a folder whose name is no run's) never gets the old form. Code: `writePin` and `pinIntact` in `packages/cli/src/pin.ts`; `resume` in `flow-run.ts` now writes the pin every time.

### Projects

- **Knowledge maps:**
  - A build is refused while git tracks anything under `.lamproom/` in the repo, with *git tracks files under .lamproom/ in <repo>; Lamproom builds its maps there only in a folder of its own: untrack them (git rm -r --cached .lamproom), then build again*. Runs already got no maps in that case. The refusal shows where any refused build does: the project page's **Build**, the clone's log, or the server's log for a scheduled build. Code: `lamproomTracked` and `startKnowledgeBuild` in `packages/cli/src/knowledge-run.ts`; `knowledgeFor` in `flow-run.ts` uses the same check.
  - A run in the repo's own folder gets no maps when `.lamproom/knowledge` is a link, as a task worktree's run already didn't. Code: `knowledgeFor`.
  - A task worktree's Docker run mounts the maps into its agents' boxes only, not into the offline boxes of its checks. Code: `sandboxFor` in `flow-run.ts`.
  - With both Serena and graphify off, the scheduler removes `.lamproom/knowledge/` on its next pass (every 10 minutes), so a Serena index doesn't outlive the maps. It waits while a run holds the repo's folder or any task worktree's (a `--workspace` run reads the repo's maps), and while `settings.json` doesn't parse or its `knowledge` breaks its rule (the maps then read as off only because the defaults stand in); it leaves the folder alone when git tracks anything under `.lamproom/` or when it is a link. Code: `dropMaps` in `knowledge-run.ts`, called from `knowledgeTick`.
  - After a clone, the 25 minutes Lamproom waits for the first build count from when the build leaves the machine's queue (**Runs at once**). Before, a busy machine could time the build out before it started. Code: `buildThenAnalyse` in `knowledge-run.ts`.

### Memory

- **Forgetting one note forgets it everywhere.** A project whose memory was kept in a JSON file before SQLite still has that file, renamed `.imported`. Forgetting one note on the Memory card or with `lr-project forget` now also takes it out of that file, along with any note forgotten, replaced or dropped earlier; once nothing is left in the file, it is deleted. If the file can't be written, the note stays and the forget fails. Code: `forgetMemory` in `packages/cli/src/memory.ts`.

### Settings And Plumbing

- **A settings value of the wrong shape is named.** An `agents` or `internal` in `settings.json` that isn't an object, or an entry in them that isn't one, used to fall back to the defaults without a word. Now it is named, as any other key that falls back is: `agents: must be an object; … Lamproom uses the default for each`. It shows on the settings pages and in a run's start lines. A file from before model classes still upgrades without a warning. Code: `upgradeOld` and `load` in `packages/cli/src/app-settings.ts`.
- **A settings key that falls back no longer freezes the readers that don't use it.** While a run goes, the project's monthly cap keeps its last good value only when the `budget` key falls back. At app start, the agent CLIs' model lists stop only when `agents` or `opencodeModels` falls back. Before, any key falling back froze both. Code: `appSettingsFallback` in `app-settings.ts` now takes the keys a reader uses; `budget()` in `flow-run.ts` and `listAllAgentModels` in `packages/cli/src/agent-models.ts` pass theirs.

### Behind the scenes

- `printable` and `printableLine`, which every `lr-` command and the run logs use for text from agents and runs, now also drop Unicode's bidi controls (the marks U+200E, U+200F and U+061C, U+202A to U+202E, U+2066 to U+2069), which can make a line read in another order. `printableLine` also turns Unicode's line and paragraph separators (U+2028, U+2029) into spaces, as it does a newline. Code: `packages/cli/src/ask/terminal.ts`.
- The knowledge scheduler's lines in the server's log go through `printableLine`, so a project's name or an error can't put control characters in the log. Code: `startScheduler` in `knowledge-run.ts`.
- The guard looks up a tool's name with `Object.hasOwn`, so a model-chosen name such as `constructor` or `__proto__` is no write tool. Code: `checkToolCall` in `packages/core/src/guard.ts`.
- A test now pins the 50-choice cap of a run (`RUN_MAX`) both as a resumed run reads its choices back and as it adds one.
- [[Project Memory Handoff]]'s ruling 5 now says that the question and its option labels are the agent's words; only the pick is a person's.

## Calls made without asking

Each choice made on Alex's behalf: what was decided, why, and what it costs if it is wrong.

1. **A workspace run reads the whole `.lamproom.yaml` from the base branch, `app:` included** (item 1). The entry named the check command and the limits; the app check is the same kind of command, from the same file. If wrong: an `app:` change committed on a task's branch doesn't apply to that task's runs until it lands.
2. **The base branch is the project's `baseBranch`, else the checked-out `HEAD`; one that isn't a commit refuses the run** (item 1). The worktree is cut from `HEAD`, and a silent fallback to the worktree's copy would reopen the hole. If wrong: a project whose base branch was deleted can't run task workspaces until its base branch is set again; the project page already flags that.
3. **`absolutePath` takes the roots to keep off `PATH` from its callers: the repo and the worktree for `hostGit`, the target folder for the wizard's clone, the clone folder for a plugin, the typed folder when registering** (item 2). `hostCommand`, which finds an agent CLI, wasn't changed: the entry's fix named `absolutePath`, and what is left stays in the entry. If wrong: an agent CLI in an absolute `PATH` entry under the repo still runs; registering a subfolder of a repo keeps entries under the repo's top.
4. **The `.git` scan runs only after runs with Docker boxes, warns without removing, skips `node_modules` and submodules' gitfiles, and doesn't follow links** (item 3). OpenSandbox brings changes back as a patch and Trusted runs have no box; removing a `.git` could lose a real nested repo. If wrong: a `.git` planted under `node_modules` goes unreported (an IDE skips that folder too).
5. **Runs pinned before the change still resume, by the old signature, and are signed again with their name when they resume** (item 4). Refusing them would strand paused runs for no gain today. If wrong: an old pair copied into another run folder still passes, until no run from before 2026-12-14 is left. *Amended after the review:* the old form is accepted only for a run whose folder name says it started before 2026-12-14 (`startOf` of the name, local time), so a run started since never accepts it, and a folder name that isn't a run's never does.
6. **Bidi controls are removed, not turned into `?`** (item 8). The batch said strip; they are invisible, so a `?` would add noise where nothing showed. If wrong: one character class in a regex.
7. **Core's `expandHome` reads `~\` on every platform, as cli's does** (item 7). One rule everywhere. If wrong: on macOS or Linux, an agent's write to a file literally named `~\x` is refused as outside the worktree; nothing writes there.
8. **A knowledge build checks for tracked files under `.lamproom/` as it starts, and a git that fails or refuses refuses the build too** (item 9), as runs already treat it. If wrong: a repo git can't read gets no build, as it already got no maps.
9. **"Agent steps' boxes" are the online ones** (item 11). Only agents' boxes go online; checks and the app check stay offline. If wrong: an offline agent box, which doesn't exist today, would miss the maps.
10. **The maps folder is removed by the scheduler's pass, not when the setting is saved** (item 12). Settings change in several places (project page, app settings, `lr-project`, `lr-settings`), and the scheduler sees them all. If wrong: the folder outlives the setting by up to 10 minutes, or for as long as a run holds the repo's folder or a task worktree's, or `settings.json` falls back. Any lock file counts, a stale one too.
11. **A clone's build deadline restarts each time the build is queued; setup counts** (item 14). The queue is the machine's wait, not the build's. If wrong: a build that keeps being queued could hold a clone's analyst back with no bound.
12. **Forgetting one note rewrites the `.imported` file to the notes still kept** (item 15), not only without the one forgotten. A note forgotten before this change is then gone from the file too. A file that no longer parses is left as it is. If wrong: notes replaced or dropped past 500 are gone from the old file as well; they were already gone from Lamproom.
13. **The manual step's note question mentions memory only while memory is on, read as the question is asked** (item 16), through a new `remembers` hook on the step's context. If wrong: a setting changed while the question is open shows the old wording.
14. **`upgradeOld` no longer turns a value that isn't an object into the defaults, so the "must be an object" branch is live, not deleted** (item 17). That branch is the warning the entry asked for. If wrong: none; an old file's object entries still upgrade unsaid.
15. **Item 5 (two readers trust an unsigned `flow.json`) was left open as question 26**: it reaches about 60 callers and the `workspace-git.ts` functions Batch 5 is editing.
16. **Question 26's number was taken while other batches ran at once**; another batch may have added a question 26 too. Renumber at merge.

## Fixed after the review

The code review of this branch found five problems, fixed on it:
- **A `settings.json` that briefly breaks no longer deletes every project's maps.** The maps read as off when the file doesn't parse or its `knowledge` breaks its rule, as the defaults stand in; the scheduler now removes nothing then. Code: `knowledgeTick` asks `appSettingsFallback(dataDir, 'knowledge')`.
- **A `--workspace` run's maps are not removed under it.** Such a run locks its worktree's folder, not the repo's, while it reads the repo's maps. `dropMaps` now also waits for a lock in any `<repo>/.lamproom/worktrees/*/.lamproom/`. Code: `runHere` in `knowledge-run.ts`.
- **The old pin signature expires:** see call 5's amendment. Code: `pinIntact` in `pin.ts`.
- **A submodule's `.git` is no longer reported**, and the warning no longer says to remove what it names (call 4). Code: `plantedGits` and `submodule` in `host-git.ts`; `repoGitDirs` and `plantedGits` share that error's text (`plantedError`).
- **`printable` drops the rest of the bidi controls**, and `printableLine` breaks no line on U+2028 or U+2029.

Each fix's test was seen failing first: `maps read as off only because settings.json fell back are kept…` (`knowledge.test.ts`), the old-signature test in `pin.test.ts` (now with run names before and after the day), the planted-`.git` test in `flow-run.test.ts` (now with a submodule), and the `printable` test in `terminal.test.ts`.

## How it was checked

- Tests written first, each run and seen failing before the fix: `a --workspace run takes .lamproom.yaml's check and limits from the base branch…`, `after a run with Docker boxes, a .git a box planted in the folder is warned about…` and `another settings key that falls back leaves a cap edited mid-run in force` (`packages/cli/test/flow-run.test.ts`); `a pin is signed with its run's name…` (`pin.test.ts`); `printable … drops Unicode's bidi controls…` (`terminal.test.ts`); `a write to ~ is a write to the home folder, with either slash after it` and `a tool named like an object's own key…` (`packages/core/test/guard.test.ts`); `a build is refused while git tracks anything under .lamproom/…`, `the scheduler prints a build's refusal… without the control characters`, `a clone's build waiting its turn in the machine's queue is not timed out…` and `with both maps off a tick removes the maps folder…` (`knowledge.test.ts`); `forgetting one note also takes it out of the file it was imported from…` (`memory.test.ts`); `agents or internal that is no object… falls back to the defaults and is named` (`settings.test.ts`); `app start: a settings key that falls back stops the listing only when it is agents or opencodeModels` (`agent-models.test.ts`).
- Written with the fix, not seen failing first: `a run in the repo's own folder gets no maps through a link…`, `a worktree run in a Normal project's box mounts the base repo's maps read-only into its agents' boxes only…` (rewritten), `a docker box mounts the maps it is given read-only…` (extended) and `memory: a done run with a manual step saves the person's note, which its question says…` (extended), all in `flow-run.test.ts`; `absolutePath also drops the absolute entries under a root it is given…` (`packages/adapters/test/host.test.ts`; the signature changed with it) and `a pin signed before the name was… is still intact`.
- `memory: a run keeps at most RUN_MAX choices…` (`flow-run.test.ts`) passed on its first run, since it pins existing behaviour; it was run against two broken copies (no cap on read, no cap on add) and failed against each.
- Checks: see [[Deferred Work#Batch 3 review]] for the counts of the last run. The code review was not run on this branch yet; the coordinating session runs it.
- No browser check: nothing on the pages changed but text that comes from the server.

## Left for later

Entries of [[Deferred Work]] this branch rewrote or added:
- [[Deferred Work#Isolation enforcement]]: *A relative entry in `PATH` still reaches a few programs* (rewritten: what is left after item 2).
- [[Deferred Work#Isolation enforcement]]: *A Trusted run's agent can answer for you* (its pointer to the planted-`.git` gap rewritten).
- [[Deferred Work#Run folder trust]]: *Two readers trust an unsigned `flow.json`* (points to question 26).
- [[Deferred Work#Questions for Alex]]: question 26 (added).
- [[Deferred Work#Smaller Windows gaps]]: *The guard expands `~/` but not `~\`* (marked fixed, unconfirmed on Windows).
