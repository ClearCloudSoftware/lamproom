---
tags: [lamproom, sandboxing, open-questions]
module: Sandboxing
---

# Sandboxing Open Questions

Every place the sources disagree or leave a gap. Several overlap questions already raised in other components; those are cross-referenced rather than repeated in full.

## Policy

### 4. Gate rule versus mockup rule
The PRD pairs permission mode with the tier. The flow-designer mockup pairs the approval gate with the sandbox and has no permission-mode field. → [[Flow Design Open Questions]] #13

## Vocabulary

### 7. What is a *sealed container*?
Defined only as *"a sealed container with no network"* (flow-designer guide). **Proposal A:** a `container` with `egressAllow: []`. **Proposal B:** a stronger tier, as [[Step Guardrails]] proposes. A sealed container with no network could not reach the model endpoint, so A only fits shell steps unless the proxy is still allowed. Unresolved.

## Configuration and data

### 8. Per-step override has no column
PRD §11.1 *"overridable per step"*; backlog 1.1 adds `step_defs.sandbox_profile`; PRD §5 has no such column. → [[Sandboxing Data Model]]

### 10. Global allowlist or per-step allowlist?
PRD §11.1 holds one allowlist in `settings.sandbox_profile`, overridable per step. Every mockup speaks of *"this step's allowlist"*. Merge rules (replace or union) are unstated. **Proposal** shape in [[Sandboxing Data Model]].

### 12. The logical-to-physical mapping
`03` §6 says the runner *"maps"* budget and turns to `--memory`, `--cpus`, `--pids-limit` and the wall clock; no formula. → [[Resource Limits]]

## Mounts, hooks and credentials

### 28. Key injection for Codex
`ANTHROPIC_BASE_URL` is Claude-only; the drawio lists `api.openai.com (later)`. → [[Agent Providers Open Questions]] #23.

## Runtime and scope

### 35. Status bars show one posture
With per-step tiers, a single *"sandbox container"* may be wrong; with no Docker it should read *host*. → [[Sandboxing In The UI]]; [[Monitor Open Questions]] #25; [[Settings And Plumbing Open Questions]] #8.

## Related

- [[Sandboxing Index]]
- [[Sandboxing Roadmap]]
