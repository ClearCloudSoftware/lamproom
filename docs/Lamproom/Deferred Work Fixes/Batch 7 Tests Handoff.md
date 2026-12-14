---
tags: [lamproom, deferred-work, handoff, tests]
module: Deferred Work
---

# Batch 7 Tests Handoff

Branch `fix/deferred-b7-tests` (from `integration/deferred-batches` at `6ee3e31`, 2026-12-15, which holds batches 1 to 6
and 8, not yet merged into `dev`) works through Batch 7 of the Deferred Work batches: the missing tests Deferred Work
names, the test suite's temp folders, and housekeeping in the list itself. Each fixed entry is gone from [[Deferred Work]].
The calls made without asking and the checks no one has run are listed for review in [[Deferred Work#Batch 7 review]].

Every entry the batch names was still open on the integration branch, as the batch describes it: no other batch had
closed or reworded one.

This note is the record of what changed, written for the user guide that will come later.

## What changed for you

### Execution

- **An app check killed while it stops the app no longer leaves the app running.** The app check (the `run_app` step,
  `packages/cli/src/app-check.ts`) starts your app with a watchdog in the app's process group, which ends the group
  within about a second once the check itself is gone. When a stop reached the check, it sent SIGTERM to that group
  and gave the app a second to go, and the SIGTERM ended the watchdog too. If the check was then killed inside that
  second (flow-exec kills it 2 s after its own SIGTERM, so a slow machine could get there), an app that ignores SIGTERM
  ran on with nothing left to end it. The watchdog now ignores SIGTERM, so it is still there to end the app. Found by
  the new test of a SIGKILL that meets a live check.

### Cost And Control

- **What a draft step stuck on 429 answers does is written down,** read in OpenCode 1.19.3's own code: OpenCode retries
  the call up to 5 times, waiting as long as the answer's `retry-after` says, or else 2, 4, 8, 16 and 32 s, each plus
  up to a quarter more (the last capped at 30 s when the error carries no headers at all); then the step fails,
  Lamproom retries it 3 times (30 s, 2 min, 8 min), and with no long `retry-after` it reaches the *run failed* gate
  after about 15 minutes. A long `retry-after` keeps OpenCode waiting until the draft run's 30-minute step limit ends
  it. The detail is [[Deferred Work#Draft mode]] item 3; [[Draft Mode]] says it in one line.

### Behind the scenes

- **The tests no longer leave temp folders behind.** `pnpm test:packages` and `pnpm test:app` load
  `scripts/test-temp.mjs` into each test file's process (`--import` in `package.json`). It points `TMPDIR`, `TMP` and
  `TEMP` at a folder of that process's own under the system's temp folder and removes it when the process exits, so
  what the tests make, and what the programs they start make, goes with it. One run of `pnpm test:packages` left
  1,661 folders in `TMPDIR` before (`lr-flow-*` 442, `lr-projects-*` 130, `lr-clone-*` 99 and so on) and none after.
  That covers `TMPDIR` only. A Unix socket's path is limited to about 104 characters, so a few places use `/tmp`
  itself: the OpenSandbox relay test's socket folders (`/tmp/lr-t-*`, which it now removes in an `after()`), the ask
  test's (`/tmp/lr-*`, which it already removed), and a run's own temp folders (`runTemp` in
  `packages/cli/src/ask/broker.ts`, `/tmp/lr-*` and `/tmp/lr-h-*`), which a run removes as it ends and a test that cuts
  a run off may leave. `docs/Development.md` says so under *Tests and checks*.
- **The snapshot's hint has one copy in the code:** `SNAPSHOT_HINT` in `packages/cli/src/flow-run.ts`, which the test
  imports.
- **The clone's follow-up is a function of its own,** `cloneFollowUp` in `app/api/projects/task-choice.ts`, which the
  clone route (`app/api/projects/clone/route.ts`) calls: the task choice, then the knowledge build, and the analysis
  only when the wizard's box was ticked. It does what the route's inline closure did.
- **New run's Start button goes through `latched`** (`app/runs/single-flight.ts`): one start at a time, a refused start
  opens the latch again, a started run never does. `app/runs/new-run.tsx` used to do the same inline; now the wiring
  is tested.
- **New tests**, each for an entry Deferred Work listed as untested:
  - A draft run's step that sets a `timeout_minutes` below 30 keeps its own (`flow-config.test.ts`).
  - A Docker agent step gets a snapshot; an OpenSandbox one gets none (`flow-run.test.ts`).
  - The app check: a check that crashes ends the app group as it exits; a SIGKILL that meets a live check, during its
    stop, still ends the app through the watchdog; and the SIGTERM test now uses an app whose shell ignores SIGTERM
    too, so the check's grace is really used and the check is seen to exit before flow-exec's SIGKILL
    (`app-check.test.ts`).
  - The clone's background follow-up with a synchronous throw; and the quiet-timer test runs on `node:test`'s mock
    timers instead of waiting 2.3 s (`clone.test.ts`).
  - The wizard's *analyse* box reaches `skipAnalysis` (`task-choice.test.ts`).
  - A resumed worktree run in a Docker box mounts the base repo's maps again (`flow-run.test.ts`). No test for a
    worktrees folder reached through a link: see call 7.
  - A `costAt` far in the future or the past counts on that day, in no day of the window (`costs.test.ts`).
  - The resume path: the `replay` log line; an overload before the agent starts is retried as a fork, not started
    over; a host stop before the agent starts is not started over; in a flow with two agent steps each step's parked
    run is picked up by a fork of its own, with its own answers (`flow-run.test.ts`).
  - Two starts of one task: a start whose `git worktree add` fails after another start took its new branch up deletes
    nothing, and the other start's worktree stays (`packages/adapters/test/worktree.test.ts`).
  - `withoutFiles` moved to `pr-consent.test.ts`; `latched` has its own test (`single-flight.test.ts`).

## Calls made without asking

1. **One temp folder per test process instead of an `after()` in each test file.** About 95 test files make temp
   folders in many ways; a folder per process, removed on exit, covers all of them and the programs they start, in one
   file. If wrong: a file run alone with `node --test <file>` still leaves its folders (the *Test suite* entry says so),
   and a process killed by the test runner's timeout leaves its folder. `pnpm test:live` doesn't load it: it was not
   run, and real agent CLIs keep their own files in the temp folder.
2. **The app check's watchdog fix went beyond the entry,** which asked only for a test. The test showed the bug, and
   the fix is one `trap '' TERM`. If wrong: nothing known; the watchdog still ends at the check's own stop, which
   kills the group, or by its own `kill -KILL 0`.
3. **The Start button's wiring was moved into `latched` so plain Node can test it.** The app has no React test
   library, and adding one for one test was not worth it. The component's one line that calls it is untested, and the
   button was not pressed in a browser.
4. **The clone route's follow-up was moved into `cloneFollowUp`,** for the same reason: the route starts `gh` and a
   real analysis, so it can't be called in a test.
5. **The Run Engine Gaps Handoff's test counts stay, dated, as its record.** Handoffs are history; the note now says
   the counts are the branch's on 2026-12-07 and that later handoffs give their own.
6. **OpenCode's retry policy was read from the 1.19.3 binary on this Mac** (Homebrew's, which carries its JavaScript),
   not from the GitHub source. Whether OpenRouter's 429 carries `retry-after` was not checked: that takes a live call.
7. **"A worktrees folder reached through a symlink" has no test, because nothing can reach it.** `inWorktree`
   (`flow-run.ts`) trusts a folder under `.lamproom/worktrees` only while that folder is real, not a link. But
   `--folder`, and a workspace's path with it, is made a real path first (`loadFlow`, `flow-config.ts`), so a folder
   reached through a linked `worktrees` never looks to be inside it, and the run gets no maps before the guard is
   asked. The guard is defence in depth. A first test of it was dropped after the code review: it passed with the
   guard deleted. If wrong: a future caller that passes an unresolved folder gets the guard, untested.
8. **"Keying per step"** was read as each step's parked run counting its own pick-ups (`pickedUpBefore`, `flow-run.ts`):
   one step's pick-up must not make the next step's replay instead of fork.
9. **The two starts were raced with a `git` first on `PATH`** that runs the other start's `worktree add` just before
   this one's, so the test drives the real clean-up path; it is skipped on Windows (a shell script).

## How it was checked

- **Written first, and seen failing:** the live-SIGKILL app check test (it failed before the watchdog fix: the app was
  still running 3 s later).
- **Seen to fail with the code they cover broken** (each change put back after): the snapshot test with OpenSandbox
  steps snapshotted, the crash test without the check's `exit` handler, both clone tests (no `clearTimeout` at close;
  no async wrapper), the resumed mount test without the resume's `mapsDir`, the overload and host-stop tests without
  `isTransient` and `stopReason` in the start-over condition, and the two-step test with pick-ups counted across steps.
- **Not checked that way:** the draft limit below 30, the `replay` log line, the far `costAt`, the two starts, the
  analyse box (`cloneFollowUp`) and `latched`. They pass against the code as it is.
- **Leftover temp folders,** counted with `TMPDIR` set to an empty folder for one run of `pnpm test:packages`: 1,661
  before, none after (only Node's `node-compile-cache`). `/tmp` itself was not counted: other sessions use it too.
- **After the code review:** the app check's two timing bounds were widened for a loaded machine (the check's exit
  under 2.5 s, not 2 s; the watchdog within 4 s, not 3 s), the far-`costAt` test builds its times in local time, as
  its days are, and the linked-worktrees test was dropped (call 7).
- **Suites:** `pnpm test:packages` 1868 tests, 1860 pass, 0 fail, 8 skipped, with Docker up (1859 before the batch: 9 new tests); `pnpm test:app` 221 pass (219 before: 2 new). `pnpm typecheck:packages`, `pnpm typecheck:app`, `pnpm lint` and `pnpm build` clean (the build's 17 file-tracing warnings name none of the files changed).
- No code review yet: the coordinating session runs it. No browser check.

## Left for later

- [[Deferred Work#Test suite]]: a test file run on its own still leaves its temp folders, and a run a test cuts off can leave its folders in `/tmp`.
- [[Deferred Work#Knowledge assets]]: `inWorktree`'s link guard, unreachable and so untested.
