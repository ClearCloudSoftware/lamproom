---
tags: [lamproom, memory, index]
module: Memory
---

# Memory Index

Project memory is built: `packages/cli/src/memory.ts` keeps a project's notes in the `memories` table of `lamproom.db`, lr-run-flow recalls them by keyword into the prompt's seventh part and commits after a run ends done, and the project page lists them with **Forget** and **Forget all**. These notes design the rest: the user, agent and task scopes, the `MemoryStore` port and its adapters, Mem0, the recall audit, the settings block, and proving that memory pays.

## Start here

- [[Memory Overview]]: the gaps the unbuilt scopes close, and the principles that bind them
- [[Memory Glossary]]: the terms of the unbuilt design, including the overloaded words *commit*, *scope* and *user*

## Core concepts

- [[MemoryStore Port]]: the interface, its two calls and its types
- [[Memory Scopes]]: the four scopes side by side, and the scope union a run recalls from
- [[User Memory Scope]]: the single operator's preferences and recurring answers, across projects
- [[Agent Memory Scope]]: what one role or skill picks up across runs
- [[Task Memory Scope]]: why attempt 1 failed, for attempt 2
- [[Memory Adapters]]: `mem0` and `mem0-cloud` beside `none` and `local`, and when Mem0 comes
- [[Mem0 Adapter]]: the later, self-hosted adapter with fact extraction

## Behaviour and rules

- [[Memory Commit]]: what each scope is written from, and how one run's output splits
- [[Contradictions And Freshness]]: supersede under Mem0; editing, task memories after the task, undo
- [[Memory Trust Boundary]]: the injection scan, research briefs, Mem0 on the host only
- [[Measuring Memory Payoff]]: wasted spend, inbox repeats, the net figure

## Where it shows

- [[Memory In The UI]]: the task-detail aside, the settings block, `/costs`, search, edit and the trace
- [[Memory Settings]]: the `memory` block: adapter, endpoint, scopes, recall limit

## Under the hood

- [[Memory Data Model]]: scope columns, FTS5, `run_memories`, the settings block, the port types
- [[Memory API And Routes]]: routes for the trace and the task aside
- [[Memory Storage]]: where Mem0 keeps memories, and what leaves the machine

## Direction

- [[Memory Roadmap]]: unbuilt v1 items, designed beyond the PRD, later, ideas, out of scope
- [[Memory Open Questions]]: the questions still open about the unbuilt parts

## Related

- [[Human In The Loop Index]]: answers, the most valuable thing memory holds ([[Answers And Memory]])
- [[Task Detail Index]]: *carried in from memory* ([[Memory Carried Into A Task]])
- [[Cost And Control Index]]: the memory bucket ([[Memory Cost Accounting]])
- [[Capability Library Index]]: agents and skills, the owners of the agent scope
