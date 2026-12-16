---
tags: [lamproom, sandboxing, data-model]
module: Sandboxing
---

# Sandboxing Data Model

A project's trust, accepted hosts (`networkHosts`) and the repo's limits are stored, the port has `SandboxProfile` (`exec-host.ts`), and each run's `flow.json` pins the sandbox it ran in. The app-wide profile and the per-step override are not stored anywhere.

## In the database

| Field | Where | Meaning | Source | In PRD §5 `CREATE TABLE`? |
|---|---|---|---|---|
| `sandbox_profile` | `settings` row (key/value) | *"tier, image, egress allowlist, limits"* | PRD §11.1; drawio *SQLite* card (*"settings (memory, sandbox_profile)"*) | Yes, as a generic `settings(key, value)` table |
| `step_defs.sandbox_profile` | step definitions | *"an optional `step_defs.sandbox_profile` override"* | backlog Story 1.1 | **No** |

## Proposal: the shape of `sandbox_profile`

> [!example] Proposal, not a source
> The settings value is not specified. The natural reading is the `SandboxProfile` fields minus the runtime-only ones, as JSON:
> ```json
> { "tier": "container", "image": "lamproom-runner",
>   "egressAllow": ["api.anthropic.com", "registry.npmjs.org"],
>   "limits": { "memoryMb": 4096, "cpus": 2, "pids": 512, "wallClockMs": 1800000 } }
> ```
> The limit values are placeholders; no source gives any. A per-step override would hold the same shape, merged over the global one. Merge rules (replace or union the allowlist?) are unstated. Listed in [[Sandboxing Open Questions]].

## Entity view

```mermaid
erDiagram
  settings ||--o| sandbox_profile : "key = sandbox_profile"
  step_defs ||--o| sandbox_profile_override : "optional (backlog 1.1)"
```

## Related

- [[Sandbox Configuration]]
- [[Execution Data Model]]
- [[Flow Data Model]]
