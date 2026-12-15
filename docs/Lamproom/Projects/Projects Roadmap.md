---
tags: [lamproom, projects, roadmap]
module: Projects
---

# Projects Roadmap

## v1 scope

From the PRD, the backlog items tagged **PRD**, and the backlog **BUG** fixes to those features (Stories 1.3, 3.4). Only the items not built yet are listed.

| Milestone / story | Item | Source |
|---|---|---|
| M1 | `projects` table in the Drizzle schema and migrations (projects are still in `projects.json`) | PRD §5, §14 |
| Story 1.3 | *"Cards: counts per status"*: task counts, where the cards now count runs | backlog (**PRD**) |
| M2 | Promotion creates the worktree under `repo_path` | PRD §11, §14 |
| M7 | The per-project library `/p/[slug]/library` and its `/api/projects/:id/…` routes | PRD §12, §13, §14 |
| Library | Per-project, gitignored capability store under `<repo_path>/.lamproom/skills/`; *"Registering a project copies the seeds into its store"* | PRD §13, §15 (brought in line with Capability Library D5, D6) |
| API | `GET /api/projects/:id/board` | PRD §12 |

## Designed beyond the PRD

| Item | Source |
|---|---|
| *"Reuse… picker (steps or whole flow from other projects, key uniquified)"* | backlog Story 8.2 (**NEW**) |
| *"Start from flow type"* in the flow editor | backlog Story 8.2 (**NEW**) |
| Real `from`/`to` on `/costs` | backlog Story 8.1 (**GAP**) |

## Ideas

| Idea | Source |
|---|---|
| **Who can see each project** | feature map §1. See [[Project Visibility]]. |
| Teams & collaboration: *"who can … open a repo"* | feature map, *Across everything* |
| A shared team tier with *"per-repo access"* | feature map, parking lot |
| Flows *"exportable across projects"*, a flow registry | `02` §2 |
| *"A shareable recipe library — export a recipe and reuse it across projects"* | feature map, parking lot |
| *"Spend by person and team"* alongside per project | feature map §18 |
| *"Run agents in the cloud, not just your laptop"* | feature map, parking lot |
| A repomix pack beside the project repo, with the Serena and graphify maps | drawio *Harness architecture* (dashed, *later*) |
| TaskSource adapters for Linear and a webhook, feeding a project's backlog | `05` §14; drawio *Lamproom ideation*, *Architecture · ports & adapters* |

## Out of scope

| Item | Source |
|---|---|
| Authentication, user accounts, roles, multi-machine support | PRD §17; drawio *Out of scope (v1)* |
| *"No auth, no multi-tenancy, no user table. Do not add them "for later""* | PRD §2 |
| Deploying Lamproom in a container | PRD §17 |

## Related

- [[Projects Index]]
- [[Deferred Work]]: what the built project features left for later, the wizard's minor problems included
- [[Projects Open Questions]]
- [[Flow Design Roadmap]]
- [[Capability Library Roadmap]]
