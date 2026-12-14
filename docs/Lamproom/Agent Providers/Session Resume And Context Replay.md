---
tags: [lamproom, agent-providers, behaviour, sessions]
module: Agent Providers
---

# Session Resume And Context Replay

How a parked run continues, and how that depends on the provider.

> [!info] Built in `lr-run-flow` since 2026-12-06
> `lr-run-flow` parks an agent whose question waits 20 minutes and resumes it with the answers (see *As built in lr-run-flow* below, and [[Run Engine Gaps Handoff]]). Its broker sends the `no_answer_yet` reply (`AskReply` in `core/src/hitl/question.ts`), and the resume race below is not fixed: an answer that arrives while the run is parking is asked again. `lr-run-agent` does not park: both adapters lift their MCP time limits, so its question waits for its answer indefinitely ([[Run Agent CLI Decisions]] R20). Built on the adapter side since 2026-10-22: provider-reported session ids, and resume with or without a fork in both adapters (below).

## The durable primitive

`04` §9: *"the fundamental protocol is not MCP. It is: agent emits a `questions` artifact → engine **parks** the run → human answers → engine **resumes** with an `answers` artifact in context."* Underneath, *"park (write state, exit) + resume (`--resume --fork-session`, or context-replay) is the durable primitive"*. The architecture README calls it *"a provider-agnostic HITL primitive hiding under the MCP sugar"*.

## Ways to resume

The design names two ways. The port also allows a third, a resume without `fork` (`fork` is optional); no source says when to use it.

| Path | When | How | As built |
|---|---|---|---|
| **Fork the session** | provider has `resume_fork` | `RunSpec.resume = { sessionId, fork: true }`; Claude: *"resumes with `--resume <claude_session_id> --fork-session` and a prompt containing the answers"* (PRD §9) | Both adapters. Claude: the SDK's `resume` and `forkSession`. OpenCode: `session.fork`, then the run's permission rules are re-applied, because a fork drops them |
| **Continue in place** | not stated | `RunSpec.resume = { sessionId }`, without `fork` | Both adapters. Claude: `resume` without `forkSession`. OpenCode: prompts the same session again, after re-applying the run's permission rules, because the session keeps the old run's |
| **Context-replay** | provider lacks `resume_fork` | *"re-inject requires/produces + answers into a fresh prompt — which the spec already does anyway"* (`01-ports.md`) | `lr-run-flow` (2026-12-06), for a run in a Docker container or with no session id, though both adapters can fork |

As built (2026-12-06), `lr-run-flow` passes `resume` with `fork: true` for a resumed parked run (see *As built*); `lr-run-agent` still has no resume setting. Tests cover the Claude option mapping (with a fork) and OpenCode's fork against a fake server. No test covers OpenCode's plain resume.

```mermaid
sequenceDiagram
  participant R as Runner
  participant P as AgentProvider
  participant H as Human
  R->>P: launch(spec)
  P-->>R: system {sessionId}
  Note over P: no_answer_yet after 20 min →<br/>agent writes state, exits
  R->>R: run = parked, step = awaiting_answers
  H->>R: last required answer
  alt has resume_fork
    R->>P: launch(spec + resume {sessionId, fork})
  else no resume_fork
    R->>P: launch(fresh spec, answers + requires/produces re-injected)
  end
```

> [!important] The resume prompt repeats the paths
> *"Resume prompt must repeat the requires/produces paths, not only the answers."* (backlog Story 3.2, **BUG**; `03` §6). This is also why `01-ports.md` can say context-replay is something *"which the spec already does anyway"*.

PRD §9 on why parking beats waiting: *"This is more robust than trying to hold a session alive for hours."* `lr-run-agent` waits: the session stays alive until the question is answered (R20). `lr-run-flow` parks after 20 minutes (2026-12-06).

## As built in lr-run-flow (2026-12-06)

Claude's call (D4), open to Alex's review. The run that picks up a parked one (`execAi`, `cli/src/flow-exec.ts`) chooses between the two built ways:

| Where the parked run ran | Resume | Why |
|---|---|---|
| This machine (Trusted), with a session id | Fork: `resume = { sessionId, fork: true }`, when the provider has `resume_fork` | The session file is still there |
| An OpenSandbox box, with a session id | The same fork, in the box | The box keeps the session while it lives (the box lasts 24 hours unattended; once it has expired, the connection fails before any step starts, so no replay can follow) |
| A Docker container (`runtime: docker`) | Context replay: a fresh run | The container, and the session with it, is gone |
| Any run with no session id recorded | Context replay | Nothing to fork |

The session id is the one `agent.sessionId` resolved while the parked run ran; it is saved on the run's `parked` record. A fork's prompt is the answers, the output paths, the closing line and the run's note, if it has one. A replay's prompt is the whole task, a pointer to the notes the agent wrote to `.parked/<NNN>-<step>.md`, and the answers, so the replay does carry the requires and produces paths. Recalled memory goes into a replay's prompt as in any run; a fork's prompt leaves it out, since the session already had it. The resumed run takes a slot in the run queue like any other. Context replay is the fallback the design names, and here it is the only path in Docker, because nothing keeps the session.

A parked run is forked only on its first pick-up. Any later pick-up of the same parked run replays, because a fork that failed once may fail the same way again: a person's **Retry** at the *run failed* gate of a resumed run (which carries the note typed with the Retry), and a restart that picks up a resume that was cut off. A replay is a fresh session with the whole task, the pointer to the notes, the answers and the note, as in Docker.

If the first pick-up's session is gone, the fork's CLI ends before it starts a session, with an error that is not a transient one, and it spent nothing. The host then prints `-- <step>: it could not start on its earlier session (<error>); it starts over with your answers`, with the CLI's error, as a CLI that can't spawn or a server that fails before the first message ends the same way, writes a `replay` line to the step's log and launches once more, in the same run, as a replay: no new run and no gate. Not checked against a real Claude or OpenCode: that a fork of a missing session ends before its init event ([[Deferred Work#Real runs]]). If one sends init first, the fallback does not fire, and the person's Retry replays.

Not checked: that a real Claude or OpenCode parks and resumes as the scripted ones do, and what a Claude run costs after a forked resume, which may include the parked session's earlier turns ([[Cost And Control Open Questions]] #16).

## Session ids

- `AgentRun.sessionId` *"Resolves once the provider emits its session id (from system/init)"* (`agent-provider.ts`). The shipped port adds that it *"rejects if the run ends without one"*.
- PRD §7 passes `--session-id <generated uuid, stored as runs.claude_session_id>`: the runner chooses the id up front. [[Agent Providers Open Questions]] #5 decided on 2026-10-18 that the provider reports it instead:
  - Claude takes the id from the first `system/init`; the adapter passes no `--session-id`. A fork gets a new id.
  - OpenCode takes it from the session create or fork response, since the server chooses the id, and emits it as a synthesized `system` event. A plain resume reports the id it was given.
  - If no id arrives, `sessionId` rejects with the run's error, or with `run ended without a session id`.
- `02` §1 renames the column: *"Rename `runs.claude_session_id → agent_session_id`; add `runs.provider`."* PRD §5 keeps `claude_session_id`: [[Agent Providers Open Questions]] #16.
- `sessions` capability: *"a stable session id is reported"*.
- A fork starts a new CLI process with its own `result` and `total_cost_usd`. Whether the resumed run's cost adds to the parked one or already includes it is [[Cost And Control Open Questions]] #16. On OpenCode, the adapter subscribes to events only after the fork, so the cloned history does not count in the new run's events or usage. On Claude, whether a resumed run replays earlier messages was not checked ([[Provider Implementation Decisions]] C9).

## The resume race

*"answer arrives while the process is still exiting → `maybeResume` sees `running` and skips, then completion marks the step done without the agent ever seeing the answers. Make completion re‑check "answers arrived after last poll" and resume instead."* (backlog Story 4.2, **BUG**). Provider-neutral; it lives in the runner. See [[Ask Park And Resume]].

## Codex

Spike risk point (a): *"session/resume semantics vs Claude's `--resume --fork-session`"* (`01-ports.md`). Unresolved: [[Agent Providers Open Questions]] #19.

## Related

- [[Ask Park And Resume]]
- [[Capability Negotiation]]
- [[Prompt Assembly]]
- [[Claude Code Adapter]]
- [[OpenCode Adapter]]
- [[Codex Adapter]]
- [[Run Agent CLI Decisions]]
- [[Run Engine Gaps Handoff]]
