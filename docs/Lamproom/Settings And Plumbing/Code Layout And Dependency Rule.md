---
tags: [lamproom, settings-and-plumbing, plumbing, architecture]
module: Settings And Plumbing
---

# Code Layout And Dependency Rule

`packages/core` imports only Node builtins today, but nothing enforces it: `eslint.config.mjs` has no restricted-imports rule.

## The rule

PRD §3: *"The one rule that matters: **`packages/core` imports no framework, no database driver and no CLI.** The engine, loop guard, advancement rules, prompt builder, fingerprinting and the port interfaces live there. Next.js is one shell around the core, not its home, so a later CLI, a different UI or remote workers reuse the same logic without a rewrite. Keep this rule from the first commit: it is cheap now and a rewrite later."*

Architecture `README.md`: *"**Dependency rule for the rebuild:** the domain (flow engine, board projection, question protocol, cost ledger) depends only on **ports**; everything provider-specific is an **adapter** behind one. `core/` and `runner/` must never import from `adapters/` — only from `core/ports/`. Enforce with a lint rule."* The drawio repeats it: *"core/ never imports adapters/ — Only core/ports. Enforce with a lint rule."*

## Why it matters here

- Provider knowledge stays in adapters, so *"If a route ever needs to know whether it's Claude or Codex, something leaked upward."* (`06` §15)
- The acceptance test for the whole design: adding Codex needs *"Zero changes to: engine, board projection, HITL protocol, notifier, cost rollups, viewer, API."* (`06`)
- Draft mode is a pure function, so it can live in core ([[Settings Overrides And Spec Transforms]]).
- Reference files *"depend on **nothing but Node builtins**"* and avoid *"TS features that need a transform (e.g. parameter properties, enums) so strip-only runtimes keep working."* (`reference/README.md`)

## Related

- [[Settings And Plumbing Open Questions]]
