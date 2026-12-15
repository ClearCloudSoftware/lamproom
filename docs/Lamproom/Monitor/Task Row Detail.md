---
tags: [lamproom, monitor, ui, detail]
module: Monitor
---

# Task Row Detail

The run page (`/runs?run=<name>`) already shows one run's steps, live log, artifacts and spend, with Stop. The row detail on the monitor is not built.

Clicking a row in the [[Pulse View]] (or `↵` / `o`) opens an inline detail under it, in two blocks. Only one row is open at a time.

## Left block: steps and live output

| Part | Content |
|---|---|
| Header | `STEPS` and the task's repo (`lamproom/api`) |
| Step chips | One per step that has a run, queued ones included: `Label` then `model · duration · cost` (or `model · queued`), `· ×N` when retried. Petrol for running, brick for failed, ochre for held. A task with no runs at all shows *"Not started"* |
| Sent back | When a gate was rejected: `← <your reason>` |
| Log header | `LIVE — build` with `33m · $5.96` when a run is live, else `LAST OUTPUT` |
| Log | The agent's recent lines, styled by kind; a failed run adds `✕ <error>` |
| Actions | **Stop this run** (only while a run is live) · **See it on the timeline** · **See the flow** |

## Right block: artifacts and spend

| Part | Content |
|---|---|
| Artifacts | Header *"the contract for the next step"*. One line per finished step: `.lamproom/<task-id>/<file>` and its size. Otherwise *"Nothing written yet."* |
| Spend | *This task, so far*, *Burned on redone work* (brick when non-zero), and *Sandbox: container · default-deny egress*, a fixed string for every task ([[Monitor Open Questions]] #25) |

Artifact files in the mockup: `brief.md`, `plan.md`, `changes.patch`, `test-report.md`, `review.md`, `summary.md`. A run writes its artifacts to `.lamproom/<run name>/<type>.md`. 
## Against the task detail screen

PRD §13 opens a *task detail sheet* from the card. The task-detail mockup is a full screen with **Story**, **Plan vs built**, **Files** and **Cost** tabs. The row detail is a short version of it, and the monitor has no link to the full screen or to the run page ([[Monitor Open Questions]] #4).

## Related

- [[Pulse View]]
