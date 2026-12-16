---
tags: [lamproom, cost-and-control, index]
module: Cost And Control
---

# Cost And Control Index

Most of Cost And Control is built: each step run's recorded cost, the live cost, spend, wasted and budget on the run page, the `/costs` page (spend per day kept and wasted, burn rate, today, the wasted runs), the monthly project budget, spend caps per step and per flow, wasted spend, draft mode, and counting spend at the sandbox's egress proxy. These notes hold what is left.

## Where money shows

- [[Costs Page]]: the three `/costs` rollups it lacks, and a custom date range
- [[Cost Surfaces]]: the screens that don't show money yet: the app chrome, the board, the monitor, the inbox panel, task detail, the flow library
- [[Spend Rollups]]: per step definition, per model × effort, per finished task by flow version

## Control

- [[Pricing Service]]: one code path that prices every provider, with a versioned, dated rate table
- [[Draft Mode]]: the cheapest-model mode (haiku, low effort) as a `RunSpec` transform, and a designer toggle
- [[Memory Cost Accounting]]: memory's own spend tagged apart, so the ledger can show the net

## Under the hood

- [[Cost Data Model]]: what the rollups, the rate table and the memory bucket would store
- [[Cost API And Routes]]: the `/api/costs` fields and dates, the board's card cost, the chrome's summary

## Direction

- [[Cost And Control Roadmap]]: unbuilt v1 items, designed beyond the PRD, ideas, out of scope
- [[Cost And Control Open Questions]]: the questions still open about the unbuilt parts

## Related

- [[Monitor Index]]: burn, today and wasted in the topbar
- [[Task Detail Index]]: one task's Cost tab
- [[Flow Design Index]]: the flow library's `~$/task`
