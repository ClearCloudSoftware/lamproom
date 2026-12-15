---
tags: [lamproom, execution, handoff, run-engine]
module: Execution
---

# Run Engine Gaps Handoff

Seven gaps in how Lamproom runs a flow are closed. A rate limit no longer stops a step until a person retries it. One run can be stopped, and a whole flow paused. A step can be a person's task. One queue and one cap hold the runs of every flow on the machine. An agent that waits a long time for an answer parks, and the answer resumes it. Every saved recipe is a numbered version, and the designer has fields for what it could only keep as written.

This note is the state of branch `feature/run-engine-gaps` on 2026-12-07: cut from `dev` at `6cfb5de`, with the build, this note and the fixes after two reviews (`6cfb5de..feature/run-engine-gaps`), not merged or pushed. It records:

- [[#What was built]], gap by gap, as decisions D1 to D7.
- [[#Rulings made on your behalf]]: the smaller choices taken while building, with what each costs if wrong.
- [[#Tests and what was not checked]]: the test counts, and four things no test reaches.
- [[#Fixed after the second review]]: six bugs found on 2026-12-07.
- [[#Left for later]] and [[#Merging]].

The rules in full are in [[Run Flow Reference]]. The plan is `docs/superpowers/plans/2026-12-06-run-engine-gaps.md`.

## What was built

Each decision is Claude's call, open to Alex's review. None changes how a recipe is written except D5, which adds one key.

| # | Gap | As built | What changing it takes |
|---|---|---|---|
| D1 | A queue and a cap | One `run_queue` table in `<data folder>/lamproom.db` (migration `0004_run-queue.sql`) lines up the agent and shell runs of every `lr-run-flow`. The app setting **Runs at once** (`maxRuns`, 0 to 64, default 4, 0 for no limit; Settings → General) caps how many go at once. A host joins the line and claims a slot before it launches a run, in one immediate transaction. Manual steps and parked runs take no slot. A run waiting for a slot prints `-- <step> waits its turn: …`, and the run reads `queued`. `--max-runs` stays as one flow's cap. | Each flow is still its own background process, and the routes still start `lr-run-flow`. A worker that leases a `jobs` table, as the [[Job Queue]] note designs, would replace `run_queue` and the 1 s poll |
| D2 | Retries | An agent run whose error text reads as a rate limit, an overload or a network error runs again as the same attempt after 30 s, 2 min and 8 min. The failed run is wasted and uses no attempt, and the fourth failure opens the *run failed* gate: `run failed: <error>; retried 3 times`. Shell steps, timeouts, stops and every other failure open the gate at once. | The classifier is one pattern over the error text (`isTransient`); an adapter that classifies its own failures would replace it |
| D3 | Stop and pause | **Stop this run** ends one run as `stopped by you`; its step waits at a *run failed* gate for **Retry** (the same attempt) or **Fail**. **Pause** lets the runs going finish, starts nothing new and ends the flow `paused`, exit 3, for **Resume**. | A per-run pause that keeps a process suspended is not built. The runs page writes `stops/<run id>` and `pause` files, the way it writes `stop` |
| D4 | Park | A question left unanswered for 20 minutes is parked: the agent writes notes to `.parked/<NNN>-<step>.md` and ends its turn, within 2 minutes. The run holds no slot and bills nothing, and its cost counts as spent, not wasted. Stop, Pause and the app quitting park a waiting agent too. The answer starts a new run of the same attempt: a fork of the session on this machine and in an OpenSandbox box, a fresh run with the notes and the answers in Docker. Approval questions are not parked. | Parking the moment an agent asks would restart every quickly answered question. Docker forking needs the session kept outside the container |
| D5 | Manual steps | `manual: <what the person does>` runs nothing. It asks whoever answers the run, in the terminal or on the runs page, **Done** or **Not done**, with a note. Done is a pass and Not done a fail; the note is the step's one output and its reason. $0, no timeout, no slot; a run with one and nobody to answer is refused. A **Pause** ends a waiting manual step as interrupted, not failed, and `--resume` asks it again. Its question reaches Slack only for a run started with `--page`, with Slack connected, after the project's escalation minutes. | Leaving it undefined (Flow Design Open Questions #39) |
| D6 | Versions | Every saved text of a recipe is a row of `flow_versions` (migration `0005_flow-versions.sql`), numbered per file path. Save records a hand-edited file first, then the new text. A run records `recipe: { version, hash }` in `flow.json`, recording a hand edit as a version first. The designer's chip reads `v<n>`, `edited on disk` (versions exist and the file is not the latest) or `not versioned yet` (none exist), and **History** lists the versions with their runs and spend, **View** and **Restore**. | The YAML file stays the copy `lr-run-flow` reads, so a hand edit still works. Moving recipes into the database would change that |
| D7 | Designer | An agent step gets **Class**, **Permissions** (**Mode**, **Allowed tools**, **Denied tools**, **Unrestricted shell**) and **Skills** (**Skill**, **Skill folders**, **Plugin folders**). **Runs** offers *a person*. The flow gets a **Class** default and a **Sandbox** block (**Runs in**, **Image**, **Env** or **Egress** and **Credentials**). | `guards` (`deny_paths`, `deny_commands`) stay YAML-only |

How the five review points of the plan came out:

1. **Two hosts claiming the last slot.** `claim` counts the running rows, checks the line and takes the slot in one `immediate` transaction (`cli/src/run-queue.ts`). Read, not run: no test starts two processes.
2. **A host killed with `kill -9`.** Its rows stay until the next claim, from any host, finds its pid gone. A reused pid keeps them (a `ponytail:` note). `drive` calls `releaseAll()` in its `finally`. A test pins it: *a host that has gone gives up its places and its slots*.
3. **Runs at once lowered while runs go.** Nothing is stopped, and nothing starts until fewer than the cap run. A test pins it: *a cap lowered below the runs going starts nothing until enough have ended*.
4. **A recipe edited by hand between saves.** Save records the file as it is on disk before it writes. A test pins it: *a save keeps the hand-edited file as a version first, then the saved text*.
5. **Claude's cost after a forked resume.** Unchecked; see below.

## Rulings made on your behalf

Taken while building, in the order they were made. Each is Claude's call, open to your review.

| # | Ruling | Why | Cost if wrong |
|---|---|---|---|
| 1 | D1 to D7 were built as decided, before your review | You asked for the plan to be built | Rework of the decision you dispute |
| 2 | Every write of a run's `flow.json` goes through `writePin` | `fix/security-review` is merged, and a plain write would leave an unsigned pin | None |
| 3 | A queue that cannot be opened lets the run go without the cap, with `-- run queue: not opened: <why>` | A broken database must not block runs that worked before the queue existed | An unbounded burst while the database is broken |
| 4 | The queue's order is strict first come, first served: `queuedAt` is one more than the latest row, even within a millisecond | Two enqueues in one millisecond otherwise fell back to ids, and the cross-host test flaked | None |
| 5 | `claim` also joins the line | A run resumed right after its host was killed finds its old row swept, and would never be first | None |
| 6 | `pump` tries every due run in turn and no longer stops at the first refused claim | A retry that came due behind a later run starved it forever and wedged the machine; `claim` grants only the head of the line, so first come, first served holds | A few extra claim transactions a look |
| 7 | `host.json` says `queued` only when a run waits and none of this flow's runs is going | A flow with a run going reads `running`, which is truer | A waiting second branch is not shown as queued |
| 8 | A page **Pause** releases the places of runs waiting for a slot at once | They would otherwise hold the head of the line while the runs going finish | None |
| 9 | The **Runs at once** text says agents *parked* on a question don't count | An agent still asking holds its slot until it parks; the first wording was untrue | None |
| 10 | The parked line is printed once, by the host, not by the run too | The plan had both, which printed it twice | None |
| 11 | A transient failure of a resumed run retries as a resume of the same parked run | Otherwise a rate limit during a resume reruns from scratch and loses the answers | None |
| 12 | A resumed run that fails for another reason goes to the *run failed* gate, and a person's Retry picks the parked run up again with the answers it already has, and carries the note typed with the Retry. The first pick-up forks the session; any later one (this Retry, or a restart after a resume was cut off) replays, with a fresh session, the whole task, the notes and the answers. If the first pick-up's session is gone, the step starts over with the answers in the same way. Alex chose this on 2026-12-09 | Answering the same questions twice is the worse cost | A Retry after *stopped by you* on a resumed run resumes it too; a failure before the CLI starts a session costs one extra launch |
| 13 | A forked resume's prompt carries the answers, the outputs, the closing line and the run's note, not the inputs or recalled memory | The session already had them | None if the session kept them |
| 14 | Save writes the file even when the version cannot be recorded, and warns | A broken database costs a gap in the history, never your edit. Alex chose this on 2026-12-09, over refusing the save | The text the warning names reaches the history on the next save that works, marked `disk` |
| 15 | Restore goes through the editor's discard question when there is an unsaved edit | It avoids dropping an edit without asking | One more click |
| 16 | A restored text is loaded as a draft, so Save merges it into the file's current YAML | The plan says Restore loads the draft as an edit | Comments and layout in the old text may come back different |
| 17 | Picking a **Class** empties **Model**, and typing a model empties **Class** | A step names one or the other | Clearing a typed model does not bring the class back |
| 18 | A manual step shows its instructions and a `manual` chip on the canvas (3 lines beyond the plan) | The node otherwise read "nothing to do yet" with a model chip | None |


## Tests and what was not checked

The counts are the branch's on 2026-12-07, kept as its record; the suites have grown since, and each later handoff gives its own.

- `pnpm test:packages` (2026-12-07, after the second review's fixes): 1143 tests, 1135 pass, 0 fail, 8 skipped. *Cleans up the config dir on failure* (`packages/adapters/test/opencode-provider.test.ts`), which failed on 2026-12-06 as it did before this branch, passed.
- `pnpm test:app` (2026-12-07): 66 tests, 66 pass.
- `pnpm typecheck:packages` and `pnpm typecheck:app` were clean at the last task; lint held the base's 77 problems then, with none added in the files touched.
- No test spends money: `pnpm test:live` was not run.

Not checked, and each needs a run of its own:

- **Park and resume against a real Claude and a real OpenCode.** Every test uses scripted agents. Run each through a question left unanswered for 20 minutes (`parkAfterMs` shortens it), answer it, and check the notes file, the fork and the replay. Live checks spend money or a subscription, so they wait for you to ask.
- **Claude's cost after a forked resume.** It may include the parked session's earlier turns, which would count them twice ([[Cost And Control Open Questions]] #16). Only a live run shows it.
- **Two hosts claiming slots from two real processes.** The queue is tested in one process, with an injected `alive`. The transaction is what stops a double claim, and it has not been run against a second process.
- **Windows.** No Windows machine was in the loop: the pid check, the stop and pause files, and quitting the app, which cuts a waiting agent off there instead of parking it.

The new pages and fields had not been seen in a browser when this note was written: **Stop this run**, **Pause**, the queued banner, **History**, the inspector's new groups and the **Runs at once** field passed typecheck, lint and unit tests only.

## Fixed after the second review

A review on 2026-12-07 found six bugs. Each fix came with a test that failed first.

1. **A question no one could answer left its park timer running.** With no terminal and no page, 20 minutes later the agent's next question was told to park, though the run did not park, so the agent ended its turn with its work unfinished. The broker now reports a batch it answered with an error (`onFailed`), and its timer stops.
2. **A bare 500 in the error text read as a server error.** OpenCode's `max_turns: reached the limit of 500 steps` was retried three times. A status number now counts only after `API Error`, `HTTP` or `status`.
3. **A timeout during the park grace failed the parked run.** Parking ends the question, and that started the step's clock again. The clock now stops for good once the run parks.
4. **Ctrl+C at an agent's question in the terminal stopped the run instead of parking it**, against D4. The broker answered `stopped` before the host could park the batch; the interrupt now parks it first, as **Stop** does.
5. **Parking dropped the questions queued behind the one on screen** and printed them as withdrawn. They now park with it, as one batch, and an id that repeats an earlier one is numbered.
6. **Creating a recipe whose version could not be recorded left the file behind**, so trying again said the name was taken. Since 2026-12-09 the file stays and the answer carries a warning, as Save's does (ruling 14).

The run viewer's `retry <n> of 3` now reads `INFRA_RETRIES`.

## Left for later

What this work left unfixed or open is in [[Deferred Work#Run engine gaps]], the one list of deferred work.

## Merging

`docs/Lamproom/Deferred Work.md` in the shared `dev` checkout holds an uncommitted section for the Docker egress proxy, and this branch edits the committed copy. Keep both when merging.

The migrations clashed with `feature/skills-library`, which merged second. On 2026-12-07 it dropped its `0004_plugins.sql` and regenerated it as `0006_plugins.sql` after this branch's `0004_run-queue.sql` and `0005_flow-versions.sql`. No `lamproom.db` on this machine had run the old `0004_plugins.sql`. One that had would fail at `0006_plugins.sql`, because `plugins` would already exist.

## Related

- [[Run Flow Reference]]: the keys, messages and files
- [[Job Queue]]
- [[Infra Retries]]
- [[Stopping And Cancelling]]
- [[Ask Park And Resume]]
- [[Session Resume And Context Replay]]
- [[Step Kinds]]
- [[Flows And Flow Versions]]
- [[Version Pinning]]
- [[Flow Design Screen]]
- [[Execution Index]]
