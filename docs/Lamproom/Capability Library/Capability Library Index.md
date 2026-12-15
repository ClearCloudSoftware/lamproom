---
tags: [lamproom, capability-library, index]
module: Capability Library
---

# Capability Library Index

The skills library is built: one app-wide store of Claude plugins at `<data>/skills/`, installed from a git URL, with `/library`, `/api/library` and `lr-library`. These notes cover what is not: **agents**, **packs**, **provider packs** and the **seeded** starter set.

> [!important] The one idea to get right first
> A **capability** is the logical thing a step asks for (`code-review`). A **provider pack** is one packaging of that capability for one agent CLI (a Claude plugin directory, a Codex config). See [[Capability Versus Provider Pack]].

## Start here

- [[Capability Versus Provider Pack]] — one pack per provider for the same capability
- [[Capability Library Decisions]] — the decided design for agents, seeds, packs and extra plugins (S1, S2, D1–D31)

## The kinds

- [[Capability Kinds]] — skill vs agent vs pack, their chips and detail blocks
- [[Agent Capabilities]] — named roles with a prompt, model, effort and tools
- [[Bundle Packs]] — skills, agents and flows installed as one unit

## Behaviour and rules

- [[Provider Coverage And Portability]] — Claude vs Codex packs, the coverage counter, and why a step can refuse a capability
- [[Capability Tools And Egress]] — the explainer that installing a network tool does not open the egress wall
- [[Capabilities In Flows]] — agents in steps, extra plugins, the provider check, spend and memory per capability

## The screen

- [[Capability Library Screen]] — kinds, agents, packs, providers and authors on `/library`
- [[Capability Library Controls]] — Define agent, the kind and provider filters, author search, Duplicate to edit

## Under the hood

- [[Capability Data Model]] — the `agents` table, provider packs, and the mockup's record fields
- [[Capability Library API And Routes]] — the agent routes and the update's note

## Content and direction

- [[Seeded Capabilities]] — the starter set of skills and agents for the *Software delivery* flow
- [[Skill Sources Analysis]] — 776 skills from 12 bookmarked repos, sorted into clusters to merge into one Lamproom skill each
- [[Capability Library Roadmap]] — unbuilt v1 items, ideas, a second provider, and what is out of scope
- [[Capability Library Open Questions]] — the questions still open: 5–7, 13, 16, 21–23, 25, 26

## Related

- [[Flow Design Index]] — the steps that draw on the library
- [[Agent Providers Index]] — the port and adapters that mount packs
- [[Sandboxing Index]] — the egress wall
- [[Memory Index]] — the agent/skill memory scope
