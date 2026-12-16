---
tags: [lamproom, capability-library, api]
module: Capability Library
---

# Capability Library API And Routes

`/api/library` serves the plugins: `GET /api/library`, `POST /api/library/preview` (also the update preview, with the skills an update adds and drops), `POST /api/library`, `POST /api/library/check` and `DELETE /api/library/plugins/:name`. Missing: the agent routes, and the update's note in the update preview.

## Agent routes (decided)

Derived from the decisions (D24); PRD §12 lists the same routes. The `403` for a seeded agent comes from D21, and the `409` on agent delete from D17.

| Method | Path | For | Decision |
|---|---|---|---|
| `POST` | `/api/projects/:id/agents` | Define an agent | D21 |
| `PATCH` | `/api/agents/:id` | Edit an agent; `403` for a seeded agent | D21 |
| `DELETE` | `/api/agents/:id` | Remove; `409` while referenced | D17 |

- **No duplicate endpoint.** *Duplicate to edit* is client-side: read the agent, then `POST` a copy.
- The library response (`GET`) lists agents beside plugins, with their used-by.

## Related

- [[Capability Library Decisions]]
- [[Capability Data Model]]
- [[Capability Library Screen]]
- [[Projects API And Routes]]
