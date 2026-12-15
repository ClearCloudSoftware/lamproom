---
tags: [lamproom, monitor, index]
module: Monitor
---

# Monitor Index

The Monitor is the Lamproom screen you leave open all day: every task at a glance, everything waiting on a human at the top, how busy the worker slots are, and a running bill. No page renders it yet. Its pieces live on `/runs` (the live run view, Stop, answers and gate decisions), `/inbox` and `/costs`; these notes keep what is still to build.

> [!important] The one idea to get right first
> The monitor shows where work **is**, not where you would like it to be. The engine moves every task by following the flow. You have exactly four levers: *"approve, send back, answer, retry or stop"* (monitor guide). Colour appears only where something is happening or something is wanted, so **amber on the screen means a human is the bottleneck**. See [[Needs You Band]].

## Start here

- [[Monitor Overview]]: purpose, place in the system, design principles
- [[Monitor Glossary]]: the monitor's terms, and the overloaded words *waiting*, *timeline* and *board*
- [[Monitor Screen]]: the five bands, their marks, the screen's states, responsive and accessible rules

## The screen

- [[Needs You Band]]: everything blocked on a human, oldest first, with inline decisions; a batch or text question is not designed
- [[Worker Slots]]: the collapsed strip and the expanded slot rows, with Stop per slot
- [[Burn Today And Wasted]]: the topbar's burn, today and wasted figures, and wasted per row
- [[Pulse View]]: one row per task with its flow bar, filter and sort
- [[Flow Bar And Step States]]: the row's cells, their six states and the tooltip
- [[Task Status Icons]]: five task statuses (six icons) and which one wins
- [[Task Row Detail]]: the inline detail under a row: step chips, live log, artifacts and spend
- [[Timeline View]]: a Gantt of every task's runs, with the time spent waiting on you
- [[Pipeline View]]: the flow as a graph with counts per step and the retry loops, to find the bottleneck
- [[Monitor Controls]]: every control on the screen and the keyboard model

## Plumbing

- [[Board Projection]]: the read model that turns step state into rows, and how the monitor differs from the PRD board
- [[Monitor API And Routes]]: the missing monitor snapshot and stream endpoints

## Planning

- [[Monitor Roadmap]]: the board with flow columns, the monitor's designed pieces, ideas, out of scope
- [[Monitor Open Questions]]: what to decide before building it

## Related

- [[Flow Design Index]]: the recipe the monitor shows running
- [[Capability Library Index]]
