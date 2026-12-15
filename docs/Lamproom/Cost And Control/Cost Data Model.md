---
tags: [lamproom, cost-and-control, data-model]
module: Cost And Control
---

# Cost Data Model

There is no `runs` table. A step run's record lives in its run folder's `state.json` (`RunRecord` in `packages/core/src/flow/engine.ts`), with its cost (`costUsd`, null when the provider reported none), when it was spent (`costAt`), `wasted`, `error`, `attempt` and `retry`; the run's pinned `flow.json` holds each step's adapter, model, effort and limits. No task is linked to its runs yet ([[Unbuilt Features]] §1). What the unbuilt rollups, the PricingService and the memory bucket would add:

## Proposed additions

None of these are in a source. Each is listed in [[Cost And Control Open Questions]].

| Proposal | Why | Open question |
|---|---|---|
| `price_rates(provider, model, effective_from, input_per_mtok, output_per_mtok, cache_read_per_mtok, cache_write_per_mtok)` | The PricingService's rate table, *"versioned and dated"* | #6 |
| `memory_usage(at, adapter, op, tokens, cost_usd)` | The separate memory bucket | #15 |
| `runs.provider`, `runs.model`, `runs.effort` on each run | `price()` takes a provider; the model × effort rollup needs what actually ran (`02` §1, backlog 1.1: *"draft mode must not corrupt cost views"*) | #14 |

## Related

- [[Spend Rollups]]
- [[Pricing Service]]
- [[Flow Data Model]]
