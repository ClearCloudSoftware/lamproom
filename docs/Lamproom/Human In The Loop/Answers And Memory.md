---
tags: [lamproom, human-in-the-loop, memory]
module: Human In The Loop
---

# Answers And Memory

> **Remember your answers** — When you answer a question in the inbox, or reject a step with a reason, Lamproom remembers it. The next task doesn't ask you the same thing again — the screen you live in gets quieter over time. — feature map §21

Project memory, off by default, does part of this: once a run ends done, the options you picked when an agent asked (yes/no and select answers) and the note you wrote on a manual step become notes of the project, recalled by keyword into the next run's prompt, part 7 (`packages/cli/src/memory.ts`). A typed answer (text or number) is never kept, since an agent can ask for anything, a token or a password included; neither is a gate's decision or a send-back reason; and `project` is the only scope.

## Why answers matter most

> [!quote] `09-memory.md`
> *"A single-user tool has one `user` scope — which is what makes the user-memory the highest-leverage of the four: answer a preference once, and it stops surfacing in the inbox."*

The problem it fixes: *"the inbox re-asks questions it has effectively answered before"* (PRD §11.2). `09` puts it as *"the operator answers the same kind of question in the inbox again and again, because no run remembers the last answer."*

## The scopes answers were meant for

PRD §11.2 names the `user` scope *"standing prefs + recurring decisions — the single highest-leverage one"*. None of these three scopes is built ([[Memory Scopes]]).

| Scope (`09`) | Holds | Written from |
|---|---|---|
| `user` | *"recurring answers"* | *"answered questions (§9), rejections"* |
| `agent` | *"questions `/grill-me` has settled"* | *"that agent's own run outputs"* |
| `task` | *"why attempt 1 failed"* | *"each run in the task"* |

Commit in full: [[Memory Commit]] and [[User Memory Scope]].

## Proof and measurement

- M9: *"a preference answered once in the inbox is recalled into the next task and not asked again"* (PRD §14). Acceptance: *"With memory enabled, a preference answered in the inbox is recalled into the next task's run and not asked again"* (§16).
- *"memory earns its place only if wasted spend and inbox repeats fall — both already have meters (§12, the inbox)."* (`09`). `06` §12: *"fewer repeated inbox questions"*. The feature map: *"the inbox gets lighter — and both show up on the cost view and the inbox, so you can tell whether it's earning its keep"* (§21), and *"the inbox stops re-asking settled questions"* (*Across everything*). No inbox-repeats counter exists in the mockup, which has only *answered today* and *from chat* ([[Memory Open Questions]] #25; [[Measuring Memory Payoff]]).
- Feature map §21 ❓: *"just *your* preferences (the cheapest win), or project memory too?"*
- The only place a mockup shows recalled memory is the task-detail aside *carried in from memory*. Its `you` line, *"Prefers vitest; never suggest jest for this repo."*, is not shown as one of your answers ([[Memory Carried Into A Task]]).
- Idea: *"a shared team memory … so a question answered once helps everyone instead of just the person who answered it."* (feature map §21)

> [!note] Undo and memory
> If the undo window is kept ([[Answering Rules]]), an answer could be undone after memory has committed it. Backlog D2 recommends web-side undo *"only while no agent is waiting"*, which keeps an undo away from a run that already has the answer. No source covers undo after a memory commit. See [[Human In The Loop Open Questions]] #16 (same as [[Memory Open Questions]] #16).

## Related

- [[Answering Rules]]
- [[User Memory Scope]]
- [[Measuring Memory Payoff]]
- [[Memory Carried Into A Task]]
