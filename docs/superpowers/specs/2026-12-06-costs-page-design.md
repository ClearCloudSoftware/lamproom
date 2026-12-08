# Cost page

Date: 2026-12-06. Branch: `feature/costs-page`, off `dev` at `a890d30`. Written by Claude from Alex's request: "Cost:
spending over time, burn rate and wasted runs". The calls below are open to Alex's review.

## Why

Runs cost real money, and today you can see it only one run at a time (the run page's spent and wasted) or as one
number per project (the last seven days on the project page, and this month against its cap). Nothing shows how spend
moves from day to day, what the agents running right now cost, or which runs were thrown away. The rail has held a
greyed **Cost** slot since the sidebar landed (`app/sidebar.tsx`). Feature map §18 asks for "a clear picture of where
the money goes", and the brief calls wasted spend "the number that changes my behaviour" (brief §5).

## Goals

A `/costs` page in the rail's Lamproom scope, in three parts:

1. **Spending over time.** One bar per day for the last 7, 30 or 90 days, each split into kept and wasted spend. Above
   the bars: today's spend and the window's spend.
2. **Burn rate.** The dollars per hour that the agents running now are spending, and how many agents are running.
3. **Wasted runs.** The window's wasted spend and its share of all spend, then the wasted step runs, costliest first.
   Each row shows when its run started, its project, its run, the step and attempt, why it was wasted, and its cost.

A project select scopes all three parts to one project. `GET /api/costs?days=&project=` serves the page. The rail's
**Cost** slot becomes a link.

## Non-goals

- The other rollups in PRD §13 (`docs/Lamproom/Cost And Control/Spend Rollups.md`): per step definition, per model ×
  effort, and cost per finished task by flow version. They stay on the Cost And Control roadmap.
- A cost ledger table or any other new storage. The page reads the run folders, as the project budget does.
- A pricing service or rate table. The page estimates Claude's running cost the way the run viewer already does.
- Changing what counts as wasted. The engine's `wasted` flag is the rule.
- Cost on the board, the inbox, or a monitor topbar.

## How the numbers are counted

- **Spend** is the sum of the step runs' `costUsd` in each run's `state.json`, through `countedCost`. **A run's whole
  cost counts on the day it started**, taken from its folder name, in local time. The project budget (its month) and
  the project page (its seven days) already use this rule, so this page's figures for a project match theirs.
- **Wasted** is the engine's flag. It marks runs that a rework, an escalation, a **Retry** at a verdict gate, an
  interrupt, or an infra failure discarded. Runs that **Fail the flow** stops aren't wasted (Running Agent Work,
  Execution). The record says why:
  - `error: 'interrupted'` is *interrupted*.
  - `error: 'superseded'` (a run still going when a rework discarded it, `engine.ts` `clearBelow`) is *redone*, and so
    is a record with no `error`.
  - Any other `error` is *failed*.

  A wasted run that cost nothing (a shell step, or a run that never launched) isn't listed.
- **Unpriced.** A step run whose `costUsd` is `null` (a Claude run stopped before its result) counts as $0. The page
  says how many such runs the window has.
- **Burn rate** is the cost each live agent step run added in the last 10 minutes, summed, times 6. A step run is live
  when its record says `live`, it isn't `queued`, and its run's host is alive (status `running` or `waiting`). Shell
  steps aren't agents. A step run's cost at a moment is its last `usage` event's `costUsd` up to that moment
  (OpenCode). Without one, it's an estimate from its tokens (`estimateUsd`, which prices Claude by model family).
  Before any tokens, it's 0. A live agent run with tokens but neither price is counted as *without a live price*. Burn
  ignores the window and follows the project select.
- **OpenCode's reported cost is taken as given**, including the $0 it reports for a model it can't price. The run
  already warns about that as it ends (`flow-exec.ts`). Such a run counts as free in spend and in the burn rate alike,
  so the two agree.

## Approaches

Where the data comes from:

| | How | Trade-off |
|---|---|---|
| **A. Read the run folders per request (picked)** | `listRuns`, then each in-window run's `state.json`, and the step log of each live agent run | No new storage and no backfill. It reads the same source as the budget, so the numbers agree. Each poll reads every run folder, as the rail already does every 5 s; fine at hundreds of runs (Deferred Work, Budget deferred findings). |
| B. A cost ledger table in SQLite, written as runs end | A Drizzle table and migration; `lr-run-flow` appends a row per ended step run | Fast queries and per-step timestamps. But it's a second copy of `state.json` that can drift, existing runs need a backfill, and the budget still reads folders. Worth it once folder scans get slow. |
| C. Timestamped costs from each run's `flow.jsonl` | Sum the `run_ended` events by the day they happened | Spend lands on the day it was spent. But then this page and the project's cap disagree about a run that crossed midnight or resumed days later. |

How the burn rate is measured:

| | How | Trade-off |
|---|---|---|
| **1. The pace of the last 10 minutes (picked)** | Σ over live agent runs of (cost now − cost 10 minutes ago) × 6 | This is the proposal in Cost And Control Open Questions #3. It falls to 0 when agents stop or wait on you. A young run's cost is divided by the whole window, so an expensive first turn doesn't spike the rate. It needs each live run's log. |
| 2. Cost so far ÷ time so far | Per live run | Simpler, but it spikes in a run's first minute and keeps counting an agent that's blocked on a question. |
| 3. Spend in the last hour | Across all step runs, ended ones included | A real number rather than a rate, but it needs every ended run's end time and lags by up to an hour. |

## Calls made, open to Alex's review

1. The burn rate is the 10-minute pace (approach 1). The 10 minutes is one constant, `BURN_WINDOW_MS`.
2. A run's whole cost counts on its start day (approach A), as the budget counts it.
3. The windows are 7, 30 and 90 calendar days, today included; 30 is the default. The project page's "last 7 days" is
   a rolling 168 hours, so the two figures can differ by part of a day.
4. The project select lists projects by slug and starts on **All runs**, which includes runs in folders no project
   owns. The URL keeps both choices (`?project=`, `?days=`).
5. The table lists the 50 costliest wasted step runs and says how many more there are.
6. The chart is shadcn's `chart` (Recharts), because the repo adds missing shadcn components instead of hand-rolling
   them; Recharts is also what PRD §13 names. Kept spend is `--done` grey and wasted is `--fail` brick, the colour the
   run page gives wasted.
7. The page polls every 10 s.
8. The pricing helpers (`totalsOf`, `estimateUsd`) move from `app/runs/log-lines.ts` to a new
   `packages/cli/src/live-cost.ts`, which has no Node imports, so the server can use them too. `log-lines.ts`
   re-exports them.
9. Which project a run belongs to stays one rule: a new `runOwner` in `projects.ts`, which the budget, the project page
   and this page all use.
10. `listRuns` stops throwing on a malformed `state.json` (a `runs` that isn't an array, or an entry that isn't an
    object); such a run counts $0. Today one such folder breaks `/api/runs`, the rail and the budget check, and it
    would break this page too. Fixing it in `listRuns` fixes all of them. `readRun` has the same weakness, but the run
    page is out of scope, so it goes to Deferred Work.
11. OpenCode's $0 for a model it can't price is accepted, as above, and listed in Deferred Work.

## Constraints

- shadcn/ui components from `components/ui/` (add `chart` and `table`), TanStack Query, `lucide-react` icons only, and
  "Lamproom" in all text (repo CLAUDE.md).
- Alex's house style: light only, zero radius, hairlines, no shadows, numbers in mono.
- Read `node_modules/next/dist/docs/` before writing Next code (AGENTS.md).
- A Trusted project's agents can write the run folders. So every cost goes through `countedCost`, a malformed record is
  skipped, and a step log is read only for an integer id and a step name that matches the log file pattern.
- The page imports values only from modules without Node imports (`budget.ts`, `live-cost.ts`); it imports `costs.ts`
  for its types only.

## Left to the builder

- The layout inside the house style, the tooltip's look, and how densely the axes are ticked.
- The loading and error states, built with the existing `<Loader>`.
- Any further limit accepted while building goes to `docs/Lamproom/Deferred Work.md`.
