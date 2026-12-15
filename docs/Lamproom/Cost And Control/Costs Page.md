---
tags: [lamproom, cost-and-control, screen]
module: Cost And Control
---

# Costs Page

`/costs` exists (2026-12-08): spend per day over 7, 30 or 90 days, kept and wasted apart, the burn rate of the agents running now, today's spend, the wasted share, and the 50 costliest wasted step runs, for every run or one project (`app/costs/`, `packages/cli/src/costs.ts`; [[Running Agent Work#Cost]]). What it lacks is below. There is no mockup and no field guide for it.

## What it must show

PRD §13 asks for five rollups. Spend over time and wasted spend are built. These are not:

> - spend per step definition, so I can see what `/grill-me` actually costs me
> - spend per model and effort combination
> - cost per completed task, trended by flow version

The brief (§5) asks a question of only the per-step one: *"does the questioning step earn its cost?"* See [[Spend Rollups]].

## What the backlog adds

Story 8.1:

- *"tables per step def (by flow version), per model × effort (from `runs.model/effort`), wasted spend, cost per completed task by flow version."* (**PRD**)
- *"real `from`/`to`"* (**GAP**): the page offers fixed 7, 30 and 90 day windows only.

Acceptance: *"`/costs` shows spend per step definition and a separate wasted-spend figure"* (PRD §16); *"`/costs` per step + wasted."* (backlog 10.1). The wasted figure is built.

## What is missing

- How cost per finished task is "trended": by version number on the x-axis, or over time per version.
- Whether the memory bucket appears here. The drawio card *Pays for itself, or it's off* says *"memory's own cost is tagged apart, so /costs shows the net"*. `06` §12 only says the honest number is the net, without naming a screen.
- A drill-down from the new rollups to tasks or runs.

These are [[Cost And Control Open Questions]] #13.

## Related

- [[Spend Rollups]]
- [[Cost API And Routes]]
- [[Cost Surfaces]]
