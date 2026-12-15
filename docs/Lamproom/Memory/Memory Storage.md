---
tags: [lamproom, memory, storage]
module: Memory
---

# Memory Storage

Project memory lives in the `memories` table of `<data>/lamproom.db`, which no box can write. Where memories would live under Mem0:

| Adapter | Memories live in | Lamproom keeps | Source |
|---|---|---|---|
| `mem0` | Mem0's *"local vector store + SQLite history"* | settings, `run_memories` | `09` |
| `mem0-cloud` | Mem0's managed platform | settings, `run_memories` | `09`, out of scope (PRD §17) |

## Mem0, when it comes

*"**Self-hosted OSS is the default** (local vector store + SQLite history) — it keeps Lamproom local-first: your machine, your repos, your keys, no new service to depend on."* (`09`)

The drawio places a *Mem0 OSS server (later)* container *"on lr-memory, reachable from the host only, never from the sandbox"*. `lr-memory` appears only on that card; no other source defines the network.

## What never leaves the machine

| Rule | Source |
|---|---|
| *"nothing about how you work leaves your laptop"* | feature map §21 |
| *"Self-hosting keeps the whole store local."* | `09` |
| *"memory adds nothing to the sandbox egress allowlist"* | PRD §11.2 |
| Mem0 cloud is the only adapter that *stores* memories off the machine (inferred; extraction text may still leave with self-hosted `mem0`, see below). PRD §17 puts it out of scope: *"The Mem0 managed cloud platform is out of scope for v1"* (emphasis dropped) | PRD §17 |

With `mem0`, the extraction model is called by the Mem0 server, so whatever text it extracts from goes to that model's provider (inferred; no source names the extraction model or its endpoint).

## Backup and lifetime

No source covers backing up or exporting memories, or migrating them between adapters (`local` → Mem0). See [[Memory Open Questions]] #18.

## Related

- [[Memory Data Model]]
- [[Mem0 Adapter]]
- [[Memory Index]]
