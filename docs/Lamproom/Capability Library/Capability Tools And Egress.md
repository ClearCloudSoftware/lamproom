---
tags: [lamproom, capability-library, security, sandbox]
module: Capability Library
---

# Capability Tools And Egress

`/library` marks the network tools (`Bash`, `WebFetch`, `WebSearch`) amber, and the plugins that ship `.mcp.json` or hooks. What is not built is the explainer that goes with them.

## Installing does not open the wall

> [!important]
> **Egress is default-deny at the step, not the capability.** A skill that asks for `WebFetch` still fails closed until the host it needs is on that **step's** allowlist.

> [!warning] Whose allowlist?
> The mockups and guides always say *this step's* allowlist. PRD §11.1 keeps one allowlist in `settings.sandbox_profile`, *"overridable per step"*, and no column holds a per-step list. [[Capability Library Open Questions]] #23; [[Sandboxing Open Questions]] #10. 
So the amber chip is **not** a warning that something is unsafe. It is a note that *this capability will not work until someone also changes a step's allowlist* — and that you should know which host before you approve that change.

Wiring a network-capable capability is therefore a **two-part job**:

1. Install the capability and reference it from a step.
2. Add the host it needs to that step's egress allowlist.

## Where the explainer shows

- Detail pane: **tools it may use**, with the explainer *"Amber tools can reach outside the workspace. Egress is default-deny, so a step using this still needs the host on its allowlist — installing the capability does not open the wall."*
- Install dialog: **tools it asks for**, with the callout *"It asks for WebFetch. This capability wants to reach the network. Egress stays default-deny — a step using it will still fail closed until you add the host it needs to that step's allowlist."*

## Related

- [[Capability Library Decisions]]
- [[Capability Library Open Questions]]
