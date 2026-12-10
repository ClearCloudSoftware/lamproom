---
tags: [lamproom, task-detail, storage]
module: Task Detail
---

# Task Storage On Disk

Where a task's state lives. The drawio *Logical components* page has two stores: **Database** (*"flows, tasks, steps, runs, questions, costs"*) and **Disk** (*"worktrees, artifacts, skills, session logs"*).

## Layout

```text
data/
  lamproom.db                     # SQLite: tasks, step_instances, runs, run_events, artifacts, questions …
  runs/<run-id>/args.json          # final CLI args snapshot (PRD §7)
  runs/<run-id>/spec.json          # resolved RunSpec + raw stream, "replayable at $0" (drawio; 03 §6 idea)
  sock/<run-id>.sock               # ask-user broker socket (PRD §9)

<repo>/
  .vibe-worktrees/task-<id>/       # the task's worktree, branch vibe/task-<id> (PRD §11)
    .vibe/task-<id>/               # the task's artifacts (PRD §6)
      01-research_brief.md
      02-questions.json
      02-answers.json
      03-plan.md
      …
      08-summary.md
    <the project's files, edited on the task's branch>
  .lamproom/skills/<plugin>/<commit>/   # capability store, gitignored (Capability Library D5), mounted read-only
```

Paths from PRD §3 (`data/lamproom.db`), §6, §7, §9 and §11, the drawio *Harness architecture* page, and for the skills store PRD §13 (*"gitignored, one dir per commit"*) and [[Capability Library Decisions]] D5. *Mounted read-only* is from PRD §11.1. See [[Task Workspace]] for the three competing worktree schemes and [[Task Artifacts]] for artifact naming.

> [!warning] The shipped code differs
> None of the run files under `data/` is written yet (2026-10-22): there is no `args.json`, `spec.json` or `run_events` table, because the runner is not built. The one run record today is `pnpm lr-run-agent`'s log, `runs/<stamp>-<adapter>.jsonl`, whose `start` line holds the `RunSpec` as launched and whose `event` lines hold each event with its `raw` native message. Its broker socket is `ask.sock` in a `/tmp/lr-*` folder, deleted when the run ends. See [[Agent Providers Storage]].

## What lives where

| Thing | Store | Why (source) |
|---|---|---|
| Task, instance, run rows, costs | SQLite | *"the only shared state: opened by apps/web and apps/worker only, never from a sandbox"* (drawio) |
| Run event stream | SQLite `run_events` (+ raw line) | the SSE tails it across processes (PRD §7) |
| Artifacts | files in the worktree; DB rows are pointers | *"Real files, not hidden in a database"* (feature map §15) |
| Code changes | the worktree, on the task branch | — |
| Recalled memories | `memories` table (local adapter) or Mem0 | PRD §11.2 |

## Lifetimes

| Thing | Lives until | Source |
|---|---|---|
| Worktree and branch | you clean up (the branch too, by the guide's account) | PRD §11; guide |
| Artifacts | the worktree goes (they are inside it). A copy of what the run ended with stays in the run's own folder (`<run folder>/artifacts/`), until that folder is deleted | PRD §6; see the note below |
| Sandbox container | the end of the run | *"One container per run/attempt, destroyed on completion"* (`08`) |
| DB rows | the task row is deleted (`ON DELETE CASCADE`) | PRD §5 |
| Pinned capability commit dir | no non-terminal task pins it and it is not the installed commit | [[Capability Library Decisions]] D11 |

> [!check] Cleanup keeps a copy (decided 2026-12-09)
> Artifacts live inside the worktree, and **Clean up workspace** removes the folder. When a run ends, Lamproom copies its artifacts into the run's own folder in `runs/` (`<run folder>/artifacts/`), and the run page and the Artifacts page read that copy once the worktree is gone (or its artifacts folder is empty). The copy keeps each file's modified time, and a file the agent deleted after an earlier copy is removed from it at the next one, but only while the live folder still holds files: a cleaned-up or empty folder leaves the copy whole. Two edges: a file the agent replaces with a link is not copied, so its kept copy goes at the next copy too; and if you create the task's workspace again by hand at the same path before resuming a run (a resume after a cleanup is otherwise refused with `folder not found`), the new artifacts folder holds only the files the resumed steps write, so the next copy drops the earlier steps' kept files. Runs that ended before the copy existed show as lost. See [[Task Detail Open Questions]].

## Related

- [[Task Detail Index]]
- [[Task Workspace]]
- [[Task Artifacts]]
- [[Capability Storage On Disk]]
