---
tags: [lamproom, cost-and-control, roadmap]
module: Cost And Control
---

# Cost And Control Roadmap

## v1 scope (PRD)

| Item | Milestone | Source |
|---|---|---|
| Live cost on the board card | M3 lists the *"SSE session viewer"*; no milestone names live cost | PRD §13, §14 |
| `/costs` rollups per step definition, per model × effort, per finished task by flow version | **M8**: *"Cost views and flow editor UI."* | PRD §14 |
| Memory cost tagged apart | M9 lists the memory layer; no milestone names the cost tag | PRD §11.2, §14 |

Acceptance (PRD §16), not met yet:

- [ ] *"`/costs` shows spend per step definition and a separate wasted-spend figure"*: the wasted figure is built, the per-step one is not
- [ ] *"Draft mode forces every step to haiku/low"*: draft mode runs every step on OpenRouter's free router instead ([[Draft Mode]])

## Backlog items

| Story | Item | Tag |
|---|---|---|
| 2.2 | Card live cost, per-branch cost | PRD/handoff |
| 2.3 | Timeline cost and model/effort per step | PRD/GAP |
| 4.3 | Inbox right rail with live cost estimate | handoff |
| 8.1 | `/costs` tables per step def, per model × effort, cost per completed task; real `from`/`to` | PRD, GAP |
| 9.2 | Chrome spend today, one summary poller | handoff |

## Designed beyond the PRD

| Design | Where |
|---|---|
| `PricingService` and provider-blind rollups | `06` §12 |
| Versioned, dated price table | `06` §12 (idea) |
| Draft mode as a `SpecTransform`, with logical model `fast-cheap` | `06` §15 |
| Append-only usage journal | `02` §1 (idea) |
| Kept / wasted / bill per task; recipe average | task-detail mockup and guide |
| Draft toggle in the designer, `~$/task` in the library | flow-designer mockup and guide |
| *"Under roughly a tenth"* as a health guide | monitor guide |

## Ideas

| Idea | Source |
|---|---|
| **Spend by person and team** | feature map §18 |
| **A team budget**: a monthly cap, alert its lead as it fills | feature map §18 |
| **Team guardrails vs personal defaults**: a budget cap nobody can quietly lift | feature map §16 |
| Light roles: who can *"see costs"* | feature map, *Teams & collaboration* |
| **Auto-pick the AI per step**: *"best or cheapest model"* | feature map, parking lot |
| **A trends dashboard**: *"throughput over time, how fast questions get answered, cost per feature"* | feature map, parking lot |
| Other transforms: *"force-local-model, cap-budget-globally, pin-a-model for an incident"* | `06` §15 |
| Deterministic gates as `$0` shell steps (semgrep, gitleaks, trivy) | drawio *Harness architecture* |
| Langfuse via an OTel exporter | PRD §7, drawio |
| Replay any past run (feature map parking lot); *"replayable at $0"* (drawio *Run records*) | feature map, drawio |

## Out of scope

- *"anything that talks to the Anthropic API directly. Every model call goes through the `claude` CLI."* (PRD §17). **Inferred:** so Lamproom reads cost from the CLI, never from a billing API. (As built: OpenCode runs go through `opencode serve` instead, since 2026-10-18; both adapters read cost from the agent's own events, never from a billing API. )
- Authentication, user accounts, roles (PRD §17). Per-person spend needs identities first.
- Mem0's managed cloud (PRD §17).

## Related

- [[Cost And Control Open Questions]]
- [[Monitor Roadmap]]
- [[Flow Design Roadmap]]
