---
tags: [lamproom, monitor, decisions]
module: Monitor
---

# Monitor Open Questions

Places where the sources disagree or leave a gap. Each needs a decision before building. Anything another note labels a **proposal** is listed here too. Questions already tracked in [[Flow Design Open Questions]] are linked rather than repeated.

## What the monitor is

### 1. Does the monitor replace the board?

PRD §13 specifies `/p/[slug]` as a Kanban board: *"Columns come from the project's active flow ordered by `board_order`, prefixed by fixed `Backlog` and `Todo` columns and suffixed by `Done`."* Feature map §5, backlog Story 2.2, the old design handoff (1b, 1c) and the drawio *Board* cards all design columns. The monitor mockup has no columns: one row per task with the flow as a bar. It has no route (brand `lamproom/monitor`). Is the monitor the v1 board, a second screen beside it, or the home page? See [[Board Projection]]. 
### 2. One project or every project?

The board is per project (`/p/[slug]/tasks`), and a project is one repo. The monitor shows tasks from six repos (`lamproom/api`, `core`, `docs`, `providers`, `runner`, `web`) on one screen, as the inbox does (*"Every pending question across all projects"*, PRD §10). Can the monitor be narrowed to one project? The mockup never mentions a project: each task carries only an `owner/name` repo label, shown in the row detail header, with no filter on it.

### 3. One flow version per screen?

The topbar shows one flow and `v4`. The flow bar, the pipeline graph (hard-coded node positions) and the hand-off rules all assume every task runs the same graph. Tasks pinned to different versions, or projects with different flows, are not designed. [[Version Pinning]] notes the same. How do rows with different flows render, and what does the pipeline show?

### 4. How does the monitor reach the live run viewer and task detail?

The live run view is built at `/runs?run=<name>`, and the inbox's cards link to it. The monitor's *Open the log* and *Read review.md* open the inline [[Task Row Detail]]. Nothing in the mockup links to the run view or the task-detail screen. **Proposal:** the row detail's log header links to `/runs?run=<name>`, and the task id links to task detail.

### 5. Batches and other question shapes in the band

The band renders a question as option buttons keyed `1`–`9`. The inbox handles batches and five shapes (yes/no, pick-one, pick-many, number, text). The same task, `csv-export`, is a single three-option question on the monitor and a five-question batch in the inbox mockup. What does the band show for a batch, a text or a number question: a link to the inbox, or a reduced card?

## Money

### 18. Is "under a tenth" a rule?

The guide: *"A healthy board keeps it under roughly a tenth of the bill."* Guidance only, or a threshold that colours the number or alerts? Same as [[Cost And Control Open Questions]] #18.

### 19. Progress on a running step

The old handoff's card has a progress hairline (*"turns vs. that step's median"*), backlog 2.2 asks for it (with a BUG that it is always 0 %), and `02` §4 notes it needs incremental `num_turns`. The PRD card has none. The monitor has only a sweep animation and the elapsed time. Does the monitor show progress?

## Workers and views

### 21. Do Timeline and Pipeline ship in v1?

Neither is in the PRD, the backlog or the feature map. The PRD's timeline is per task, in the detail sheet.

### 23. Pipeline counters

*"sent back ×N today"* sums `attempts − 1` over every run, so failed retries count as sends back, and there is no date filter. *"finished today"* counts every finished task. Should these be the review → build loop only, and today only?

### 24. Where is Start?

The board's card and task sheet have Start, which opens New run linked to the card. The monitor has no backlog column, no drag and no Start control. Where does Start live if the monitor replaces the board? 
### 25. Sandbox posture in the status bar

The status bar always says *"sandbox **container**, egress **default-deny**"*: it is a fixed string (`monitor.html:1064`), and so is the row detail's *"container · default-deny egress"* (`monitor.html:867`). A run's tier comes from its project's trust and its flow's sandbox (`packages/cli/src/isolation.ts`): a Trusted project's run without a flow box works on the host, where the egress allowlist does not apply. What does the status bar show when runs differ, and is draft mode shown ([[Cost And Control Open Questions]] #5)? Same as [[Sandboxing Open Questions]] #35 and [[Settings And Plumbing Open Questions]] #8; see [[Sandboxing In The UI]].

### 27. Light or dark

The monitor is light only. PRD §13 says *"Dark-first"*. Tracked as [[Settings And Plumbing Open Questions]] #7 and [[Human In The Loop Open Questions]] #34.

### 28. The monitor's flow

The monitor draws the six-step flow without a check step or the `explain` gate. Under D27 a step names an agent, a skill or both, and `check` is a shell step with no model, which breaks the tooltip's `Label · model`, the worker row's model column and the per-model burn rate. A nine-step flow bar with two gates and a check step, and a nine-node pipeline, are not designed.

### 29. Owners on the monitor

The inbox mockup has a `who` per item (*dana*). The monitor has no owner. Feature map §5 idea: *"waiting on Alice" vs "waiting on you"*. Out of v1 under PRD §17 (no user accounts), but the band's *Needs you* assumes every item is yours.

## Plumbing

### 31. Loading, error and lost-connection states

The monitor mockup has empty states only. The old handoff designed inbox loading and *"Lost the orchestrator"* states (stale data kept at `opacity .45`, controls disabled). 
### 34. Monitor endpoints

A run's stop, and a gate's Retry with a note or an allowed host, exist per run (`/api/runs/[run]/stop` and `/answer`). No endpoint serves the monitor's snapshot or live stream. **Proposal** in [[Monitor API And Routes]]. The sibling sets' proposals for the same gaps are collected in [[Execution Open Questions]] #47.

## Added on grounding review

Found when these notes were checked against the sources a second time.

### 41. Furthest-advanced after a rework

PRD §4: *"A card's column is derived from its furthest-advanced step instance."* The old handoff's looped-back card (`Vibe Kanban.dc.html`) is labelled with the step that failed (`Review · attempt 2 of 3`, *"Sent back to Implementation"*) while the work runs upstream. The monitor's *where* column names the running step instead. Which one should a row name after a rework?

### 43. One colour for gates and questions?

The old handoff: *"only two of those ever mean "act now" (amber = a question with a clock, accent = an approval decision)"*. The mockups use one ochre for both (*"ochre `#A35A00` wants you"*), and petrol for running.

### 44. The keyboard on first load

*"Number keys act on the top item in Needs you — the oldest one — so you can clear the band without ever choosing what to look at next."* On the seeded screen the oldest item is the `billing-webhook` failure, which has no key. `a`, `r` and `1`–`9` do nothing until it is cleared with the mouse. Should failures get keys, or should each key act on the oldest item of its own kind?

### 46. `Esc` in the reason box

The guide's key list gives `Esc` as *"Close the detail, cancel a reason box"*. In the mockup the reason input takes focus when it opens (`monitor.html:1100`) and the key handler returns early for any input (`monitor.html:1126`), so `Esc` never reaches it. Fix the mockup or the guide.

### 48. Failures counted as waiting on you

The status bar's and the pipeline readout's *waiting on you* use `needsList().length`, which includes failed runs, while the status bar also counts `N failed`. A failed task is counted twice. Should *waiting on you* mean gates and questions only, as the **blocked** filter does?

### 49. Amber when nothing waits

The guide: *"When nothing is blocked … every trace of amber leaves the screen."* The topbar's *wasted* figure is always ochre (`.stat.warn`). Keep it as the one permanent warning, or colour it only above a threshold (#18)? The row's `$X wasted` uses brick instead.

### 50. Step state for screen readers

The flow bar and the row icons are `aria-hidden`, so a screen reader hears neither the task status nor any step state; hatching only helps sighted users in greyscale. The tabs use `aria-selected` without `role="tab"`. Backlog 9.4 sets an accessibility baseline. What text alternative should the bar carry? 
## Related

- [[Monitor Index]]
- [[Flow Design Open Questions]]
