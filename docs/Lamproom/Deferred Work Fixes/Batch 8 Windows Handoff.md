---
tags: [lamproom, deferred-work, handoff, windows]
module: Deferred Work
---

# Batch 8 Windows Handoff

Branch `fix/deferred-b8-windows` (from `integration/deferred-batches` at `cd25666`, 2026-12-14, which holds batches 1 to 6
not yet merged into `dev`) works through Batch 8 of the Deferred Work batches: four Windows fixes made in code. Nothing
here has run on Windows. So, as the batch asks, no entry is removed from [[Deferred Work]]: each is marked *Fixed in
<commit>, unconfirmed on Windows*, with what to confirm there. The calls made without asking and the checks no one has
run are listed for review in [[Deferred Work#Batch 8 review]].

This note is the record of what changed, written for the user guide that will come later.

## What changed for you

### Settings And Plumbing

- **Lamproom starts `git` by its full path on every OS.** Each of its own git calls (`hostGit` and `hostGitAsync` in `packages/adapters/src/workspace/host-git.ts`, which the workspace, land, pull request, project and knowledge code all go through; the repo check when you add a project, `repoRoot` in `packages/cli/src/projects.ts`; and the skills library's clone, `packages/cli/src/library-git.ts`) looks `git` up in the absolute folders on `PATH`, the way agent CLIs already were (`hostCommand`, `packages/adapters/src/exec/host.ts`). On Windows a program started by a bare name is looked for in the folder it starts in first, and those folders are task worktrees, repos you added and fresh clones: a `git.exe` or `git.com` committed to one would have run in place of yours.
- **On Windows, a program Lamproom can't find on `PATH` is refused,** never started by its bare name: `git is not installed, or not on PATH: install it, then start Lamproom again`, and the same for `claude`, `opencode` and the rest. Where you meet it: a git call fails with that line (adding a project says it as its reason), an agent step fails at its start, and the doctor shows the program as not installed. Before, a missing `claude` let a `claude.exe` in the worktree run. On macOS and Linux nothing changes: a program found in no absolute folder still goes to Node, whose search uses only the absolute `PATH` folders Lamproom leaves it.

### Machine doctor

- **On Windows the doctor asks for no sandbox.** Every sandboxed run is refused there (sandboxes need Linux paths), so it no longer asks for Docker, the box image, gVisor, the Claude token for containers or OpenSandbox. The `docker` check reads `sandboxes aren't available on Windows`, and Docker isn't probed at all:
  - Skipped (`not needed: sandboxes aren't available on Windows`) when nothing needs a sandbox: every project Trusted, as new ones are on Windows, and no flow with `sandbox:`.
  - A `fail` when a Normal or Untrusted project, or a flow with `sandbox:` (Docker or OpenSandbox), needs one, since those runs are refused. The fix depends on the cause, as `isolationFor` refuses a flow's own `sandbox:` at any trust: *set the Normal and Untrusted projects to Trusted, or run Lamproom inside WSL2* when only projects need a box; *run Lamproom inside WSL2, or take sandbox: out of flow <names>* when a flow does, with *and set the Normal and Untrusted projects to Trusted* added when projects do too.
  - `docker.image`, `docker.gvisor`, `token.claude` and `opensandbox` are skipped with the same words.

  The doctor also works out a new project's trust for the OS it checks, not the one it runs on (`readSetup`'s platform), so a report for Windows counts new projects as Trusted. Code: `doctorNeeds` and `NO_SANDBOXES` in `packages/cli/src/doctor-needs.ts`, `dockerRun` in `packages/cli/src/doctor.ts`.

### Workspaces

- **A pull request's push keeps its ssh options with an ssh path that has spaces, quoted or escaped.** Lamproom adds `-o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15` to your own `GIT_SSH_COMMAND` or `core.sshCommand` when its program is OpenSSH's `ssh` or `ssh.exe`. It now reads that program as git's shell does, which Git for Windows uses too: quotes, and `\` as an escape outside single quotes. So `"C:\Program Files\Git\usr\bin\ssh.exe" -i key`, `'C:\Program Files\…\ssh.exe'` and `C:/Program\ Files/Git/usr/bin/ssh.exe` all count as ssh. Before, the escaped form read as `C:/Program\` and lost the options. An unquoted `C:\Program Files\…\ssh.exe` is still not ssh: git's shell reads it as `C:Program`, so git can't run that setting either, and the push fails with git's own reason. Code: `sshProgram` in `packages/cli/src/workspace-git.ts`.

### Execution

- **A start the runs page gives up on ends between its setup steps, never inside one.** The page gives a start 60 seconds with no new output from `lr-run-flow`. When it gives up, it makes the start's file, `<runs>/.started/<id>.log.start`, whose path `lr-run-flow` gets in `LAMPROOM_START_FILE`:
  - On Windows that file alone asks `lr-run-flow` to stop, and it isn't killed: there, what a process started ends with it, so a stop would cut the `git worktree add` it waits on off mid-checkout, and the next run of that task would pick the half-made worktree up. `lr-run-flow` looks for the file after the OpenRouter catalogue fetch, the first slow step, and ends with `the runs page gave up on this start; stopped before checking the project's isolation`. The page says `lr-run-flow named no run folder after 60 s with no new output, so it was asked to stop before its next setup step`.
  - On macOS and Linux `lr-run-flow` is stopped at once as before, alone, and what it waits on finishes.
  - Just before it names its run folder, `lr-run-flow` makes the same file itself. Whoever makes it first wins. When the page finds it already made, the start is past giving up: the page waits for the run folder's line (on every OS) and returns the run, instead of stopping a run that had just begun. When `lr-run-flow` finds the page's file there, it ends with `…stopped before making the run folder`, after a workspace it was making is whole, and lets the folder's lock go.

  - `lr-run-flow` takes `LAMPROOM_START_FILE` out of its environment as soon as it starts, so no step, and no `lr-run-flow` a step starts (a check that runs Lamproom's own tests, say), inherits it and reads the claim as the page giving up.
  - A retry of the same task while a given-up start's `git worktree add` is still checking out is refused: `<path> is locked: git may still be making it…` (Batch 1's `<gitdir>/locked` check), and a folder git hasn't finished setting up is refused as not a worktree. The given-up `lr-run-flow` itself has no time limit on Windows: it ends when that checkout does.

  Code: `launch` and `claimStart` in `packages/cli/src/flow-start.ts`; `givenUp` and the claim before the run folder in `runFlow`, `packages/cli/src/flow-run.ts`.

### Behind the scenes

- `hostCommand` has no path left where it returns a bare name on Windows; its docstring says every bare-name host spawn goes through it.

## Calls made without asking

1. **The refusal is an `ENOENT` error thrown by `hostCommand`, not a new return shape.** Its callers already read `ENOENT` as *not installed* (the doctor, `harnessStatus`), and the git callers turn it into the `error` of a git result, the shape a missing git had before. If wrong: `hostExecHost.spawn` now throws on Windows for a missing CLI instead of emitting an `error` event, as Node's own `spawn` already throws for some failures (`EINVAL`); an agent step's start then fails with the throw's message. That path has not been run.
2. **Only the spawns whose folder isn't Lamproom's own were changed.** `gh` (the clone, the GitHub pages, `gh pr create` in a temp folder), `docker`, `tar` (OpenSandbox), `powershell.exe` (`processStart`) and the desktop app's `node` and `taskkill` start in Lamproom's own folder or a temp folder, and Docker and OpenSandbox are refused on Windows anyway. If wrong: a planted program in Lamproom's own checkout would run, but then Lamproom's own code is already planted.
3. **The doctor's `docker` check fails on Windows when something needs a sandbox,** graded by the same need as before (Docker was a `fail` for a Normal project then too), and the four checks that hang off Docker are skipped. If wrong: a Windows machine with a Normal project reads as not ready, which it isn't, since that project's runs are refused.
4. **The ssh program is read as git's shell reads it, not as Windows splits a command line,** which is what the entry suggested. Git's docs say `GIT_SSH_COMMAND` (and `core.sshCommand`, in the same form) is interpreted by the shell, and Git for Windows runs it through its `sh` too, where `\` is an escape. So an unquoted `C:\Program Files\…\ssh.exe` can't run in git at all, and the real gap was an escaped space. If wrong: a setting git reads some other way on Windows keeps or loses the options by the shell's reading.
5. **The start's give-up works by a file both sides make with an exclusive create,** so the page and `lr-run-flow` can't both think the start is theirs. The page names it in an environment variable, since `--page` starts are the only ones that need it. A file that can't be made (an unwritable `.started`) falls back to stopping `lr-run-flow`, on Windows too.
6. **On macOS and Linux the page still stops `lr-run-flow` at once** after making the file, as before: the file only spares a run that had just claimed its start. A start that names its run folder after the page made the file can't happen now; before, such a run was stopped and returned as a stopped run.
7. **`lr-run-flow` checks the file twice:** after the catalogue fetch, and at its claim just before the run folder. On Windows nothing slow lies between the first check and making the workspace (sandboxes, with their Docker checks, are refused there), and the claim comes after the workspace is whole. If wrong: on macOS and Linux the Docker checks of a start the page gave up on still run, but `lr-run-flow` is stopped there anyway.
8. **The page waits up to 10 more seconds of quiet for the run folder** when `lr-run-flow` claimed its start first. Nothing between the claim and the folder's line waits on anything, so this is only for a slow machine.
9. **A given-up start on Windows has no time limit.** It ends once its current setup step does; a `git worktree add` that hangs (a filter waiting on the network, say) keeps it running, as a start not given up on would. A retry meanwhile is refused while git holds the worktree's `locked` file, so it can't pick a half-made worktree up. Found by the code review; not changed, since a bound would need a kill, which is what cuts the checkout off. If wrong: a stuck `lr-run-flow` stays until someone ends it in Task Manager.
10. **The Windows doctor counts a flow with an OpenSandbox `sandbox:` in Docker's row** (found by the code review): it is refused there too, though it never needed Docker elsewhere.

## How it was checked

- **A `'win32'` test for every fix**, as *How to check a Windows fix* asks:
  - `hostCommand` refuses a bare name not on `PATH`, as `ENOENT` with its name, and finds `git.exe` in an absolute `PATH` folder, never one planted in the cwd (`packages/adapters/test/host.test.ts`).
  - `doctorNeeds` and `runDoctor` with `'win32'`: no token, gVisor, image or OpenSandbox; Docker's row; no Docker probe; a Trusted-only machine is ready (`packages/cli/test/doctor.test.ts`).
  - `launch` with `'win32'`: a quiet start is asked to stop, ends itself and is never killed; a start that claimed its file first is waited for, on `'win32'` and `'darwin'` (`packages/cli/test/flow-start.test.ts`).
  - `sshProgram` takes no platform, as git reads the setting the same everywhere; its test uses Windows paths (`packages/cli/test/workspace-git.test.ts`).
- **Seen failing before the change:** the `hostCommand` refusal (the old code returned the bare name), both doctor tests, and the `lr-run-flow` give-up test (`packages/cli/test/flow-run.test.ts`).
- **From the code review, seen failing first:** a page-started run's step saw `LAMPROOM_START_FILE` (`a page-started run's start file never reaches its steps…`, `flow-run.test.ts`); the Windows doctor offered Trusted for a flow's own `sandbox:` and left an OpenSandbox flow out of Docker's row (`doctor.test.ts`).
- **Run for real on macOS:** a push through a `GIT_SSH_COMMAND` whose ssh sits in a folder with a space, escaped with `\` and in single quotes, gets the options, through real git (`open PR keeps its ssh…`); `lr-run-flow` with the file there before it starts, made as its workspace is announced, and absent (it then makes the file itself and the run passes).
- **Suites:** `pnpm test:packages` 1859 tests, 1851 pass, 0 fail, 8 skipped (Docker up, so the Docker-gated tests ran); `pnpm test:app` 219 pass; `pnpm typecheck:packages` and `pnpm lint` clean. No `app/` change, so no `typecheck:app` or build.
- **No code review yet:** the coordinating session runs it.
- No browser check: no page changed. The runs page's give-up message changed on Windows only.

## Left for later

- [[Deferred Work#Smaller Windows gaps]]: the two rows marked *Fixed in …, unconfirmed on Windows*.
- [[Deferred Work#Sandboxes on Windows]]: the doctor bullet, marked the same way.
- [[Deferred Work#Run flow safety and leftovers]]: the half-made worktree row, marked the same way.
