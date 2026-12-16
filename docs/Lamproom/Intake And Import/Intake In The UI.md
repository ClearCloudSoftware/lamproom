---
tags: [lamproom, intake-and-import, ui, board]
module: Intake And Import
---

# Intake In The UI

The board (`app/projects/tasks-board.tsx`) moves a card only from its sheet's *Move to* row: there is no drag and no keyboard model. Imports start from Settings → Task source and the new project wizard, and **Start** on a card opens New run for it. What follows is the drag and keyboard design. There is no v3 mockup of the board; the only drawing of it is the old v1 design handoff (`docs/old/design/`, artboards 1b and 1c).

## The board's two intake columns

> *"Columns come from the project's active flow ordered by `board_order`, prefixed by fixed `Backlog` and `Todo` columns and suffixed by `Done`."* — PRD §13

| Rule | Source |
|---|---|
| *"Drag is enabled only between Backlog and Todo — everything downstream is driven by the engine, and dragging there would lie about what the system does."* | PRD §13 |
| *"Native HTML5 drag only Backlog ↔ Todo; Todo drop target only while dragging."* | backlog 2.2 (**PRD**) |
| *"Only Backlog → Todo is draggable. Everything downstream is engine-driven. Make that legible so I don't try to drag a card and wonder why it snapped back."* | old brief §2 |
| *"Only Backlog → Todo (either direction)."* *"Prefer making the affordance absent over letting a drag snap back."* | old handoff, *Drag* |
| *"Columns come from the flow / Backlog + Todo fixed in front, Done at the end."* | drawio *Lamproom ideation* |
| *"Drag only Backlog ↔ Todo / Everything downstream is engine-driven; dragging there would lie about what the system does."* | drawio *Lamproom ideation*; *Harness architecture*: *"drag only Backlog ↔ Todo"* |
| *"Drag limited to Backlog↔Todo — downstream is engine-driven and dragging there would lie."* | `02` §4 |
| *"You can drag cards between Backlog and To do, but not further"* | feature map §5 |
| *"Columns: Backlog, Todo, flow steps by `board_order` …, Done."* (**PRD/NEW**) | backlog 2.2 |

### Marks (old handoff)

| Element | Mark |
|---|---|
| Draggable card (Backlog/Todo) | border *"**dashed** `#2e2e33`"*; state marker a *"2px-radius square outline, not a circle"*; *"A `⠿` grip top-right; meta reads `Backlog` / `drag → Todo`. No cost, no progress"* |
| Why it matters | *"The dashed border + grip + square marker are the *only* things that say "you can drag this". Engine-driven cards are solid-bordered with round dots and never respond to drag."* |
| Column header | *"either `⠿ drag` (Backlog, Todo) or `engine`"* |
| Drop target | *"Todo shows the **drop target**: a 44px dashed accent box … reading `drop to queue` in 10px mono accent. It only appears while dragging."* |
| Flow strip | *"the fixed columns are `#18181b` on `#2e2e33`"* |

The handoff's colours are the dark ones (PRD §13: *"Dark-first, dense, keyboard-friendly."*); its artboard 1f is a light variant with the tokens inverted. The drawio *Harness architecture* tech card has moved to *"shadcn/ui + Tailwind (light, zero radius, IBM Plex)"*, so the colours will change; the shapes (dashed, grip, square marker) are what carry the meaning.

## Accessibility

Backlog 9.4 (**BUG**): *"keyboard equivalent for promote/demote"*. No key is named.

## On other screens

| Screen | What it shows of intake |
|---|---|
| Monitor (`monitor.html`) | A **backlog** count in the pipeline readout and the status bar: tasks with no runs (`TASKS.filter(t => !runsOf(t).length)`). No backlog column, no drag ([[Monitor Open Questions]] #24) |
| Task detail (`task-detail.html`) | **Send to backlog** action |
| Projects list (PRD §13, no mockup) | *"Cards with task counts by status"*, so backlog counts show there |

## Related

- [[Intake And Import Index]]
- [[Board Projection]]
- [[Task Actions]]
