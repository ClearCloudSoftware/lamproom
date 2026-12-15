---
tags: [lamproom, settings-and-plumbing, settings, sandbox]
module: Settings And Plumbing
---

# Sandbox Profile Setting

Built: the trust tier (Trusted on the machine, Normal in Docker, Untrusted in gVisor) is set app-wide on `/settings` Defaults and per project, a flow's `sandbox:` key sets the runtime, image and egress hosts, and the repo's `.lamproom.yaml` sets memory and CPU limits. There is no app-wide image, egress allowlist or limits, and no per-step override.

Feature map §19: *"**Sandbox defaults** — How locked-down agents should run by default (see Sandboxing)."* The sandbox itself is documented in [[Sandboxing Index]]: see [[Sandbox Configuration]]. This note covers only the setting that picks its defaults.

## What the setting holds

PRD §11.1: *"Configuration: a `sandbox_profile` in `settings` (tier, image, egress allowlist, limits), overridable per step; `runs.sandbox` records the tier that actually ran, alongside `runs.model`/`runs.effort`."*

PRD §13: *"Add a **sandbox** section in settings too: the default isolation tier (host / container / microVM), the container image, the network egress allowlist, and the resource limits."*

| Field | Values | Source |
|---|---|---|
| Tier | `host` · `container` · `gvisor` · `microvm` | `IsolationTier`, `01-ports.md`, `exec-host.ts`; PRD §13 lists only host / container / microVM |
| Image | a container image; drawio names `lamproom-runner` | PRD §11.1, §13; drawio *Harness architecture* |
| Egress allowlist | domains; *"`[]` = offline"* | `SandboxProfile.egressAllow`; backlog 3.5 |
| Limits | `memoryMb`, `cpus`, `pids`, `wallClockMs` | `SandboxProfile.limits`; PRD §11.1 (`--memory`, `--cpus`, `--pids-limit`, wall-clock) |

The port type also has `mounts`, `env` and `nonRoot`. No source makes those user-editable.

> [!warning] Global allowlist or per-step allowlist?
> PRD §11.1 keeps one allowlist in `settings.sandbox_profile`, overridable per step. The mockups speak only of a per-step list: *"this step's egress allowlist"* (`inbox.html`), *"this step's allowlist"* (`inbox-guide.html`), *"not in the step allowlist"* (`monitor.html`, `task-detail.html`), and **Allow host & retry**, which *"Adds the blocked host to this step's egress allowlist"* (`monitor-guide.html`; also the inbox guide and the capability library). The flow-designer mockup also gives each step a **Sandbox** select with three levels, `none`, `container`, `sealed container` (default `sealed container`). `container` is an `IsolationTier`; `none` and `sealed container` match none. 
## Layers

```mermaid
flowchart LR
  G[settings.sandbox_profile<br/>global default] --> S[step_defs.sandbox_profile<br/>optional per-step override]
  S --> R[resolved tier]
  R --> GATE{bypassPermissions?}
  GATE -- tier is a sandbox --> RUN[run]
  GATE -- host tier --> DOWN[refuse, or downgrade to approval mode]
  RUN -. records .-> RS[(runs.sandbox)]
```

- Per-step override: *"an optional `step_defs.sandbox_profile` override"* (backlog 1.1). PRD §5's `step_defs` has no such column. See [[Domain Schema]].
- The gate: *"`bypassPermissions` is only allowed when the step runs in a sandbox tier. On the host tier, refuse it (or downgrade to an approval mode)"* (PRD §11.1). - Composition: *"draft mode and the sandbox profile compose as `RunSpec` transformers"* (backlog 3.5). See [[Settings Overrides And Spec Transforms]].

## Related

- [[Settings Overrides And Spec Transforms]]
- [[Sandbox Configuration]]
- [[Step Guardrails]]
