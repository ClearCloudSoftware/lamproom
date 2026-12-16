---
tags: [lamproom, monitor, glossary]
module: Monitor
---

# Monitor Glossary

| Term | Meaning |
|---|---|
| **Monitor** | The screen `lamproom/monitor`: needs-you band, worker strip, and three views over the live tasks. The tracker files it under one component with the PRD's **board**; whether it replaces the board is [[Monitor Open Questions]] #1. |
| **Board** | PRD §13 `/p/[slug]`: a Kanban read model whose columns are Backlog, Todo, one column per flow step, and Done. See [[Board Projection]]. |
| **Projection / read model** | A view derived from the task and step-instance rows, never written to. *"Board = projection of `step_instances` → CQRS; read model derived from write model."* (architecture README) |
| **Column** | One board column per step definition, ordered by `board_order`. On the monitor the columns survive only as the cells of the flow bar. |
| **Card** | A task on the PRD board. The monitor calls it a **row**. |
| **Row** | One task in the [[Pulse View]]: icon, id and title, flow bar, where, timing, cost. |
| **Flow bar** | The row's strip of cells, one per column of the flow. A split column holds one half-height cell per parallel step. |
| **Cell** | One step's state on the flow bar. See [[Flow Bar And Step States]]. |
| **Task status** | The row icon: *Failed*, *Waiting on you* (gate or question), *Running*, *Idle*, *Done*. Five statuses, six icons. See [[Task Status Icons]]. |
| **Step state** | A cell's state: `pending`, `queued`, `running`, `waiting on you` (gate or asking), `failed`, `done`. |
| **Needs you** | The band of things blocked on a human, oldest first. See [[Needs You Band]]. |
| **Split badge / ⑂2** | The mark that a task is running two parallel branches. PRD: *"a split badge listing the active branches"*; mockup: `⑂2` after the task id. |
| **Worker / slot** | One concurrent agent run. The cap is **Runs at once** in settings (`maxRuns`). See [[Worker Slots]]. |
| **Pulse / Timeline / Pipeline** | The three views. See [[Pulse View]], [[Timeline View]], [[Pipeline View]]. |

> [!warning] Overloaded words
> - **"Waiting"** — on the monitor, *waiting on you* means a gate or a question. A task waiting for a worker is **queued**, and its row icon is **Idle**. The monitor guide says *"queued is not the same as pending"*.
> - **"Timeline"** — the monitor's [[Timeline View]] is a Gantt of every task's runs. The task detail screen's *step timeline* lists one task's steps.
> - **"Board"** — the PRD board (Kanban) and the monitor (pulse list) are filed under one component by the tracker. No source says they are the same screen ([[Monitor Open Questions]] #1). The task-detail mockup's back button still says **Board**.

## Related

- [[Monitor Index]]
- [[Monitor Overview]]
