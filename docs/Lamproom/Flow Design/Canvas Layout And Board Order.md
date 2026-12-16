---
tags: [lamproom, flow-design, layout, board]
module: Flow Design
---

# Canvas Layout And Board Order

The canvas layout is built: the designer lays a flow out from its routes, one column past the longest forward route to each step, with rework routes left out (`layout` in `app/flows/draft.ts`), and keeps no positions. The board's columns do not come from the flow: `app/projects/tasks-board.tsx` draws the fixed `STATUSES` (`packages/core/src/board.ts`). [[Task Types And Statuses]] (decided 2026-11-19) keeps the columns as the project's statuses and shows a run's steps as a flow bar on its card, so whether `board_order` still orders columns, or only that bar, is open.

## Board order

> **Columns come from the recipe** — A "Backlog" and "To do" column, then one column per step, ending in "Done." — feature map §5

| Rule | Source |
|---|---|
| `step_defs.board_order INTEGER NOT NULL` | PRD §5 |
| *"Columns come from the project's active flow ordered by `board_order`, prefixed by fixed `Backlog` and `Todo` columns and suffixed by `Done`."* | PRD §13 |
| *"`board_order` = layered topological order, `on_fail` edges ignored for layout."* | `02` §2 |
| *"`board_order` = layered topological order."* | backlog Story 5.1 |
| *"Columns: Backlog, Todo, flow steps by `board_order` (topological order from the graph, `on_fail` ignored), Done."* | backlog Story 2.2 |

Inference: an `on_fail` edge *"usually points *backwards*"* (guide), so ignoring them makes the graph acyclic and sortable. Not every one does — the mockup's `branch` preview draws a forward `fail` edge (`buildPreview()`). The engine already tells the two apart: only rework routes may loop, and forward routes, a forward `on_fail` included, always sort, so the routes to set aside are the rework routes (`isRework` in `packages/core/src/flow/flow.ts`), as the canvas layout does. The board is a projection: *"A card's column is derived from its furthest-advanced step instance."* (PRD §4)

### Parallel steps on the board

Layered order puts parallel steps (`build`, `tests`) in the same layer, but the board has one column per step. The monitor mockup's flow strip groups them: `COLS = [['research'],['plan'],['build','tests'],['review'],['summarize']]`, shown as `research→plan→build∥tests→review→summarize`. Tie-breaking inside a layer is not specified.

### Wide flows

The drawio card *8+ columns don't fit* (page *Lamproom ideation*): *"Horizontal scroll, but the columns that need me must stay findable. Jump-to-attention?"* The old design handoff: *"A real flow is 8 steps + Backlog/Todo/Done = 11 columns"* and *"The flow strip assumes ≤ ~14 columns."*

## Related

- [[Flow Design Screen]]
- [[Version Pinning]]
- [[Task Types And Statuses]]
