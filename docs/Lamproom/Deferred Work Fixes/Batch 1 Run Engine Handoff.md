---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Batch 1 Run Engine Handoff

Branch `fix/deferred-b1-run-engine` (from `dev` at `100b616`, 2026-12-14) works through batch 1 of the 2026-12-14
deferred-work batches: 22 entries of [[Deferred Work]] about the run engine, `lr-run-flow`, its page channel and the
processes it starts. Each fixed entry is gone from [[Deferred Work]]; what is left of an entry is still there. The calls
to review and the checks no one has run are listed in [[Deferred Work#Batch 1 review]].

## What changed for you

### Execution

- A check's output shows in its run log as it arrives (an `output` line per chunk), not only once the check ends, up to 1,000,000 characters; then a line says the rest is left out.
- A check that leaves something running that ignores SIGTERM no longer outlives a host that exits at once: what it left gets SIGKILL when the host exits (on macOS and Linux).
- A retry no longer picks up a worktree git is still making: a task workspace whose git folder holds `locked` is refused, naming `git worktree unlock`.
- A Docker run whose runs folder is its `--folder`, or holds it, is refused at start: the box would have worked in an empty folder.
- When the run queue fails in the middle of a run, the run warns once and carries on, instead of failing.
- "waits its turn" is printed once per run that waits, and an automatic retry prints it only when no run of its attempt has; a run you start with Retry at a gate, or a parked run picked up with your answer, prints it again.
- A resume says so when a step could not start on its earlier session (`-- <step>: it could not start on its earlier session (<why>); it starts over with your answers`), instead of saying the session is gone.
- The docs now state that a resume restarts the retry count (no change in behaviour).

### Human In The Loop

- A question an agent asks once a Pause is under way parks at once, not after 20 minutes.
- An answer you give just as a run parks is no longer dropped: once the run has parked, it is picked up with your answer and the question isn't asked again. If a Stop or Ctrl+C parks the agent, that answer is left out and `--resume` asks again (left in Deferred Work). A question the run had already parked on, which the host shows again, keeps an answer that races a Stop, Ctrl+C or Pause, as does a gate: `--resume` doesn't ask it again.
- Stopping a manual step and pressing Pause in the same moment leaves it stopped by you, and a Not done answered as a Pause comes in stays a failure: `--resume` opens its gate instead of asking the step again.
- A Pause clicked the moment a resumed run shows up is no longer thrown away, and a `stop` file a crashed host left no longer stops the run that resumes.

### Monitor

- On the runs page, a run with no `state.json` and no live host reads as failed, as the board already reads it. A `state.json` that can't be read still reads paused.

### Flow Design

- A flow's versions are kept by the file's real path, so a recipe reached through a link, or a folder that is a link, keeps its version history.

### Projects

- An app's check `command` refuses every control character but a tab and a newline, in project settings and in the app check alike; the app check's raw-JSON argument may start with whitespace.
- A server that loses its terminal (SIGHUP) now ends the clones it started, as Ctrl+C and SIGTERM already did.

### Agent Providers

- Stopping an OpenCode step while its event stream connects is no longer lost.

### Behind the scenes

- A start Node can't spawn at all closes its log file.
- The start's refusal line reads `\r\n` output, skips empty lines, takes a `-- ` reason from the last line, and has a fallback for an empty error.
- The snapshot's git lookup drops an inherited `GIT_INDEX_FILE`.
- The internal analysis flow no longer prints the `defaults.model` noise warning.
- The stop and pause watch acts on a file only once it has taken it away, and a file call that fails waits for the next poll instead of crashing the host; a Stop or Pause that throws while it is carried out (`host.json` can't be written) prints a warning and the run carries on. The renames of `host.json`, the lock, `flow.json` and `state.json` are tried again for up to 0.8 s when Windows refuses them for a moment.
- `park`'s branch for no open batch is deleted, shown unreachable.

## Calls made without asking

1. **The runs-folder refusal is for Docker runs only.** A host run whose runs folder is the repo is a supported setup, and refusing every run would break it. If wrong: a host run in that layout keeps writing its run folder inside the repo.
2. **An app command keeps tab and newline; `\r` is refused.** A multi-line command is valid shell; a `\r` is the mark of a Windows paste that breaks the shell line. If wrong: a command with a `\r` that worked by luck is refused.
3. **`refusalLine` falls back to the last line when every line starts with `-- `.** An existing test's expectation changed with it. If wrong: a refusal that is all progress lines shows the last progress line.
4. **"waits its turn" is keyed per run, and an automatic retry by its step attempt.** A Retry at a gate and a pick-up after an answer reuse the attempt number, so keying by attempt hid their waits; they are runs you started, so they print. An automatic retry prints only when no run of its attempt printed. If wrong: after a gate Retry that ran at once, its automatic retry's wait goes unsaid, because the first run of that attempt said it.
5. **Versions are keyed by real path.** Rows an earlier build saved under a link path no longer match, so such a recipe's history starts again at v1 once. If wrong: nothing else.
6. **A `state.json` that can't be read still reads paused, not failed.** It may be a live write half done, or damage you can fix; failed would hide it. If wrong: such a run shows as paused.
7. **What a check left behind gets SIGKILL 5 s after the step's stop (`KILL_GRACE_MS`), or at once when the host exits**, instead of the old 2-second timer. If wrong: a check's leftovers live 3 s longer after a Stop.
8. **`output` lines log a chunk at a time, up to 1,000,000 characters a run (`OUTPUT_LOGGED`), then one line saying the rest is left out**; the app shows the first 400 characters of each. Every look at a run reads its whole log, so a check that prints hundreds of MB would make the page slow, and past 512 MB fail. Characters, not bytes: a run of multi-byte text logs up to about 4 MB. If wrong: a long check's middle is missing from the live log; its last 20,000 characters are still in the result.
9. **`guardQueue` warns once and lets claims through** after a mid-run queue failure, so the run may go above **Runs at once**. If wrong: a run goes uncapped after a queue error, as it already did when the queue could not open.
10. **SIGHUP's re-send on Windows is unchecked**: Node emits SIGHUP there when the console closes. On macOS (Node 24.11) a server started under `nohup … &` already dies on `kill -HUP`, hook or not: Node sets every signal back to its default at start, so nohup's ignore never reaches it (a `sleep` under the same nohup lives). The hook changes nothing there but to end the clones first. If wrong: nothing known.
11. **The replay line's wording** (`it could not start on its earlier session (<why>); it starts over with your answers`).
12. **`--resume` clears the stale `stop`, `pause` and `stops/` files, not `watchStop`.** Clearing them where the watch starts raced a Pause written once `host.json` appeared. If wrong: nothing known.
13. **A rename is retried on EPERM, EBUSY and EACCES only, five times, for up to 0.8 s in all, blocking.** A scan lets go within that; a longer wait blocks the host. If wrong: a slower scan still fails the write.
14. **A late answer is kept only when the batch it answers is all the run parked on.** With more queued behind it, the run asks all of them again together, so one answer is never split from the rest. If wrong: you re-answer one question in that case.
15. **A late answer to an agent's question that a Stop or Ctrl+C parks is not kept** (a `ponytail:` comment in `stopAll`): the flow ends at once there, and `--resume` asks again. If wrong: one question asked twice.
16. **An answer file that is whole when its question is taken down counts, for every page question.** So a gate answered as a Stop, Ctrl+C or Pause comes in is decided as the flow ends, and a question the run had parked on is kept. You gave the answer; dropping it made you give it twice. If wrong: a gate decided in that moment can't be taken back at `--resume`.
17. **A Stop or Pause that throws while the host carries it out is a warning, not the host's end.** The Pause writes `host.json` last, so a write that fails leaves the pause made. If wrong: `host.json` may not say `pausing` while the flow pauses.

## How it was checked

Tests written first, each failing before its fix and passing after:

- `flow-start.test.ts`: `refusalLine` with `\r\n`, a `-- ` reason, an empty error; *a spawn that throws closes the start's log*.
- `opencode-provider.test.ts`: *a stop while the event stream connects is not lost, though garbage is collected meanwhile* (hung over 120 s before).
- `flow-exec.test.ts`: *what a check left running that ignores SIGTERM ends with a host that exits at once*; *a check's output reaches its run log as it arrives*; *park() parks only while a batch is open* (passes before and after: it pins the trace that made the deleted branch unreachable).
- `log-lines.test.ts`: the `output` line.
- `engine.test.ts`: *a resume restarts the retry count* (documents behaviour; passes before and after).
- `worktree.test.ts` (locked worktree), `host-git.test.ts` (`GIT_INDEX_FILE`), `projects.test.ts` and `app-check.test.ts` (control characters).
- `flow-run.test.ts`: the Docker runs-folder refusal; the internal flow's model warning; a retry that waits for a slot again; the `unspawned` resume line; the stale `stop` file on resume; *a Stop of a manual step and a Pause in the same poll*; *a question an agent asks once a Pause is under way parks at once* (timed out before); *an answer the page wrote as the run parked is not dropped*.
- `run-queue.test.ts`: `guardQueue`. `flow-versions.test.ts`: a symlinked folder. `flow-logs.test.ts`: no state and no host reads failed.
- `terminate.test.ts`: SIGHUP. `page.test.ts`: a `pause` and `stops` the watch can't take; files written before the watch starts; `clearStops`; a late answer handed on, a half one not. `pin.test.ts`: `replaceFile`.

After the code review (2026-12-14), each written first and failing before its fix: *a check's logged output stops at OUTPUT_LOGGED characters* (`flow-exec.test.ts`), *a callback that throws is reported to warn, and the watch goes on* (`page.test.ts`), and *a Retry at a gate that waits for a slot says "waits its turn" again* (`flow-run.test.ts`). SIGHUP under `nohup` was tried by hand on macOS (call 10). An answer that races a Stop for a question the run had parked on, or for a gate, has no test of its own.

Full checks at the end, on macOS: `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` clean; `pnpm test:app` 204 pass; `pnpm test:packages` 1771 tests, 1763 pass, 0 fail, 8 skipped (after the review fixes); `pnpm build` clean. Windows was not run.

## Left for later

Entries of [[Deferred Work]] this branch rewrote:

- [[Deferred Work#Run engine gaps]]: item 12, *An answer that races a Stop or Ctrl+C parking its run is still dropped* (rewritten).
- [[Deferred Work#Run engine gaps]]: item 29, *fixed, not checked on Windows* (rewritten).
- [[Deferred Work#Projects and the wizard]]: *A clone outlives a server that is killed with SIGKILL* (rewritten; the SIGHUP half is fixed).
