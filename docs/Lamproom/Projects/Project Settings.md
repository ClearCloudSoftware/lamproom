---
tags: [lamproom, projects, settings]
module: Projects
---

# Project Settings

Built: `resolveSettings(app, type, overrides)` in `packages/cli/src/settings.ts` merges the app, project type and project levels, and each project has its settings at `/p/<slug>/settings`. The flow and step levels, the Writing and Research types, and the rail's Memory item are not built.

## Precedence: app → project type → project → flow → step

The narrowest level that sets a value wins.

- **Flow and step:** what a recipe or one step sets, such as a flow's `budget_usd` or a step's `sandbox:`. Today these are still the flow's own keys, not merged into this order.

The side rail has one **Settings** item, last in its list. In a project's scope it sits under **Memory**, which the rail shows as coming soon (`app/sidebar.tsx`); in All projects it opens `/settings`. Decided by Alex, 2026-11-30.

### What a type sets

| | Software | Writing (later) | Research (later) |
|---|---|---|---|
| Isolation | container | none (on the machine) | container |
| Internet from the sandbox | the AI service and package registries | the AI service only | the AI service and the open web (deferred: open-web egress has no design yet) |
| Flows | `delivery`, `review-loop` | its own | its own |
| Knowledge assets | Serena and graphify on, rebuilt when the base branch moves | — | — |

Steps run without permission prompts by default, and that is allowed only inside a sandbox. So a project or type with no sandbox runs its steps either asking before each tool use or without shell tools, and the settings page says so.

## App settings a project does not override

| App setting | Why not |
|---|---|
| Theme | It's about the app, not the code. |
| Memory adapter and endpoint | They're about this machine and its accounts. |

**Maybe later:** a per-project cap on concurrent runs (`VIBE_MAX_RUNS`), so one project can't take every worker slot.

**Later:** *team guardrails* (feature map §16, *"rules nobody can quietly lift"*) would lock an app setting so no project can override it. Not for v1, given PRD §2.

## Related

- [[Projects Open Questions]]
- [[Settings And Plumbing Open Questions]]
