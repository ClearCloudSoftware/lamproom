---
tags: [lamproom, sandboxing, configuration, settings]
module: Sandboxing
---

# Sandbox Configuration

Today the sandbox is set per project (its trust, with an app-wide default on **Settings → Defaults**, its accepted hosts, and the repo's limits), and a flow's `sandbox:` can only make it stricter. The app-wide profile and the per-step setting below are not built.

> *"Configuration: a `sandbox_profile` in `settings` (tier, image, egress allowlist, limits), overridable per step; `runs.sandbox` records the tier that actually ran, alongside `runs.model`/`runs.effort`."* — PRD §11.1

## Two levels

```mermaid
flowchart TD
  G["Global: settings.sandbox_profile<br/>tier · image · egress allowlist · limits"] --> S["Per step: override<br/>(PRD 'overridable per step';<br/>backlog step_defs.sandbox_profile)"]
  S --> R["Resolved tier for this run"]
```

## The settings section

PRD §13: *"Add a **sandbox** section in settings too: the default isolation tier (host / container / microVM), the container image, the network egress allowlist, and the resource limits. See §11.1."*

Feature map §19: *"**Sandbox defaults** — How locked-down agents should run by default"*. `08` *Recommendation* #2: egress allowlist *"editable in settings."* The drawio *Library · Costs · Settings* node lists *"sandbox tier"*.

Backlog Story 8.3 (Settings) lists draft mode, theme and escalation threshold, but not the sandbox section. `06` §15's list of what `settings` holds (draft mode, escalation threshold, theme, a memory block) has none either, though `08` names settings (15) among the components sandboxing touches. See [[Sandbox Profile Setting]].

## Per step

| Source | What |
|---|---|
| PRD §11.1 | *"overridable per step"* |
| backlog Story 1.1 | *"an optional `step_defs.sandbox_profile` override"* |
| flow-designer mockup | **Sandbox** select per step: `none`, `container`, `sealed container`; default `sealed container` |
| flow-designer guide | *"How locked down the run is: none, a container, or a sealed container with no network."* |
| mockups (library, inbox, monitor, task detail) | *"this step's allowlist"*, *"that step's egress allowlist"* |

PRD §7 *Sandboxed runs* reads the tier from the step: *"When the step's sandbox tier is not `host`"*.

## Related

- [[Sandboxing Data Model]]
- [[Step Guardrails]]
- [[Sandboxing In The UI]]
- [[Sandbox Profile Setting]]
