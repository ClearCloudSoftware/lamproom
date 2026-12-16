---
tags: [lamproom, settings-and-plumbing, roadmap]
module: Settings And Plumbing
---

# Settings And Plumbing Roadmap

## v1 scope (PRD)

Only the items not built yet are listed.

| Item | Milestone | Source |
|---|---|---|
| Sandbox settings section: the image, egress allowlist and limits (the default tier is the app's trust setting) | not assigned | PRD §11.1, §13 |
| Memory settings section | not named; memory itself is **M9**, optional | PRD §11.2, §13, §14 |

## Backlog items

| Story | Item | Tag |
|---|---|---|
| 1.1 | 14 tables plus `runs.model`, `runs.effort`, `step_instances.reason` | PRD/FIX |
| 1.1 | `runs.sandbox`, `settings.sandbox_profile`, `step_defs.sandbox_profile` | NEW |
| 3.5 | Draft mode and sandbox profile compose as `RunSpec` transformers | NEW |
| **8.3** | **Settings: theme light/dark/system (class before first paint, `?theme=`)** | **PRD/NEW** |
| 9.1 | Tokens on `:root` and `.dark`; markdown readable in both themes | handoff, BUG |
| 9.4 | `aria-live` on the lost-connection banner (the inbox's has `role="alert"`; the run view's has none) | BUG |

## Designed beyond the PRD

| Design | Where |
|---|---|
| Draft mode as a `SpecTransform`, composable with *"force-local-model, cap-budget-globally, pin-a-model for an incident"* | `06` §15 |
| Board as a materialized view refreshed on job completion | `02` §4 |
| Append-only usage journal | `02` §1 |
| Provider-neutral schema renames (`agent_session_id`, `runs.provider`) | `02` §1 |
| Lint rule enforcing `core/` → `core/ports` only | architecture `README.md` |

## Ideas

Feature map §19 and §20 both have empty idea slots (*"💡 Ideas: _(add ideas)_"*). Ideas elsewhere that would touch this layer:

- **Teams & collaboration** (*Across everything*): *"identities for the people involved, light roles and permissions (who can edit recipes, approve gates, install skills, see costs, open a repo), and a *who* stamped on every human approve/reject/answer"*. Settings would become per person or per team.
- **A shared team tier** (Parking lot): *"accounts, roles, per-repo access, and runs that happen on a shared server rather than one laptop"* — would need auth on the API and a server database.
- **Kick off work from outside** (Parking lot) and the drawio *Schedule trigger (later)*: *"cron-style rows in jobs"* — new job kinds through the same queue.
- **Langfuse (later)**: *"self-hosted traces via a plain OTel exporter from NormalizedEvent"* (drawio; PRD §7 OTel naming).

## Out of scope

PRD §17: *"Do not build: authentication, user accounts, roles, deployment config, multi-machine support, a plugin marketplace, or anything that talks to the Anthropic API directly."* And: *"shipping or *deploying* Lamproom itself in a container is out of scope."* PRD §2: *"No auth, no multi-tenancy, no user table. Do not add them "for later""*.

## Related

- [[Settings And Plumbing Index]]
- [[Settings And Plumbing Open Questions]]
