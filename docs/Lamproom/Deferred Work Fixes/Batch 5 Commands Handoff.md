---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Batch 5 Commands Handoff

Branch `fix/deferred-b5-commands` (from `dev` at `100b616`, 2026-12-14) works through batch 5 of the deferred work: the
terminal commands, the skills library and task branches. It fixes the minor findings of 2026-12-08 and of
`feature/deferred-answers` on the `lr-` commands, five open items of the skills library, how a task's branch is named
and compared, and two run engine gaps.

This note is the record of what changed, written for the user guide that will come later. Each fixed entry is gone
from [[Deferred Work]]; what is left of an entry is still there. The rulings made on Alex's behalf, the checks no one
has run and what is worth knowing are listed for review in [[Deferred Work#Batch 5 review]].

## What changed for you

### Projects

- `lr-project set` now changes a project's name (`--name`), its default flow (`--flow`) and its base branch (`--base-branch`), with the Settings page's checks. An empty `--flow` or `--base-branch` leaves the project with none.
- `lr-project add --check-command` prints the check command it saved, and says so when it wasn't saved because the repo's `.lamproom.yaml` doesn't pass.
- `lr-project add ~`, `add ~\code\app` and `add ~/code/app` all mean your home folder.
- `lr-project forget` takes a memory's whole id, in any case, even when it starts a longer id or is under 8 characters (an id from an older Lamproom).
- `--budget-alert-at` or `--budget-on-limit` for a project with no monthly cap now exits 1, not 2: it is a refusal that depends on the project.
- A limits or check command change in a repo git can't read says the file isn't committed, and why, on the page and in `lr-project`.

### Sandboxing

- The sandbox limits can't be set above this machine's memory or CPU count, in `lr-project set` and on the project's Settings page; a run would fail at Docker with them.

### Human In The Loop

- `lr-runs answer` prints `-- answered` as soon as the answer is written, before it waits on Slack, which can take 15 seconds.
- If the run's host stops while you answer, `lr-runs answer` prints the `--resume` line that continues the run, not advice to start it with `--page`.
- `lr-runs answer` asks the oldest question first, as the inbox orders them: one whose time can't be read comes last, not anywhere.

### Workspaces

- The list's counts, the diff, the land's dry run, the land itself and the pull request's `.github/` check name a task's branch and the base branch in full (`refs/heads/…`), so a tag of the same name can't stand in for either. Before, a step that made a tag named like its branch, at a commit with no `.github/` change, could get a branch that changes workflows pushed without the question.
- A task that builds on another task's branch is compared with that branch until it lands: the Land page's commit list and diff, `lr-workspace diff`, and the pull request's default title and description show only the task's own commits. The Land page says what it compares with.
- `lr-workspace clean` refuses while the checkout is on no branch, as the page does.
- A push that runs out of time stops everything it started, an ssh included, not git alone.

### Execution

- Every agent step is told the project's base branch, so the SDLC review compares with it instead of guessing `main`.
- The app and the commands now read the same runs folder, `runs/` in Lamproom's own folder, wherever the server was started. The start log's `LAMPROOM_RUNS_DIR` warning no longer fires for a link to that folder.

### Capability Library

- An update deletes the plugin's older commit folders that no unfinished run names.
- A URL with a trailing `/` updates the same plugin, not a second one that is refused.
- A preview confirmed after another tab or `lr-library` changed the plugin is refused (`409`), not installed over the newer commit. The checks and the write are one transaction, so two installs of one name can't both pass.
- The hooks mark also covers a skill's or agent's `hooks:` front matter and LSP servers (`.lsp.json`, `lspServers`); `lr-library add --yes` needs `--allow-hooks` for them too. The mark reads *Ships hooks or LSP servers*.
- An unexpected error after the clone answers `500`, not `400`.
- `lr-library add`: a fetched folder that can't be deleted after a no or a Ctrl+C prints a warning and keeps the exit code.

### Flow Design

- A recipe that uses a library skill still saves when the database can't open, with a warning that library skills weren't checked, as one without a library skill does.
- `lr-doctor` checks library skills as a run does: a flow whose step names a plugin the library lacks is listed as a flow that doesn't load.

### Settings And Plumbing

- In every `lr-` command, `--help` after a `--` is text, not a call for help, in `lr-doctor`, `lr-run-flow` and `lr-run-agent` too.

### Behind the scenes

- One list of the run statuses that count as live, in `flow-logs.ts`, which the projects list and the inbox import.
- `lr-inbox` parses its flags without a fake subcommand, and the shared `parse` takes the command's kit.
- New tests: `lr-settings` with a value of the wrong type and with a second argument; `lr-library add` refused after a yes and `--yes` at a terminal; `--name=--help`; `--` for `lr-runs` and `lr-inbox`; `list -- --help` printing nothing; the doctor's help case on its own; how `flow-start.ts` passes `LAMPROOM_RUNS_DIR`.
- Three `lr-workspace` tests whose expected commands hold POSIX paths skip on Windows.

## Calls made without asking

Each choice made on Alex's behalf: what was decided, why, and what it costs if it is wrong.

1. **An empty `--flow` or `--base-branch` removes the value** (item 1). It matches `--check-command`, and the Settings page can leave both empty. An empty `--name` is a bad argument (exit 2): a project needs a name. If wrong: `--flow ''` would need its own `none` word.
2. **The limits' upper bound is this machine's memory (`os.totalmem()`) and CPU count (`os.availableParallelism()`)** (item 3). It applies when a limit is written (`lr-project set`, the Settings page, a clone), never when a committed `.lamproom.yaml` is read, so a repo set on a bigger machine still runs here. If wrong: a repo shared across machines can't save a limit above the smaller machine's from it; and a committed limit above this machine's makes the next limits save refuse until it is lowered.
3. **A git that can't read the repo counts as not committed** (item 3). `commitProjectFile` runs `git status` first and, if it fails, says `git cannot read <repo>: <why>`, which the page and the CLI show as the not-committed warning. If wrong: a repo git reads but refuses `status` for another reason gets the same warning.
4. **`forget` with a short id looks the project up first** (item 3). An id under 8 characters is a bad argument only when it is no memory's whole id, which can't be known before the project is found, so `forget nope abc` now exits 1 (no such project), not 2.
5. **`lr-library add`'s clean-up warning goes to stderr** and reads "the fetched files stay until a fetch an hour from now clears them" (item 3). If wrong: only the line changes.
6. **The base branch reaches the agents as a preamble line, not an env variable** (item 8). An AI step has no general env field in `RunSpec`; the preamble already carries the code maps' line, and the prompt reads it there: `The project's base branch is <base>: a task's branch starts from it and lands in it.` A project with no base branch (older ones, or a repo cloned with a detached HEAD) gets no line, and the review falls back to the branch the task started from. Shell steps get nothing new. If wrong: a shell step that needs the base has to read `projects.json`; adding `LAMPROOM_BASE_BRANCH` to `execShell` is a few lines.
7. **The SDLC review prompt names the project's base branch instead of `main`** (item 8). Its line now reads: "Otherwise `<base>` is the project's base branch, which these instructions name. If they name none, use the branch this one started from."
8. **A stacked task's commit list and diff compare with its parent while the parent is open; the base commits, the overlap check and the `.github/` check stay against the base** (item 7). The base commits are what Update would replay onto, and the `.github/` check guards what a push sends, which includes the parent's files. If wrong: the overlap warning names files the parent changed, not only the task's own.
9. **An update deletes old commit folders only on install, and a failed delete is ignored** (item 9, a `ponytail:` comment in `pruneCommits`). A folder a run kept stays until the next update of that plugin; a run in a folder `LAMPROOM_RUNS_DIR` names doesn't keep one, as it doesn't block Remove. If wrong: a run in another runs folder that mounted an old commit loses its folder at the next update; and a folder Windows holds open stays until the next update.
10. **A stale preview is refused for any change to the plugin's row since the fetch**: another commit installed, the plugin removed, or installed where there was none (item 12). The preview records the commit it saw (`was`). If wrong: two tabs fetching the same commit can't both confirm; the second fetches again.
11. **The hooks mark covers LSP servers and front matter `hooks:`, and its wording changed** on the page and in `lr-library` (item 15): *Ships hooks or LSP servers*. A plugin with only an LSP server needs `--allow-hooks` with `--yes`. If wrong: one flag name now covers two things.
12. **A broken database during Save is a warning on the `skill` field, and Save goes on** (item 16): `skill: the skills library could not be read, so library skills were not checked: <why>`. A run still refuses such a step. If wrong: a recipe naming a plugin that isn't installed saves without an error while the database is broken.
13. **`lr-doctor` reads the library through the same `installedDir` a run uses, and a database that won't open is its data error** (item 13), as a broken `projects.json` is. If wrong: a broken database makes every flow with a library skill read as unloadable in the doctor.
14. **Three tests skip on Windows, not the two the finding counted** (item 3). Three expect a command that holds a POSIX path.
15. **The runs-folder warning compares the folder the variable names, resolved and with links followed, with Lamproom's own `runs/`** (item 4). If wrong: a Windows drive letter in another case still warns when the folder doesn't exist yet.

## How it was checked

- Each fixed item has a new or changed test; the help and `lr-settings` tests pin behaviour that already worked.
- Item 6: `host-git.test.ts` runs a git alias whose shell ignores SIGTERM and sleeps, and checks that the sleep is gone after the 1.5 s time limit.
- Item 7: `workspace-git.test.ts` builds a task on another task's branch and checks its commit list and diff against the parent, then against `main` once the parent lands; a second test adds a tag named like the branch and checks the counts, the diff, the dry run and the land still use the branch. A third (from the code review) tags `lr/task-t1` at the base's tip and `main` at the branch's tip, and checks Open PR still refuses the branch's `.github/` change and pushes nothing.
- Item 16: `flow-files.test.ts` saves a recipe with a library skill while `lamproom.db` is a folder: the file is written, the check warns, and the version record says it failed.
- Item 13: `doctor.test.ts` installs a plugin row and checks a flow naming it loads and one naming a missing plugin doesn't.
- At the finish: `pnpm test:packages` 1773 tests, 1765 pass, 0 fail, 8 skipped; `pnpm test:app` 205 pass, 0 fail; `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` clean; `pnpm build` passes. An earlier full run failed once, in `app-check.test.ts` (*an app that never answers…*), which this branch doesn't touch, while other suites ran on the machine; it passed 3 runs of 3 alone, and in the final full run.
- After the code review's fixes: `pnpm test:packages` 1774 tests, 1747 pass, 2 fail, 25 skipped, with Docker stopped on the machine (its socket gone): 17 more Docker tests skipped, and the 2 failures (*a docker flow with checks only opens no proxy*, *a run in the person's own folder commits nothing, in any tier*) fail the same way on the commit before the fixes, with `docker.sock` not found. `pnpm test:app` 205 pass; typecheck and lint clean.
- The built server resolves `packages/cli/src/app-settings.ts`'s `import.meta.url` to its source path (seen in `.next/server/chunks`), as `flow-start.ts` already relies on, so the app's runs folder is the repo root's `runs/`.
- No browser pass: the Land page's new labels and the Library page's hooks wording have not been seen in a browser.

## Left for later

Entries of [[Deferred Work]] this branch rewrote or added:

- [[Deferred Work#Command line]]: *A relative `LAMPROOM_RUNS_DIR` resolves from the server's folder in the app* (rewritten from *The app and the commands can disagree on the runs folder*).
- [[Deferred Work#Command line]]: decision 7 (rewritten: `set` covers the name, flow and base branch).
- [[Deferred Work#Projects and the wizard]]: *A committed limit above this machine's blocks the next limits save* and *The Settings page's limits fields don't know the machine's bound* (added).
- [[Deferred Work#Skills library]]: item 21, *Old commit folders go only at the next update* (added).
- [[Deferred Work#SDLC flow]]: *Shell steps aren't told the base branch* and *Clean says a stacked task's branch "is merged now"* (added).
- [[Deferred Work#Batch 5 review]]: the rulings and the checks no one has run (added).
- [[Deferred Work#Command line]]: *A tag named like the base branch makes two other checks read the branch as another* (added, from the code review).
- [[Deferred Work#Deferred answers review]]: ruling 73 removed, its follow-up (three flags) done.
