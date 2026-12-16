---
tags: [lamproom, flow-design, api, routes]
module: Flow Design
---

# Flow Design API And Routes

The designer's routes are built, in `app/api/flows/` and `app/api/prompts/`: list and create recipes, read one, save it over the version it was opened at, a live check, its versions, and read and write a prompt file. The ones below, which a shared library and adoption would need, are not.

## Proposal: endpoints the mockup needs

None of these are in any source. They are inferred from the flow-designer mockup's actions.

| Method | Path | For |
|---|---|---|
| `GET` | `/api/flows?domain=&q=` | The library rail: grouped entries with steps, gates, ~$/task, runs, last used |
| `GET` | `/api/flows/:id/preview` | A version's graph for the ghosted preview (or reuse `GET /api/flows/:id`) |
| `POST` | `/api/flows/:id/adopt` | **Use this flow**: copy or fork into the project |
| `PUT` | `/api/projects/:id/flow` | Point a project at a version (if not implied by save) |
| `GET` | `/api/flows/:id/running` | *N tasks still running on vN* (or a field on `GET /api/flows/:id`) |
| `GET` | `/api/flows/:id/export`, `POST /api/flows/import` | `02` §2 idea: export across projects, keys uniquified on import |

Listed in [[Flow Design Open Questions]] #30. Today a project names its default flow by recipe name through `PATCH /api/projects/:id` (`defaultFlow`), not a version.

Flow-adjacent endpoints from PRD §12 that are not built, or not in full:

| Method | Path | Flow role |
|---|---|---|
| `POST` | `/api/tasks/:id/promote` | *"backlog -> todo, pin flow, create worktree"* ([[Version Pinning]]) |
| `GET` | `/api/projects/:id/library` | *"plugins + skills + agents, with used-by"*. The step editor's agent picker would read it (inference; PRD §13 says only *"from defined agents and installed skills"*). Built: the app-wide `GET /api/library`, skills only, which the inspector's **Skill** field reads. See [[Capability Library API And Routes]] |
| `GET` | `/api/costs?project=&from=&to=` | Spend per step definition and per flow version (PRD §13). Built: `GET /api/costs?days=&project=`, by day only |

## Related

- [[Flow Library]]
- [[Capability Library API And Routes]]
