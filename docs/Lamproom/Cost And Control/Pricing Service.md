---
tags: [lamproom, cost-and-control, concept, pricing]
module: Cost And Control
---

# Pricing Service

The one service that turns any provider's `Usage` into dollars (`06-cost-and-platform.md` §12). It is not built. What exists to build on: `CLAUDE_PRICES` (`packages/cli/src/live-cost.ts`), a hand-kept list of Anthropic's prices by model id that prices Claude's live estimate and the Docker proxy's calls, and OpenCode, which reports its own cost (0 for a model it has no price for); [[Deferred Work#Cost page]] items 3 and 5 list where those fall short. Nothing fills a recorded `costUsd` the provider left out: a Claude run stopped before its result records none and counts as $0.

```ts
interface PricingService {
  price(provider: string, model: string, usage: Usage): number;  // -> costUsd
}
```

## The passthrough

> **Genericize — the elegant part:** Claude reports `total_cost_usd`, so its price table is a **passthrough** (`usage.costUsd` already set). Codex reports tokens only, so the same service prices it from a `(provider, model) → rates` table. **One code path costs every provider uniformly**; native cost is just the degenerate case where the table isn't consulted. Every downstream rollup is provider-blind. (`06` §12)

```mermaid
flowchart TD
  U[Usage from result event] --> Q{usage.costUsd set?<br/>provider has native_cost}
  Q -->|yes · Claude| PT[Passthrough<br/>use costUsd]
  Q -->|no · Codex| RT[Look up provider, model<br/>in rate table]
  RT --> C[tokens × rates]
  PT --> RUN[(runs.cost_usd)]
  C --> RUN
```

## Adding a provider

`06`, *Where a new provider actually touches the codebase*, step 2: *"A `(codex, model) → rates` row in the price table (12), because `native_cost` is absent."* Step 4: *"Zero changes to: engine, board projection, HITL protocol, notifier, cost rollups, viewer, API."*

## Versioned and dated rates

An idea, not a requirement:

> keep the price table **versioned and dated**. When rates change, historical cost stays reproducible because each run prices against the table in effect at its `started_at`. (`06` §12)

> [!note] This only bites for priced providers
> For Claude the result's `total_cost_usd` is authoritative and stored once, so a rate change never touches history. The versioned table matters for providers priced from tokens, which includes a Claude run stopped or failed before its result.

## The mockups ask the same question

The inbox mockup seeds a pending question on task `provider-codex`, step `research` (`inbox.html:220`):

> *"The Codex CLI reports no per-call cost. Estimate spend from token counts, or record it as unknown and leave the totals honest?"* Options: **Estimate from tokens** · **Record as unknown**.

The inbox guide's walkthrough answers it **Estimate from tokens**. `06` §12 already assumes estimation.

## What is not specified

- Where a versioned, dated rate table lives and who keeps it current. *Prices that keep themselves current* are a feature Alex said "later" to ([[Deferred Work#Features you said later to]]).
- The rate shape: per million input, output, cache-read and cache-write tokens is the natural reading of `Usage`, but no source says so. The Claude probe splits cache writes into 5-minute and 1-hour lifetimes, which a single cache-write rate cannot tell apart (**inferred**).
- The provider id. `price()` takes `provider`, but a run record has no provider; `02` §1 proposes adding `runs.provider`.
- The model key: the step's alias, a logical id, or the id the CLI reports (`claude-fable-5-1` in the probe).

These are in [[Cost And Control Open Questions]] #6 and #24.

## Related

- [[Cost Data Model]]
- [[Provider Coverage And Portability]]
- [[Normalized Event Envelope]]
