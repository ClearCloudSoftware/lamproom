---
tags: [lamproom, task-detail, index]
module: Task Detail
---

# Task Detail Index

Task Detail is the Lamproom view of **one task's whole story**: every step and run it went through, the files it produced, what it cost, and the evidence you need at a gate to decide whether the work should ship. There is no task page yet: the board's task sheet shows the task, its run and its PR, with Start and Move to, and runs, artifacts and workspaces have their own pages. These notes keep what is still to build.

> [!important] The one idea to get right first
> The screen is built for **one moment**: an agent wants your go-ahead. Its answer to *"should this ship?"* never rests on the agent's own account of what it did. Every step wrote a real file into the task's own workspace, so the plan can be lined up against what actually landed in the tree. **Deviated**, not missed, is the verdict to fear. See [[Plan Versus Built]] and [[Deciding At A Gate]].

## Start here

- [[Task Detail Overview]] — purpose, place in the system, design principles
- [[Task Detail Glossary]] — the screen's terms, including the overloaded *acceptance criteria*, *send back*, *waiting* and *story*

## Behaviour and rules

- [[Deciding At A Gate]] — the gate banner on the task, Approve and Send back there, the walkthrough and its reading order
- [[Plan Versus Built]] — the four per-item verdicts, the layout, and how they could be produced
- [[Task Actions]] — task-level Pause, Send to backlog, Cancel, Open workspace, and stopping a run from its story row
- [[Task Cost And Wasted Spend]] — per-task bill, kept and wasted, the header numbers, the Cost tab, the recipe average
- [[Questions Within A Task]] — the questions a task asked, recorded in its story
- [[Memory Carried Into A Task]] — the aside's memory block, and the scopes it needs
- [[Pinned Flow On A Task]] — pinning a flow version and capability commits on a task, and the newer-version notice

## The screen

- [[Task Detail Screen]] — layout, regions, states, empty states, responsive
- [[Task Detail Tabs]] — Story, Plan vs built, Files, Cost
- [[Task Detail Marks]] — the three alphabets and the status pill
- [[Task Detail Controls]] — every control and key

## Under the hood

- [[Task Detail API And Routes]] — the route, and the missing task read, stream and task-action endpoints

## Content and direction

- [[Task Detail Roadmap]] — the unbuilt v1 items, designed beyond the PRD, ideas, later, out of scope
- [[Task Detail Open Questions]] — what to decide before building the page

## Related

- [[Flow Design Index]] — the recipe a task follows
- [[Capability Library Index]] — the skills and agents its steps run
