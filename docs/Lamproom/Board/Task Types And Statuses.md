---
tags: [lamproom, board, concept, proposal, statuses, task-types]
module: Board
---

# Task Types And Statuses

> **Proposal, 2026-11-17; open questions decided 2026-11-19; epic added 2026-11-27** (see [Decisions](#decisions-2026-11-19)). Built: the four task types, epics and stories grouped on the board, the ten fixed statuses with their category, owner and move rules (`packages/core/src/board.ts`), **Start** on a card and its sheet, drag and drop between columns, a flow for tasks and one for bugs (`task_type_flows`), cards in `ready-for-agent` that start by themselves, a card the flow's first step turns away going to `needs-context`, and Jira write-back by status name. Not built, and kept here: the triage agent for `needs-triage`, a story's flows (`story-breakdown`, `story-land`) and story branches, the wontfix question for a story's or epic's open children, custom statuses ([still open](#open-question-should-you-be-able-to-create-statuses-2026-11-27)) and custom types, keyboard navigation, `## status` sections in `BACKLOG.md`, GitHub write-back, and creating a card by hand. Mocked up in [`types.html`](../../mockups/types.html) and [`board.html`](../../mockups/board.html).

**Short answer.**

- **Don't** take Jira's type → workflow map. A project has **one list of statuses**, which are the board's columns. Each type picks only the **flow** its runs use.
- **Story** is a container. A story's flow ends by producing a list of tasks, not code. Once you approve the split, those tasks run like any other and land into a **story branch**. When the last one is done, the story lands that branch once, after an optional acceptance review.

Lamproom has a layer Jira doesn't: the **flow**. In Jira, a team adds statuses such as *In Review* or *QA* inside the In Progress category. In Lamproom, those are the steps of a run, shown as the flow bar on an `in progress` card. **Don't turn flow steps into statuses.** Statuses say who holds the card. Steps say what the run is doing.

## Statuses: category, owner, rules

Creating a status takes five things:

1. **Name**: kebab-case and unique in the project, because it becomes a markdown heading and a label.
2. **Category**: `todo`, `doing` or `done`.
3. **Owner**: you, or an agent. If an agent owns it, name the agent that moves cards *out*, or cards get stuck.
4. **Types that use it**, which defaults to every type. Untick a type and its cards never go there.
5. **Where cards come from.** Statuses you own get free moves from your other statuses. A status an agent owns needs at least one rule leading into it. Otherwise Lamproom warns that nothing can reach it, the same way flow validation warns about a step nothing feeds.

Where a status lands depends on the issue provider. Types and parents already come in from the markdown backlog (a class and `parent=` on the bullet), GitHub (issue type, a Feature with an `epic` label, sub-issues) and Jira, and a status already goes out to Jira by name. What is left:

| Provider | Status | Type | Children (an epic's stories, a story's tasks) |
|---|---|---|---|
| Markdown backlog | A `## needs-repro` section. Free, because the file is the board. | — | Children can't nest under the parent's bullet, because a card's `##` section is its status. |
| GitHub Issues | A label (`gh label create`). The `done` category closes the issue, and `wontfix` closes it as *not planned*. | — | — |
| Beads | Beads has fixed statuses (`open`, `in_progress`, `blocked`, `closed`). A custom status is a label on the nearest fixed status for its category. | `--type` (`bug`, `task`, `feature`, `epic`, `chore`). A story maps to `feature`, an epic to `epic`. | `parent-child` dependencies |
| Jira | **A Jira admin creates each Lamproom status there by hand**, with the same name (case ignored) and the same category, and lets every status move to it. The match by name is built. *Sync now* lists any status Jira lacks or files under another category, and cards in it don't go out until it exists. | — | — |

The exact `bd` commands are illustrative, as in the board mockup.

## Move rules: open by default

Free moves between your statuses, *Start run*, the dispatcher, landing, and a run the flow's first step turns away going to `needs-context` are built (`canMove`, `app/api/runs/dispatch.ts`, `settleTaskRuns` in `packages/cli/src/storage.ts`). The rule left is the triage agent's, and it is what the status graph draws:

- `needs-triage → *`: the triage agent.
- The status graph hides free moves. A toggle draws them, which shows why Jira users stop drawing them.

## Task types

Tasks and bugs pick their flow on the project's General settings page (a new software project gets `feature` and `bugfix`), and an epic runs no flow. What is left:

- **A story runs `story-breakdown`** (proposed: research → split → approve ✋), **then `story-land`** (acceptance, if on → land ✋). A story is user-facing value too big for one run, and it never builds code itself. Today a story runs no flow.
- **Types are rows**, so a project can add one later. A spike is a task whose flow ends in a report, and a chore is a task.
- **Who sets the type:** you, when you create a card. Otherwise the importer, or the triage agent while it reads `needs-triage`, decides it along with where the card goes.

## Should Lamproom have a story type?

**Yes, as a container.**

For:

- **Agents do best on small, well-scoped tasks.** A story is the unit people think in. Splitting it into tasks the agents can run is real planning work, the work the `plan` flow's `breakdown` step already does.
- **Parallel runs.** Each task gets its own worktree and branch, cut from the story branch, so independent tasks run side by side. Each one lands into the story branch as a small change that's easy to review.
- **Every provider already has parent and child issues.** GitHub has sub-issues, Beads has epics with `parent-child`, Jira has sub-tasks and epic children, and Linear has sub-issues. Lamproom doesn't invent a structure, it maps onto one.
- **A role flow already writes stories.** The business-analyst flow in [[Role Starter Flows]] ends with *"write user stories with acceptance criteria"*. A story type gives that output somewhere to go.

Risks, and the answer to each:

| Risk | Answer |
|---|---|
| Nobody checks the story as a whole once each task has landed alone | An **acceptance review**, opt-in per story. When the last task is done, `story-land` reviews the story branch against the acceptance criteria before the land gate. A failure files a new task under the story and sends the story back to `in tasks`. |
| Half a feature reaches the default branch | The **story branch**. Tasks land into `story/<id>-<slug>`, and the default branch only sees the story once you land it. |
| The story branch drifts from the default branch | Lamproom merges the default branch into the story branch before each task branches off it and again before landing. A conflict stops the run at the land gate. |
| Tasks depend on each other | The split step writes `after:` dependencies. A task stays blocked until the task it depends on is done, like Beads' `blocked` in the board mockup. |
| The split is too fine or too coarse | The **approve** gate. You see the list before anything is created, and you can send it back with a note. |
| Duplicate issues | The split step reads the open issues and **links** a matching one instead of creating it again. In the mockup, #224, #219 and #231 already exist. |
| Cost: one breakdown run, then a run per task | The story shows the sum of its tasks' spend. A per-story cap could reuse the project budget, later. |
| Hierarchy creep: initiatives, sub-sub-tasks | Three levels. An epic holds only stories, a story holds only tasks and bugs, and a task holds nothing. A flow's steps are the sub-tasks. |

### How a story moves

```mermaid
flowchart LR
  new([filed]) --> nt[needs-triage]
  new2([you create]) --> bl[backlog]
  nt -->|triage agent| bl
  nt -->|triage agent| ni[needs-info]
  ni -->|reporter answers| nt
  bl --> rfa[ready-for-agent]
  rfa -->|Start breakdown| ip[in progress<br/>story-breakdown run]
  ip -->|you approve the split<br/>story branch + tasks created| it[in tasks]
  ip -->|you send it back| rfa
  it -->|last task done| land[in progress<br/>story-land run]
  land -->|acceptance fails<br/>new task filed| it
  land -->|you land the story branch| done[done]
  it -->|you, open tasks asked about| wf[wontfix]
```

- **The split step's output is a `task_list` artifact** in Shape B markdown. Approving the gate passes it to the existing backlog-importer path, with `parent_id` set to the story. Nothing new parses it.
- **Approving offers two choices.** *New tasks to backlog* keeps "nothing runs until you move it" true. *Queue in ready-for-agent* is for when the split is the go-ahead.
- **Approving creates the story branch** `story/<id>-<slug>` off the default branch. Every task and bug under the story branches off it and lands into it through the usual land step.
- **Then the story runs `story-land`** and sits in `in progress` again. If the story has **acceptance review** ticked, a reviewer checks the story branch against the acceptance criteria first. Either way the run stops at the **land** gate, the same approval as landing a task on `/workspaces/land`, and landing it moves the story to done.
- **A bug inside a story** keeps its own `bugfix` flow and counts in the roll-up like a task, but it lands into the story branch too. A bug that hurts production now belongs outside the story, so it lands on its own.
- **A story moved to `wontfix`** asks what to do with its open tasks: close them too, or keep them as stand-alone tasks. The story branch is kept until you delete it.

### How an epic moves

- **You, the triage agent, or a role flow** such as the business analyst's add stories to an epic.
- **An epic moved to `wontfix`** asks the same question a story does, about its open stories.

## Data model (proposal)

```sql
ALTER TABLE tasks ADD COLUMN acceptance INTEGER NOT NULL DEFAULT 0;    -- stories only: run the acceptance review before landing
ALTER TABLE tasks ADD COLUMN branch    TEXT;                           -- stories only: story/<id>-<slug>, set when the split is approved

CREATE TABLE statuses (                 -- per project: renaming one never touches another project
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,             -- kebab-case; becomes the heading or label
  category   TEXT NOT NULL,             -- 'todo'|'doing'|'done'
  owner      TEXT NOT NULL,             -- 'you'|'agent'|'tasks'
  agent      TEXT,                      -- who moves cards out when owner = 'agent'
  means      TEXT,                      -- the one line under the column name
  types      TEXT,                      -- JSON list of types that use it; null = every type
  PRIMARY KEY (project_id, name)
);

CREATE TABLE task_types (               -- which flow each type runs; statuses are shared
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  flow_id    TEXT REFERENCES flows(id), -- null → projects.default_flow_id
  land_flow_id TEXT REFERENCES flows(id), -- story only: runs when the last task is done (story-land)
  PRIMARY KEY (project_id, type)
);
```

- `tasks.status` keeps its column. Its values become this table's names, not a fixed list.
- `task_types` is built smaller, as `task_type_flows` (project, type, flow) for tasks and bugs. A story's flows would add `land_flow_id` to it.
- **Move rules** stay in code for the built-in statuses. Custom statuses get free moves plus the "where cards come from" list. Turning rules into data is premature until custom rules exist.

## Decisions (2026-11-19)

Alex's answers that are not built yet:

1. **Story acceptance review: yes, opt-in per story.** A checkbox on the story. When it's ticked, `story-land` reviews the story branch against the acceptance criteria before the land gate.
2. **Story branch, not the default branch.** Tasks land into `story/<id>-<slug>`. The story lands it once, after acceptance, and you approve the land, the same as landing a task.
4. **A bug inside a story is allowed** and keeps its own flow.
7. **No status workflow per type** (asked afterwards). One status list per project, and a type picks only its flow. "Workflow" stays the name for flows, as on `/settings/workflows`.

Calls made while writing these in, not yet reviewed:

- `story-land` runs in `in progress` rather than in a new status, because statuses say who holds the card and the run holds it.
- A failed acceptance review files a task under the story and sends the story back to `in tasks`.
- Lamproom merges the default branch into the story branch before each task branches off and before landing.
- A bug under a story lands into the story branch, so an urgent bug belongs outside the story.
- *(2026-11-27)* An epic runs no flow for now. A later `epic-breakdown` could split an epic into stories the way `story-breakdown` splits a story into tasks.
- A Jira status must match Lamproom's in category too, not only by name.

## Open question: should you be able to create statuses? (2026-11-27)

Raised 2026-11-27. Not decided, and the mockups keep the **New status** form until it is. The concern isn't about types or the built-in statuses. It's about letting a project add its own statuses.

**Keep types.** Everything else on the board depends on them:

- A type picks the flow a run uses: `feature`, `bugfix`, `story-breakdown` then `story-land`, or none for an epic.
- Type plus `parent_id` is what the board's epic → story → task groups, the epic picker and `in tasks` are built on.
- Every provider already has types (GitHub issue types, Beads `--type`, Jira issue types, a markdown class), so they map rather than invent.

**Keep the built-in statuses, as a fixed list.** Each one says who holds the card (you, an agent, or its children), and the move rules hang off that. The triage agent, the context check, *Start run* and the story and epic roll-up all assume these ten.

**Custom statuses may not be worth it.**

- **Lamproom already has a place for them.** Jira teams mostly add statuses such as *In Review* or *QA* to track steps of the work. In Lamproom those are a flow's steps, shown on the running card's bar, and this note already says not to turn flow steps into statuses.
- **Each one is expensive on a provider.** Beads can't add a status, so it rides as a label. In Jira an admin creates it by hand. On GitHub it's one more label to keep in sync. Lamproom also has to check that some agent moves cards out of it.
- **Nobody has asked for one yet.** Adding the form later is cheap, because statuses already sit in a per-project `statuses` table in this proposal. Taking it away once projects rely on it isn't.

**If we drop them:** `types.html` becomes a **task types** page where each type picks its flow, and epic shows "no flow". The status graph stays as a read-only explanation of the columns and who moves cards between them. The **New status** form and the per-status "used by" ticks go. Which statuses a type uses becomes a rule in code, the way `in tasks` is already limited to stories and epics.

## Related

- [[Board Projection]]
- [[Role Starter Flows]]
