---
tags: [lamproom, flow-design, index]
module: Flow Design
---

# Flow Design Index

Flow Design is where you define the **recipe** a task follows: a graph of steps wired by routes that fire always, on pass or on fail. The designer (`/flows`) and the engine are built; these notes keep what is not: the shared library, adoption, pinning a version on a task, the board's step order, per-step sandboxes, and the seeded flows still to ship.

## Versions and adoption

- [[Flows And Flow Versions]] — adopting a version, archiving, cost by version, who owns a flow
- [[Version Pinning]] — a task keeping the version it started on; promote or Start
- [[Editing And Saving A Flow]] — the adopted → edited → saved lifecycle and *Save as v(n+1)*

## The library

- [[Flow Library]] — same-name grouping, variants, ★ org default, forks, domains
- [[Adopting And Adapting A Flow]] — preview, **Use this flow**, borrowing a step

## The screen

- [[Flow Design Screen]] — the version chip's adopted and preview states, the status bar's tasks per version
- [[Flow Design Controls]] — the draft mode toggle, the library's controls, a per-step sandbox
- [[Canvas Layout And Board Order]] — `board_order` for the board

## Rules

- [[Step Guardrails]] — a sandbox and egress allowlist per step, the *unattended and unsandboxed* flag
- [[Flow Validation]] — capability, provider-match and tool checks, the hooks notice

## Under the hood

- [[Flow Data Model]] — where the library's metadata and adoption would live
- [[Flow Design API And Routes]] — preview, adopt, running-task and export endpoints

## Content and direction

- [[Seeded Flows]] — the nine-step *Software delivery* seed, the `researcher` template, the mockup's sample library
- [[Role Starter Flows]] — a ready-made flow per job function (an idea)
- [[Flow Design Roadmap]] — what is left, ideas, out of scope
- [[Flow Design Open Questions]] — the questions still open

## Related

- [[Capability Library Index]] — the skills and agents that steps draw on
- [[Capabilities In Flows]]
- [[Sandbox Configuration]] — the per-step sandbox override
