---
tags: [lamproom, monitor, workers, concurrency]
module: Monitor
---

# Worker Slots

The cap exists: **Runs at once** in settings (`maxRuns`, default 4, 0 for no limit), kept by the run queue (`packages/cli/src/run-queue.ts`). Agent and shell steps take a slot, manual steps don't, and an asking agent keeps its slot until it parks; `/runs` marks a run waiting for one `queued`. The strip on the monitor is not built.

Band 2 of the [[Monitor Screen]]: *"How saturated the machine is. Collapsed to one line; click to see each slot."*

## Collapsed strip

```
▸ WORKERS ■■■■ 4/4 · queue 2 · $20.28/hr   build · sandbox-egress · › edit runner/src/sandbox/egress.ts
```

- That is the seeded screen at load: four running, two queued. The guide's anatomy diagram draws an illustrative `3/4 · queue 5`. The ticker's log line is one of the run's canned lines and changes every 1.8 s of real time (`logLine()`), so the line shown here is only an example
- Four squares, filled petrol when busy
- `running/cap`, the queue length, the burn rate
- A ticker with the first running slot's step, task and current log line, or `all slots idle`

## Expanded

Click the strip or press `w`. One row per slot:

| # | task | step | model | elapsed | current action | cost | |
|---|---|---|---|---|---|---|---|
| 1 | sandbox-egress | build | opus | 33m | `› edit runner/src/sandbox/egress.ts` | live $ | **stop** |
| 4 | — idle — | | | | | | |

Below the rows, when anything is queued: `queued · cost-rollup·plan  pdf-import·research`, each queued run as `task·step`.

**stop** ends that run. 
The guide: *"Opens the four slots: which task, which step, which model, elapsed, live cost, and the line the agent is on right now."*

## Related

- [[Burn Today And Wasted]]
- [[Monitor Controls]]
