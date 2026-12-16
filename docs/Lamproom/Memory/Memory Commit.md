---
tags: [lamproom, memory, behaviour, commit]
module: Memory
---

# Memory Commit

Commit is built for the project scope: once a run ends done, lr-run-flow saves notes from its agent steps' `summary` and `review` artifacts, the choices a person made and the notes written at manual steps (`runNotes` in `packages/cli/src/memory.ts`). What the design adds is a commit per scope.

## Which scope gets what

`09-memory.md` gives each scope its sources:

| Scope | *Written from* |
|---|---|
| `user` | *answered questions (§9), rejections* |
| `project` | *summaries, review notes, research briefs* |
| `agent` | *that agent's own run outputs* |
| `task` | *each run in the task* |

> [!example] Proposal (not in the sources)
> One `write()` per scope per successful run, each with the subset that table names: answers → `user`; `summary`, `review` and `research_brief` artifacts → `project`; the run's declared outputs → `agent`; the outcome and any review → `task`. The sources do not say whether one artifact may go to several scopes, how `user` is told apart from `project` (*"Prefers vitest … for this repo"*), or who writes rejections. See [[Memory Open Questions]] #11, #12.

PRD §11.2 also lists *"the outcome it set"* among a commit's inputs; nothing commits an outcome today.

## Open

| Question | # |
|---|---|
| What content goes to which scope | 11 |
| Rejections are human actions, not runs | 12 |
| Failed runs commit nothing, yet the mockup remembers one | 13 |
| When the task scope commits | 15 |
| Undoing an answer after commit | 16 |

Numbers refer to [[Memory Open Questions]].

## Related

- [[Contradictions And Freshness]]
- [[Memory Trust Boundary]]
- [[Answers And Memory]]
- [[Memory Index]]
