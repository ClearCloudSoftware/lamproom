---
tags: [lamproom, sandboxing, index]
module: Sandboxing
---

# Sandboxing Index

Sandboxing runs each agent step inside a security boundary instead of directly on the host. The Docker and OpenSandbox runtimes, the trust tiers, the egress and credential proxy and the guards are built and documented in [[Running Agent Work]]. These notes hold what is not built yet.

- [[In-Agent Hooks]]: the task's non-goal paths and the base-branch `git checkout` are not denied; the flow editor does not read `tool_hooks`
- [[Resource Limits]]: no default wall clock for agent steps, no logical-to-physical mapping, no app-wide or per-step limits
- [[Sandbox Configuration]]: the app-wide `sandbox_profile` and the per-step sandbox setting
- [[Sandboxing Data Model]]: where those two would be stored, and a proposed shape
- [[Sandboxing In The UI]]: the designer's Sandbox select, the status-bar posture lines, the monitor's failure card, the library explainer
- [[Sandboxing Roadmap]]: microVM, the mapping, the profile, Codex, `spec.json`, Mem0, ideas and out of scope
- [[Sandboxing Open Questions]]: what is still open about those

## Related

- [[Capability Tools And Egress]]
- [[Sandbox Profile Setting]]
