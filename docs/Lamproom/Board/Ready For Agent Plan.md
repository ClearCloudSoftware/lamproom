# Ready for agent: from a move to a running task

A plan, 2026-12-15, not built. Mockup: [ready-for-agent.html](../../mockups/ready-for-agent.html).

## The problem

You move a card to `ready-for-agent` and nothing happens. Traced on `dev` (e5f3228):

1. **The move only changes the status.** `PATCH /api/projects/[id]/tasks/[source]/[key]` runs `moveTask`, which is one `UPDATE tasks SET status`, then writes back to Jira. Nothing watches the status, and no dispatcher exists (gap 9 in the Software Factory checklist).
2. **The column promises what isn't built.** Its text (`STATUSES` in `packages/core/src/board.ts`) says "The triage agent checks it first; then Start run." There is no triage agent.
3. **A missing flow stays silent until you press Start.** A project has one `defaultFlow`. It is null when the project type lists no flow that exists in `flows/` (`projects.ts:261`). The board never says so. Start then opens New run with no flow picked.
4. **Start is hidden and works from anywhere.** It sits in the task sheet, not on the card, and it works from `backlog` as well as `ready-for-agent`. So `ready-for-agent` means nothing that `backlog` doesn't.
5. **Moving is clumsy.** The only way to move a card is the sheet's "Move to" buttons. There is no drag and drop.
6. **One flow for every type.** A bug and a task run the same `defaultFlow`. The `task_types` table (type → flow) is designed in [Task Types And Statuses](Task%20Types%20And%20Statuses.md) but not built.

The demo project's data was not on disk when this was written, so the trace comes from the code and the docs, not from a recording.

## The experience we want

**Moving a card to `ready-for-agent` is the instruction.** Lamproom either starts it, or says on the card exactly why it hasn't and offers the one fix.

## The plan: four stages, each its own branch off `dev`

### Stage 1: say what's true (UI only, small). Built 2026-12-15

Built on `feature/ready-for-agent-ux`: the strip and the card line (`flowReady`, `readyLine` and `flowFix` in `app/projects/board-model.ts`, with tests), Start on the card, the sheet's line, the column text, drag and drop, and the no-flow warnings on the project page, the projects list and the wizard's done card. One addition to the list below: a flow that **fails the flow check** counts as not ready, and its fix is *Fix in the designer*, because New run would refuse it anyway. Likewise a flow that runs the project's check command (an empty `shell:`, as `feature` and `bugfix` have) counts as not ready in a project with no check command, and its fix is *Set a check command* (`needsCheckCommand` on the flow summary). Checked in a browser against a scratch data folder, in three states: a flow that's ready, one that fails its check, and no flow. Drag, a refused drop, the sheet's line and Start → New run all passed, with no console errors. Leftovers are in [[Deferred Work#Ready for agent]].

- **A readiness strip** above the board. It names the flow tasks and bugs run, how cards start, and how many are running and queued. When the column can't do what it says (no flow, or the budget is spent), the strip turns ochre and offers one button: *Pick a flow* or *Raise the cap*.
- **A line on each `ready-for-agent` card**, with one reason and one action: *Won't run: no flow for tasks · Pick a flow*, *Waits for Start · Start*, *Queued · next*, *Held: budget spent*.
- **The sheet says what a move will do before you make it**: "Move to ready-for-agent and it starts delivery right away", or "won't run: this project has no flow".
- **Rewrite the column text** so it stops promising the triage check until that check exists.
- **Drag and drop** between columns, with native HTML drag events (no new dependency). The `canMove` rules decide the drop targets, and a refused column shows red while you drag over it.
- **The wizard and the project page** warn when a project ends up with no flow.

### Stage 2: which flow each type runs. Built 2026-12-15

Built on `feature/flow-per-type`. Alex chose tasks and bugs only, so stories still run no flow. Two changes from the list below:
- The two fields, *Flow for tasks* and *Flow for bugs*, sit on the project's **General** settings page under *Default flow*, not on a page of their own. All the project's flow choices are in one place, and the board's *Pick a flow* already links there.
- The table is `task_type_flows` (project, type, flow), not the proposed `task_types`.

What was built:
- `flowFor` in `packages/core/src/board.ts` picks a card's flow: its type's, else the default.
- A new software project gets `feature` for tasks and `bugfix` for bugs when the library has them (`typeFlows` on the project type in `settings.ts`). Existing projects keep running their default flow.
- `lr-project set --type-flow task=<flow>` sets a type's flow; `bug=` with no flow sends bugs back to the default flow.
- The board works out readiness per type (`readyStrip`), and New run opens on the card's flow.
- The project's problem lines cover every flow it runs.

It was checked in a browser against a scratch data folder. Setting *Flow for bugs* to `bugfix` turned the strip into "tasks run feature · bugs run bugfix", the bug card into "runs bugfix", and its Start into New run on `bugfix`. With no check command, the strip gave one line per type, each with *Set a check command*.

The original list:

- Add a **Flows & starting** page to project settings: one row per type. Task and bug each pick a flow. Story shows *soon* (story-breakdown). Epic shows *runs no flow*. `defaultFlow` stays as the fallback.
- Add the `task_types` table (`packages/cli/src/schema.ts` + a migration). Start and the dispatcher look up the flow by the card's type.

### Stage 3: ready means go (the dispatcher, gap 9). Built 2026-12-16

Built on `feature/ready-dispatcher`:
- **The setting** is the `ready_starts` table: *Start it by itself* or *Wait for me to press Start*, and *Runs at once* (1 to 10, default 2). Both are on the project's General settings page, under the flows. From the command line: `lr-project set --auto-start on|off --runs-at-once <n>`. A project created from now on starts by itself; an older one has no row, so its cards still wait for Start.
- **The dispatcher** (`app/api/runs/dispatch.ts`) runs a pass every 20 seconds. For each project that starts by itself, it settles ended runs, then starts the tasks and bugs that have waited longest in `ready-for-agent` while fewer than the cap are in progress. The cap counts every in-progress card, including a run waiting on you at a gate.
- **The claim**: `claimTask` moves the card to `in progress` with no run in one guarded UPDATE, and the in-memory `STARTING` set is gone. A press of Start and the dispatcher share `startCard`. At server start, a card a restart left starting goes to `backlog`, with a note to check Runs first.
- **Held**: a refused start (budget spent, Docker down, a flow lr-run-flow won't run) puts the card back with lr-run-flow's reason in `tasks.held`. The card shows *Held: …*, and the dispatcher tries it again after 5 minutes. Moving the card clears the reason.
- **Turned away**: a run that failed having run only its first step (you chose *Fail the flow* at triage's or reproduce's gate) sends its card to `needs-context`, which says so, and Jira follows.
- **The board**: the strip says "cards start by themselves, 2 at a time (1 in progress)". A ready card says *Starts by itself*, or *Starts when a run ends* when the cap is full, and its button reads **Start now**. The column text no longer tells you to press Start.
- **No new work for gates.** Cards already say "run waiting on you" with a link to the run.

It was checked against a scratch data folder, using a shell-only flow library so nothing called an AI. Three ready cards with a cap of 2: two started in the first pass, and the third started in the pass after both runs ended. A flow failed at its first step and answered *Fail the flow* sent its card to `needs-context`. A flow refused for a missing check command left its card held with lr-run-flow's words. Saving *Wait for me to press Start* and 3 runs at once from the settings page was stored.

The original list:

- Add a project setting, **When a card enters ready-for-agent**, with two options: *Start it by itself* or *Wait for me to press Start*. It also takes a run cap for the project (default 2) and uses an app-wide cap for the machine.
- **A dispatcher loop** in `instrumentation-node.ts`, beside the knowledge scheduler. On each pass it takes the oldest `ready-for-agent` card while there's a free slot, and starts the card's flow through the same path as `startLinked`.
- **The claim is one conditional SQLite update**: `UPDATE tasks SET status='in progress', run=? WHERE … AND status='ready-for-agent' AND run IS NULL`, through Drizzle. It replaces the in-memory `STARTING` set, so two passes never start the same card. Gap 9's lock file plus temp-file rename predates the move to SQLite and isn't needed.
- **Held, not failed.** When the budget is spent, Docker is down (the `lr-doctor` checks) or starting is paused, the card stays in `ready-for-agent` with the reason on it. Running cards finish.
- **Start now** on a card skips the queue and the cap, because it's an explicit act. Start stays allowed from `backlog` and `ready-for-human`.
- When a run waits at a gate, its card turns ochre with the action (*Approve plan*), and the action links to the Inbox.
- **The flow's own triage is the ready-for-agent check.** `feature` starts with a `triage` step and `bugfix` with `reproduce`. When you fail the run at that step (split it, hold it, can't reproduce), the card moves to `needs-context` with that step's output as the reason, rather than staying `in progress` with a failed run.

### Stage 4: dropped (2026-12-16)

The plan had a separate triage agent check every card moved to `ready-for-agent` and bounce unclear ones to `needs-context`, off by default because it cost money on every move. Alex agreed to drop it: the `feature` flow already triages the task as its first step, with your approval, and `bugfix` reproduces the bug first. A second check would triage every card twice. Stage 3 sends a card the flow's triage turns away to `needs-context` instead. Triage of new cards in `needs-triage` is a separate, unbuilt feature.

## Decisions (Alex, 2026-12-15: "go with your recommendations")

1. **A new project starts cards by itself**, 2 at a time. Existing projects keep *Wait for Start* until you switch them. (Stage 3.)
2. **Start from `backlog` stays**, and becomes "Start now" (skip the queue) once stage 3 adds the queue.
3. **Stage 2 ships after stage 1.** Alex is writing new flows in another session meanwhile.
4. **Drag and drop is in stage 1.**

Until stage 3, every project behaves as *Wait for Start*: a card in `ready-for-agent` says it waits for Start and carries the Start button.
