---
tags: [lamproom, capability-library, flows]
module: Capability Library
---

# Capabilities In Flows

A step names a library skill as `/<plugin>:<skill>` (the designer's inspector offers every installed one), a run pins the plugin's commit folder, and `/library` lists the flow steps that use each plugin. What follows is not built: agents in steps, extra plugins, provider checks, and spend and memory per capability.

## How a step references a capability

A step definition has a `kind` ([[Capability Library Decisions|D27]]):

| `kind` | References | Notes |
|---|---|---|
| `ai` | `agent_id` → agents, `skill_id` → skills — either or both | The agent is **who** (its prompt is appended as the system prompt); the skill is **how** (invoked as `/<plugin>:<slug>` in the prompt, D16). *The `reviewer` running `/code-review`.* |
| `shell` | — | A check command (lint, tests); no AI, no capability |
| `manual` | — | A human task |

The PRD first had `kind = 'skill' | 'agent'`, one or the other. The mockup's used-by data already paired them — `plan` uses `architect` **and** `/plan-implementation`, `review` uses `reviewer` **and** `/code-review` — and the schema already had both columns, so D27 drops the exclusivity.

**Allowed tools with both** (D28): the intersection of the agent's list and the skill's `allowed-tools`, narrowed further by the step's `allowed_tools` when set. The flow editor warns at design time when the intersection drops a tool the skill declares. An agent's restrictions (*reads only*, *never edits code*) are the role's guarantee, so a skill cannot widen them silently.

When adding a step in the flow editor: **pick an agent, a skill or both**, then set model, effort, advance mode, requires, produces and limits (PRD §13). The drawio *Add step form* card (*"Skill or Agent → model, effort, advance mode, requires, produces, limits"*), the *Author steps* card and feature map §2 (*"A step can run a saved skill … or a defined agent"*) still offer one or the other; D27 settled on either or both.

A step can also name **extra plugins** (`step_defs.extra_plugin_ids`) to mount alongside its own, so its prompt template can invoke a second `/<plugin>:<slug>` ([[Capability Library Decisions|D14]]). Extras count as uses (D17). That validation rejects an extra plugin that is not installed is a proposal ([[Capability Library Open Questions]] #25).

## Validation at save time

Flow validation's **capability contract** checks that every knob a step uses is supported by its target provider (`02-core-and-engine.md`). `01-ports.md` calls a violation a design-time **warning**.

The library adds the provider-match rule: **a pack's provider has to match the step's** (`05-environment-and-registry.md` §13, which gives no severity). The capability-library mockup and guide say the flow editor *refuses to save* that combination. The flow-designer mockup has no provider check yet, and `01-ports.md` treats capability-contract violations as warnings. Blocking vs warning is **moot in v1**, which is Claude-only (D1); it returns with the second provider — see [[Provider Coverage And Portability]]. (The provider layer built OpenCode as a second provider on 2026-10-18; whether it is in v1 is [[Agent Providers Open Questions]] #38.)

## "Used by" for agents and packs

An agent lists the steps that name it, and a bundle pack the flows that draw on it, shown as *whole pack*. A step that names both an agent and a skill counts as a use of each. From the mockup: `scout` is used by five flows across @core, @alex and @growth.

## Cost and memory per capability

- **Spend per step definition** — the drawio card *Spend per step definition* (page *Lamproom ideation*) asks *"what does `/grill-me` actually cost me?"*; the feature map: *"per step (so you can see what a particular skill really costs you)"*.
- **Agent/skill memory scope** — what a role or skill has picked up across runs, recalled into its next prompt as part 7. See [[Agent Memory Scope]].

## Related

- [[Capability Library Decisions]]
- [[Capability Versus Provider Pack]]
- [[Capability Data Model]]
- [[Bundle Packs]]
