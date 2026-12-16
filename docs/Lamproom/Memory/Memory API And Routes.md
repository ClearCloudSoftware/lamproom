---
tags: [lamproom, memory, api]
module: Memory
---

# Memory API And Routes

A project's memory has its routes: `GET` and `DELETE /api/projects/:id/memory` (list, forget all) and `DELETE /api/projects/:id/memory/:memoryId` (forget one), and `/api/settings` carries the on/off switch. The recall audit, the task-detail aside and the settings block have none.

*"The port is queried by the runner, never from a route"* (`01-ports.md`).

## What the screens would need

| Surface | Needs | Existing route |
|---|---|---|
| Settings memory section | Read and save the memory block | `/api/settings` holds only `memory: true` or `false` |
| Task-detail aside | Memories recalled into this task's runs | none; the task-detail API notes are in [[Task Detail API And Routes]] |
| `/costs` | The memory bucket | `GET /api/costs` has no such field; see [[Cost API And Routes]] |

> [!example] Proposal (not in the sources)
> ```
> GET  /api/runs/:id/memories        -- run_memories joined to text: "why did it think that?"
> GET  /api/tasks/:id/memories       -- union over the task's runs, for the aside
> ```
> All thin, per PRD §12: *"validate with zod, call a function in `packages/core`, return JSON."* The memories routes read `run_memories` and the adapter's text; under Mem0 that means the web process calling the store, which `01-ports.md` forbids for routes. Resolving that is part of [[Memory Open Questions]] #19.

No source proposes routes to search or edit memories. See #18 and #19.

## Related

- [[Memory In The UI]]
- [[Memory Settings]]
- [[Memory Index]]
