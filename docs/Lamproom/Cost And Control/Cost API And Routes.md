---
tags: [lamproom, cost-and-control, api]
module: Cost And Control
---

# Cost API And Routes

`GET /api/costs?days=7|30|90&project=<slug>` serves `/costs`: spend per day, kept and wasted, the 50 costliest wasted step runs, the burn rate and the projects' slugs (`costView` in `packages/cli/src/costs.ts`). `/api/settings` and the project routes carry draft mode. What is not there is below.

## Specified, not built

| Method | Path | What | Source |
|---|---|---|---|
| GET | `/api/costs?project=&from=&to=` | Custom dates; the route takes fixed windows only | PRD §12 |
| GET | `/api/projects/:id/board` | Board projection: *"columns + cards"* (§12); each card shows *"a live cost figure"* (§13) | PRD §12, §13 |

All handlers are thin: *"validate with zod, call a function in `packages/core`, return JSON."* (PRD §12). `06` §15: *"keep every handler a three-liner (validate → lib → JSON) … If a route ever needs to know whether it's Claude or Codex, something leaked upward."*

## The other rollups

> [!question] No response shape for the missing rollups
> **Proposal**, added to what `/api/costs` returns:
>
> ```json
> {
>   "range": { "from": 0, "to": 0 },
>   "by_step_def": [{ "step_def_id": "", "key": "", "flow_version": 4, "usd": 0, "runs": 0 }],
>   "by_model_effort": [{ "model": "opus", "effort": "high", "usd": 0, "runs": 0 }],
>   "per_finished_task": [{ "flow_id": "", "flow_version": 4, "tasks": 0, "avg_usd": 0 }],
>   "memory_usd": 0
> }
> ```
>
> Field names, grouping and the `memory_usd` line are all inferred. See [[Cost And Control Open Questions]] #12.

## Summary poller

Backlog 9.2: *"running dot + spend today; one summary poller."* Backlog 4.3 lists three overlapping pollers (`/api/inbox/summary` twice and `/api/questions?state=pending`) to collapse into one. `02` §4 suggests *"a **materialized view refreshed on job completion** instead of client polling"*. A chrome *spend today* figure would ride on that summary. No source names the endpoint.

## Related

- [[Costs Page]]
- [[Spend Rollups]]
- [[Monitor API And Routes]]
- [[Task Detail API And Routes]]
