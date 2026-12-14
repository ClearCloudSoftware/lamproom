---
tags: [lamproom, execution, behaviour, start]
module: Execution
---

# Starting A Task

How a task goes from the backlog to its first running step.

## Two moves: promote, then start

| Move | What it does | Source |
|---|---|---|
| **Promote** (Backlog → Todo) | Pins the flow version, creates the worktree | *"POST /api/tasks/:id/promote -- backlog -> todo, pin flow, create worktree"* (PRD §12) |
| **Start** (Todo → running) | Hands the task to the engine | backlog 2.1: *"**Start** (todo → running): decide auto‑start on promote vs explicit Start; expose it on the card and in the sheet."* (**GAP/DEC**) |

Feature map §3: *"**Start a task** — Kicking off a task gives it a clean, private copy of the code to work in and locks in the recipe it will follow."* And the open question: *"❓ Should starting a task happen automatically when you pull it out of the backlog, or be a separate "Start" button?"*

> [!question] D1: auto-start or a Start button
> Backlog decision D1: *"Auto‑start on promote vs explicit Start"*, default *"Explicit Start button on card + sheet; promote stays cheap"*. The drawio *Lamproom ideation* card agrees: *"D1 · Auto-start on promote? / Default: explicit Start button on card + sheet; promote stays cheap."*
>
> The backlog intro records why it matters: *"**Todo → running had no UI trigger.** PRD implies promotion leads into the flow; the code added `POST /api/tasks/:id/start` with no button until 2026‑09‑09 (still uncommitted)."* The PRD's API list (§12) has no start endpoint.
>
> The mockup guides read the other way: promote **is** the start. The task-detail guide's lifecycle diagram draws *"you promote it"* from `backlog` straight to `running`, with no `todo` box. The monitor guide's beat 2, *"You promote it"*: *"The first step is now in line. It has a private copy of the repo waiting for it, but no worker yet"*. No mockup draws a Start button ([[Monitor Open Questions]] #24, [[Task Detail Open Questions]] #10). See [[Execution Open Questions]] #1 and [[Promoting A Task]].

## Start from a task's sheet

Alex chose the explicit Start button (D1). It is built, and **promote is not**. A person starts a task like this:

1. Open the task on the project's board. A task or bug in `backlog`, `ready-for-agent` or `ready-for-human` has a **Start** button on its sheet, above **Move to**. A story, an epic, a card in progress and a closed card have none.
2. **Start** opens the **New run** sheet already filled in:
   - **Flow**: the project's default flow.
   - **Folder**: the project's repo folder.
   - **Work in**: a task workspace named after the card's import key. A card that already has a workspace keeps it. Otherwise a key of at most 40 letters, digits, `-` and `_`, starting with a letter or digit, such as `PROJ-123`, is the id as it is. Any other key is made into one like this: each run of other characters becomes one `-`; leading `-` and `_` are dropped; the rest is cut to leave room for a code, and trailing `-` and `_` are dropped; then a `-` and a code of up to 7 letters and digits, worked out from the whole key, go on the end. So `feat.login` becomes `feat-login-` and its code. A key with nothing left (all symbols) gets `task-` and the code. The id is never longer than 40 characters. You can change the id in **New run** before you start.
   - **Task**: the card's title, description, acceptance criteria and non-goals, written as text. This text becomes the agent's prompt: it starts every agent step's prompt, as you see it. Read it, and edit or cut anything you don't want the agents to read, in **New run** before you press **Start run**.

   Different keys get different ids: `feat-login` stays `feat-login`, while `feat.login` and `feat login` each get their own code, and so do two long keys that share their first 40 characters. Two keys can still meet in rare cases: the code is short, so two keys' codes can match, and a key can be spelled exactly like another key's id, code included. Cards with the same id share one workspace: Start finds the workspace already there and picks it up again, with the earlier card's work in it, instead of making a new one. If two cards need their own, change **Work in** before you start.
3. Everything else on **New run** still works: the flow list, the check of the workspace, *run even with uncommitted changes*, the budget, and **Start anyway** when the project's month is spent. **Start run** is off while the start is going, so a double click, or Enter pressed twice, starts one run and shows no refusal.
4. When the run starts, the card moves to `in progress` and keeps the run and its workspace. The card shows one line, such as *run running*, that opens the run. The sheet shows the same line.
5. The board checks the run every 10 seconds. When the run ends, the card moves to `ready-for-human`, and its line says whether the run is done, failed or was dismissed. A card with a done run says *run done: land it* and opens the **Land** page for the workspace. Landing moves the card to `done`.
6. When a pull request opens for the task, the card is `done` and shows a *pull request* line with its pull request icon, and the sheet shows the address. Both are a link only when the address starts with `https://`.

Start refuses, with the reason in the sheet, when:

- the card can't be started from where it sits, or it isn't there any more (refresh the board);
- the folder isn't the project's;
- another Start for the same card is going;
- the run itself refuses, in the words of `lr-run-flow`.

If the card was deleted while the run started, the run still goes. The sheet says the card was not linked.

**New run** on the runs page stays as it was, for free text in any folder. A run started there never moves a card, even in a task's workspace.

A card whose run folder is gone shows no run line, and moves to `ready-for-human` the next time the board reads it.

## What promote does

> [!warning] Promote and demote are not built
> There is no Promote button, no `POST /api/tasks/:id/promote`, and no demote. **Start** makes the worktree, and moving a card back to the backlog keeps its workspace. The rest of this note is the design from before.

From PRD §11 and backlog 2.1. No source gives the order of these steps. The intake side is [[Promoting A Task]]; the workspace side is [[Creating A Workspace]].

1. `git -C <repo_path> worktree add <repo_path>/.vibe-worktrees/task-<id> -b vibe/task-<id>` (PRD §11).
2. *"Store both paths on the task."* (PRD §11)
3. *"pre‑create `.vibe/task-<id>`; append `.vibe-worktrees/` to `<repo>/.git/info/exclude` so the parent repo stays clean"* (backlog 2.1, **PRD/FIX**).
4. *"Pin `tasks.flow_id` at promotion; project flow edits never move in‑flight tasks."* (backlog 2.1, **PRD**)

Acceptance agrees: PRD §14 M2, *"Promote Backlog → Todo creates a worktree. No agents run yet."*; PRD §16, *"Promoting a task creates a git worktree on its own branch"*; backlog 10.1, *"Promote creates worktree + branch."*

As built in lr-run-flow (2026-10-23), there is no promote, and a flow starts with `pnpm lr-run-flow --folder <dir> --task <file> <flow.yaml>` or, since 2026-11-10, the runs page's **+ New run** (below). There is no worktree or branch: every step works in place in the folder the run names (the lr-run-flow plan; worktrees are on its *Left out* list). The flow file is a reusable recipe with no folder or task of its own; each run gives both (Alex's call, 2026-10-23). At start the host:

1. takes the folder's lock, `<folder>/.lamproom/lock`, first, so a second `lr-run-flow` there is told `<flow.yaml>: --folder: another lr-run-flow (pid <n>) is working here on <run folder>; if it is not, delete <lock>` rather than about the first one's edits; a lock whose lr-run-flow has died is replaced, and what that one left running is stopped ([[Worker Lifecycle]]);
2. refuses a folder whose tracked files have uncommitted changes, unless `--allow-dirty` is passed (Alex's call); untracked files don't count, a folder outside git gets a warning, and `--resume` never checks;
3. adds `.lamproom/` to the repository's local exclude file, as step 3 above does for `.vibe-worktrees/`, so a `git add -A` during the flow leaves the host's files out;
4. claims a run folder, `runs/<YYYY-MM-DDTHH-MM-SS>-<flow name>/` (in `LAMPROOM_RUNS_DIR` instead when it is set, as of 2026-11-10), and pins the loaded flow there as `flow.json`, with the run's folder and the flow's budget; the artifacts go to `<folder>/.lamproom/<run folder name>/`. It then prints `-- flow <name>: <n> steps in <folder>, a budget of $5.00` (or `…, no budget ceiling`) and `-- run folder <run folder>`;
5. under `sandbox: { runtime: opensandbox }` (2026-11-10), opens one box holding the folder at its last commit, writes the box's id and relay token to `<run folder>/sandbox.json` (mode 0600) for `--resume`, and prints `-- sandbox <id>: <folder> at its last commit; egress <hosts>`; a box it cannot open refuses the run, `<flow.yaml>: sandbox: cannot open an OpenSandbox box: …`, with exit 2 ([[OpenSandbox Runtime]]);
6. writes `<run folder>/host.json`, `{ pid, page }`, which stays while this host drives the run, so the runs page can tell it is alive and whether it takes answers (2026-11-10), then starts the engine.

See [[Run Flow Reference]] and [[Execution Storage]].

As built (2026-11-10), **+ New run** on `/runs`, or the flow designer's **Run**, which opens it on that flow, sends `POST /api/runs` with the flow, folder, task and an optional budget and allow-dirty. The route writes the task text to `runs/.started/<id>.task.md`, spawns a detached `lr-run-flow --folder <folder> --task <that file> --page <flows folder>/<flow>.yaml` in the folder that holds `runs/`; the child inherits `LAMPROOM_RUNS_DIR`, so its run folder lands where the page lists runs. It sends its output to `runs/.started/<id>.log`, and waits for `-- run folder` until lr-run-flow has printed nothing new for 60 s (since 2026-12-09; it prints a line before each slow setup step), then stops lr-run-flow alone, so on macOS and Linux a `git worktree add` it waits on still finishes. A refusal comes back as 422 with lr-run-flow's own words. The folder must be absolute or start with `~/` (`cli/src/flow-start.ts`). That a route spawns the run is what was built, open to Alex's review ([[Execution Overview]]).

> [!question] Which process runs `git worktree add`?
> PRD §12 puts *"create worktree"* in the promote route, in `apps/web`. The drawio draws the *Workspace manager* (*"git worktree add / remove per task"*) inside `apps/worker`, and `apps/web` as *"thin: validates, calls core, enqueues; never spawns agents"*. No job kind creates a workspace (PRD §5 `jobs.kind`; drawio *Job loop*). PRD §2 bans only *"a long-lived child process"* from route handlers, so a short `git` call in the route is allowed by the letter. See [[Execution Open Questions]] #69, [[Workspaces Open Questions]] #2 and [[Job Queue]].

`tasks.capability_pins` is *"set when the task starts"* (PRD §5). Whether that is promote or Start is not stated.

As built in lr-run-flow (2026-10-23), `flow.json` pins the flow, the task text and each step's prompt text when the flow starts, and `--resume` never reads the YAML again (the lr-run-flow plan). Skills and plugins are not pinned: `skills:` folders are copied afresh at every launch and `plugins:` folders mounted as they stand, so a later attempt, or a `--resume`, uses what they hold by then. Pinning them waits for the capability library's pins (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

> [!warning] Pinned at promotion, or at start?
> The sources split on when the flow is pinned and the workspace made:
>
> | At promotion | At start |
> |---|---|
> | PRD §5 `tasks.flow_id`: *"null while in backlog, pinned on promotion"* | PRD §4: *"Flows are version-pinned at task start."* |
> | PRD §12: *"backlog -> todo, pin flow, create worktree"* | drawio *Lamproom ideation*: *"Tasks pin flow_id at start"* |
> | PRD §11: worktree *"On promotion from Backlog to Todo"* | drawio *Functional components*: *"Start task / pin flow version"* |
> | backlog 2.1: *"Pin `tasks.flow_id` at promotion"* | feature map §3: *"Kicking off a task gives it a clean, private copy of the code to work in and locks in the recipe it will follow."* |
> | PRD §14 M2: *"Promote Backlog → Todo creates a worktree."* | feature map §14: workspace *"created when the task starts"* |
> | PRD §16: *"Promoting a task creates a git worktree on its own branch"* | architecture README: *"a task pins its version at start"* |
>
> While promote and Start were one move, the two readings were the same. Once D1 separates them, "task start" is ambiguous. See [[Execution Open Questions]] #2, [[Workspaces Open Questions]] #1 and [[Flow Design Open Questions]] #7.

The drawio *Harness architecture* page draws a different worktree path: *"<repo>/.lamproom/worktrees/task-<id> on branch lr/task-<id>"*. The task-detail mockup has a third: `~/.lamproom/ws/auth-refactor` on branch `lamproom/auth-refactor` (`task-detail.html`). See [[Execution Open Questions]] #3, [[Workspace Naming]] and [[Task Workspace]].

## What Start does

No source spells out the steps. From the drawio *Life of one step*:

> *"A You press Start, or the engine advances a task. A server action validates the request. B Next.js writes the task and step rows plus a start_run job, then returns. It never spawns anything."*

*Proposal*, assembled from PRD §5 and §8:

1. Set `tasks.status = 'running'`.
2. Create a `pending` step instance for every step definition with `is_entry = 1`.
3. Enqueue one `start_run` job per entry instance.

How many entry steps a flow may have is not settled. Backlog 5.1's validation lists *"exactly one entry"*, and backlog 8.2's inspector has a field *"entry"*, which supports reading it as one entry step; [[Flow Design Open Questions]] #23 reads it so. `02` §2 states a similar rule as *"exactly one producer"*, which allows the other reading, one producer per `requires` entry ([[Execution Open Questions]] #65). The seeded flow starts at `research`. See [[Step Definitions]].

> [!check] Answered by lr-run-flow, 2026-10-23
> One entry step and one producer per artifact type (the lr-run-flow plan). The entry is the step no route points to (Alex's call) or, when every step has a route into it, the step a top-level `entry:` names (Claude's call, 2026-10-23, open to Alex's review); several steps with no route in are an error. The engine starts a flow with one run of its entry step. See [[Run Flow Reference]].

## Going back

> [!warning] Not built
> There is no demote. Move the card back to `backlog` from its sheet: it keeps its workspace and its run link, and **Start** on it picks the workspace up again.

*"Demote (todo → backlog) keeps worktree; re‑promote reuses it."* (backlog 2.1, **NEW**). Feature map §3: *"Send a task back to the backlog (keeping its workspace)"*. No demote endpoint is listed in PRD §12.

The task-detail mockup's **Send to backlog** is a wider move: *"Returns the task to the backlog, keeping its workspace and everything it produced."*, and it *"can happen from anywhere"*, including a running task. Whether it is the same action as demote, what it does to live runs, and whether a re-promote pins a newer flow version are not stated. See [[Demote And Re-Promote]], [[Workspaces Open Questions]] #9 and #10.

## On the screens

- Board: *"Drag is enabled only between Backlog and Todo — everything downstream is driven by the engine, and dragging there would lie about what the system does."* (PRD §13).
- The monitor has no promote or Start control ([[Monitor Open Questions]] #24).
- Task sheet: backlog 2.3 lists *"Retry, Cancel, Cleanup, Promote, Start, Demote."* (**PRD/GAP**). Backlog 9.4 asks for a *"keyboard equivalent for promote/demote"*; no key is named.
- The drawio *Functional components* Intake box: *"Promote Backlog → Todo / the only drag that means anything"*.

## Related

- [[Execution Index]]
- [[Task Lifecycle]]
- [[Version Pinning]]
- [[Task Workspace]]
- [[Execution Controls]]
- [[Promoting A Task]]
- [[Creating A Workspace]]
- [[Demote And Re-Promote]]
