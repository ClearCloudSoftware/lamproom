---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Deferred Fixes Handoff

Branch `fix/deferred-batches-1-3` (from `dev` at `f104059`, 2026-12-08) works through the first three batches of the
Deferred Work triage (2026-12-08, a local note that sorted [[Deferred Work]] into what Claude can fix alone and what
needs Alex): a test suite and lint that tell the truth, the quick fixes, and no Lamproom process left
running without you knowing. The plan is `docs/superpowers/plans/2026-12-08-deferred-batches-1-3.md`.

This note is the record of what changed, written for the user guide that will come later: each fix as a person using
Lamproom meets it, the calls made without asking, and how each was checked. Each fixed entry is gone from
[[Deferred Work]]; what is left of an entry is still there.

## What changed for you

### Runs

- A live run's agent time now counts up every second, where before it stood still until the page fetched the run again.
- On an OpenSandbox box, a question an agent asks right after an earlier one could go unanswered and leave the step waiting for ever; the first words of such a question are no longer dropped.
- Stopping an OpenCode step while its server is still starting now ends it at once, where before the Stop waited for the server to come up (up to 30 seconds).

### Inbox

### Projects

### Imports

### Flows

- A prompt you are editing is no longer replaced when the page reloads its data while the editor is open.

### Costs

### Artifacts

### Settings

### Terminal

### Behind the scenes

- The OpenCode provider's tests now use their own temp folder, so other test files' temp folders no longer make them fail at random.
- The test suite no longer fails at random: the proxy's network test used to be reported as failed on some runs although every check in it passed.
- `pnpm lint` now passes with no problems, so a new warning or error in a change stands out. Types stand in for `any` in the Slack, run-log and test code, and unused code is gone; nothing runs differently. The OpenCode provider's tests also point `TEMP` and `TMP` at their own temp folder, as they already did `TMPDIR`, so the fix for random failures holds on Windows too.
- The clone, run-lock and sandbox-relay tests no longer fail or hang when the machine is busy: the clone test's stand-in `gh` keeps talking while it works, the lock test writes its forged lock in one piece, and the relay test gives up after 10 seconds and says what it was waiting for.

## Calls made without asking

Each choice made on Alex's behalf: what was decided, why, and what it costs if it is wrong.

- **The two OpenCode `stop()` tests press Stop once the fake server has started, not at the very first instant** (Task 2). A Stop before the process has started can end it before it writes anything, so the test could not tell whether it was gone. If wrong: a Stop in that first instant is not covered by a test, only by the code path.
- **"A run with no runtime" is tested as a flow whose `sandbox:` names an image but no `runtime`, which the designer shows as docker** (Task 6). The loader's default runtime is docker, and that is the one case the brief's wording leaves open. If wrong: the intended case is a different one, and it still has no test.

## How it was checked

- Task 1: `for i in $(seq 40); do node --test packages/adapters/test/egress-proxy.test.ts >/dev/null 2>&1 || echo "fail $i"; done` — no `fail` line in 40 runs (the same loop never failed in 20 runs before the change on this machine, so the fix rests on the missing listener, not on a reproduced failure).
- Task 2: `node --test packages/adapters/test/opencode-provider.test.ts` 10 times while `pnpm test:packages` ran once alongside — all 10 passed, the suite had 0 failures; new test `stop() while the server is still starting ends it at once` failed before the change (settled after 2992 ms) and passes after; `stop() before the server is up still kills it` now waits for the fake's pid and asserts that process is gone.
- Task 3: `node --test` on `packages/cli/test/clone.test.ts`, `packages/cli/test/flow-run.test.ts` and `packages/adapters/test/opensandbox-relay.test.ts`, 10 runs each while two `pnpm test:packages` loops ran alongside — before the change `clone.test.ts` failed 2 of 10 (a clone that finished stays done: the quiet timer fired during a silent `git clone -q`), `flow-run.test.ts` and `opensandbox-relay.test.ts` 0 of 10; after, all 30 passed. The relay hang did reproduce once, in a full `pnpm test:packages` run (a hung test file for 30+ minutes, in a tunnel test); it was a product bug (the host's `upgrade()` dropped bytes that followed the relay's answer in the same chunk), fixed in `relay-host.ts`; new test `bytes that arrive in the same chunk as the upgrade answer are not lost` failed before (timed out after 3 s) and passes after, and the file passed 10 of 10 again. `pnpm test:packages` three times in a row — 1275 tests, 1267 pass, 0 fail, 8 skipped each time.
- Task 4: `pnpm exec eslint app/flows/prompt-editor.tsx app/settings/connections/tasks/jira/JiraPage.tsx app/runs/run-view.tsx app/use-now.ts` — the three `react-hooks` errors are gone (one unrelated unused-variable warning remains for Task 5); `pnpm typecheck:app` clean; `pnpm test:app` 89 pass, 0 fail. No unit test: the change is a React hook and the app has no rendering test setup.
- Task 5: `pnpm lint` — 74 problems (55 errors, 19 warnings) before, 0 after; `pnpm typecheck:packages` and `pnpm typecheck:app` clean; `pnpm test:packages` 1275 tests, 1267 pass, 0 fail, 8 skipped; `pnpm test:app` 89 pass, 0 fail.
- Task 6: new tests `a prompt reached through a link to a link outside the flows folder is refused`, `a link to a link that ends inside the flows folder is allowed` (`packages/cli/test/flow-files.test.ts`); `removing a project: …` and `a project whose memory can't be forgotten answers 500 …` (`app/api/projects/[id]/route.test.ts`); `the versions list counts each version's runs and spend …` and `one version: 400 …, 404 …, 200 …` (`app/api/flows/[name]/versions/route.test.ts`); `a recipe whose version can't be recorded still runs, and says so` (`packages/cli/test/flow-run.test.ts`); `guards survive a designer round trip …`, `a sandbox host is a name or *.domain …`, `a sandbox with no runtime loads as docker` (`app/flows/draft.test.ts`) — all passed on their first run (the project route test first needed its trigger set through the app's own database handle, since the app folder cannot load `better-sqlite3`), so no product code changed. `pnpm test:packages` and `pnpm test:app` pass; `pnpm lint` has 0 problems.

## Left for later

Entries of [[Deferred Work]] this branch rewrote or added:
- [[Deferred Work#Run engine gaps]]: item 14, *Untested* (rewritten) (Task 6).
