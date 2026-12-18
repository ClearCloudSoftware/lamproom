---
tags: [lamproom, agent-providers, concept, events]
module: Agent Providers
---

# Normalized Event Envelope

The envelope is built: ten event kinds in `packages/core/src/ports/events.ts`, each with an optional `raw`, and each run's log keeps every event. The tenth, `plan`, carries a subscription plan's windows (`PlanWindow`: id, share used, reset time) with a `status` of `allowed`, `warning` or `rejected` and the `limiting` window; Claude emits it from the SDK's rate-limit event. It has no schema version, no model field and no OTel names, and nothing exports it.

## Versioned, standard names

> *"**Versioned, standard names.** This is the most-read contract in the system, so it carries a schema version (`v`, stored as `run_events.v`); readers handle the versions they know and fall back to `raw`. Field names follow the OpenTelemetry GenAI semantic conventions where one exists (model, token usage, tool name), so tracing (Langfuse or any OTel backend) plugs in through a plain exporter later, with no custom bridge."* — `01-ports.md`

PRD §7 repeats it: *"each event carries `v`, starting at 1. A reader handles the versions it knows and falls back to the raw line for the rest."* The drawio *Harness architecture* names the parser output *"NormalizedEvent v1 (versioned, OTel GenAI names)"* and a later *"Langfuse (later) / self-hosted traces via a plain OTel exporter from NormalizedEvent"*.


## A summary on every event

Only `tool_use` has a `summary`; PRD §7 gives every `run_events` row a `summary`. [[Agent Providers Open Questions]] #8.
