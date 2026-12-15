---
tags: [lamproom, task-detail, behaviour, cost]
module: Task Detail
---

# Task Cost And Wasted Spend

`/costs` exists, with spend per day, wasted spend and a wasted-runs list, all counted per run (`packages/cli/src/costs.ts`). Per-task figures, the Cost tab and the recipe average are not built.

What one task cost, and how much of that went nowhere. Feature map §18: *"Wasted spend, called out — A specific number for money burned on work that got redone or thrown away, so you can actually go after it."*

## The three money words

| Word | Guide definition |
|---|---|
| **Kept** | *"spend on attempts whose output is still in the workspace."* |
| **Wasted** | *"spend on attempts that were thrown away."* |
| **Bill** | *"the two added together. It never goes down. Sending a step back moves money from kept to wasted; it does not reduce what you owe."* |

## The four header numbers

From the guide's *The numbers, and what they don't say*:

| Number | Counts | Watch for |
|---|---|---|
| **bill** | *"Everything this task has cost — kept work plus thrown-away attempts."* | *"It never falls. If it looks high, open the Cost tab rather than guessing."* |
| **agent time** | *"The sum of run durations. **Not** how long the task has been open."* | *"A big gap between this and wall-clock means the task spent its life waiting on a human."* |
| **waiting on you** | *"How long the current gate or question has been open, ticking."* | *"Anything past your escalation window should already have reached you in chat."* |
| **retries** | *"Extra attempts across all steps. One retry is ordinary; three is a signal."* | *"A step that keeps retrying is usually blocked by the environment, not confused by the task."* |

### Agent time is not wall-clock

*"This task shows 22m of agent time, but it has been open far longer. The gap is time nobody paid for: 2m 14s while Plan waited on your answer, and the 5m and counting since the review gate opened. A run that asks you a question saves its place and stops billing, so a slow answer costs you calendar time and nothing else."* (guide)

## The Cost tab

- Heading: *where the money went* — *"grey is work that counted, red is work thrown away"*.
- **One bar per step**, scaled to the most expensive step. A grey kept segment, then a red wasted segment, then the total (`—` for no spend).
- **Summary**: kept `$2.13` · wasted `$0.48` (red) · bill `$2.61` · **this recipe averages** `$2.14` *"across 182 tasks on v4"*.
- **Red note**: *"$0.48 went nowhere. The first build attempt was killed by the sandbox — it reached for registry.npmjs.org, which was not on that step's allowlist. The host is allowed now, so the next task down this flow will not pay that toll again."*
- **Petrol note**: *"Answering is free. Plan paused for $0.00 while it waited 2m 14s on your answer — a run that asks a question stops billing until you reply."*

## The recipe average

`this recipe averages $2.14 across 182 tasks on v4` compares the task with its pinned flow version. The source is PRD §13's *"cost per completed task, trended by flow version"* and feature map §18's *"Cost per finished task — Tracked across recipe versions"*. The guide: *"Cost rarely decides a gate on its own — but a task well over its recipe's average usually means something went around in circles."* Both sources count only finished tasks (*"completed"*, *"finished"*), though neither says whether a failed or cancelled task counts. No source says bill or kept. The guide's *"Roughly on par with the recipe's average, plus a toll the sandbox charged once"* reads as kept ($2.13 against $2.14). The flow-designer mockup's library shows the same dollar figure for `Software delivery @core v4`, `~$2.14/task`, but over `182 runs`, where the Cost tab says *"182 tasks"*. See [[Task Detail Open Questions]] #18 and [[Cost And Control Open Questions]] #22.

## Related

- [[Task Detail Index]]
- [[Task Detail Tabs]]
