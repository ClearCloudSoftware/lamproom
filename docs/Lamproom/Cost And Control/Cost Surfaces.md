---
tags: [lamproom, cost-and-control, screen]
module: Cost And Control
---

# Cost Surfaces

Money already shows on the run page (live cost, spend, wasted, budget), the projects list (seven days' spend), the inbox's decision cards, the flow designer (step and flow budgets) and `/costs`. These places do not show it yet:

| Screen | Figure | Counts | Source | Detail |
|---|---|---|---|---|
| App chrome | running dot + *"spend today"*; the old handoff draws `4 running · $28.40 today` | Not defined | backlog 9.2, `docs/old/design/README.md` | — |
| Board header | `14 tasks · $28.40 today` | Not defined | `docs/old/design/README.md` (handoff 1c) | — |
| Board card | live cost; split badge with per-branch cost; *"Done · 8 steps + total cost"* | The task's spend so far | PRD §13, backlog 2.2, old handoff | [[Board Projection]] |
| Monitor topbar | **burn** `/hr`, **today**, **wasted** `(N%)` | Rate of running runs; kept + wasted today; wasted part only | `monitor.html`, monitor guide | [[Burn Today And Wasted]] |
| Monitor workers strip | burn per hour | Same as topbar | `monitor.html:881` | [[Worker Slots]] |
| Monitor pulse row | cost in bold, `$X wasted` under it when over half a cent | The task's kept and wasted | `monitor.html` | [[Pulse View]] |
| Monitor pipeline | *"↺ sent back ×N today · $X burned"* on the retry loop | Not what the label says: `×N` is every extra attempt on every task, failure retries included (`monitor.html:975`), and `$X` is all wasted spend on every task (`:976`). No date filter applies | `monitor.html:975`–`976`, `:1009` | [[Pipeline View]] |
| Monitor row detail | *This task, so far*; *Burned on redone work* | The task's kept spend (`costOf`, wasted excluded); the task's wasted | `monitor.html:865`–`866` | [[Task Row Detail]] |
| Monitor needs-you failure card | *"$X spent on the attempts so far"* | The failed step's wasted spend | `monitor.html:750` | [[Needs You Band]] |
| Inbox context panel | **costing you** `$/hr`, today, wasted | Burn of running runs; hard-coded `$19.46` and `$2.55` in the mockup. Backlog 4.3: *"running steps with live cost estimate"* | `inbox.html:379`–`388`, backlog 4.3 | [[Human In The Loop Screen]] |
| Task detail header | **bill**, *"$X of it wasted"* | Kept + wasted for one task | `task-detail.html:400` | [[Task Cost And Wasted Spend]] |
| Task detail timeline | cost per step, `+$X wasted` | Per step instance | `task-detail.html:466` | Step Instances And Runs |
| Task detail Cost tab | per-step bars, kept · wasted · bill, *"this recipe averages"* | Per step; recipe average by flow version | `task-detail.html:548`–`570` | [[Task Cost And Wasted Spend]] |
| Flow library | `~$/task` per variant; today it shows the flow's budget ceiling | *"What it typically costs end to end"* (flow-designer guide). **Proposal:** cost per finished task for that flow version | `flow-designer.html:577` | [[Flow Library]] |
| `/costs` | spend per step definition, per model × effort, per finished task by flow version | See note | PRD §13 | [[Costs Page]] |

The flow library's `Software delivery @core v4` shows `~$2.14/task` and `182 runs`, while the task Cost tab says *"this recipe averages $2.14 across 182 tasks on v4"*: one counts runs, the other tasks. See [[Cost And Control Open Questions]] #22.

## Related

- [[Spend Rollups]]
- [[Costs Page]]
- [[Monitor Screen]]
- [[Task Detail Screen]]
