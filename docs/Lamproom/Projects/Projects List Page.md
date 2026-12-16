---
tags: [lamproom, projects, surface, page]
module: Projects
---

# Projects List Page

`/` exists: a card per project with its **runs** by status and what it spent in the last seven days (`app/projects/list.tsx`, `viewProjects` in `packages/cli/src/projects.ts`). The sources ask for **task** counts instead.

> **`/` — projects list.** *Cards with task counts by status and this week's spend.* (PRD §13)

> **A home screen listing your projects** — *The first screen shows each project as a card with how many tasks are in each state and how much you've spent this week.* (feature map §1)

## A card

| Element | Source | Detail |
|---|---|---|
| Task counts by status | PRD §13 | `tasks.status`: `backlog`, `todo`, `running`, `blocked`, `done`, `failed`, `cancelled` (PRD §5). Which of the seven appear is not stated. |

**Proposal** for the card layout, borrowed from the design handoff's board header (*"project name 14px/600 · `standard-flow · 8 steps` 11px mono · spacer · `14 tasks · $28.40 today`"*, handoff 1c): name, slug, default flow name and version, the status counts as a row of figures, the week's spend, and a link to `/p/[slug]`. Not in any source as a card. Listed in [[Projects Open Questions]] #12.

## Related

- [[Spend Rollups]]
- [[Cost Surfaces]]
- [[Projects API And Routes]]
