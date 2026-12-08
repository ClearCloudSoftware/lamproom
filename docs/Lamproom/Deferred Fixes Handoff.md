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
- A run that is still setting up shows as starting, not paused.
- A run whose files an agent damaged still opens.
- The tabs on a run's log now work with the arrow keys and screen readers.
- Stopping a run on this machine now also stops the commands its agents started in the background, and when an agent step ends, anything it left running is stopped too.

### Inbox

- A number answer takes only plain decimals (`16`, `2.5`, `-3`); `0x10` or `1e3` is refused, in the inbox, the terminal and Slack alike.
- A required question can't be answered with blank text or no picks.
- A question whose run has a damaged log can still be answered.
- The Inbox count in the sidebar counts exactly the cards the inbox shows.
- A question a run parked before it stopped now has a card that opens the run.
- Your own answers, and runs that only stopped, are no longer announced as *no longer waiting on you*.

### Projects

- When git refuses to commit `.lamproom.yaml` (a hook, signing, no user name), the save shows git's reason, on the page where you saved (project settings, the analysis proposals, the new-project wizard, `pnpm lr-project`).
- Removing a project also removes its imported tasks and import history.
- Quitting Lamproom, or stopping `pnpm dev`, now also stops a clone that is still running.

### Imports

- Importing a markdown backlog now uses the importer agent whenever it can start; before, every import fell back to the simpler parser.
- A backlog that groups its tasks as `###` headings under a `##` heading with no text of its own now imports those tasks; a section whose heading the parser doesn't know stays in the task's text instead of being dropped.

### Flows

- A prompt you are editing is no longer replaced when the page reloads its data while the editor is open.

### Costs

- A malformed log line can no longer inflate the burn rate.
- The project page's *last 7 days* now covers the same days as the Cost page.
- A retried step's wasted rows say which retry they were.

### Artifacts

- A file over 4 MB says it is cut, on the run page and the Artifacts page: *Only the first 4 MB is shown; the whole file is in the run folder.*
- Each artifact on a run's page links to its project's Artifacts page (a run that no project owns shows no link).

### Settings

- The tabs on the model source page and the Jira sign-in page now work with the arrow keys and screen readers.
- System status no longer asks for Claude when every project runs in draft mode, and asks for OpenRouter for any draft project's flow with an AI step.
- Removing or replacing the Claude token or the OpenRouter key takes effect at once; before, the old one stayed in use until Lamproom restarted.

### Terminal

- `lr-project set --budget-usd` takes only a plain decimal.
- Ctrl+C on `lr-run-flow` stops every agent and what it started.

### Behind the scenes

- The OpenCode provider's tests now use their own temp folder, so other test files' temp folders no longer make them fail at random.
- The test suite no longer fails at random: the proxy's network test used to be reported as failed on some runs although every check in it passed.
- `pnpm lint` now passes with no problems, so a new warning or error in a change stands out. Types stand in for `any` in the Slack, run-log and test code, and unused code is gone; nothing runs differently. The OpenCode provider's tests also point `TEMP` and `TMP` at their own temp folder, as they already did `TMPDIR`, so the fix for random failures holds on Windows too.
- The clone, run-lock and sandbox-relay tests no longer fail or hang when the machine is busy: the clone test's stand-in `gh` keeps talking while it works, the lock test writes its forged lock in one piece, and the relay test gives up after 10 seconds and says what it was waiting for.
- The projects list reads each analysis and knowledge-build run once per refresh instead of twice, so it does less work while the page is open.
- The Cost page's list of wasted runs is cut to the 50 costliest before it leaves the server, so a long list no longer travels to the page only to be dropped there.
- The chart library's `react-is` is pinned to React's own version, so the chart can't quietly lose a bar to a mismatch between the two.
- The open and close animations of dialogs, menus, selects and tooltips stay as they were: an old note called their styles dead, but they work through shadcn's own variants.

## Calls made without asking

Each choice made on Alex's behalf: what was decided, why, and what it costs if it is wrong.

- **The two OpenCode `stop()` tests press Stop once the fake server has started, not at the very first instant** (Task 2). A Stop before the process has started can end it before it writes anything, so the test could not tell whether it was gone. If wrong: a Stop in that first instant is not covered by a test, only by the code path.
- **"A run with no runtime" is tested as a flow whose `sandbox:` names an image but no `runtime`, which the designer shows as docker** (Task 6). The loader's default runtime is docker, and that is the one case the brief's wording leaves open. If wrong: the intended case is a different one, and it still has no test.
- **The two-process queue test makes the database before its two processes start** (Task 7). Two processes making a new `lamproom.db` at the same moment is a race of its own, in opening the database, and a failure there would fail a test of the queue that is correct. If wrong: two processes making a new database at once has no test; the storage test covers two opening an existing one a migration behind.
- **A run whose `state.json` is damaged shows its open questions in the inbox instead of being hidden** (Task 10). Reading such a file no longer throws, so a live run's real question is no longer dropped with it. If wrong: a damaged run's question shows although the run is odd; answering it still works.
- **A question a step parked on before its run stopped gets a paused card that opens the run, as a stopped run's gate does** (Task 12). The run waits on that answer, and the only way to give it is to resume the run, which asks the question again. The card shows the first question and says the step waited for an answer. A parked step whose saved questions fail the checks an open question's do, or that has none, gets no card, as such an open question gets none. If wrong: the inbox and its count list questions you can't answer in place; each one takes a resume.
- **A card that leaves while another card for the same run and step is in the queue is never announced, whatever that card's kind** (Task 12). The plan named a paused card for the same step; the line names the step, and the step still waits on you either way, as when a question parks after 20 minutes and its run asks it again under a new id. If wrong: a card closed elsewhere whose step asks something new in the same page update goes unannounced; its new card still shows.
- **An answer or a dismissal that fails brings its card back, open, with the reason** (Task 12). A card now leaves the moment you send, so without this the reason would sit in a closed card. If wrong: the open card moves back to the failed one, even if you had moved on while the request was out.
- **A `##` with no text of its own before its first `###` is a group whose `###` headings are the tasks (and the `##` is a task too when its heading carries an `{#id ...}` block); with text, its `###` headings stay sections** (Task 14). The triage said to read `###` as tasks, as the reference did, but that would turn every `### Notes` under a task into a task of its own. Under a `##` with text, the names *Acceptance criteria*, *AC*, *Done when*, *Non-goals* and *Out of scope* work as before and any other `###` section stays in the task's text. A heading with an `{#id ...}` block is marked as an item on purpose, so it stays a task; a bare one only groups. If wrong: a group heading with an id you meant only as a label shows up as an extra task, and a backlog that puts a note or a one-line description directly under a `##` and then `###` tasks reads that `##` as one task with the `###` text inside it, not as a group (the importer agent, which runs first, usually reads it right).
- **The project page's *last 7 days* counts the 7 calendar days the Cost page counts, not 168 hours** (Task 15). A run counts on the day it started, as it does everywhere else in the Cost page, so the two figures now agree. If wrong: a run started late on the 8th day back no longer counts, though it is under 168 hours old.
- **`react-is` is pinned for the whole workspace, not for recharts alone** (Task 15). One `overrides:` entry is the least to keep right; `prop-types` shares the pin. If wrong: a package that needs `react-is` 16 fails when it loads, and the entry narrows to `recharts>react-is`.
- **The notice for a cut file reads `Only the first 4 MB is shown; the whole file is in the run folder.`** (Task 16). The plan marked the wording a call; it mirrors the patch's notice. If wrong: only the sentence changes (one line in the artifact text component).
- **Removing a project deletes its memory notes' old JSON files last** (Task 19). A file can't be rolled back, so they go only once the database deletes (memories, tasks, imports) have all worked. If wrong: a failed removal that used to lose the old files first now keeps them, which costs nothing.
- **A finished clone stays visible for an hour before it is dropped, and the server's end is caught on the process's `exit`** (Task 21). An hour lets a wizard tab left in the background still find its finished job when it polls again. Next's server already handles SIGINT and SIGTERM and leaves through `process.exit`, so one `exit` handler stops the clones for Ctrl+C, quit and a plain exit, with no handlers of our own on the signals. If wrong: a server killed with SIGKILL, or the dev server's own fallback kill 100 ms after Ctrl+C, skips the handler and leaves the clone running until it finishes or goes quiet; and a wizard tab closed for over an hour then shows its clone as gone.
- **What an agent's CLI leaves in its process group is stopped whenever the CLI exits, a stop included, not only when it exits by itself** (Task 22). A stopped CLI can exit on SIGTERM while a command it started ignores it, and the stop's own SIGKILL is dropped once the CLI has gone; the exit catches the rest, with SIGTERM and then SIGKILL 5 s later. If wrong: a command that ignores SIGTERM is killed 5 s after its CLI was stopped, where it would have been left running.
- **The second Ctrl+C kills an agent's pid alone when it leads no process group** (Task 22). Both providers' CLIs lead one on this machine, but an agent whose provider spawns it by itself (as in the existing test of a second Ctrl+C) sits in `lr-run-flow`'s own group, and a signal to a group it doesn't lead misses it. If wrong: nothing; such an agent gets the pid-only kill it always had.

## How it was checked

- Task 1: `for i in $(seq 40); do node --test packages/adapters/test/egress-proxy.test.ts >/dev/null 2>&1 || echo "fail $i"; done` — no `fail` line in 40 runs (the same loop never failed in 20 runs before the change on this machine, so the fix rests on the missing listener, not on a reproduced failure).
- Task 2: `node --test packages/adapters/test/opencode-provider.test.ts` 10 times while `pnpm test:packages` ran once alongside — all 10 passed, the suite had 0 failures; new test `stop() while the server is still starting ends it at once` failed before the change (settled after 2992 ms) and passes after; `stop() before the server is up still kills it` now waits for the fake's pid and asserts that process is gone.
- Task 3: `node --test` on `packages/cli/test/clone.test.ts`, `packages/cli/test/flow-run.test.ts` and `packages/adapters/test/opensandbox-relay.test.ts`, 10 runs each while two `pnpm test:packages` loops ran alongside — before the change `clone.test.ts` failed 2 of 10 (a clone that finished stays done: the quiet timer fired during a silent `git clone -q`), `flow-run.test.ts` and `opensandbox-relay.test.ts` 0 of 10; after, all 30 passed. The relay hang did reproduce once, in a full `pnpm test:packages` run (a hung test file for 30+ minutes, in a tunnel test); it was a product bug (the host's `upgrade()` dropped bytes that followed the relay's answer in the same chunk), fixed in `relay-host.ts`; new test `bytes that arrive in the same chunk as the upgrade answer are not lost` failed before (timed out after 3 s) and passes after, and the file passed 10 of 10 again. `pnpm test:packages` three times in a row — 1275 tests, 1267 pass, 0 fail, 8 skipped each time.
- Task 4: `pnpm exec eslint app/flows/prompt-editor.tsx app/settings/connections/tasks/jira/JiraPage.tsx app/runs/run-view.tsx app/use-now.ts` — the three `react-hooks` errors are gone (one unrelated unused-variable warning remains for Task 5); `pnpm typecheck:app` clean; `pnpm test:app` 89 pass, 0 fail. No unit test: the change is a React hook and the app has no rendering test setup.
- Task 5: `pnpm lint` — 74 problems (55 errors, 19 warnings) before, 0 after; `pnpm typecheck:packages` and `pnpm typecheck:app` clean; `pnpm test:packages` 1275 tests, 1267 pass, 0 fail, 8 skipped; `pnpm test:app` 89 pass, 0 fail.
- Task 6: new tests `a prompt reached through a link to a link outside the flows folder is refused`, `a link to a link that ends inside the flows folder is allowed` (`packages/cli/test/flow-files.test.ts`); `removing a project: …` and `a project whose memory can't be forgotten answers 500 …` (`app/api/projects/[id]/route.test.ts`); `the versions list counts each version's runs and spend …` and `one version: 400 …, 404 …, 200 …` (`app/api/flows/[name]/versions/route.test.ts`); `a recipe whose version can't be recorded still runs, and says so` (`packages/cli/test/flow-run.test.ts`); `guards survive a designer round trip …`, `a sandbox host is a name or *.domain …`, `a sandbox with no runtime loads as docker` (`app/flows/draft.test.ts`) — all passed on their first run (the project route test first needed its trigger set through the app's own database handle, since the app folder cannot load `better-sqlite3`), so no product code changed. `pnpm test:packages` and `pnpm test:app` pass; `pnpm lint` has 0 problems.
- Task 7: new tests `an agent stopped after its grace ends parked, not failed`, `a docker run's parked step resumes by replay, not by fork`, `a Pause while a retry waits out its backoff`, `--max-runs does not count a manual step` and `infra retries are numbered 1 to 3 within one attempt` (`packages/cli/test/flow-run.test.ts`); a check that each rerun's `run` command carries its retry number, in `the fourth transient failure in a row opens a run_failed gate that says so` (`packages/core/test/engine.test.ts`); `two processes claiming the last slot: exactly one gets it` (`packages/cli/test/run-queue.test.ts`, 10 rounds of two real processes) — all passed on their first run, so no product code changed. Each also ran once against the code it covers broken on purpose (a grace stop counted as a failure, docker resuming by fork, a manual step counted in `--max-runs`, a paused retry recorded as failed, a `run` command without its retry number, the claim in a deferred transaction) and failed, without hanging. The new tests passed 5 runs in a row while `pnpm test:packages` ran alongside, and the two-process test 10 runs in a row on its own (100 rounds). `pnpm test:packages` 1285 tests, 1277 pass, 0 fail, 8 skipped; `pnpm typecheck:packages` clean; `pnpm lint` 0 problems.
- Task 8: new tests `a silent proxy lives on: …` and `killing only the docker run client ends the proxy's container` (`packages/adapters/test/run-proxy.test.ts`) and `a docker flow in its own image with checks only needs no lamproom:cli` (`packages/cli/test/flow-run.test.ts`), with a new `RunDeps` stand-in for each step's container. The third failed before the stand-in (the check tried a real `docker run` and the run paused, exit 3 instead of 0) and passes after. The docker-gated test RAN here (Docker up, `lamproom:cli` present) and passed; `docker ps -a` showed no Lamproom container left. Both files pass; `pnpm test:packages` 1288 tests, 1280 pass, 0 fail, 8 skipped; `pnpm typecheck:packages` and `pnpm lint` clean. The first two pass without a code change, so they only guard against a silence timer or a lost stdin tie coming back.

- Task 9: new tests `a run with a live host and no state yet is starting` (`packages/cli/test/flow-logs.test.ts`), `host.json names the host before the run folder is printed` and `a run refused after its folder is made leaves no host.json` (`packages/cli/test/flow-run.test.ts`). The second failed before the change (no `host.json` at the folder line); the first and third passed before it and now guard the dead-pid reading and the cleanup. `pnpm test:packages` 1291 tests, 1283 pass, 0 fail, 8 skipped; `pnpm typecheck:packages` and eslint on the touched files clean.
- Task 10: new tests `readRun and readBrief read a state.json an agent mangled without throwing` (`packages/cli/test/flow-logs.test.ts`; four mangled shapes, with `answerAsk` and `stopRun` answering instead of throwing) and `totalsOf counts only numbers` (`packages/cli/test/live-cost.test.ts`); both failed before the change and pass after. The inbox test `a run folder of an odd shape hides no other card…` changed: a live run with a mangled `state.json` and an open question used to be hidden because reading it threw, and now shows its question (the card is real). `pnpm test:packages` and `pnpm test:app` pass; `pnpm typecheck:packages` clean.
- Task 11: new tests `parseDecimal takes plain decimals only` (`packages/core/test/question.test.ts`), `answerAsk: blank answers are refused when required, stored as null when not; numbers need to be finite` and `answerAsk and pauseRun answer a run whose step log cannot be read` (`packages/cli/test/flow-logs.test.ts`), plus new lines in `what counts as an answer` (`app/inbox/model.test.ts`), `parseTyped: numbers, empties and text`, `a submitted modal becomes answers…` and `set changes only what it names…`; all failed before the change and pass after. `0`, `2.5`, a blank optional answer and an empty optional pick-many are pinned as still valid. `pnpm test:packages` 1296 tests, 1288 pass, 0 fail, 8 skipped; `pnpm test:app` 96 pass; `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` clean.
- Task 12: new tests `the rail counts what the inbox shows` and `a paused run's parked question is a paused card` (`packages/cli/test/inbox.test.ts`), and `vanished doesn't name a card whose run and step came back as a paused card` (`app/inbox/model.test.ts`); all three failed before the change (the count took in a run whose host doesn't take page answers, a run whose `flow.json` is a bare pin and one whose pin throws when read; a parked question had no card; the gate's leaving was named) and pass after. `the card that opens when the queue changes` passes with `vanished`'s new arguments. The two count tests in `packages/cli/test/flow-logs.test.ts` now pin a full flow, since a bare pin counts nothing. The inbox test `a run folder of an odd shape hides no other card…` is unchanged: its run H still shows its one question under the one rule. `pnpm test:packages` 1298 tests, 1290 pass, 0 fail, 8 skipped; `pnpm test:app` 97 pass; `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` clean. The page was not opened in a browser: the card's new text and the reopened card after a failed send are checked by reading only.
- Task 13: new tests `an analysis given its summary is read without reading the run: …` (`packages/cli/test/analysis.test.ts`) and `a build given its summary is read without reading the run: …` (`packages/cli/test/knowledge.test.ts`); both plant a directory where a running run's step log goes, which makes `readRun` throw, and failed before the change and pass after. `pnpm test:packages`, `pnpm test:app`, `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` pass.
- Task 14: new tests `a ## with nothing of its own is a group: its ### headings are the tasks` (replaces *### sections under a ## are still not tasks*), `a ## with text keeps an unknown ### section in its text`, `a file mixing a ## task and a ## group reads both` and `#### Acceptance criteria under a group's task is a section` (`packages/adapters/test/markdown-normalize.test.ts`); all four failed before the change and pass after. The test *body stops at acceptance criteria heading* is now `body keeps the prose before the acceptance criteria; the criteria are not part of it`, as its old claim (prose after a section is dropped) no longer holds. `pnpm test:packages`, `pnpm typecheck:packages` and eslint on the touched files pass.
- Task 15: new tests `the last seven days are the same seven calendar days as the Cost page's` (`packages/cli/test/projects.test.ts`), `a wasted row carries the infra retry it was; a first try has none` and `costView: sends the 50 costliest wasted rows and how many it left out` (`packages/cli/test/costs.test.ts`) and `60 wasted runs answer the 50 costliest rows and wastedMore: 10` (`app/api/costs/route.test.ts`); all four failed before the change and pass after. `pnpm view react-is@19.3.0 version` printed `19.3.0`; after `pnpm install` `pnpm-lock.yaml` names `react-is@19.3.0` for recharts. `pnpm test:packages`, `pnpm test:app`, `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` pass. The page was not opened in a browser.
- Task 16: new tests `an artifact over 4 MB is read to 4 MB and says it is cut` (`packages/cli/test/flow-logs.test.ts`), `an artifact answers its text and whether it was cut` (`app/api/runs/[run]/artifact/route.test.ts`) and `a run names the slug of the project that owns it…` (`app/api/runs/[run]/route.test.ts`); the three failed before the change and pass after. The page was not opened in a browser: the notice and the link are checked by reading only.
- Task 17: `grep -rn 'role="tab"' app` prints nothing; `pnpm typecheck:app`, `pnpm test:app` (102 pass) and `pnpm lint` pass. The tab strips were checked by reading, not in a browser.
- Task 18: new tests `a draft project's flow with an OpenCode step and no model cell still needs OpenRouter`, `with every project in draft, claude steps need neither claude nor its token` and `a draft Trusted project beside a Normal boxed one doesn't need OpenRouter in a box` (`packages/cli/test/doctor.test.ts`), plus a `hasAi` line in the `readSetup` test; the three failed before the change and pass after. `pnpm test:packages`, `pnpm test:app`, `pnpm typecheck:packages` and `pnpm lint` pass.
- Task 19: new tests `a commit git refuses is answered with git's reason, and the file stays uncommitted`, `removing a project removes its imported tasks and import history, not another project's` and `a project whose tasks cannot be deleted stays, with its memories and tasks` (`packages/cli/test/projects.test.ts`); all three failed before the change and pass after. The existing memory-trigger test in `app/api/projects/[id]/route.test.ts` passes unchanged. The pages' notices are checked by reading only, not in a browser.
- Task 20: new test `a removed or replaced key or token leaves env at once, but only the copy Lamproom made` (`packages/cli/test/openrouter.test.ts`); it failed before the change and passes after. `pnpm test:packages`, `pnpm test:app`, `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` pass.
- Task 21: new tests `stopClones ends a running clone and what it started` and `a clone job that finished over an hour ago is dropped when another starts` (`packages/cli/test/clone.test.ts`); both failed before the change (no `stopClones`; the old job stayed) and pass after. `pnpm test:packages`, `pnpm typecheck:packages`, `pnpm typecheck:app`, `pnpm test:app` and `pnpm lint` pass. Quitting the real app and Ctrl+C on `pnpm dev` were not tried by hand; the Windows path was not run.
- Task 22: new tests `a host CLI's background command ends when the CLI is stopped` and `a host CLI's background command ends when the CLI exits by itself` (`packages/adapters/test/host.test.ts`), `on Windows a group stop is still taskkill /T` (`packages/adapters/test/terminate.test.ts`), `stopping a Claude run stops what its CLI started` (`packages/adapters/test/claude-provider.test.ts`), `stopping an OpenCode run stops what its server started` (`packages/adapters/test/opencode-provider.test.ts`; the fake server starts a background `sleep 30` when `FAKE_BACKGROUND_PID` names a file), `a host agent's pid log line says group, and a boxed agent's doesn't` and `kill() of a host agent also kills what its CLI started` (`packages/cli/test/flow-exec.test.ts`) — all seven failed before the change and pass after. *a server that exits on SIGTERM is not sent SIGKILL* now reads the signals sent to the server's group, since a host server no longer gets `child.kill`, and the Windows `terminate` test passes `false` for the new `group`. The Ctrl+C, Stop and app-quit tests in `packages/cli/test/flow-run.test.ts` pass unchanged; *a second Ctrl+C kills a run that its stop did not end* times out without the pid-alone kill. `pnpm test:packages` 1326 tests, 1318 pass, 0 fail, 8 skipped; `pnpm test:app` 102 pass; `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` clean; after every run `ps` showed no `sleep 30`, fake CLI or fake server left. Not run: the Windows paths, a real `claude` or `opencode`, and Ctrl+C in a real terminal.

## Left for later

Entries of [[Deferred Work]] this branch rewrote or added:
- [[Deferred Work#Run engine gaps]]: item 27, *Not checked on Windows* (rewritten) (Task 7).
- [[Deferred Work#Inbox]]: *An agent's question left unanswered for 20 minutes parks…* (added) (Task 12).
- [[Deferred Work#Artifacts page]]: item 3, *No type filter* (rewritten), and item 5, *Past 4 MB* (removed) (Task 16).
- [[Deferred Work#Run flow safety and leftovers]]: *An agent CLI whose starter exits first keeps running* (added) (Task 22).
