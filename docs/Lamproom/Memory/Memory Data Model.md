---
tags: [lamproom, memory, data-model]
module: Memory
---

# Memory Data Model

The `memories` table exists for the project scope (`memoriesTable` in `packages/cli/src/schema.ts`): `id`, `project_id`, `text`, `source` (JSON: the run, its step, the artifact or the question, the run's trust) and `at`, indexed by project, with no full-text index. What the other scopes, the audit and Mem0 need is below.

## What the sources define

| Thing | Columns / fields | When | Source |
|---|---|---|---|
| `memories` | `scope, scope_id, text, source_run_id, created_at`, with an FTS5 index | `local` adapter only | PRD §11.2 |
| `run_memories` | `run_id, memory_id, scope` | Optional; *"recording what was recalled into each run, for the audit trail"* | PRD §11.2, `09` |
| `settings` memory block | adapter id, endpoint / key ref, enabled scopes, recall limit, `max_recall_chars` | Always | PRD §11.2; see [[Memory Settings]] |
| Memory bucket | Memory's own token/API cost, tagged apart | When memory has spend | `06` §12, PRD §11.2; see [[Memory Cost Accounting]] |

With Mem0: *"Mem0 owns the memories (vector store + history)"* and *"No memory *content* is duplicated into SQLite."* (`09`). Only `settings` and `run_memories` remain on the Lamproom side.

## Types (port)

From `memory-store.ts`; see [[MemoryStore Port]] for the full listing.

```mermaid
classDiagram
  class MemoryScope {
    kind: user | project | agent | task
    projectId? agentId? taskId?
  }
  class MemoryHit {
    id: string
    text: string
    score: number
    scope: MemoryScope
    updatedAt: number
  }
  class RecallQuery {
    scopes: MemoryScope[]
    query: string
    limit?: number
  }
  class WriteInput {
    scope: MemoryScope
    content: MessageLike
    metadata?: Record
  }
  MemoryHit --> MemoryScope
  RecallQuery --> MemoryScope
  WriteInput --> MemoryScope
```

## How the pieces line up

| Port field | Built column | Gap |
|---|---|---|
| `MemoryScope.kind` | — | Every row is a project's; no scope column |
| `agentId` / `taskId` | — | Only `project_id`; `user` has no id |

> [!example] Proposal (not in the sources)
> ```sql
> CREATE VIRTUAL TABLE memories_fts USING fts5(text, content='memories', content_rowid='rowid');
>
> CREATE TABLE run_memories (
>   run_id    TEXT NOT NULL,       -- the run folder's name
>   memory_id TEXT NOT NULL,       -- a memories.id, or a Mem0 id
>   scope     TEXT NOT NULL,
>   PRIMARY KEY (run_id, memory_id)
> );
> ```
> The other scopes need `memories` to carry a `scope` (`'user'|'project'|'agent'|'task'`) and a `scope_id` (NULL for `user`) beside or in place of `project_id`. The FTS5 external-content form and the keys are inferred. `run_memories.memory_id` cannot be a foreign key, because under Mem0 the memory lives outside SQLite.

## Related

- [[Memory Storage]]
- [[Memory Settings]]
- [[Execution Data Model]]
- [[Memory Index]]
