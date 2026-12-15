---
tags: [lamproom, task-detail, glossary]
module: Task Detail
---

# Task Detail Glossary

> [!warning] Overloaded words
> **acceptance criteria**, **send back**, **waiting** and **story** each mean more than one thing in the sources. Each one is flagged ⚠ below.

| Term | Meaning | Source |
|---|---|---|
| **Task detail** | The view of one task's whole story. A **sheet** in the PRD, the backlog and the drawio *ideation* page; a **page** in the mockup; the route `/t/[id]` on the drawio *Harness architecture* page. | PRD §13, drawio |
| **Acceptance criteria** | ⚠ On the task: *"the exact conditions that close the task"*. On a plan item: the *"accepts when"* line written by the Plan step. | PRD §5; mockup |
| **Send back** | ⚠ (1) At a gate: reject with a reason, re-queuing the rework target. (2) **Send to backlog**: a task action. The feature map's *"Pause, send back, or cancel"* uses the second sense. | guide; feature map §3 |
| **Waiting** | ⚠ The guide's task state *"waiting · on you · $0/min"*: a gate or a question. Not a PRD status; maps to `running` or `blocked`. Also *queued*, waiting for a worker. | guide |
| **Spine** | The header's row of one segment per step | mockup |
| **Story** | ⚠ The first tab: every step and its runs. Also the tracker's *"One task's whole story"* (mockups README: *"the whole story of one task"*), meaning the screen. | mockup; tracker |
| **Plan vs built** | The tab lining up `plan.md` items against the working tree | mockup |
| **Verdict** | One of *as planned*, *deviated*, *not built*, *unplanned*, on a plan item | guide |
| **Deviated** | *"Something was built for this item, but not what was asked."* | guide |
| **Unplanned** | *"A change nobody asked for."* | guide |
| **Hunk** | The diff excerpt behind a verdict | mockup |
| **Agent time** | *"The sum of run durations. **Not** how long the task has been open."* | guide |
| **Waiting on you** | *"How long the current gate or question has been open, ticking."* | guide |
| **Recipe average** | Cost per task on the same flow version | mockup; PRD §13 |
| **Pinned** | The flow version and capability commits a task keeps until it finishes | PRD §4, §5 |
| **Recipe** | The feature map's plain word for a flow | feature map §2 |
| **Pause** | *"Stops after the current run rather than mid-flight."* No PRD status | guide |

## Related

- [[Task Detail Index]]
- [[Task Detail Overview]]
