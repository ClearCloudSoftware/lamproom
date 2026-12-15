---
tags: [lamproom, monitor, cost]
module: Monitor
---

# Burn Today And Wasted

`/costs` exists and shows burn now (the last 10 minutes of live cost, per hour), today (a local day) and wasted with its share of the bill (`packages/cli/src/costs.ts`). The monitor's topbar and its per-row figures are not built.

The topbar's three money numbers. The guide's table:

| Number | What it counts | Why you'd look |
|---|---|---|
| **burn** `/hr` | *"The per-hour rate of everything running right now, from each running step's model. It drops to zero the moment the last agent stops."* | *"To know what leaving the board running will cost you while you make coffee."* |
| **today** | *"The real bill: work you kept, plus attempts that were thrown away. It never goes down — sending a step back moves money between columns, it doesn't refund it."* | *"To sanity-check a day against what you got out of it."* |
| **wasted** `(N%)` | *"Only the thrown-away part, with its share of the bill next to it. A row shows its own share under its cost."* | *"It's the one number here you can actually act on."* |

**wasted** is the only stat with a warning colour (`.stat.warn`, ochre).

## Wasted is the number to attack

> *"It's every dollar spent on an attempt that was thrown away — a failed build, a run you stopped, a review you sent back. A healthy board keeps it under roughly a tenth of the bill. If it's climbing, the recipe is usually the culprit, not the code: check the Pipeline view for a thick retry loop."* (`monitor-guide.html:489`)

Elsewhere:

- Feature map §18: *"**Wasted spend, called out** — A specific number for money burned on work that got redone or thrown away, so you can actually go after it."*
- PRD §13 `/costs`: *"**wasted spend**: sum of `cost_usd` where `wasted = 1`, i.e. money burnt by rework loops"*.
- PRD §5 `runs.wasted`: *"1 if superseded by a rework loop or an infra retry"*.
- Feature map §4, on infra hiccups: *"It doesn't use up a try, but it still shows up in wasted spend."*
- Design brief: *"This needs its own treatment; it's the number that changes my behaviour"*.
- Pitch, a success measure: *"**Wasted spend is a number on a dashboard**, and it trends down as flows are tuned (baseline it in week 1)."* (`docs/pitch.md`)

## Per task

Each row shows its cost in bold and, when over half a cent, `$X wasted` in brick underneath. The [[Task Row Detail]] lists *This task, so far* and *Burned on redone work*.

## Related

- [[Pipeline View]]
- [[Worker Slots]]
