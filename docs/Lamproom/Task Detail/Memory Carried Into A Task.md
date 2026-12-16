---
tags: [lamproom, task-detail, behaviour, memory]
module: Task Detail
---

# Memory Carried Into A Task

Project memory exists, off by default: it is recalled before each run, up to 6,000 characters (`packages/cli/src/memory.ts`). The `user`, `agent` and `task` scopes and the aside's block are not built.

The aside's **carried in from memory** block shows what the task started with. The guide's region 5: *"what memory it started with"*.

## On the screen

| Tag | Line |
|---|---|
| `you` | *Prefers vitest; never suggest jest for this repo.* |
| `project` | *Auth lives in src/auth; sessions are Redis-backed with a 14-day refresh window.* |
| `task` | *Attempt 1 died on an egress denial — npmjs.org is now on this step's allowlist.* |

## Gaps

- **Per task or per run?** Recall is per run, so different steps see different memories. The aside shows one list for the whole task. `run_memories` could fill a per-run view in the story row (a suggestion; [[Memory API And Routes]] proposes a task-level union for the aside). Same as [[Memory Open Questions]] #9.
- **The `agent` scope is missing** from the mockup's three tags, and the tag `you` is not a scope name: the PRD and `09` call that scope `user`.
- **When memory is off**, no source says whether the block is hidden or shows an empty state.
- **The `task` line is mid-task.** *"Attempt 1 died on an egress denial"* was written during this task, so it was not *carried in*. It reads as task-scope memory created by attempt 1 and recalled into attempt 2. But memory commits only after a run succeeds (PRD §7: *"after a success the runner also `write()`s"*; PRD §11.2: *"Commit, after a run succeeds"*), and attempt 1 failed. See [[Memory Open Questions]] #13 and [[Task Memory Scope]].

## Related

- [[Task Detail Index]]
- [[Questions Within A Task]]
- [[Memory In The UI]]
