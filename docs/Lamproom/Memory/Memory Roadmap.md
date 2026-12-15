---
tags: [lamproom, memory, roadmap]
module: Memory
---

# Memory Roadmap

Project memory is built: the `project` scope, a `memories` table in `lamproom.db`, keyword recall into prompt part 7, commit after a run ends done, both host-side, off by default.

## v1 scope (PRD)

**M9 — Memory (optional, additive).** *"The `MemoryStore` port with the `local` SQLite adapter and a `none` no-op (default); Mem0 is a later adapter behind the same port. Recall injects the seventh prompt part before a run; commit writes the run's declared artifacts + answers to the store after a success; both host-side. Off by default; ships last because it depends on runs, questions, and artifacts already existing."* (PRD §14)

| In v1, not built | Source |
|---|---|
| `MemoryStore` port, `recall` + `write` | PRD §11.2, §14 |
| An FTS5 index on `memories` | PRD §11.2 |
| Four scopes (only `project` is built) | PRD §11.2 |
| Optional `run_memories` audit | PRD §11.2 |
| Memory section in settings (only an on/off switch is built) | PRD §13 |
| Memory spend tagged apart | PRD §11.2 |

Acceptance (PRD §16), partly met: *"With memory enabled, a preference answered in the inbox is recalled into the next task's run and not asked again"*. A choice is recalled into later runs of the same project; a typed answer is never kept, and nothing carries across projects.

## Designed beyond the PRD

| Design | Source |
|---|---|
| The Mem0 mapping (`user_id`, `agent_id`, `search`, `add`) | `09` |
| *"Why did it think that?"* trace from `run_memories` | `09` |
| Measuring payoff against wasted spend and inbox repeats | `09`, `06` §12 |
| The net figure on `/costs` | `06` §12, drawio |
| A Mem0 OSS server on `lr-memory`, host-only | drawio *Harness architecture* |
| The *carried in from memory* aside | `task-detail.html` |

## Later

| Item | Source |
|---|---|
| Self-hosted Mem0, *"only once local memory pays off"* | PRD §11.2, `09`, drawio |
| Injection scan (LLM Guard) *"before the next step or memory trusts them"* | drawio *Harness architecture* |

## Ideas

| Idea | Source |
|---|---|
| **A shared team memory**: *"a team could share a pool of standing decisions and conventions, so a question answered once helps everyone instead of just the person who answered it."* | feature map §21 💡 |
| Memory across tasks as a cross-cutting theme: *"self-hosted, off until you turn it on, and paid for only if it lowers cost"* | feature map *Across everything* |
| Agent/skill memory seen from the library | [[Capability Library Roadmap]] |

The team idea leans on the *Teams & collaboration* foundation (identities, a *who* on every answer) in the feature map's *Across everything*.

## Out of scope

| Item | Source |
|---|---|
| The Mem0 managed cloud: *"the later shared/remote tier, the same decision as a remote workspace"* | PRD §17, `09`, drawio D10 |
| Memory as a precondition for any run | PRD §17 |
| Lamproom diffing or reconciling memories itself | `09`, PRD §11.2 |
| The sandboxed agent talking to the store | `09`, `08` |

## Related

- [[Memory Open Questions]]
- [[Memory Adapters]]
- [[Memory Index]]
