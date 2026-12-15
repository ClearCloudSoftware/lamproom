---
tags: [lamproom, projects, api, routes]
module: Projects
---

# Projects API And Routes

Built: `GET`/`POST /api/projects`, `PATCH`/`DELETE /api/projects/[id]` with its subroutes (`tasks`, `memory`, `knowledge`, `analysis` and others), the app-wide library under `/api/library`, and `/api/costs?days=7|30|90&project=<slug>`. These PRD routes are still missing.

## Missing

| Method | Path | Purpose | Source |
|---|---|---|---|
| GET | `/api/projects/:id/board` | *"board projection: columns + cards"* | PRD §12 |
| GET | `/api/projects/:id/library` | *"plugins + skills + agents, with used-by"* | PRD §12 |
| POST | `/api/projects/:id/plugins/preview` | *"{url}: clone to staging, parse, return what was found"* | PRD §12 |
| POST | `/api/projects/:id/plugins` | *"{previewId}: confirm the install"* | PRD §12 |
| POST | `/api/projects/:id/plugins/check-updates` | manual update check, per project | PRD §12 |
| POST | `/api/projects/:id/agents` | create an agent in the project | PRD §12 |
| GET | `/api/costs?project=&from=&to=` | rollups, optionally one project, over any dates | PRD §12 |

The library routes are documented in [[Capability Library API And Routes]], board in [[Monitor API And Routes]], costs in [[Cost API And Routes]].

## Pages

| Route | Page | Source |
|---|---|---|
| `/p/[slug]/library` | skills and agents, *"One screen per project"* | PRD §13 |

## Related

- [[Projects List Page]]
- [[Capability Library API And Routes]]
- [[Settings And Plumbing API And Routes]]
- [[Settings And Plumbing Index]]
