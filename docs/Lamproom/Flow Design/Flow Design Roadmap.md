---
tags: [lamproom, flow-design, roadmap]
module: Flow Design
---

# Flow Design Roadmap

The designer (`/flows`, `app/flows/`) and the engine behind it (`lr-run-flow`, `packages/core/src/flow/`) are built: steps, routes, gates, rework, checks, manual and app steps, the live check, versions and **History**. This lists what is not.

## v1 scope

From backlog **Epic 5** and **Story 8.2 Flow editor** (PRD §14, M5 and M8):

- [ ] `board_order` as layered topological order (Story 5.1). See [[Canvas Layout And Board Order]]
- [ ] *"Reuse… picker (steps or whole flow from other projects, key uniquified)"*
- [ ] *"Start from flow type"*

From elsewhere:

- [ ] Flow template as JSON: *Software delivery*, *"the 9‑step table, exact agent/skill pairs, models/efforts/gates/edges"* (Story 1.2). `researcher` is out of v1 (D31). See [[Seeded Flows]]
- [ ] Pin `tasks.flow_id` *"at promotion"* (Story 2.1); whether that is promote or Start is [[Flow Design Open Questions]] #7

## Designed in the mockup, beyond the PRD

- The **flow library** rail: domains, grouping by name, variant comparison, ★ org default, fork lineage, difference line. Search (name and description) and the shape glyph are built ([[Flow Library]])
- **Preview** a library flow ghosted, and **Use this flow** ([[Adopting And Adapting A Flow]])
- The version chip with *adopted* and *preview*, and *Save as v(n+1)* ([[Editing And Saving A Flow]])
- The *unattended and unsandboxed* flag ([[Step Guardrails]])
- The status bar's *N tasks still running on vN* ([[Flow Design Screen]])
- Draft mode as a designer toggle

## Ideas

| Idea | Source |
|---|---|
| Assign a step to a person or role | feature map §2 ideas |
| Role starter packs — see [[Role Starter Flows]] | feature map §2 ideas, appendix |
| Route the next human step to a teammate | feature map §4 ideas |
| Two sign-offs on one gate | feature map §4 ideas |
| A shared, governed library with an owner for the "golden" recipes | feature map §16 ideas |
| Team guardrails nobody can quietly lift | feature map §16 ideas |
| A shareable recipe library; export across projects | feature map parking lot; `02` §2 |
| Auto-pick the AI per step | feature map parking lot |
| More steps that aren't AI (service call, human checklist) — the StepExecutor | feature map parking lot; `02` §3 |
| Deterministic gates (semgrep, gitleaks, trivy, eslint/ruff) as extra shell steps | drawio *Harness architecture* (dashed) |
| Scheduled maintenance flows: knowledge-asset refresh, nightly gates | drawio *Schedule trigger (later)* (dashed) |
| Injection scan over artifacts before the next step trusts them | drawio *Injection scan (later)*; feature map parking lot |
| Routing on labels: `set_outcome` picks one of the step's declared labels, not only pass or fail | run-flow notes, deleted 2026-12-15 |
| Subflows: a step that runs another flow | run-flow notes, deleted 2026-12-15 |
| An `agent:` key that loads a step's agent from a file | run-flow notes, deleted 2026-12-15 |

## Out of scope (v1)

PRD §17: *"authentication, user accounts, roles, deployment config, multi-machine support, a plugin marketplace"*. That rules out authors, ownership and permissions on flows in v1 — the library's `@author` identities depend on the teams foundation (feature map *Across everything → Teams & collaboration*). The feature map calls only the *shared team tier* (accounts, roles, a shared server) *"a later, separate decision"*. It says local collaboration with named people needs no accounts server.

Replaced by what was built:

- Flows as `flows`, `step_defs` and `step_edges` rows (PRD §5), edited at `/p/[slug]/flow`: a flow is a reusable recipe file in `flows/`, edited at `/flows`, with its saved texts in `flow_versions` (Alex's call, 2026-10-23).
- A ceiling per task summed from step budgets: the flow states its own `budget_usd`, `0` for none (Alex's call, 2026-10-23).
- Node positions saved with the version: the canvas lays a flow out from its routes (backlog D4).
- From Oz's template, the SDLC flow left out the weekly loop that learns from reactions to reviews (`improve-review-pr`), Slack posts at each phase, the split between core and `*-local` skills, and inline review comments on diff lines.

## Related

- [[Flow Design Open Questions]]
- [[Seeded Flows]]
