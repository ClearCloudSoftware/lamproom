---
tags: [lamproom, cost-and-control, decisions]
module: Cost And Control
---

# Cost And Control Open Questions

Places where the sources disagree or leave a gap about the parts of Cost And Control that are not built. Each needs a decision before building. Anything another note labels a **proposal** is listed here. Questions already tracked in a sibling set are linked rather than repeated in full.

## What the numbers mean

### 5. Draft mode

Draft mode is built as a testing aid: a setting, app-wide and per project, that moves every AI step to OpenRouter's free router ([[Draft Mode]]). These points stay open for the cheapest-model mode it may become:

- **Where the toggle lives.** PRD §13 and feature map §19: settings. Drawio: on `/costs` (*"Costs & settings"*). Flow-designer mockup: in the designer topbar. Flow Design Open Questions #28.
- **Model id.** `haiku` (PRD, drawio) or the logical `fast-cheap` (`06` §15). [[Capability Library Decisions]] D20 makes the Claude aliases the logical ids in v1, so under that reading `haiku` is already logical. Flow Design Open Questions #15, [[Execution Open Questions]] #45.
- **Effort.** The PRD forces `low`. The mockup changes only the model chip.
- **Budget.** The mockup's draft ceiling counts `$0.05` per step; no source caps budget in draft mode, and `06` §15's transform changes only model and effort.
- **Transform order.** No source fixes it. **Proposal** (shared with [[Settings And Plumbing Open Questions]] #10): draft mode, then sandbox resolution, then the permission gate last.
- **Rollups.** Do draft-mode runs count toward *cost per finished task by flow version*? They would make a version look cheap.
- **Visibility.** Does the board or monitor show that draft mode is on? `06` §15: *"the flow editor and board read settings for display toggles"*, but no indicator is drawn. No mockup outside the designer shows it.

See [[Draft Mode]].

### 6. The rate table

`CLAUDE_PRICES` (`packages/cli/src/live-cost.ts`) is a hand-kept list of Anthropic's prices by model id; it prices Claude's live estimate and the Docker proxy's calls ([[Deferred Work#Cost page]] item 3). Still open:

- Where a versioned, dated table lives and who keeps it current.
- The shape. **Proposal:** `price_rates(provider, model, effective_from, input_per_mtok, output_per_mtok, cache_read_per_mtok, cache_write_per_mtok)`, which also implements `06` §12's *"versioned and dated"* idea.
- `price(provider, …)` needs a provider id the run record lacks (#14), and a model key (#24).
- The probe splits cache writes by lifetime (`cache_creation.ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens`), while `Usage` has one `cacheWrite`. If the two lifetimes are priced differently, one `cache_write_per_mtok` is not enough (**inferred**).

See [[Pricing Service]].

### 10. What is cost per finished task?

Bill or kept? Do failed and cancelled tasks count (PRD says *"completed"*, feature map *"finished"*)? Do draft-mode runs (#5)? Does a task that crossed a flow-version change count once, under its pinned version? Task Detail Open Questions #18.

The flow library's `~$/task` has no definition either. **Proposal:** cost per finished task for that flow version ([[Cost Surfaces]]). See also #22.

### 11. What does "per step definition" group by?

PRD §13 wants *"what `/grill-me` actually costs"* (a skill). Feature map §18: *"per step (so you can see what a particular skill really costs you)"*. Backlog 8.1: *"per step def (by flow version)"*. `step_defs.id` changes every version. Group by `step_defs.id`, by step key across versions, by skill, or by agent? See [[Spend Rollups]].

No source spells out the joins behind any rollup. **Proposal** in [[Spend Rollups]]: every rollup starts from `runs` and joins through `step_instances` to `step_defs`, `tasks` and `projects`; model × effort reads `runs` alone.

## Interfaces

### 12. API gaps

- `GET /api/costs` takes `days` (7, 30 or 90) and `project`, not `from` and `to`, and returns spend per day, the wasted runs and the burn rate, no other rollup. **Proposal** for the other rollups' fields in [[Cost API And Routes]].
- No endpoint for chrome *spend today*. It belongs on the summary poller (backlog 9.2), which is unnamed.

### 13. The missing rollups have no design

No mockup, no guide. No trend axis for *cost per finished task*, and no drill-down from a rollup to tasks or runs. Does the memory bucket appear on `/costs`? See [[Costs Page]].

## Schema

### 14. What a run records

There is no `runs` table. A step run's record in its run folder's `state.json` carries its cost, not its model, effort or provider; the run's pinned `flow.json` holds those per step. The sources add `runs.model`, `runs.effort` (backlog 1.1, `02` §1), `runs.sandbox` (PRD §11.1) and `runs.provider` (`02` §1). The model × effort rollup and the PricingService need them per run: read from the pin, or recorded on each run? Also [[Agent Providers Open Questions]] #16 and [[Settings And Plumbing Open Questions]] #22. See [[Cost Data Model]].

### 15. Where the memory bucket lives

`06` §12 and PRD §11.2 tag memory spend separately. No source gives it storage. **Proposal:** `memory_usage(at, adapter, op, tokens, cost_usd)`.

A second gap: recall adds a seventh prompt part of up to 6,000 characters (PRD §7). Those tokens are billed inside the run (**inferred**). Do they count as run cost, or are they memory's cost? If they count as run cost, the *net* figure never sees them. Same as [[Memory Open Questions]] #22. See [[Memory Cost Accounting]].

## Guidance and display

### 18. Is "under a tenth" a rule?

*"A healthy board keeps it under roughly a tenth of the bill."* (monitor guide). A threshold that colours or alerts, or guidance only? The inbox sample sits at about 13% with no signal. Monitor Open Questions #18.

### 22. Runs or tasks behind the recipe average?

The flow library shows `Software delivery @core v4` at `~$2.14/task` with `182 runs` (`flow-designer.html:293`, `:577`). The task Cost tab says *"this recipe averages $2.14 across 182 tasks on v4"*. A task has many runs, so both can't be 182. Which count does the average divide by? Related to #10.

## Coverage

### 23. Model calls that are not runs

Mem0's extraction model (*"its extraction LLM is metered separately"*, drawio *Mem0 OSS server* card) belongs to no step, so nothing gives it a run record (**inferred**). Every rollup reads only runs. Does its spend land nowhere, in the memory bucket (#15), or in a bucket of its own? [[Memory Open Questions]] #24.

### 24. Which model id the ledger records

`runs.model` and the rate table could key on the step's alias (`sonnet`), a logical id (`fast-cheap`), or the id the CLI reports (`claude-fable-5-1` in the probe's `modelUsage`). The *model × effort* rollup and `PricingService.price(provider, model, …)` both depend on the choice. `06` §15 says the run records the *"resolved"* model. Agent Providers Open Questions, Logical Model Ids.

## Related

- [[Cost And Control Index]]
- [[Monitor Open Questions]]
- [[Task Detail Open Questions]]
- [[Flow Design Open Questions]]
- [[Human In The Loop Open Questions]]
