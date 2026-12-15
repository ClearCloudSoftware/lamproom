---
tags: [lamproom, sandboxing, concept, limits]
module: Sandboxing
---

# Resource Limits

Memory and CPUs come from `sandbox.memory_mb` and `sandbox.cpus` in the repo's `.lamproom.yaml`, Docker caps each container at 512 processes, and a step's `timeout_minutes` is its wall clock on every tier. Missing: a default wall clock for agent steps, the mapping from the logical caps, and levels above and below the project.

> *"**Resource limits:** `--memory`, `--cpus`, `--pids-limit`, and a wall-clock timeout — the *physical* backstop to the *logical* `max_turns` / `max_budget_usd` caps. A runaway or looping agent is contained at the OS level, not only at the token level."* — `08-sandboxing.md`

## The wall clock

The port's `limits.wallClockMs` (`exec-host.ts`) is applied by no host. lr-run-flow stops a step at its `timeout_minutes` instead: a shell step defaults to 30 minutes, an agent step has no limit unless it sets one, except in a draft run. The drawio *Hardening* card says *"wall-clock kill"*.

The flow-designer guide on the **Budget** field: *"No ceiling means a looping agent has no financial brake — only the sandbox's time limit."* An agent step with no budget and no `timeout_minutes` has neither brake.

## The mapping

`03-execution-substrate.md` §6: the runner *"maps the logical `max_turns` / `max_budget_usd` caps to the sandbox's physical `--memory` / `--cpus` / `--pids-limit` / wall-clock backstops."* The drawio *Permission gate* card: *"budget caps map to --memory / --cpus / --pids-limit"*. Backlog Story 3.5: *"Map logical `max_turns`/`max_budget_usd` to physical limits"*.

> [!question] No formula
> No source says how a dollar budget or a turn count becomes a memory size, a CPU count or a timeout. PRD §11.1 and §13 put the limits in the settings `sandbox_profile`, set by the user. Whether the runner derives them from the step's caps or simply applies the configured values is open. See [[Sandboxing Open Questions]] #12.

## Levels

The limits are the project's only, kept in the repo so they travel with the code. There is no app-wide default (PRD §13's settings sandbox section, see [[Sandbox Profile Setting]]) and no per-step override. Without a memory value, a Docker container gets a quarter of Docker's memory; OpenSandbox keeps the SDK's 1 CPU and 2 GiB.

## Related

- [[Step Guardrails]]
