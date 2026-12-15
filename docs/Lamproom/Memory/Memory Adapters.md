---
tags: [lamproom, memory, adapter]
module: Memory
---

# Memory Adapters

Four adapter ids sit behind the [[MemoryStore Port]]: `id: 'mem0' | 'mem0-cloud' | 'local' | 'none'` (`memory-store.ts`, `01-ports.md`, `09-memory.md`). None is built as an adapter. The store `local` describes exists as `packages/cli/src/memory.ts`, for the project scope, without the port or an FTS5 index, and memory switched off stands in for `none`.

## Side by side

| Adapter | What it is | Extraction / contradictions | Extra infrastructure | Status | Note |
|---|---|---|---|---|---|
| `mem0` | Self-hosted [Mem0](https://github.com/mem0ai/mem0) OSS | Yes: *"Mem0 adds fact extraction and contradiction resolution"* | *"an extraction model's spend and a vector store"*; drawio: a Mem0 OSS server container | Later | [[Mem0 Adapter]] |
| `mem0-cloud` | The Mem0 managed platform | Yes | A hosted service | Out of scope for v1 | [[Mem0 Adapter]] |

Wording from PRD §11.2 unless marked.

## Build order

```mermaid
flowchart LR
  N["none (default)"] --> L["local: SQLite FTS5 (first)"] -- "only once local memory pays off" --> M["mem0, self-hosted (later)"] -. "shared/remote tier" .-> C["mem0-cloud (not v1)"]
```

PRD §11.2: *"Three adapters, in build order: `none` … `local` … Mem0, later and self-hosted. Adopt it only once the cost and inbox views show `local` memory paying off and recall quality is what limits it."*

`09-memory.md` recommendation 1: *"**Adapter = `local` first** (an FTS5 table in `lamproom.db`: no embeddings, no extraction model, no extra container), default `none` until the first flow opts in. Move to self-hosted Mem0 only when the cost and inbox views show memory paying off and recall quality is the limit."*

## Choosing one

The setting is the adapter: *"the adapter (`none` / `local` / self-hosted Mem0 / Mem0 cloud), its endpoint or key ref"* (PRD §13). See [[Memory Settings]]. PRD §13 offers Mem0 cloud, which PRD §17 puts out of scope for v1.

## Related

- [[MemoryStore Port]]
- [[Mem0 Adapter]]
- [[Memory Index]]
