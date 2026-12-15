---
tags: [lamproom, capability-library, roadmap]
module: Capability Library
---

# Capability Library Roadmap

The skills library is built: plugins installed from a git URL into `<data>/skills/`, Check for updates, update and remove, used-by, and the `/library` page. What is left below is not.

## v1 scope

From the feature map (§16 *The library*), the PRD milestone **M7 — Library and import**, and backlog **Epic 7**, deferred by S1 ([[Capability Library Decisions]]):

- [ ] **Define agents** — CRUD form; builtin agents read-only, with Duplicate to edit (backlog Story 7.2).
- [ ] **A starter set** of skills and agents so sample recipes work.
- [ ] One error-handling style for agent create and update (backlog BUG).
- [ ] **Extra plugins** a step mounts beside its skill's (D14).
- [ ] **Duplicate to edit** for seeded agents (D21).

## Designed in the mockup, beyond the PRD

Provider packs and the coverage ratio (D1) and bundle packs (D3) are deferred.

- **Provider packs** per capability and the Codex coverage ratio
- **Bundle packs** (skills + agents + flows as one unit)
- The **update note** in the update preview: what changed upstream, read before taking it

## Ideas (feature map)

- **A shared, governed library** — teammates publish flows, agents and skills the whole team draws from, with an owner who controls who can change the "golden" recipes.
- **Team guardrails vs personal defaults** — team-pinned rules nobody can quietly lift, separate from personal preferences.
- **Role starter packs** — a seed flow plus toolbox per function (UX/UI, business analyst, cloud/DevOps, QA, marketing…). Whether each one is a bundle pack is open: [[Flow Design Open Questions]] #35. See [[Bundle Packs]].
- **Permissions** — the teams foundation names *install skills* as one of the actions roles gate.
- **Agent/skill memory** — a memory scope per agent or skill: what that role has picked up across runs (feature map §21, PRD §11.2, M9). See [[Agent Memory Scope]].
- **Team contributions** — the pitch's investment model: *"engineers contribute flows, agents, and skills (the seeded library shows the shape)"* (emphasis dropped).
- **Reuse across projects** — flows *"exportable across projects"* (`02` §2), the backlog's *Reuse…* picker (Story 8.2) and the feature map's *shareable recipe library*.

## Adding a second provider

To run flows on Codex (`06-cost-and-platform.md`), one of four steps is: *Codex-format `CapabilityPack`s for any skills used by flows targeting it.* The seeded Claude plugin dirs are the reference implementation for that format.

As built, the provider layer's second provider is OpenCode (2026-10-18), and it needed no new pack format: it reads a Claude plugin dir's `skills/` folder. Codex is designed, not built. Whether OpenCode is in v1, and whether Codex is still next, is [[Agent Providers Open Questions]] #38.

## Out of scope (v1)

The PRD (§17) and the drawio *Out of scope (v1)* box both exclude a **plugin marketplace**. Install is from a pasted git URL only (D7).

## Related

- [[Capability Library Decisions]]
- [[Capability Library Open Questions]]
- [[Seeded Capabilities]]
- [[Memory Roadmap]]
