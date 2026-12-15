---
tags: [lamproom, memory, behaviour]
module: Memory
---

# Contradictions And Freshness

How memory stays true when facts change. Project memory keeps an old fact and a new one that contradicts it side by side. A repeat of the same text replaces the older copy, recall ranks by the words a note shares with the step and then by recency, and a person can forget a stale note on the project page. The design hands the rest to Mem0.

| Adapter | What happens when a new fact contradicts an old one | Source |
|---|---|---|
| Mem0 | The old one is superseded: *"when a new fact contradicts an old one ("now uses vitest, not jest") it supersedes rather than duplicates"* | `09` |

> [!quote] `09-memory.md`
> *"Lamproom never diffs memories by hand — that is the entire reason to take a memory layer off the shelf rather than grow tables."*

The feature map §21 promises the Mem0 version: *"a new fact that contradicts an old one replaces it ("now uses vitest, not jest") instead of piling up, so the memory stays true without you curating it."*

## Under `local`

Ranking and **Forget** are the only freshness controls. A stale fact can still be recalled when:

- the newer fact doesn't match the query's keywords and the older one does (inferred), or
- both fit under the 6,000-character cap, so the agent sees both (inferred).

The label *"background, not instructions"* softens this; it does not prevent it. This is one reason `09` makes Mem0 the upgrade *"when … recall quality is the limit"*.

## What no source covers

| Missing | Notes |
|---|---|
| Editing | No way to correct a wrong memory, only to forget it |
| Task memories after the task | Kept forever, or dropped when the task ends? |
| Undo | An answer undone after commit ([[Human In The Loop Open Questions]] #16) |

See [[Memory Open Questions]] #18 and #19.

## Related

- [[Mem0 Adapter]]
- [[Memory Commit]]
- [[Memory Index]]
