---
tags: [lamproom, settings-and-plumbing, api]
module: Settings And Plumbing
---

# Settings And Plumbing API And Routes

Most of the API is built under `app/api/` (projects, flows, runs, inbox, costs, library, settings and others). This note maps the PRD routes and pages that are still missing, each to the set that documents it.

## Missing from the PRD surface (§12)

| Route | Purpose (PRD wording where given) | Documented in |
|---|---|---|
| `GET /api/projects/:id/board` | *"board projection: columns + cards"* | [[Monitor API And Routes]] |
| `POST /api/tasks` | Create a task | [[Task Detail API And Routes]] |
| `POST /api/tasks/:id/promote` | *"backlog -> todo, pin flow, create worktree"* | [[Execution API And Routes]] |
| `POST /api/tasks/:id/cancel` | Cancel | [[Execution API And Routes]] |
| `GET /api/projects/:id/library` and the plugin and agent routes | The capability library, per project | [[Capability Library API And Routes]] |
| `GET /api/costs?project=&from=&to=` | Rollups over any dates (today `?days=7\|30\|90`) | [[Cost API And Routes]] |

## Missing web routes

| Route | Screen | Source |
|---|---|---|
| `/p/[slug]/library` | Skills and agents | PRD §13; the drawio *Lamproom ideation* card says `/skills /agents` |
| `/t/[id]` | Task detail | drawio *Harness architecture* only; PRD §13 makes task detail a sheet |

Two shortcuts navigate: *"`g i` / `g b` navigate"* (old handoff, backlog 4.3). Neither is built.

## Related

- [[Settings And Plumbing Open Questions]]
