---
tags: [lamproom, human-in-the-loop, behaviour, park-resume]
module: Human In The Loop
---

# Ask Park And Resume

> *"agent emits a `questions` artifact → engine **parks** the run → human answers → engine **resumes** with an `answers` artifact in context."* — `04-hitl-and-notify.md` §9

## The sequence

```mermaid
sequenceDiagram
  participant A as Agent (claude -p)
  participant S as MCP shim
  participant B as Broker (worker)
  participant DB as questions table
  participant I as Inbox / Slack
  participant R as Runner
  A->>S: ask_user_batch(questions[])
  S->>B: forward over ask.sock
  B->>DB: insert rows, shared batch_id
  B->>B: enqueue escalate_question (run_after = now + threshold)
  loop every 2 s, up to 20 min
    B->>DB: poll
  end
  alt every required answer arrives in time
    B-->>S: { answers: { [id]: value } }
    S-->>A: tool result, run carries on
  else 20 min, no answer
    B-->>A: { status: "no_answer_yet", instruction }
    A->>A: write state to artifact, end turn, exit
    R->>R: run = parked, instance = awaiting_answers
    I->>DB: last required answer
    R->>A: new start_run: --resume <session> --fork-session + answers
  end
```

PRD §10 says only *"When a question is inserted, enqueue an `escalate_question` job"*. That the broker enqueues it is inferred: the broker inserts the rows, and §3 puts it and the escalation timer in the same worker.

## The rules

| Rule | Source wording |
|---|---|
| Block, then give up cleanly | *"The broker polls the `questions` table every 2 seconds and holds the shim's call open. After 20 minutes with no answer, return a sentinel instead of hanging forever"* (PRD §9) |
| The sentinel | `{ "status": "no_answer_yet", "instruction": "Write your current state to <artifact path> and end your turn. You will be resumed with the answers." }` (PRD §9) |
| Park | *"The runner sees the process exit, sets the run to `parked`, and leaves the step instance in `awaiting_answers`."* (PRD §9). Backlog Story 4.2: *"Exit 0 with required questions pending → run `parked`, instance `awaiting_answers`, task blocked."* |
| Resume | *"When the last required answer arrives, enqueue a new `start_run` that resumes with `--resume <claude_session_id> --fork-session` and a prompt containing the answers."* (PRD §9). The session id is the one the first run was launched with: `--session-id <generated uuid, stored as runs.claude_session_id>` (PRD §7). Backlog Story 0.1 still has to verify that `--resume` and `--fork-session` exist (**FIX**) |
| Why park at all | *"This is more robust than trying to hold a session alive for hours."* (PRD §9) |
| Required only | `ask_user_batch` *"blocks until every required one is answered"* (PRD §9). Backlog Story 4.1: *"Return only once every required answer is present; ignore `answers.value` null."* |
| The gate after success | *"If the step has unanswered required questions, set `awaiting_answers` and stop."* (PRD §8) |
| Test hook | Timeout *"overridable by `VIBE_ASK_TIMEOUT_MS` for tests"* (backlog Story 4.1) |
| Chat before park | With the PRD's 5-minute threshold the question reaches chat about 15 minutes before the 20-minute park (simple arithmetic) ([[Escalation Timer]]) |

> [!warning] The shipped code differs
> As built (2026-10-18), the agent is the `claude` CLI run by the Agent SDK, or an `opencode serve` server. No adapter passes `--session-id`: the provider reports the id (Claude from its first `system/init`, OpenCode from the session it creates), and `RunSpec.resume` maps to the SDK's `resume` and `forkSession`, or to OpenCode's `session.fork` ([[Agent Providers Open Questions]] #5).
> As of 2026-10-18 nothing parked, resumed or sent the sentinel: both adapters lift their MCP time limits and `lr-run-agent`'s broker has none, so a question there still waits until it is answered or the run is stopped ([[Run Agent CLI Decisions]] R20). `lr-run-flow` has parked since 2026-12-06 (below); `lr-run-agent` never does.

> [!check] Built in lr-run-flow, 2026-12-06
> `lr-run-flow` parks and resumes. Claude's call (D4), open to Alex's review; the rules are in [[Run Flow Reference#Stop one run, pause and park]], and the build in [[Run Engine Gaps Handoff]]. It is not the diagram above, which waits on a worker and a `questions` table:
> - **When.** The broker holds an agent's question open, and each open batch has a 20 minute timer (`PARK_AFTER_MS` in `cli/src/flow-exec.ts`, overridable in a test with `parkAfterMs`, the built form of `VIBE_ASK_TIMEOUT_MS`). When one runs out, the broker answers every batch, now and later, `{ status: "no_answer_yet", instruction }`, with the instruction *"No answer yet. Write what you have done and what is left to <notes file>, then end your turn. You will be resumed with the answers."* The notes file is `.parked/<NNN>-<step>.md` in the artifacts folder. The agent has 2 minutes (`PARK_GRACE_MS`) to end its turn before the host stops it.
> - **Park.** The run ends with its questions, its notes path and its session id. Its questions are those on screen and those queued behind them, as one batch; an id that repeats an earlier one is numbered (`colour-2`). The engine records them on the run (`parked`), leaves the step `running`, and the host prints `-- <step> parked: its question waits for you; nothing runs or bills meanwhile`. The run is spent, not wasted, holds no queue slot and bills nothing. The questions are asked again in the terminal and on the runs page, under `-- <step> asks:`.
> - **Also park.** **Stop**, **Pause**, Ctrl+C, an over-budget stop and the desktop app quitting park a waiting agent the same way, rather than cutting it off. A flow that ends paused with such a run prints `-- waiting for an answer: <steps>`, and `--resume` asks the question again.
> - **Resume.** The answer ends the wait: the engine starts a new run of the same attempt (`resumes` names the parked run) with the answers recorded. It forks the parked session (`RunSpec.resume = { sessionId, fork: true }`) when the provider has `resume_fork`, the session id is known and the run is not in a Docker container, which took the session with it. Otherwise it is a fresh run, a context replay: the whole prompt, a pointer to the notes file and the answers. A fork gets only the answers (`Your questions have been answered:`, a line each, `Carry on where you left off.`), the output paths and the closing line, since the session has the rest, so the backlog's rule that a resume repeats the outputs holds. Memory recall still runs and prints its line, but a forked prompt does not carry what it recalled.
> - **Not parked.** An approval question (a Trusted project's *ask before edits*) never reaches the broker, so it is never parked. A manual step is a person's question already.
> - **The race.** An answer that arrives while the run is still parking is dropped, and the question is asked again once the run has parked. The backlog's fix would re-check and resume; this one makes the person answer twice.
> - **Not checked.** Park and resume have run only against scripted agents, not a real Claude or OpenCode, and Claude's cost after a forked resume is unchecked ([[Cost And Control Open Questions]] #16). See [[Run Engine Gaps Handoff]].

## Resume must carry the contract

> [!bug] Backlog Story 3.2
> *"Resume prompt must repeat the requires/produces paths, not only the answers."* `03` §6 repeats it under *Genericize*.

Without fork support (`resume_fork` capability), *"park/resume falls back to **context-replay** (re-inject requires/produces + answers into a fresh prompt — which the spec already does anyway)"* (`01-ports.md`). v1 is Claude-only (Capability Library **D1**, [[Capability Library Decisions]]), so by the PRD every v1 resume forks. The build went further: OpenCode was built on 2026-10-18 as a second provider, and both adapters can fork ([[Agent Providers Open Questions]] #38). Provider detail: [[Session Resume And Context Replay]].

> [!warning] Fork, or prompt replay?
> Not every source treats replay as the fallback. The drawio card *Advance modes* reads *"wait for answers (park / resume via prompt replay)"*. The architecture README lists *"Park/resume via prompt replay"* as the HITL primitive, and `04` §9 allows either: *"resume (`--resume --fork-session`, or context-replay)"*. PRD §9 forks (`--resume <claude_session_id> --fork-session`); the drawio harness says only *"resume with --resume"* and doesn't say whether it forks. See [[Human In The Loop Open Questions]] #38.

What else a resume carries is not stated: whether memory recall runs again ([[Memory Open Questions]] #10), where a sandboxed run's CLI session is kept between containers ([[Sandboxing Open Questions]] #18), and how the resumed run's cost relates to the parked one ([[Cost And Control Open Questions]] #16). See [[Human In The Loop Open Questions]] #42.

## The race

> [!bug] Backlog Story 4.2
> *"Race: answer arrives while the process is still exiting → `maybeResume` sees `running` and skips, then completion marks the step done without the agent ever seeing the answers. Make completion re-check 'answers arrived after last poll' and resume instead."* `04` §9 calls this *"the race fix"*.

## What waiting costs

> [!important] *"a parked run is not billing you."* — inbox guide
> *"When an agent asks, it saves its place and lets go of its worker. Leaving the inbox full costs calendar time and a worker slot's worth of throughput — not money."*

The guide's state strip reads: *asked a batch, or just one* → (*billing stops*) → *parked · slot released · $0/min* → *escalated · posted to chat* (after *10m, no answer*) → *answered · the run resumes*. A bypass arrow runs straight from *asked* to *answered*: *"answer it before the timer and it never escalates"*. The monitor guide: *"Answering is free; stopping is not. A run that asks you a question saves its place and stops billing while it waits"*. Task detail logs it as *"? asked you 2 questions — paused, billing stopped"* then *"✓ resumed with your answers"*.

> [!warning] When does the run let go?
> The mockups park the moment the agent asks. The monitor guide: *"It saved its place and let go of its worker — from this moment it costs nothing to leave it waiting"* (*"billing stopped, slot released"*). The task-detail guide: *"A run that asks you a question saves its place and stops billing"*. The PRD holds the tool call open for up to 20 minutes first, so the process and its worker slot stay busy that long. The feature map agrees with the PRD (*"If you don't answer within a while, the agent saves its place"*). See [[Human In The Loop Open Questions]] #5.

## In a sandbox

The broker path is the same on every tier: the shim talks to the broker over a per-run unix socket, `data/sock/<run_id>.sock`, bind-mounted into a sandbox as `/run/lr/ask.sock` (PRD §9, §11.1). *"The artifact-file exchange ("Blocking and parking" below) remains the fallback for a provider without MCP."* (PRD §9), so the PRD ties the file exchange to the sentinel's *"Write your current state to <artifact path>"*. Backlog decision **D9** still reads *"Artifact-file park/resume by default"*. See [[Ask User MCP Server]], [[Host-Side Brokers]] and Open Questions #9.

## Related

- [[Ask User MCP Server]]
- [[Question Lifecycle]]
- [[Question Batches]]
- [[Human In The Loop Runtime]]
- [[Session Resume And Context Replay]]
- [[Life Of One Step]]
- [[Waiting And Escalation]]
- [[Run Engine Gaps Handoff]]
