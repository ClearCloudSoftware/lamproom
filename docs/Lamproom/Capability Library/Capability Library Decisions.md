---
tags: [lamproom, capability-library, decisions]
module: Capability Library
decided: 2026-10-15
---

# Capability Library Decisions

The design settled in a grilling session on 2026-10-15 that worked through [[Capability Library Open Questions]], cut to the decisions about what is not built. The skills library is built: one app-wide store of plugins at `<data>/skills/`, the `/library` page and `/api/library`.

> [!check] Settled on 2026-12-06, when the skills library was built
> - **S1, skills only.** No agents (D20, D21), no seed set (D6, D12, D22, D25–D31), and no bundle or provider packs (D1–D3 stay deferred).
> - **S2, one app-wide library** in the data folder, `<data>/skills/`, at `/library` in the app-wide rail. Flows are app-wide recipes, so the skills they name are app-wide too. Replaces D5 (a store per project) and `/p/[slug]/library`.

## Scope

| # | Decision | Resolves |
|---|---|---|
| D1 | **v1 is Claude-only.** The `CapabilityPack` seam stays in the port; the provider is implied (`claude`) rather than stored, so the schema has no `provider` column (D23). There is no coverage counter, provider filter, provider-packs block or provider-match check. | OQ5, OQ6, OQ13 (moot in v1) |
| D3 | **No bundle packs in v1.** Seeds ship from Lamproom's own repo instead of a Delivery pack. | OQ7 (moot in v1) |

> [!warning] The shipped code differs
> The build overtook D1: on 2026-10-18 the provider layer gained OpenCode as a second real provider beside Claude Code; Codex is designed, not built. Whether OpenCode is in v1, and whether Codex is still next, is [[Agent Providers Open Questions]] #38, which is open. The library parts D1 removes are not built either way.

## Versioning, usage and removal

Built for plugins in an adapted form: a run pins the plugin's commit folder in its `flow.json`, and Remove is blocked while a recipe in the flows folder or an unfinished run names the plugin. The rows below still govern agents, seeds and extra plugins.

| # | Decision | Resolves |
|---|---|---|
| D10 | **Tasks pin capabilities.** At task start the task records `capability_pins`: the commit of every plugin it can mount and a copy of every agent row it can use. Every step of that task runs those versions. Flows stay unpinned: an update reaches every flow on its next *task*, never mid-task. | OQ4 |
| D17 | **"Used by" counts** each flow's latest version, plus any flow version pinned by a non-terminal task. Old, unpinned flow versions do not block removal. `extra_plugin_ids` count as uses. | — |
| D18 | **Remove asks for confirmation** (backlog Story 7.1: *"remove with confirm"*; PRD §13 now follows), and stays disabled while anything uses the plugin. | — |

## Seeds and extra plugins

| # | Decision | Resolves |
|---|---|---|
| D6 | **Seeds are copied into each project's store** on project registration and on Lamproom upgrade, filed under Lamproom's commit (`<plugin>/<lr-sha>/`). Seeds and git installs share one code path. | OQ1 |
| D12 | **Seed changes arrive as updates.** A Lamproom upgrade stages the new seed commit and shows the amber *update available* dot; nothing changes until you click. Seeded agents are files in Lamproom's repo and take the same path. | — |
| D14 | **A run mounts only what the step names**: the plugin of the step's skill, plus the step's `extra_plugin_ids`. A step without a skill mounts only its extras. Mounts are read-only into the container. As built, a step mounts the plugin its skill names; `extra_plugin_ids` is not built. | OQ15 |

## Agents and seeds

| # | Decision | Resolves |
|---|---|---|
| D20 | **`default_model` stores Claude aliases** (`opus` / `sonnet` / `haiku`) and treats them as the logical ids; `resolveModel` passes them through for Claude. The mapping arrives with the second provider. As built, OpenCode, the second provider built, resolves through its own `models` table, which `lr-run-agent` leaves empty, so no shared mapping exists. | — |
| D21 | **Define agent is a plain form** with the PRD fields: name, description, prompt, default model, default effort, allowed tools. Seeded agents are read-only, with **Duplicate to edit**. | OQ10 |
| D22 | **Seed set: mockup names, PRD contracts.** Mockup roles (`scout`, `architect`, `developer`, `tester`, `reviewer`, `scribe`) with the PRD skills that encode engine contracts kept: `ask-three`, `grill-me` (`ask_user_batch`, `no_answer_yet`), `code-review` (must call `set_outcome`). ~~The seed flow's `implement` step stays the skill `/ponytail`.~~ Superseded by D27: `implement` is `developer` + `/ponytail`. `ask-three` moved out of the seeds by D30. | OQ11 |

## Seeds and steps

Settled in a second grilling session on 2026-10-15, working through open question 18.

| # | Decision | Resolves |
|---|---|---|
| D25 | **The seeds are exactly what the seed flow uses.** Nothing ships unused, so no seed starts with a hollow *used by nothing* dot telling a new user to remove it. | OQ18 |
| D26 | **The seed flow is *Software delivery*:** the PRD's nine steps with the mockup's role names, keeping the `explain` approval gate (the cheap point to stop a bad plan before two opus-high steps run) and the PRD step keys. | OQ18 |
| D27 | **A step can name an agent, a skill, or both.** `step_defs.kind` becomes `ai \| shell \| manual`; an `ai` step sets `agent_id`, `skill_id` or both. The agent supplies the system prompt (who), the skill the slash invocation (how). Pairs: `plan` = `architect` + `/plan-implementation`, `implement` = `developer` + `/ponytail`, `review` = `reviewer` + `/code-review`; `research` = `scout`, `tests` = `tester`, `summarize` = `scribe`; `grill` and `explain` are skill-only. A step naming both counts as a use of each. | OQ18 |
| D28 | **Tools are agent ∩ skill**, narrowed further by the step's `allowed_tools` when set. The flow editor warns at design time when the intersection drops a tool the skill declares; `mcp__vibe__*` is always appended (as built, `mcp__lamproom__*`, added by the adapter: Claude Code Adapter). `tester` writes tests for the acceptance criteria; `check` runs them. | — |
| D29 | **`scout` gets `Read, Grep` only.** It researches the repo, so the first step of every task never fails closed on egress. | OQ18 |
| D30 | **Not seeds:** `backlog-importer` is internal to markdown import and never appears in the library; `ask-three` is a test fixture. | OQ18 |
| D31 | **The `researcher` flow template is out of v1**, with `web-researcher`, `research-summarizer` and `fact-checker`, until open-web research has an egress answer (for example a search-API host on the allowlist). | OQ18 |

## Schema and API

D23, the schema, is in [[Capability Data Model]]; D24, the API, in [[Capability Library API And Routes]].

## Deferred

- **A second provider** (Codex): provider packs, the coverage counter, the provider filter, the provider-match check and its block-vs-warn severity. See [[Provider Coverage And Portability]]. The provider layer built OpenCode second instead (see the note under D1).
- **Bundle packs** and role starter packs. See [[Bundle Packs]].
- **ACP** (OQ16): re-check pack mounting if the `AgentProvider` port becomes the Agent Client Protocol.
- The roadmap ideas: governed shared library, team guardrails, install permissions, agent/skill memory ([[Agent Memory Scope]]), reuse across projects.

## Related

- [[Capability Library Open Questions]]
- [[Capability Library Index]]
- [[Capability Library Roadmap]]
- [[Capability Data Model]]
