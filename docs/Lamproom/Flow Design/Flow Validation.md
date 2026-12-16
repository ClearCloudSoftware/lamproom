---
tags: [lamproom, flow-design, validation, rule]
module: Flow Design
---

# Flow Validation

The flow-designer guide's lede: *"the screen refuses to save a recipe that can't actually run."*

The graph and contract checks are built and shared: `validateFlow` (`packages/core/src/flow/flow.ts`) and the recipe loader (`packages/cli/src/flow-config.ts`) run under `lr-run-flow --check`, before every run, and on every edit in the designer's strip, where an error disables **Save**. They check inputs produced upstream, one producer per type, one entry, reachability, forward routes that don't loop, rework rules, names, keys, step kinds, sandbox keys, and warn about joins behind conditional routes, rework with nothing to read and agents with no cap. There is no known-types check: artifact types are an open set (Claude's call, 2026-10-23, open to Alex's review). The checks below are not built.

## The checks not built

| Check | Rule (source wording) | Severity | Source |
|---|---|---|---|
| **Capability contract** | *"every knob a step uses is supported by its target provider"* | *"a design-time warning"* (`01-ports.md`) | `02` §2; `01-ports.md` |
| **Provider match** | *"validation checks the pack's provider matches the step's provider"* | None given (`05`); *"the recipe will not save"* (capability-library guide). **Moot in v1**, which is Claude-only; the build overtook D1 with OpenCode on 2026-10-18 ([[Agent Providers Open Questions]] #38) | `05` §13 |
| **Tool intersection** | The agent ∩ skill tool set, narrowed by the step's allow list, drops a tool the skill declares | Warning | — |
| **Hooks missing** | *"a provider without them relies on the sandbox alone, and the flow editor says so"* | Notice | PRD §7 (`tool_hooks`) |
| **Unattended and unsandboxed** | No gate and sandbox `none` | Flag only, in the inspector | flow-designer mockup; see [[Step Guardrails#Unattended and unsandboxed]] |

Both real providers declare `tool_hooks` today (`packages/adapters/src/agent/claude/provider.ts`, `opencode/provider.ts`), so the hooks notice would show only for a provider that lacks them. Nothing reads a provider's capabilities at design time; [[Capability Negotiation]] designs that.

Open questions: capability severity #26, steps the host tier refuses #38 in [[Flow Design Open Questions]].

## Related

- [[Step Guardrails]]
- [[Provider Coverage And Portability]]
- [[Capabilities In Flows]]
