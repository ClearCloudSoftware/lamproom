# Deferred Work Batches 1–3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the first three batches of `docs/Lamproom/Deferred Work Triage.md`: a test suite and lint that tell the truth (batch 1), the quick fixes (batch 2), and no Lamproom process left running without you knowing (batch 3).

**Architecture:** Each task fixes one Deferred Work entry, or a few in the same code, at the one place every caller goes through, with a test that fails before the fix. Nothing new is stored, and no new dependency is added. Each task deletes the entries it fixes from `docs/Lamproom/Deferred Work.md` and writes what changed, in a user's words, into `docs/Lamproom/Deferred Fixes Handoff.md`, so a later user guide can be written from it.

**Tech Stack:** Node 24 running `.ts`, `node:test`, Next.js 16 app with shadcn/ui, SQLite through Drizzle.

**Spec:** no separate spec. The binding text is each task's Deferred Work entry, quoted in the task, and the triage note `docs/Lamproom/Deferred Work Triage.md` (Part 1, batches 1 to 3; it lives in the main checkout, untracked). Rulings made without a spec are provisional and listed in the handoff note for Alex's review.

## Where to work

Branch `fix/deferred-batches-1-3`, cut from `dev` at `f104059`, in the worktree `.claude/worktrees/deferred-batches-1-3`, where `pnpm install` has run. Commit after each task. Don't push or merge into `dev`: Alex decides.

Baseline, 2026-12-08, in this worktree: `pnpm typecheck:packages` passes; `pnpm test:packages` 1274 tests, 1266 pass, 0 fail, 8 skipped; `pnpm test:app` 89 pass; `pnpm lint` fails with 77 problems (58 errors, 19 warnings), which Tasks 4 and 5 fix.

Out of scope: the SDLC flow's base branch (triage batch 2's last line) waits for Alex's trial of `flows/sdlc.yaml`; leave that flow alone.

## Global Constraints

- Call the product Lamproom in code, docs and UI text, never FlowBoard.
- Project data lives in SQLite through Drizzle (`packages/cli/src/schema.ts`); add no JSON file for project data. A schema change needs `pnpm db:generate --name <what>`.
- Keep Windows working: every `process.platform === 'win32'` branch keeps its behaviour, process trees on Windows stop through `killTree` (`packages/adapters/src/exec/terminate.ts`, `taskkill /T`), nothing is spawned `detached` on Windows except `lr-run-flow` from the server, and a unit test passes `'win32'` for any code that builds a command line or a path. Never use the macOS Keychain.
- UI comes from shadcn/ui components in `components/ui/` (add a missing one with `pnpm dlx shadcn@latest add <name>`); icons from `lucide-react` only; TanStack Query, Form, Store and Pacer for state; zero border radius, light theme only.
- This is Next.js 16: before writing Next-specific code, read the matching guide in `node_modules/next/dist/docs/`.
- App code imports package code by relative path to the file (`../../packages/core/src/hitl/question.ts`), never through `@lamproom/*`, so no Node-only module reaches the browser.
- Never run `pnpm test:live`: it spends money and Alex's Claude subscription. No step may start a real agent.
- Each task's commit deletes the Deferred Work entries it fixes, in the same commit, and says so in the message. An entry fixed only in part is rewritten to say what is left. A new leftover goes into Deferred Work under its area, never into the handoff note.
- Each task appends its lines to `docs/Lamproom/Deferred Fixes Handoff.md` (created before Task 1): under **What changed for you**, the change as a person using Lamproom meets it, in plain words, one bullet per fix under the area's heading, with no code names unless a person types them; under **Calls made without asking**, any choice the task made that the plan marks *(call)* or that the implementer had to make, with why and what it costs if wrong; under **How it was checked**, the test names and commands. If a change makes `docs/Lamproom/Running Agent Work.md` wrong, fix that text in the same commit.
- Commit messages: `fix(<area>): <what>`, `test(<area>): <what>` or `chore(<area>): <what>`, ending with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Before each commit: the task's focused tests pass, `pnpm typecheck:packages` passes (and `pnpm typecheck:app` when `app/` or `components/` changed), and `pnpm exec eslint <files the task touched>` is clean. Run `pnpm test:packages` once before the commit when the task touches `packages/`, and `pnpm test:app` when it touches `app/`.

## Review Focus

- **Ctrl+C in a terminal:** once an agent CLI runs in a process group of its own (Task 22), the terminal's Ctrl+C no longer reaches it directly. `lr-run-flow` must still stop every agent it started on Ctrl+C, on a Stop from the page, and when the app quits (`LAMPROOM_APP_PID`), all of which go through the provider's `stop()`, and leave nothing in `ps`. Task 22's provider tests pin this.
- **A slow but healthy start:** the start watchdog (Task 23) must never stop an `lr-run-flow` that is still printing setup progress, and must still stop one that has gone silent. Task 23's tests pin both.
- **Inbox answers that are valid:** stricter checks (Task 11) must still accept `0` and `2.5` as numbers, an empty answer to an optional question, and an empty pick-many that isn't required. Task 11's tests pin these.
- **A start that dies early:** writing `host.json` at once (Task 9) must not make a run whose process died before setup look *starting* forever: a dead pid still reads as paused. Task 9's tests pin this.
- **Windows:** no task turns a `win32` branch into a POSIX-only path. Tasks 21 and 22 keep `taskkill /T` on Windows, and Task 22 keeps its `'win32'` test; Task 23 stops only `lr-run-flow`'s own process, with one call that works the same on every platform.

## Documentation

`docs/Lamproom/Deferred Fixes Handoff.md` is the record of this branch for Alex and for the user guide that will be written later. It is created with the plan, before Task 1, with these sections:

1. **What changed for you**: one bullet per fix, in a user's words, under the area where it shows (Runs, Inbox, Projects, Imports, Flows, Costs, Artifacts, Settings, Terminal, Behind the scenes).
2. **Calls made without asking**: each choice made on Alex's behalf, with why and what it costs if wrong.
3. **How it was checked**: tests added, and the commands that passed.
4. **Left for later**: a pointer to the Deferred Work entries that this branch rewrote or added, never the entries themselves.

---

## Batch 1: tests and lint

### Task 1: The egress proxy test passes every run

Deferred Work → *Docker egress proxy leftovers*: "**`egress-proxy.test.ts` fails about half its runs.**"

**Files:**
- Modify: `packages/adapters/test/egress-proxy.test.ts` (the test *listenHost binds CONNECT, the routes and the forwards to that address only*, about line 461; its forward target `net.createServer((s) => s.end('x'))`, about line 466)

Cause found while planning: `reach()` destroys its client socket right after it connects; the proxy's `join()` then destroys the upstream socket, and the test's own target server gets `ECONNRESET` on an accepted socket with no `'error'` listener, which `node:test` reports as an uncaught exception. The proxy's own sockets all have listeners. The sibling forward test (about line 418) has the same target shape.

- [ ] **Step 1:** Reproduce: `for i in $(seq 20); do node --test packages/adapters/test/egress-proxy.test.ts >/dev/null 2>&1 || echo "fail $i"; done`. Expected: at least one `fail`.
- [ ] **Step 2:** Give every accepted socket of the test's target servers an `'error'` listener. Change no proxy code unless Step 3 still fails.
- [ ] **Step 3:** Run the Step 1 loop again. Expected: no `fail` lines.
- [ ] **Step 4:** Delete the entry from Deferred Work. Handoff note: a *Behind the scenes* bullet, and the loop under *How it was checked*.
- [ ] **Step 5:** Commit `test(egress): the forward test's target handles the reset it causes`.

### Task 2: The OpenCode provider tests stop racing, and a stop during server start is quick

Deferred Work → *Checks*: "**`opencode-provider.test.ts` can fail when the whole suite runs.**"; *Found outside the doctor* → *Some existing tests are flaky under load*: the OpenCode `stop()` case.

**Files:**
- Modify: `packages/adapters/test/opencode-provider.test.ts` (top of file; `after` cleanup about lines 12-19; *cleans up the config dir on failure* about line 256; *stop() before the server is up still kills it* about line 281)
- Modify: `packages/adapters/src/agent/opencode/server.ts` (`startServer`, its 30 s wait about line 27), `packages/adapters/src/agent/opencode/provider.ts` (`launch`, about lines 161-185)
- Modify if the delay needs a knob: `packages/adapters/test/fixtures/fake-opencode.mjs`

Facts: the provider makes `lr-oc-*` folders with `mkdtemp(join(spec.exec?.tmpDir ?? tmpdir(), 'lr-oc-'))`, and `os.tmpdir()` reads `TMPDIR` on every call. The `stop()` test asserts `if (pid) assert.equal(alive(pid), false)`, so when the fake hasn't logged its pid yet it asserts nothing. And `stop()` right after `launch` waits for the server to come up (up to 30 s) before it stops it, while the test's timeout is 10 s: a Stop during an OpenCode server's start is slow for a person too.

- [ ] **Step 1:** At the top of the test file, before any test, set `process.env.TMPDIR` to a fresh `mkdtempSync(join(tmpdir(), 'lrtest-tmp-'))`, and remove it in the existing `after`.
- [ ] **Step 2: Failing test.** `stop() while the server is still starting ends it at once`: a fake that waits 3 s before it prints its ready line; `stop()` right after `launch`; the run settles as stopped in under 2 s, and the fake's process (its pid read from its log, waiting up to 2 s for the line) is gone. Run it. Expected: FAIL (it settles only after the fake is up).
- [ ] **Step 3:** `startServer` takes the run's abort signal; on abort it stops the child it spawned (through `terminate`, as today) and rejects, and `launch` settles the run as stopped.
- [ ] **Step 4:** Make *stop() before the server is up still kills it* wait, bounded, for the fake's pid line, and assert that process is gone, so it never passes without checking.
- [ ] **Step 5:** Run `node --test packages/adapters/test/opencode-provider.test.ts` 10 times while `pnpm test:packages` runs once in parallel. Expected: all pass.
- [ ] **Step 6:** Delete the *Checks* entry and the OpenCode line of the flaky-tests entry. Handoff note: *Runs*: "Stopping an OpenCode step while its server is still starting now ends it at once"; *Behind the scenes*: the test's own temp folder.
- [ ] **Step 7:** Commit `fix(opencode): a stop during server start ends it at once; tests use their own temp folder`.

### Task 3: Tests that fail under load

Deferred Work → *Found outside the doctor* → "**Some existing tests are flaky under load.**": the two `clone.test.ts` cases, `flow-run.test.ts` *a lock a check deletes is taken again*, and the `opensandbox-relay.test.ts` hang.

**Files:**
- Modify: `packages/cli/test/clone.test.ts` (`until(done, ms = 10_000)` about line 38; *a repo whose `.lamproom.yaml` does not pass…* about line 124; *a clone that finished stays done…* about line 158)
- Modify: `packages/cli/test/flow-run.test.ts` (*a lock a check deletes is taken again*, about line 562)
- Modify: `packages/adapters/test/opensandbox-relay.test.ts` (`closed()` about line 40, and the awaits in the tests about lines 104-111, *stdin end closes the process stdin*, *a wrong token is refused*)

Causes found while planning, to confirm:
- *a clone that finished stays done*: `quietMs` is 2000 and the fake `gh` runs a silent `git clone -q`, so under load the quiet timer can fire before the clone ends. The test is about a finished job never being failed later by its quiet timer, so the fake must not depend on how fast `git clone` is: for example, it prints a line every 200 ms while it works.
- *a repo whose `.lamproom.yaml` does not pass*: only the 10 s `until` can time out. Raise `until`'s default to 30 s, still failing with `timed out`.
- *a lock a check deletes*: its second case forges the lock with `printf … > .lamproom/lock`, which `lr-run-flow` can read half-written. Write the forged lock atomically (a temp file, then `mv`). If `lr-run-flow` then turns out to warn with `pid undefined` on a half-written lock, add that to Deferred Work under *Run flow rough edges*; don't change the product here.
- the relay test: `closed()` and several awaits wait forever. Give each a 10 s deadline that fails naming what it waited for.

- [ ] **Step 1:** Run each of the three files 10 times while `pnpm test:packages` runs in parallel; note which fail.
- [ ] **Step 2:** Make the changes above.
- [ ] **Step 3:** Repeat Step 1. Expected: no failures. Then run `pnpm test:packages` three times in a row. Expected: 0 fail each time.
- [ ] **Step 4:** Rewrite the Deferred Work entry so it lists only cases still flaky, with what was tried; delete it if none are left. Handoff note: *Behind the scenes*, and the commands under *How it was checked*.
- [ ] **Step 5:** Commit `test: clone, lock and relay tests hold on a loaded machine`.

### Task 4: The three React hook findings

Deferred Work → *Checks* → the `pnpm lint` entry: "Three are React hook rules in app pages, and these can be real bugs".

**Files:**
- Modify: `app/flows/prompt-editor.tsx` (line 18: `useEffect(() => setValue(text), [text])`)
- Modify: `app/settings/connections/tasks/jira/JiraPage.tsx` (`AuthStatusBanner`, about lines 113-122)
- Modify: `app/runs/run-view.tsx` (`Summary`, about line 109; `span()`, about line 24)
- Create: `app/use-now.ts`

What each one is:
- `prompt-editor.tsx`: the editor dialog mounts each time it opens, so its draft already starts from `text`, and `dirty` compares against the latest `text`. The effect only acts when `text` changes while the dialog is open, for example a refetch on window focus, and then it throws away unsaved edits. Delete the effect.
- `JiraPage.tsx`: reads `?auth=` once after mount on purpose (`useSearchParams` forces dynamic rendering and a reload loop, per the comment there). Read it with `useSyncExternalStore`, with `null` as the server snapshot, so no state is set in an effect and hydration doesn't mismatch. If the effect also strips `?auth=` from the address, keep that in an effect that sets no state.
- `run-view.tsx`: `Date.now()` in render makes the agent time stale between refetches. `useNow(intervalMs: number, active: boolean): number` in `app/use-now.ts` returns the time, ticking every `intervalMs` while `active`. `Summary` and `span()` take `now` from it instead of calling `Date.now()` in render; it ticks every 1000 ms while the run is live.

- [ ] **Step 1:** `pnpm exec eslint app/flows/prompt-editor.tsx app/settings/connections/tasks/jira/JiraPage.tsx app/runs/run-view.tsx`. Expected: the three `react-hooks/*` errors.
- [ ] **Step 2:** Make the three changes.
- [ ] **Step 3:** Repeat Step 1. Expected: no `react-hooks` problems. `pnpm typecheck:app` and `pnpm test:app` pass.
- [ ] **Step 4:** Deferred Work: delete the sentence about the three hook rules from the lint entry (Task 5 deletes the rest). Handoff note: *Runs*: "A live run's agent time now counts up every second"; *Flows*: "A prompt you are editing is no longer replaced when the page reloads its data while the editor is open".
- [ ] **Step 5:** Commit `fix(app): no state set in effects; live agent time ticks`.

### Task 5: `pnpm lint` passes

Deferred Work → *Checks*: "**`pnpm lint` fails on dev:**"; *Cost page* item 7.

**Files:** the files `pnpm lint` names (baseline: 48 `no-explicit-any` errors, 17 `no-unused-vars` and 2 `no-unused-expressions` warnings, 7 `no-require-imports` errors, less Task 4's three). Most are tests and `packages/cli/src/{slack-blocks,slack,flow-logs,live-cost,escalation,memory}.ts`, `app/runs/log-lines.ts`, and `packages/adapters/src/exec/opensandbox/relay.cjs`. The ESLint config is at the repo root.

- `relay.cjs` is CommonJS on purpose: it runs with plain `node` inside a box. Allow `require` for `**/*.cjs` in the ESLint config rather than editing the file.
- Replace `any` with the real type, or with `unknown` and a narrowing where the data comes from outside (JSON, logs, Slack payloads). No `eslint-disable` for `no-explicit-any`.
- Delete unused variables and imports.

- [ ] **Step 1:** `pnpm lint`. Expected: the baseline's 77 problems less Task 4's.
- [ ] **Step 2:** Fix them all.
- [ ] **Step 3:** `pnpm lint` exits 0 with no problems; `pnpm typecheck:packages`, `pnpm typecheck:app`, `pnpm test:packages` and `pnpm test:app` pass.
- [ ] **Step 4:** Delete the lint entry and *Cost page* item 7 from Deferred Work. If `docs/Development.md` tells you to lint only the files you touch because lint fails, say instead that `pnpm lint` passes and must stay at zero. Handoff note: *Behind the scenes*.
- [ ] **Step 5:** Commit `chore(lint): pnpm lint passes with no problems`.

### Task 6: Missing tests for files, routes and the designer

Deferred Work → *Saved shell rules and the guard*: "**`promptPath` has no link-chain test**"; *Command line* minors: "**No test covers the DELETE route's mapping**"; *Run engine gaps* item 14, its parts "the version routes and the DB-error warning in `recordRecipe`", "`guards` surviving a designer round trip", "the designer's `egressError`" and "a run with no runtime".

**Files:**
- Modify: `packages/cli/test/flow-files.test.ts` (beside *a prompt saved through a dangling link is refused…*, about line 148)
- Create: `app/api/projects/[id]/route.test.ts` (setup as in `app/api/projects/[id]/artifacts/route.test.ts`; `apiKey` as in `app/api/claude/token/route.test.ts`)
- Create: `app/api/flows/[name]/versions/route.test.ts` (covers `versions/route.ts` and `versions/[version]/route.ts`; seed with `recordVersion` from `packages/cli/src/flow-versions.ts`)
- Modify: `packages/cli/test/flow-run.test.ts` (beside the recipe-version test, about line 2656)
- Modify: `app/flows/draft.test.ts`

Tests to add:
- `a prompt reached through a link to a link outside the flows folder is refused`: `a → ../outside`, `b → a`; `readPrompt(flows, 'b/x.md')` is `undefined`, `writePrompt(flows, 'b/x.md', 'x', null).ok` is `false`, and nothing appears in `outside`. Skip with `t.skip('no symlinks here')` where links can't be made, as the dangling-link test does.
- `a link to a link that ends inside the flows folder is allowed`: the same chain ending at a folder inside `flows` reads and writes.
- DELETE `/api/projects/<id>`: 403 without the key cookie; 404 `{ error: 'no such project' }`; 409 while one of its runs is going (a run folder whose `config.folder` is in the repo and whose status is live); 200 `{ ok: true }`, and the project gone from `projects.json`; 500 with the error's message when its memory can't be forgotten (the `CREATE TRIGGER refuse BEFORE DELETE ON memories … RAISE(ABORT,'disk full')` trick in `packages/cli/test/projects.test.ts`), and the project still listed.
- Versions: the list counts each version's runs and spend from run folders whose `flow.json` names `recipe: { path, version }`; one version answers 400 for `x`, 404 `<name>.yaml has no version 9`, and 200 with the text.
- `a recipe whose version can't be recorded still runs, and says so`: refuse inserts into the versions table with a trigger; `runFlow` exits 0, prints `-- warning: the recipe's version was not recorded: …`, and `flow.json` has no `recipe`.
- `guards survive a designer round trip`: `fromValues(toValues(...), step)` keeps an agent step's `guards`, also after another field is edited.
- `egressError`: `registry.npmjs.org` and `*.github.com` give `undefined`; `1.2.3.4`, `''`, `a b` and `http://x` give `a host name or *.domain; IP addresses are not supported`.
- `a sandbox with no runtime loads as docker`: `toFlowValues({ budget_usd: 1, steps: {}, sandbox: { image: 'x' } })` has `sandbox: 'docker'`. *(call: this is what "a run with no runtime" means)*

If a test fails because the code is wrong, fix the code when the fix is small and plain, with the test as its proof; otherwise report DONE_WITH_CONCERNS naming the failing case. Never commit a skipped or weakened test.

- [ ] **Step 1:** Write the tests; run each file with `node --test`. Expected: pass, or a real failure handled as above.
- [ ] **Step 2:** `pnpm test:packages` and `pnpm test:app` pass.
- [ ] **Step 3:** Deferred Work: delete the `promptPath` and DELETE-route entries; rewrite item 14 without the parts covered here. Handoff note: *How it was checked*.
- [ ] **Step 4:** Commit `test: prompt link chains, project removal, versions and the designer`.

### Task 7: Missing tests for the run engine and the run queue

Deferred Work → *Run engine gaps* item 14, the rest: "a grace-stopped agent that ends parked; the Docker replay branch; a Pause while a retry waits out its backoff; `--max-runs` not counting a manual step; the `run` command's `retry` field and the retry 2 / 3 numbering"; item 27's first half, "two real `lr-run-flow` processes claiming the last slot at once".

**Files:**
- Modify: `packages/cli/test/flow-run.test.ts` (`scripted(plays)` about line 49 and its `Play` type; `setup` about 118; `when` about 727; park tests near 757 and 799; retry tests near 831-848; `normalSetup` about 1399; `MANUAL`)
- Modify: the engine test in `packages/core/test/` that covers `advance`
- Modify: `packages/cli/test/run-queue.test.ts`

Code under test: the park grace in `packages/cli/src/flow-exec.ts` (about lines 400-403 and 562); `replay: config.sandbox?.runtime === 'docker'` in `packages/cli/src/flow-run.ts` (about line 1300); the retry queue in `act` and `pump` (about lines 1235-1360); `claim` in `packages/cli/src/run-queue.ts`.

Tests to add:
- `an agent stopped after its grace ends parked, not failed`: a new play that, after its park reply, waits until stopped and then returns `error: 'stopped'`; with `deps.parkAfterMs = 50` and `deps.parkGraceMs = 100`, `state().runs[0].parked` is set and the run has no `error`.
- `a docker run's parked step resumes by replay, not by fork`: `normalSetup` with plays `{ build: ['park', 'pass'] }`, answered as in the test near line 757; `script.specs[1].resume` is `undefined` and its prompt carries the answers.
- `a Pause while a retry waits out its backoff`: plays `{ build: ['busy', 'pass'] }`, `deps.infraBackoffMs = [60_000]`, `--page`, and `pause` written once the first run is recorded; exit 3, nothing wasted for the waiting retry, and `--resume` runs it and exits 0.
- `--max-runs does not count a manual step`: `MANUAL` with a parallel agent step and `--max-runs 1`; the agent step starts while the manual step waits.
- `infra retries are numbered 1 to 3 within one attempt`: `deps.infraBackoffMs = [10, 20, 30]`, plays `{ build: ['busy', 'busy', 'busy', 'pass'] }`; `state().runs.map((r) => r.retry)` is `[undefined, 1, 2, 3]`, all with the same `attempt`, and the output has `(2 of 3)` and `(3 of 3)`. In the engine test, the `run` command carries `retry`.
- `two processes claiming the last slot: exactly one gets it`: two child processes (`spawn(process.execPath, ['--input-type=module', '-e', code])`, as `packages/adapters/test/run-proxy.test.ts` does about line 276) open the same data folder's queue with the real `alive`, wait for a shared start time, call `claim(…, 1)` for different runs, print the result, and stay alive until their stdin ends (a winner that exits would be swept). Exactly one prints `true`. Ten rounds, a fresh data folder each.

If a test fails because the code is wrong, handle it as in Task 6.

- [ ] **Step 1:** Write the tests; run the three files. Expected: pass, or a real failure handled as in Task 6.
- [ ] **Step 2:** `pnpm test:packages` passes.
- [ ] **Step 3:** Deferred Work: delete item 14 if Tasks 6 and 7 cover all of it, else rewrite it to what is left; rewrite item 27 to its Windows part. Handoff note: *How it was checked*.
- [ ] **Step 4:** Commit `test(run): park grace, docker replay, paused retries, manual steps, retry numbers, two-process queue`.

### Task 8: Lasting tests for the egress proxy's second-review fixes

Deferred Work → *Docker egress proxy leftovers*: "**Two of the second review's fixes have no lasting test.**"

**Files:**
- Modify: `packages/adapters/test/run-proxy.test.ts` (`mainProcess()` about line 44; tests about lines 64, 76; the docker-gated test about line 271)
- Modify: `packages/cli/src/run.ts` (`RunDeps`), `packages/cli/src/flow-run.ts` (`sandboxFor`, about line 926; its use about line 1088)
- Modify: `packages/cli/test/flow-run.test.ts` (beside the tests about lines 1423 and 1431; `fakeDocker()` about line 1696)

Facts: the proxy has no silence timer any more (commit `da2cf35`); its only exit is its stdin closing (`packages/adapters/src/exec/egress-proxy-main.ts`). The own-image refusal is in `isolate` (`flow-run.ts`, about line 550). A boxed check runs through the box's exec host (`exec.spawn` in `execShell`), which `sandboxFor` makes with the adapters' `dockerExecHost`, so a test can't run a docker flow without a real container.

- `RunDeps` gains `dockerExecHost?: typeof dockerExecHost` ("runtime: docker: each step's box; default: the adapters' own"), which `sandboxFor` uses, following `openBox` and `openRunProxy`.

Tests to add:
- `a silent proxy lives on`: start `mainProcess()`, send nothing for 17 s (`{ timeout: 25_000 }`); its `exitCode` is still `null`, an `allow` op then answers `{ id, ok: true }`, and ending stdin exits 0.
- `killing only the docker run client ends the proxy's container`: docker-gated as the test about line 271 is; open the run's proxy, SIGKILL the `docker run` client alone, and the container is gone within 5 s.
- `a docker flow in its own image with checks only needs no lamproom:cli`: `normalSetup` with `sandbox: { runtime: docker, image: 'other:1' }` on `SHELL_ONLY`, a fake docker whose `notReady` refuses only `lamproom:cli`, and `dockerExecHost` returning `{ ...hostExecHost, id: 'container' }`; `runFlow` exits 0, `proxy.calls` is empty, and docker was asked about `other:1` only.

- [ ] **Step 1:** Write the tests; run both test files. Expected: the third fails until `RunDeps` has the stand-in; the rest pass (the docker-gated one may skip).
- [ ] **Step 2:** Add the stand-in.
- [ ] **Step 3:** Run both files, then `pnpm test:packages`. Expected: pass.
- [ ] **Step 4:** Deferred Work: delete the entry (say in the handoff note whether the docker-gated test ran or skipped here). Handoff note: *How it was checked*.
- [ ] **Step 5:** Commit `test(egress): a silent proxy lives, a killed client ends it, own images need no lamproom:cli`.

## Batch 2: quick fixes

### Task 9: A starting run reads as starting, so markdown imports use the importer

Deferred Work → *Markdown backlog import*: "The importer's run is read as paused before it starts".

**Files:**
- Modify: `packages/cli/src/flow-run.ts` (`runFlow`: `writePin` about line 319, `print('-- run folder …')` about line 329, the early `return 2` paths about lines 335-357 and their `finally` about line 360; `writeHost` in `drive`, about line 1412)
- Test: `packages/cli/test/flow-logs.test.ts`, `packages/cli/test/flow-run.test.ts`

Facts: `startRun` returns as soon as `-- run folder` is printed, but `host.json` is written only in `drive`, after the sandbox and the egress proxy are set up. `statusOf` (`flow-logs.ts`, about line 142) reads a run with no `state.json` as `starting` when `host.json`'s pid is alive, and as `paused` otherwise. `backlog-import.ts` (about line 163) falls back to the parser when it reads `paused`. A `--resume` has a `state.json` and is unchanged.

- [ ] **Step 1: Failing tests.**
  - `flow-logs.test.ts`: `a run with a live host and no state yet is starting`: a folder with `flow.json` and `host.json { pid: process.pid }` and no `state.json` lists as `starting`; with a dead pid, as `paused`.
  - `flow-run.test.ts`: `host.json names the host before the run folder is printed`: a `print` that, on the `-- run folder` line, finds `host.json` holding `pid: process.pid`.
  - `flow-run.test.ts`: `a run refused after its folder is made leaves no host.json`: an early refusal after the folder line (a fake OpenSandbox or proxy that fails to open) leaves no `host.json`.
- [ ] **Step 2:** Run them. Expected: the second and third FAIL.
- [ ] **Step 3:** In a fresh run, write `{ pid: process.pid, page: !!page }` with `publish`, as `writeHost` does, after the pin and before `-- run folder`. Remove it on the early returns, only while it still holds this pid. `drive`'s `writeHost` overwrites it as today.
- [ ] **Step 4:** Run the tests, then `pnpm test:packages`. Expected: pass.
- [ ] **Step 5:** Delete the Deferred Work row. Handoff note: *Imports*: "Importing a markdown backlog now uses the importer agent whenever it can start; before, every import fell back to the simpler parser"; *Runs*: "A run that is still setting up shows as starting, not paused".
- [ ] **Step 6:** Commit `fix(run): host.json before the run folder line, so a starting run reads as starting`.

### Task 10: A mangled `state.json` or usage line breaks no page

Deferred Work → *Cost page* item 6 ("`readRun` throws on a `state.json` whose `runs` isn't an array") and item 8's bullet "A `usage` event with string token counts makes `totalsOf` join strings".

**Files:**
- Modify: `packages/cli/src/flow-logs.ts` (`headOf`, about lines 271-290: `state?.steps[def.id]`, `state?.runs.findLast`; `readRun`, about line 319: `(state?.runs ?? []).map`)
- Modify: `packages/cli/src/live-cost.ts` (`totalsOf`, lines 7-24)
- Test: `packages/cli/test/flow-logs.test.ts`, `packages/cli/test/live-cost.test.ts`

A box can write `state.json`, so its shape is untrusted. Guard it once, where `headOf` and `readRun` take `state.json`'s `runs` and `steps`: `runs` that isn't an array reads as `[]`, `steps` that isn't an object reads as `{}`. `listRuns` already guards `runs` this way (about line 62).

**Interfaces:** Produces: `headOf(...).state` with `runs` always an array and `steps` always an object; Task 11 reads a step run's liveness from it.

- [ ] **Step 1: Failing tests.** `readRun and readBrief read a state.json an agent mangled without throwing`: a full pin (as the test *a step whose latest run parked unanswered…* about line 388 builds) with `state.json` `{ status: 'running', runs: 'x', steps: 5 }`; `readRun` and `readBrief` return a run with no step runs, and `answerAsk` and `stopRun` answer without throwing. `totalsOf counts only numbers`: a usage of `{ input: '5', output: 'x', cacheRead: null, numTurns: '2' }` gives 0 for each, and a string `costUsd` gives `undefined`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Add the guard. In `totalsOf`, take a count only when it is a finite number, else 0; `costUsd` only when it is a finite number.
- [ ] **Step 4:** Run them, then `pnpm test:packages` and `pnpm test:app` (`app/runs/log-lines.test.ts` uses `totalsOf`). Expected: pass.
- [ ] **Step 5:** Delete the two items. Handoff note: *Runs*: "A run whose files an agent damaged still opens"; *Costs*: "A malformed log line can no longer inflate the burn rate".
- [ ] **Step 6:** Commit `fix(runs): a mangled state.json or usage line reads as empty, never throws`.

### Task 11: Inbox answers: plain numbers, real answers, light reads

Deferred Work → *Inbox* known limits: "`answerAsk` and `stopRun` still read the whole run with `readRun`", "The server's `answerAsk` accepts `[]` for a required pick-many and blank text for required text", "A number is read with `Number()`, so `0x10` counts as 16"; *Command line* minors, *Small duplications*: "`--budget-usd 0x10` is accepted as $16".

**Files:**
- Modify: `packages/core/src/hitl/question.ts`: add `parseDecimal(text: string): number | undefined`, which trims, then accepts only `/^[+-]?(\d+(\.\d*)?|\.\d+)$/`; anything else (`0x10`, `1e3`, `0b1`, `Infinity`, blank) is `undefined`. Export it wherever `@lamproom/core` exports `question.ts`.
- Modify: `app/inbox/model.ts` (`asNumber`, line 5), `packages/cli/src/ask/terminal.ts` (`parseTyped`, about line 33), `packages/cli/src/slack-blocks.ts` (`NUMBER`, about line 119), and the `--budget-usd` parsing in `packages/cli/src/project-cli.ts`: all use `parseDecimal`.
- Modify: `packages/cli/src/flow-logs.ts`: `answerAsk` (about lines 370-400) refuses a number that isn't finite; counts as blank `null`, a string that is empty once trimmed, and `[]`; refuses a blank answer to a required question with `<prompt>: needs an answer`; stores a blank answer to an optional one as `null`. `answerAsk`, `pauseRun` and the whole-run `stopRun` read with `readBrief`; a step-run `stopRun` reads whether that run is live from `headOf(...).state.runs`, not from `readRun`.
- Modify: `packages/cli/src/escalation.ts` (`readRun` about lines 180, 287, 307, 324, used only for `.asks`, `.page` and `.status`): use `readBrief`.
- Test: `packages/core/test/` (beside the question tests, or a new `decimal.test.ts`), `app/inbox/model.test.ts`, `packages/cli/test/flow-logs.test.ts` (*the page's answer is written only when it fits the open question*, about line 76), the `parseTyped` and `slack-blocks` tests, the project CLI tests.

**Interfaces:** Consumes: Task 10's guarded `headOf(...).state.runs`.

- [ ] **Step 1: Failing tests.** `parseDecimal`: `'0'`, `'-2.5'`, `'+3'`, `'.5'`, `' 7 '` and `'2.'` give numbers; `'0x10'`, `'1e3'`, `'0b1'`, `'Infinity'`, `''` and `'  '` give `undefined`. Inbox model: `0x10` doesn't count as an answer to a number question. `answerAsk`: `[]` for a required pick-many and `'   '` for required text are refused with `needs an answer`; `0` and `2.5` for a required number are accepted; `'  '` for an optional text and `[]` for a pick-many that isn't required are stored as `null`. `answerAsk` answers a run whose step log is unreadable (a directory planted where the log goes, as the `readBrief` test does). `lr-project set --budget-usd 0x10` exits 2.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement as listed under Files.
- [ ] **Step 4:** Run them, then `pnpm test:packages`, `pnpm test:app`, `pnpm typecheck:packages` and `pnpm typecheck:app`. Expected: pass.
- [ ] **Step 5:** Delete the three *Inbox* entries and the `--budget-usd` sub-bullet. Handoff note: *Inbox*: "A number answer takes only plain decimals (`16`, `2.5`, `-3`); `0x10` or `1e3` is refused, in the inbox, the terminal and Slack alike"; "A required question can't be answered with blank text or no picks"; "A question whose run has a damaged log can still be answered"; *Terminal*: "`lr-project set --budget-usd` takes only a plain decimal".
- [ ] **Step 6:** Commit `fix(inbox): one decimal parser; blank answers refused; answers read the brief`.

### Task 12: One inbox count, a card for parked questions, an honest status bar

Deferred Work → *Inbox* known limits: "The rail's Inbox count and the page are read a few seconds apart … The rail also counts asks of a run whose host doesn't take page answers, and runs the page skips as unreadable", "A step that parked on a question … the parked question waits for a resume with no card", "When a host dies while you're on its gate …", "The *no longer waiting on you* line can show for your own answer …".

**Files:**
- Modify: `packages/cli/src/flow-logs.ts` (`listRuns`' `inbox` count, about lines 64-69; `headOf`'s `StepView.parked`, about line 290)
- Modify: `packages/cli/src/inbox.ts` (`readInbox`, about lines 45-95; its paused branch, about lines 67-72)
- Modify: `app/inbox/inbox.tsx` (the `vanished` use, about lines 58-66; `answer`'s `onMutate`/`onSuccess`/`onError`, about lines 98-104; `dismiss`, about lines 107-108; the paused card's text, about lines 311-313 and 501)
- Modify: `app/inbox/model.ts` (`vanished`, about line 75)
- Test: `packages/cli/test/inbox.test.ts` (`make`, `gate`, `gateAsk`), `packages/cli/test/flow-logs.test.ts` (the fixture about line 284 may need a full pin), `app/inbox/model.test.ts` (about line 65)

Requirements:
1. **One rule decides what waits on you**, in `flow-logs.ts`, used by `listRuns`' `inbox` count and by `readInbox`: a waiting run counts its asks that have questions only when its host takes the page's answers (`host.json`'s `page`); a paused run that isn't dismissed counts its steps awaiting approval with a gate, and its parked steps; a run whose `flow.json` isn't a readable pin counts 0. The rail keeps reading `listRuns` (the few seconds between the two polls stay; they're not a count that disagrees).
2. **A parked question in a paused run gets a card** *(call)*: `StepView` keeps `parked: boolean` and gains `parkedAsks?: Question[]`, the parked run's questions. `readInbox` makes a `paused` card for such a step with key `<run>/<step>`, `summary` the first question's prompt, and `parked: true`. The page says the step waited for an answer, not a decision, and opens the run as other paused cards do.
3. **The status bar says only what is true**: a card that left because its run's host died and came back as a paused card for the same run and step is not announced as *no longer waiting on you*; a card you answered or dismissed is never announced: it is marked sent when the request starts and unmarked if the request fails.

- [ ] **Step 1: Failing tests.**
  - `the rail counts what the inbox shows`: run folders for a waiting run whose host takes page answers, a waiting run whose host doesn't, a run with an unreadable pin, a paused run with a gate, a paused run with a parked step, and a dismissed paused run; for each, `listRuns(...)`'s `inbox` equals the number of cards `readInbox` makes for it.
  - `a paused run's parked question is a paused card`: `kind: 'paused'`, `parked: true`, the question's prompt as summary.
  - `vanished` doesn't name a card whose run and step came back as a paused card; the existing *the card that opens when the queue changes* test still passes, its arguments changed only as the new signature needs.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement the three requirements.
- [ ] **Step 4:** Run them, then `pnpm test:packages`, `pnpm test:app` and `pnpm typecheck:app`. Expected: pass.
- [ ] **Step 5:** Delete the four entries. If `docs/Lamproom/Running Agent Work.md`'s inbox paragraph (about line 44) says only gates of stopped runs show, add parked questions. Handoff note: *Inbox*: "The Inbox count in the sidebar counts exactly the cards the inbox shows"; "A question a run parked before it stopped now has a card that opens the run"; "Your own answers, and runs that only stopped, are no longer announced as *no longer waiting on you*".
- [ ] **Step 6:** Commit `fix(inbox): one rule for what waits on you; parked questions get a card; an honest status bar`.

### Task 13: The projects list reads each run once

Deferred Work → *Analysis agent problems*: "The projects list still reads each analysed project's run twice per poll".

**Files:**
- Modify: `app/api/projects/route.ts` (about line 19)
- Modify: `packages/cli/src/analysis-run.ts` (`analysisView`, about lines 19-31), `packages/cli/src/knowledge-run.ts` (`knowledgeView`, about lines 66-85)
- Test: `packages/cli/test/analysis.test.ts`, `packages/cli/test/knowledge.test.ts`

`analysisView(runsDir, run, summary?: RunSummary)` and `knowledgeView(runsDir, project, kn, summary?: RunSummary)` take status and spend from the summary when given, and call `readRun` only for a finished run's proposal or build artifact, or when there is no summary. The route builds its two callbacks over a `Map` of `listRuns`' summaries; `viewProjects` doesn't change. Callers without a summary keep working.

- [ ] **Step 1: Failing tests.** Given a summary, `analysisView` and `knowledgeView` return a running run's view even when its step log is unreadable (a directory planted where the log goes), which proves they didn't call `readRun`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them, then `pnpm test:packages`. Expected: pass.
- [ ] **Step 5:** Delete the entry. Handoff note: *Behind the scenes*.
- [ ] **Step 6:** Commit `perf(projects): the list reads each run once per poll`.

### Task 14: The markdown parser keeps `###` tasks under a `##` group

Deferred Work → *Markdown backlog import*: "The parser drops `###` sections under a `##`".

**Files:**
- Modify: `packages/adapters/src/ticket/markdown/normalize.ts` (header comment, lines 7-8; `parseMarkdown`'s depth choice; `splitSpan`, about line 190, and its `mode = 'drop'`)
- Test: `packages/adapters/test/markdown-normalize.test.ts` (tests about lines 50, 54, 60, 96, 132, 147, 153)
- Docs: `docs/Lamproom/Intake And Import/Backlog File Shapes.md` (about lines 14, 52), `docs/Lamproom/Intake And Import/Parser Edge Cases.md` (about lines 13, 16)

The rule *(call; it refines the triage's "read them as tasks, as the reference did", which would turn every `### Notes` under a task into a task of its own)*:
- A `##` with no text of its own before its first `###` is a group heading: each `###` under it that isn't a known section name opens a task, and the `##` itself is not a task.
- Under a `##` that has text of its own, `###` headings stay sections: the acceptance and non-goals names work as today, and any other `###` section stays in the task's text instead of dropping the rest of the task.
- A file with no `##` works as today, and so do the bold-bullet and checkbox shapes and the `## Out of scope` skip.

- [ ] **Step 1: Failing tests.** `a ## with nothing of its own is a group: its ### headings are the tasks` (`'## a\n\n### b\n\nx.\n'` gives `['b']`; replaces *### sections under a ## are still not tasks*); `a ## with text keeps an unknown ### section in its text` (the input of the test about line 96: the body keeps `And after` and `after.`, and the acceptance criteria stay `['one']`); `a file mixing a ## task and a ## group reads both` (`'## A\n\ntext.\n\n## Group\n\n### B\n\nx.\n'` gives `['A', 'B']`); `#### Acceptance criteria under a group's task is a section` (`'## G\n\n### T\n\nbody.\n\n#### Acceptance criteria\n\n- x\n'` gives one task `T` with acceptance `['x']`).
- [ ] **Step 2:** `node --test packages/adapters/test/markdown-normalize.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement the rule; update the header comment.
- [ ] **Step 4:** Run the file, then `pnpm test:packages`. Expected: pass.
- [ ] **Step 5:** Update both Intake notes to the new rule; delete the Deferred Work row. Handoff note: *Imports*: "A backlog that groups its tasks as `###` headings under a `##` heading with no text of its own now imports those tasks; a section whose heading the parser doesn't know stays in the task's text instead of being dropped"; *Calls made without asking*: the rule.
- [ ] **Step 6:** Commit `fix(import): ### tasks under a ## group; unknown sections kept`.

### Task 15: Cost page minors

Deferred Work → *Cost page* item 2 ("Calendar days here, 168 hours on the project page") and item 8's bullets on infra retries, `react-is`, the chart swatches and `/api/costs`.

**Files:**
- Modify: `packages/cli/src/projects.ts` (`WEEK_MS`, about line 365; `weekSpendUsd`, about line 439), using `windowDays` from `packages/cli/src/costs.ts` (lines 25-28)
- Modify: `packages/cli/src/costs.ts` (`WastedRun`, about line 20; the `Entry` schema, about line 30; where wasted rows are made; `costView`)
- Modify: `app/costs/costs.tsx` (`ROWS = 50`, line 17; the row label, about line 182; *N more not shown*), `app/api/costs/route.ts` if its answer's type is declared there
- Modify: `pnpm-workspace.yaml`, `pnpm-lock.yaml`
- Modify: `components/ui/chart.tsx` (lines 224 and 315)
- Modify: `docs/Lamproom/Running Agent Work.md` (about line 785)
- Test: `packages/cli/test/projects.test.ts`, `packages/cli/test/costs.test.ts` (*two infra retries of one attempt stay two rows…*, about line 138), `app/api/costs/route.test.ts`

Changes:
1. The project page's *last 7 days* counts the same 7 calendar days as `/costs` (today and the 6 days before, local time) *(call)*.
2. A wasted row of an infra retry shows `retry <n>` after its attempt, as the run page does (`app/runs/run-view.tsx`, about line 73): `WastedRun` carries `retry` from the run record.
3. `costView` sends the 50 costliest wasted rows and `wastedMore`, the count it left out; the page shows the rows it gets and `N more not shown` from `wastedMore`. The 50 lives on the server only.
4. Pin `react-is` to React's version with an `overrides:` entry in `pnpm-workspace.yaml`: first check `pnpm view react-is@<react's version> version` prints it, then `pnpm install`; `pnpm-lock.yaml` then names that `react-is` for recharts.
5. Delete `rounded-[2px]` from the chart's tooltip indicator and legend swatch.

- [ ] **Step 1: Failing tests.** The project's week spend counts a run started at 00:30 six calendar days ago and not one started at 23:30 seven calendar days ago (a fixed `now`); a wasted row carries `retry`; `/api/costs` with 60 wasted runs answers 50 rows and `wastedMore: 10`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement 1 to 5.
- [ ] **Step 4:** Run them, then `pnpm test:packages`, `pnpm test:app` and `pnpm typecheck:app`. Expected: pass.
- [ ] **Step 5:** Delete the item-2 limit from `Running Agent Work.md`, and Deferred Work's item 2 and the four bullets. Handoff note: *Costs*: "The project page's *last 7 days* now covers the same days as the Cost page"; "A retried step's wasted rows say which retry they were"; *Behind the scenes*: the cap and the pin.
- [ ] **Step 6:** Commit `fix(costs): one week everywhere, retry labels, a server-side cap, react-is pinned, square swatches`.

### Task 16: Artifacts: say when a file is cut; link from the run page

Deferred Work → *Artifacts page* item 5 ("Past 4 MB … shows its first 4 MB with no notice") and item 3's second half ("no link from the run page to this one").

**Files:**
- Modify: `packages/cli/src/flow-logs.ts` (`ARTIFACT_MAX_BYTES`, line 39; `readArtifact`, about lines 346-350, which returns `readPlain(a.file, ARTIFACT_MAX_BYTES)`)
- Modify: `app/api/runs/[run]/artifact/route.ts`, `app/runs/api.ts` (`artifactQuery`, about line 35)
- Modify: `app/runs/run-view.tsx` (the artifacts list, about lines 493-515; the patch's cut notice, about line 601, is the pattern), `app/projects/artifacts.tsx` (`Pane`)
- Modify: the route the run page reads its run from, so the run says which project owns it (`runOwner`, as `packages/cli/src/costs.ts` uses it about line 61)
- Test: `packages/cli/test/flow-logs.test.ts`, the artifact route's test, the run route's test

Changes:
1. `readArtifact` returns `{ text, cut }`, `cut` when the file is larger than `ARTIFACT_MAX_BYTES`; the route answers both; both pages, when `cut`, show `Only the first 4 MB is shown; the whole file is in the run folder.` *(call: wording)* where the patch's notice shows.
2. The run's answer gains `projectSlug?: string` when a project owns the run; each artifact in the run page's list then links to `/p/<slug>/artifacts?a=<run>/<type>` (URL-encoded, the key `app/projects/artifacts.tsx` reads). A run no project owns shows no link.

- [ ] **Step 1: Failing tests.** `readArtifact` of a file 10 bytes over 4 MB answers `cut: true` and 4 MB of text; of a small file, `cut: false`. The run route names the owner's slug, and none for a run outside every project.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them, then `pnpm test:packages`, `pnpm test:app` and `pnpm typecheck:app`. Expected: pass.
- [ ] **Step 5:** Deferred Work: delete item 5; rewrite item 3 to "No type filter". Handoff note: *Artifacts*: "A file over 4 MB says it is cut"; "Each artifact on a run's page links to its project's Artifacts page".
- [ ] **Step 6:** Commit `fix(artifacts): say when a file is cut; link artifacts from the run page`.

### Task 17: Real tabs; no dead state styles

Deferred Work → *Model classes* items 3 ("Tab strips without panels") and 4 ("Dead `data-open:`/`data-closed:` styles in `components/ui/select.tsx`").

**Files:**
- Modify: `app/settings/models.tsx` (about lines 214-218), `app/settings/connections/tasks/jira/JiraPage.tsx` (about lines 339-354), `app/runs/run-view.tsx` (about lines 267-269, keyed by a numeric `run`: `value={String(l.run)}`; its `.lg-tabs` CSS)
- Pattern: `app/settings/classes.tsx` (lines 93-116: `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`, styled with `data-[state=active]:`)
- Modify: `components/ui/select.tsx` (line 71), `alert-dialog.tsx` (39, 61), `dialog.tsx` (42, 64), `dropdown-menu.tsx` (45, 228, 246), `sheet.tsx` (40, 65), `tooltip.tsx` (44), `sidebar.tsx` (469)

Changes:
1. The three tab strips become shadcn `Tabs`, as `classes.tsx` uses them, keeping their look (zero radius, their borders and type sizes). Radix then gives the roles, panels and arrow keys.
2. Delete every `data-open:` and `data-closed:` variant in those Radix components *(call: delete, don't revive)*. Radix sets `data-state`, so these never matched: deleting changes nothing you see, while reviving them would add open and close animations to every dialog, menu and tooltip. First check each element is a Radix part that sets `data-state` and never `data-open`; leave any that isn't. `data-active:` in `sidebar.tsx` is the sidebar's own attribute: leave it.

- [ ] **Step 1:** `grep -rn 'role="tab"' app` lists the three strips; `grep -n 'data-open:\|data-closed:' components/ui/*.tsx` lists the dead variants.
- [ ] **Step 2:** Make the changes.
- [ ] **Step 3:** Step 1's greps print nothing; `pnpm typecheck:app`, `pnpm test:app` and `pnpm exec eslint` on the touched files pass.
- [ ] **Step 4:** Delete items 3 and 4 from Deferred Work. Handoff note: *Settings* and *Runs*: "The tabs on the model source page, the Jira sign-in page and a run's log now work with the arrow keys and screen readers"; *Calls made without asking*: the dead styles.
- [ ] **Step 5:** Commit `fix(ui): real tabs; dead data-open and data-closed styles removed`.

### Task 18: The doctor works out draft needs per project

Deferred Work → *Draft mode* item 7 ("Limits left in `doctor-needs.ts`").

**Files:**
- Modify: `packages/cli/src/doctor-needs.ts` (the `ponytail:` comment and the code about lines 120-163: `draft`, `needing`, `uses`, `inBox`, `openrouterInBox`; `readSetup`, about lines 73-97)
- Test: `packages/cli/test/doctor.test.ts` (*a draft project needs OpenCode and OpenRouter*, about line 148; helpers `proj`, `flow`, `setup`)

Needs are worked out per project and flow: a draft project's flows need OpenCode and OpenRouter when the flow has any AI step, an OpenCode step with no resolvable model cell included, and need neither Claude nor its token; a project not in draft keeps each flow's own needs. `uses` and `inBox` are worked out over those pairs, so OpenRouter is needed in a box only when a boxed project needs it. `Setup.flows[]` gains `hasAi?: boolean`, which `readSetup` sets from the flow's steps; when it is missing it counts as `needs.length > 0`, so hand-built setups keep working. Delete the `ponytail:` comment.

- [ ] **Step 1: Failing tests.** `a draft project's flow with an OpenCode step and no model cell still needs OpenRouter`; `with every project in draft, claude steps need neither claude nor its token`; `a draft Trusted project beside a Normal boxed one doesn't need OpenRouter in a box`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them, then `pnpm test:packages`. Expected: pass.
- [ ] **Step 5:** Delete item 7. Handoff note: *Settings*: "System status no longer asks for Claude when every project runs in draft mode, and asks for OpenRouter for any draft project's flow with an AI step".
- [ ] **Step 6:** Commit `fix(doctor): draft needs per project`.

### Task 19: Projects: git's reason on a refused commit; removing a project removes its rows

Deferred Work → *Projects server*: "**A failed commit of `.lamproom.yaml` doesn't say why.**" and "**Removing a project leaves its tasks and imports.**"

**Files:**
- Modify: `packages/cli/src/projects.ts` (`gitOut`, about lines 141-144; `commitProjectFile`, about 153-159; `createProject`, about 206; `updateProject`, about 266; `removeProject`, about 303-312)
- Modify: `packages/cli/src/storage.ts` (the module that deletes from `tasks` and `imports`; `deleteTasks`, about line 214): add `forgetProjectRows(db, projectId: string): void`
- Modify: `packages/cli/src/memory.ts` (`forgetAll`, about lines 136-145), as one transaction needs
- Modify: `app/api/projects/route.ts` (POST), `app/api/projects/[id]/route.ts` (PATCH), the project settings form that saves the check command and limits, `app/projects/wizard/finish.tsx`
- Test: `packages/cli/test/projects.test.ts` (*saving the check command or limits commits .lamproom.yaml alone…*, about line 204; removal tests, about lines 61-100), `packages/cli/test/storage.test.ts` (`freshDb`, `task`, `recordImport`)

Changes:
1. `commitProjectFile` returns git's reason (the failing `add` or `commit`'s stderr, trimmed; `hostGit` in `packages/adapters/src/workspace/host-git.ts` keeps it) when git refuses. `createProject` and `updateProject` pass it on, and the save's answer is the project as today plus `notCommitted?: string`. The page where the save was made shows it. The project page's *not committed* problem line stays.
2. `removeProject` deletes the project's `tasks` and `imports` rows with its memories, in one transaction, before it rewrites `projects.json`: if any delete fails, nothing is deleted and the project stays.

- [ ] **Step 1: Failing tests.** With a `pre-commit` hook that prints `refused by hook` and exits 1, saving a check command answers `notCommitted` containing `refused by hook`. Removing a project deletes its tasks and imports rows (seeded with `upsertTasks` and `recordImport`) and leaves another project's; with a trigger refusing deletes on `tasks`, removal fails and the project, its memories and its tasks all stay.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement 1 and 2.
- [ ] **Step 4:** Run them, then `pnpm test:packages`, `pnpm test:app` and `pnpm typecheck:app`. Expected: pass.
- [ ] **Step 5:** Delete both entries. Handoff note: *Projects*: "When git refuses to commit `.lamproom.yaml` (a hook, signing, no user name), the save shows git's reason"; "Removing a project also removes its imported tasks and import history".
- [ ] **Step 6:** Commit `fix(projects): git's reason on a refused commit; removal takes the project's tasks and imports`.

### Task 20: A removed key leaves the server at once

Deferred Work → *Found outside the doctor*: "**A removed Claude token stays in the running server until a restart.**"

**Files:**
- Modify: `packages/cli/src/openrouter.ts` (`applySavedKey`, about lines 80-85; `removeKey`, about 42; `removeClaudeToken`, about 69; the save functions)
- Test: `packages/cli/test/openrouter.test.ts` (tests about lines 54 and 76 pass their own `env`)

`applySavedKey` remembers each value it copied into `env`, in a `globalThis` map so a dev-server reload keeps it. Removing the key or the token deletes the variable when it still holds the value Lamproom copied; saving a new one replaces a copied old value. A value someone exported that differs from the copy is never touched. Removal and save take an `env` parameter defaulting to `process.env`, as `applySavedKey` does.

- [ ] **Step 1: Failing tests.** After `applySavedKey`, removing the key deletes it from `env`; saving a new key after a copy puts the new value in `env`; an exported different value survives both. The same for the Claude token.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them, then `pnpm test:packages`. Expected: pass.
- [ ] **Step 5:** Delete the entry, and any line in `Running Agent Work.md` that says a removal takes effect after a restart. Handoff note: *Settings*: "Removing or replacing the Claude token or the OpenRouter key takes effect at once; before, the old one stayed in use until Lamproom restarted".
- [ ] **Step 6:** Commit `fix(settings): a removed or replaced key leaves the server at once`.

## Batch 3: no process left behind

### Task 21: Clones stop with the server; finished clone jobs are dropped

Deferred Work → *Projects server*: "**A clone started from the app outlives the app.**" and "**Finished clone jobs are never dropped.**"

**Files:**
- Modify: `packages/cli/src/clone.ts` (`CloneJob`, about line 48; `jobs`, line 51; `startClone` and its spawn, about lines 87-136)
- Modify: `instrumentation-node.ts` (`start()`, about lines 7-33)
- Test: `packages/cli/test/clone.test.ts` (*a clone that goes quiet is stopped and fails…*, about line 148; `fakeGh` from `test/fake-gh.ts`)

Facts: the clone runs in a process group of its own on macOS and Linux, so quitting the app (`server.kill()` in `electron/main.js`) or Ctrl+C on `pnpm dev` doesn't reach it, and the server has no shutdown hook. On Windows the app's tree kill already reaches it.

Changes:
1. `clone.ts` keeps each live clone child in a `globalThis` set (a dev-server reload keeps it), drops it on `close` or `error`, and exports `stopClones(): void`, which stops each one's group with `killTree(pid, 'SIGKILL', true)`.
2. `instrumentation-node.ts`'s `start()` registers `stopClones` once (guarded on `globalThis`, since `start()` can run again on reload) so it runs when the server process ends on SIGTERM, SIGINT or its own exit. Check in `node_modules/next/dist/` whether Next's server already exits on SIGTERM and SIGINT, so that `process.on('exit')` alone is enough; if it doesn't, add `process.once` handlers that stop the clones and then exit as the signal would.
3. `CloneJob` gains `finishedAt?: number`, set wherever a job becomes `done` or `failed`; `startClone` first drops jobs that finished more than an hour ago *(call: an hour, so a wizard tab left in the background still finds its finished job when it polls again)*.

- [ ] **Step 1: Failing tests.** `stopClones ends a running clone and what it started`: a fake `gh` that starts a background `sleep 30`, writes its pid to a file, and sleeps; after `stopClones()`, both pids are gone within 2 s. `a clone job that finished over an hour ago is dropped when another starts`, with its `finishedAt` set back in the test.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement 1 to 3.
- [ ] **Step 4:** `node --test packages/cli/test/clone.test.ts`, then `pnpm test:packages` and `pnpm typecheck:app`. Expected: pass.
- [ ] **Step 5:** Delete both entries. Handoff note: *Projects*: "Quitting Lamproom, or stopping `pnpm dev`, now also stops a clone that is still running"; *Calls made without asking*: the hour, and how the server's end is caught.
- [ ] **Step 6:** Commit `fix(clone): clones stop with the server; finished jobs are dropped after an hour`.

### Task 22: Each agent CLI runs in a process group of its own

Deferred Work → *Run flow safety and leftovers*: "An agent's own background commands can outlive its run".

**Files:**
- Modify: `packages/adapters/src/exec/host.ts` (`hostExecHost.spawn`, about lines 76-82)
- Modify: `packages/adapters/src/exec/terminate.ts` (`killTree`, about lines 13-21; `terminate`, about lines 25-34)
- Modify: `packages/adapters/src/agent/claude/provider.ts` (`spawnClaudeCodeProcess`, about lines 122-133; `listModels`, about 69-72), `packages/adapters/src/agent/opencode/server.ts` (about lines 33 and 68), `packages/adapters/src/agent/opencode/provider.ts` (about lines 83, 101, 166, 185, 307)
- Modify: `packages/cli/src/flow-exec.ts` (the agent's `pid` log line, about lines 537-539; `kill()`, about lines 600-604)
- Modify: `packages/cli/src/flow-run.ts` (delete the `ponytail:` comment about line 634)
- Test: `packages/adapters/test/terminate.test.ts`, `packages/adapters/test/host.test.ts`, `packages/adapters/test/claude-provider.test.ts` (`fakeQuery`), `packages/adapters/test/opencode-provider.test.ts` (`fixtures/fake-opencode.mjs`), `packages/cli/test/flow-exec.test.ts` (*a check ends when its shell exits, and a background command it left is stopped*, about line 84, is the model)

Facts: shell steps already run in a group of their own (`detached: process.platform !== 'win32'` and `killTree(pid, sig, true)` in `execShell`, `flow-exec.ts` about lines 186-258) and stop what a check leaves behind when its shell exits. Agent CLIs on the host are spawned only through `hostExecHost.spawn`; Docker and OpenSandbox have their own spawns, whose children aren't group leaders. `terminate` signals the CLI's pid alone. `stopLeftovers` already signals a group when a pid log line says `group: true`. Ctrl+C, the page's Stop and the app's quit all stop an agent through its provider's `stop()`, which ends in `terminate`.

Changes:
1. `hostExecHost.spawn` starts the child in a process group of its own off Windows (`detached: process.platform !== 'win32'`). On Windows nothing changes.
2. When such a child exits by itself, what it left running in its group is stopped, as for a check: SIGTERM to the group, then SIGKILL after `KILL_GRACE_MS` if any is left (an unref'd timer).
3. `terminate(child, graceMs, group = false)`: with `group`, off Windows, the first signal and the SIGKILL after the grace both go to the group (`killTree(pid, sig, true)`); Windows keeps `taskkill /T`.
4. The Claude and OpenCode providers pass `group` exactly when their exec host is the host tier, never for Docker or OpenSandbox.
5. `execAi` logs `group: true` on the agent's `pid` line only for the host tier (no `ctx.sandbox`), so `stopLeftovers` reaches the group after a crash; `kill()` signals the group for the host tier.
6. Delete the `ponytail:` comment at `flow-run.ts` about line 634.

- [ ] **Step 1: Failing tests.**
  - `a host CLI's background command ends when the CLI is stopped`: spawn through `hostExecHost` a shell that starts `sleep 30 &`, writes its pid and waits; `terminate(child, 200, true)`; the background pid is gone within 2 s.
  - `a host CLI's background command ends when the CLI exits by itself`.
  - `stopping a Claude run stops what its CLI started`: `fakeQuery` spawns a CLI (`process.execPath -e …`) that starts `sleep 30` in the background and writes its pid; `run.stop()`; the pid is gone within 2 s. The same through the OpenCode provider (teach `fake-opencode.mjs` to start a background `sleep 30` when an env var names a pid file).
  - `on Windows a group stop is still taskkill /T` (a fake `spawnSync`, `'win32'`), as today's Windows test.
  - `a host agent's pid log line says group`, and a boxed agent's (`sandbox: () => ({ ...hostExecHost, id: 'container' })`) doesn't.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement 1 to 6.
- [ ] **Step 4:** Run them, then `pnpm test:packages`; the existing Ctrl+C and Stop tests in `flow-run.test.ts` pass unchanged. Expected: pass.
- [ ] **Step 5:** Delete the row. Handoff note: *Runs*: "Stopping a run on this machine now also stops the commands its agents started in the background, and when an agent step ends, anything it left running is stopped too"; *Terminal*: "Ctrl+C on `lr-run-flow` stops every agent and what it started".
- [ ] **Step 6:** Commit `fix(run): agent CLIs run in a process group of their own; stopping one stops what it started`.

### Task 23: A start gives up only after a quiet minute, and never cuts off `git worktree add`

Deferred Work → *Run flow safety and leftovers*: "A start the page gives up on can leave a half-made worktree".

**Files:**
- Modify: `packages/cli/src/flow-start.ts` (`WAIT_MS`, about lines 26-27; `startRun`, 29-53; `launch`, 70-96)
- Modify: `packages/cli/src/flow-run.ts` (setup before `-- run folder`: `prepareRun`, about line 155, and the catalogue fetch it reaches in `openrouter.ts`; `isolate`, 166-171; `openWorkspace`, 188-193)
- Test: `packages/cli/test/flow-start.test.ts`

Facts: `launch` polls the log every 150 ms until a fixed deadline 60 s after the start, then stops `lr-run-flow`'s whole process group, which also kills a `git worktree add` it waits on, mid-checkout; the next run with the same task id then picks up that half-made worktree. During setup `lr-run-flow` prints almost nothing: the catalogue fetch (up to 15 s), the Docker probes (up to about 30 s) and `git worktree add` (no bound) are silent. Its signal handlers aren't installed until `drive`, so a SIGTERM before `-- run folder` ends it at once.

Changes:
1. `launch` stops a start only after `WAIT_MS` (60 s) with no new output in its log, not 60 s after the start. The failure reads `lr-run-flow named no run folder and was stopped after 60 s with no new output; its output is in <log>`, or for one that ended by itself, `lr-run-flow named no run folder and had already exited; its output is in <log>`.
2. The stop is `process.kill(pid, 'SIGTERM')` on `lr-run-flow`'s own pid, not its group *(call)*, so a `git worktree add` or Docker probe it waits on finishes instead of being cut off, and no run starts. On Windows, Node ends that one process the same way, where `taskkill /T` would end its children too.
3. `lr-run-flow` prints a line before each setup step that can take long, only when the step runs: `-- fetching the OpenRouter model list` before a catalogue fetch, `-- checking Docker` before the Docker probes, `-- making the workspace <path>` before `git worktree add`. A slow but busy start then keeps the watchdog quiet.
4. `launch` is exported and takes the script it starts as its last parameter, defaulting to `lr-run-flow`'s entry, so tests can start a fake.

- [ ] **Step 1: Failing tests.**
  - `a start that keeps printing is not stopped`: a fake that prints a line every 100 ms for 1.5 s, then `-- run folder x`, with a 400 ms quiet limit; the start succeeds.
  - `a start that goes quiet is stopped, and what it waits on finishes`: a fake that starts `sh -c 'sleep 1; touch done'` as an ordinary child (so in the fake's process group, as `git worktree add` is in `lr-run-flow`'s) and then hangs, with a 300 ms quiet limit; the start fails with `was stopped after 0.3 s with no new output`, the fake's pid is gone, and `done` appears within 3 s.
  - The existing tests in the file still pass, with only the message text updated.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement 1 to 4.
- [ ] **Step 4:** `node --test packages/cli/test/flow-start.test.ts`, then `pnpm test:packages`. Expected: pass.
- [ ] **Step 5:** Delete the row. If `Running Agent Work.md` lists what `lr-run-flow` prints before a run starts, add the three lines. Handoff note: *Runs*: "Starting a run from the page waits as long as setup is making progress, and gives up only after a minute with nothing new; a workspace being made when it gives up is finished, not left half-made"; *Terminal*: the three new setup lines; *Calls made without asking*: stopping only `lr-run-flow`'s own process.
- [ ] **Step 6:** Commit `fix(start): give up after a quiet minute; never cut off a workspace being made`.
