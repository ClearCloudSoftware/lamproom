---
tags: [lamproom, memory, overview]
module: Memory
---

# Memory Overview

Project memory is built: a project's runs carry notes from one run to the next (`packages/cli/src/memory.ts`). The rest of the design is not.

## Purpose

Lamproom is *"a **dataflow** system with a deliberate hole in it: state lives *inside* a task and dies with it"* (`09-memory.md`). Project memory closes the first gap `09` names, *"A second task on the same repo re-learns its conventions."* These stay open:

- *"The operator answers the same kind of question in the inbox again and again, because no run remembers the last answer."* Project memory keeps only the choices a person made, and recalls them only in the project they were made in. The `user` scope closes the rest.
- *"The `researcher` agent re-reads the architecture every time."* The `agent` scope closes it.
- *"A **rework loop** (attempt 2, 3) re-derives why attempt 1 failed from the artifacts alone."* The `task` scope closes it.

(all `09-memory.md`)

It is a cost feature as much as a quality one: *"That re-derivation is not free — it is tokens, and a slice of it is exactly the **wasted spend** the cost view (§12) exists to attack. Memory turns "start cold, re-learn, re-ask" into "start warm": it is a spend-*control* feature as much as a quality one."* (`09-memory.md`). Nothing measures that yet: see [[Measuring Memory Payoff]].

## Still to build

| Function | Summary | Note |
|---|---|---|
| The port | `MemoryStore`, with `none`, `local` and Mem0 adapters | [[MemoryStore Port]], [[Memory Adapters]] |
| Three more scopes | user, agent, task | [[Memory Scopes]] |
| Keep memory true | Supersede on contradiction (Mem0) | [[Contradictions And Freshness]] |
| Audit | `run_memories` records what was recalled into each run | [[Memory Data Model]] |
| Prove it pays | Memory spend tagged apart; wasted spend and inbox repeats should fall | [[Measuring Memory Payoff]] |

## Design principles

| Principle | Source wording |
|---|---|
| Don't build a memory engine | *"Lamproom never diffs memories by hand — that is the entire reason to take a memory layer off the shelf rather than grow tables."* (`09-memory.md`) |
| Local-first | *"Memory is self-hosted by default, right next to your repos and keys — nothing about how you work leaves your laptop."* (feature map §21) |
| Host-side | *"Neither happens *inside* the agent process — the **runner brokers both**"* (`09-memory.md`) |
| Pays for itself, or it's off | *"if it doesn't move them, turn it off."* (`09-memory.md`) |

## Related

- [[Memory Index]]
- [[MemoryStore Port]]
- [[Memory Roadmap]]
