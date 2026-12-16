---
tags: [lamproom, flow-design, guardrails, safety]
module: Flow Design
---

# Step Guardrails

> *Guardrails* — A spending cap, a limit on back-and-forth turns, which tools it's allowed, and how many times it may retry before giving up. — feature map §2

Most guardrails are built and set in the recipe: the flow's `budget_usd`, a step's `limits` (budget and turns), `permissions` (mode, allow and deny lists, `allow_unrestricted_shell`), `write_roots`, `guards`, `timeout_minutes`, `max_attempts` and `gate: approval` (`packages/cli/src/flow-config.ts`). Where steps run is the flow's: the project's trust sets the floor, and a recipe's top-level `sandbox:` can only make it stricter. Not built: a sandbox or egress allowlist per step, and the designer's *unattended and unsandboxed* flag.

## Per step: sandbox and egress

| Guardrail | Column (PRD §5) | Mockup | What it does | Get it wrong and (guide) |
|---|---|---|---|---|
| Sandbox | no column; `settings.sandbox_profile` is *"overridable per step"* (§11.1). Backlog 1.1 adds optional `step_defs.sandbox_profile` | **Sandbox** | *"How locked down the run is: none, a container, or a sealed container with no network."* | *"**none** on an unattended step is an agent with your machine and your keys, reading untrusted content."* |
| Egress allowlist | no column; the allowlist is part of `settings.sandbox_profile`, *"overridable per step"* (§11.1) | — | Hosts the step's sandbox may reach. Four other mockups speak of a per-step allowlist (*"that step's allowlist"*, *"this step's egress allowlist"*) | — |

A per-step `sandbox` is refused today (`steps.a.sandbox: unknown key`). See [[Sandbox Configuration]].

### The egress allowlist

Egress is default-deny with an allowlist (PRD §11.1). The capability library, inbox, monitor and task-detail mockups all treat it as **per step**: *"a step using it will still fail closed until you add the host it needs to that step's allowlist"* (capability-library mockup), and **Allow host & retry** *"adds the blocked host to that step's allowlist"* (inbox guide). The flow designer, the one screen that edits steps, has no per-step allowlist field. Where the per-step list is stored, and whether editing it makes a flow version, is [[Flow Design Open Questions]] #14. See [[Capability Tools And Egress]].

As built, the list is the flow's (`sandbox.egress`) and the project's network hosts, and **Allow host & retry** adds a host to the run's live list, never to the recipe.

### Proposal: sandbox value mapping

| Mockup | PRD §13 | `08-sandboxing.md` tier |
|---|---|---|
| none | host | `host` |
| container | container | `container` |
| sealed container | microVM | `gvisor` / `microvm` |

*Sealed container* is defined as *"a sealed container with no network"*; the PRD's container already has default-deny egress, so this mapping is a guess. The other reading, a `container` with an empty allowlist, could not reach the model endpoint and so would only suit shell steps ([[Sandboxing Open Questions]] #7). The drawio's *Tiers* card adds a fourth vocabulary: *"host (no box, approval mode only) · container (default when autonomous) · gVisor runsc (untrusted repos, Linux hosts) · microVM / docker sandbox"*. 
## Unattended and unsandboxed

The mockup inspector argues with one combination: no approval gate **and** sandbox `none` shows a chip, *unattended and unsandboxed*. The guide: *"The inspector flags it rather than blocking it — but in the real product that's the combination the sandbox rule refuses outright."*

> [!warning] Two different rules
> The PRD rule pairs **permission mode** with the sandbox tier: *"`bypassPermissions` is only allowed when the step runs in a sandbox tier. On the host tier, refuse it (or downgrade to an approval mode)."* (§11.1). The mockup pairs **advance mode** (gate) with the sandbox. The mockup's chip would not flag a gated step on the host running `bypassPermissions`, which the PRD rule refuses. See [[Flow Design Open Questions]] #13.

As built, `bypassPermissions` and `auto` need `permissions.allow_unrestricted_shell: true` on every tier, and that opt-in prints a warning under `--check` and in the designer's strip. A recipe has no tier until a project runs it, so the designer cannot tell whether a step will run on the host.

### Steps the host tier refuses

Two PRD §11.1 rules bite at run time on a step whose sandbox is `none` (host): *"On the host tier, a step that mounts a git-installed plugin does not run"* ([[Capability Library Decisions|D15]]), and *"Probe for Docker at startup; if absent, fall back to the host tier and disable `bypassPermissions`."* The mockup does not flag either. Whether the designer should is [[Flow Design Open Questions]] #38.

## Related

- [[Flow Validation]]
- [[Capability Tools And Egress]]
- [[Sandbox Configuration]]
