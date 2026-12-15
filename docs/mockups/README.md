# Mockups

Clickable mockups of Lamproom screens, built before the code so the shape of a
module can be argued about while it's still cheap to change.

Each one is a **single self-contained `.html` file** — no build step, no package
install, no dependencies beyond a webfont. Open it straight from disk in a
browser, or run `python3 -m http.server` in this folder.

## What's here

- **[`monitor.html`](./monitor.html)** — the monitoring module. A *needs-you*
  triage band over a task-pulse list, worker slots as a collapsed strip, and
  timeline and pipeline drill-ins. Not a picture: it runs a small flow engine
  (the real graph, join on review, retry edge back to build, concurrency cap)
  over seeded tasks at a ×10 clock, so gates open, retries bill wasted spend,
  and the burn rate climbs while you watch.
  Keys: `j`/`k` move, `↵` open, `a` approve, `r` send back, `1`–`9` answer,
  `v` cycle views, `w` workers.
  [Hosted copy](https://claude.ai/artifact/43h2ufrCza5oYuCWX8Pd5N) (private link).

- **[`monitor-guide.html`](./monitor-guide.html)** — the field guide to that screen.
  Names every status mark and every button, the four rules that move a task
  between steps, and what each decision costs. Its centrepiece is a scrubber
  that walks `auth-refactor` from backlog to done, beat by beat, down either
  branch of the approval gate — the fastest way to understand fan-out, join,
  and the send-back loop.
  [Hosted copy](https://claude.ai/artifact/EsaJgrMfq9iZ2usQLzzAuC) (private link).

  > Documentation is a design tool here: writing this guide surfaced a real
  > accounting bug in the screen — sending a step back made the topbar's
  > **today** total *shrink*, because the spend moved to `wasted` and the two
  > were never added back together.

- **[`flow-designer.html`](./flow-designer.html)** — where a recipe gets built.
  A library rail that filters by domain (the role starter packs) and, where
  several authors publish a flow under the *same name*, groups them into one
  entry you expand to compare — steps, gates, cost per task, adoption, fork
  lineage, and a line on what each one actually does differently. Previewing
  one draws that author's real graph on the canvas.
  The canvas has draggable steps, fan-out, joins, and pass/fail routes
  including the retry loop; the inspector edits model, effort, budget, retries,
  the approval gate, the sandbox level and the artifact contract. A live
  validator checks every step's inputs are written by a step before it and
  **blocks Save until they are**.
  [Hosted copy](https://claude.ai/artifact/4T1TN3NcZDkj1PdbnbXPEa) (private link).

- **[`flow-designer-guide.html`](./flow-designer-guide.html)** — the field guide to
  that screen. What to compare when two authors publish the same name (and in
  what order), how to read nodes and pass/fail routes, every step setting and
  what going wrong looks like, the version model, and what the validator checks.
  Its walkthrough borrows a step from `@team-sec/code-review` into your own
  flow, hits the validation wall, and fixes it.
  [Hosted copy](https://claude.ai/artifact/7gZh2YiHmntbkGnNA5fa1T) (private link).

- **[`task-detail.html`](./task-detail.html)** — the whole story of one task.
  A progress spine over four tabs: **Story** (every run with its log, the
  question you answered, the attempt that failed and what it cost), **Plan vs
  built** (the distinctive one — `plan.md`'s items lined up against what
  actually landed in the workspace, each marked *as planned*, *deviated*, *not
  built* or *unplanned*, expanding to the diff hunk), **Files** (artifacts and
  the working tree) and **Cost** (kept versus wasted, against the flow's
  average). Opens at the review gate; approving it actually releases the last
  step, which runs, bills and writes its artifact.
  [Hosted copy](https://claude.ai/artifact/7ZQVVGGTbXkLYPwv5BPQGh) (private link).

- **[`task-detail-guide.html`](./task-detail-guide.html)** — the field guide to
  that screen. Its three sets of marks and why you mustn't read one as another,
  the four plan-vs-built verdicts with what each should make you do, the task
  lifecycle, and what the numbers don't say (agent time is not wall-clock).
  Its walkthrough is a decision rather than a tour: reading the evidence at a
  review gate item by item, then taking either branch and seeing what it costs.
  [Hosted copy](https://claude.ai/artifact/Ps7zX6Jn151u1m2jgr7Bh1) (private link).

- **[`inbox.html`](./inbox.html)** — every question and approval waiting on you,
  oldest first, one card open at a time so you work the queue rather than browse
  it. Its centrepiece is the **batch**: an agent that posed five questions at
  once, stepped through with number keys and submitted as one — because
  answering them one at a time would restart the wait each time. All five
  question shapes are here (yes/no, pick-one, pick-many, number, free text).
  Escalation timers tick live and one card crosses the ten-minute threshold
  while you watch; a few seconds later a teammate answers one in chat and it
  closes here too, without moving your cursor.
  Keys: `j`/`k` move, `1`–`9` pick, `←`/`→` within a batch, `↵` submit,
  `a`/`r` approve or send back.
  [Hosted copy](https://claude.ai/artifact/3cFhjbVxQt93eGzLddopgB) (private link).

- **[`inbox-guide.html`](./inbox-guide.html)** — the field guide to that screen.
  The five question shapes rendered as their real controls, and the keyboard
  contract they make possible (one open card, so a key never has to ask "which
  one?"). Why five questions are one card, what a waiting question actually
  costs — **a parked run isn't billing you** — and the escalation timeline from
  asked to answered. Its walkthrough clears the queue to empty, branching on
  whether the escalated question gets answered here or in chat.
  [Hosted copy](https://claude.ai/artifact/19TTeDcT6WV6tMsQc3bJyP) (private link).

- **[`capability-library.html`](./capability-library.html)** — the skills, agents
  and packs that steps draw on (the *Capability library* group in
  [`lamproom-ideation.drawio`](../lamproom-ideation.drawio)). A capability is
  the logical thing; a **pack is one packaging of it for one provider**, so each
  entry shows its Claude and Codex coverage and warns that a step can't use a
  capability with no pack for the provider it runs on. Also: the tools each one
  may use (network-capable ones flagged against default-deny egress), and
  **which flows would break if you removed it** — removal is blocked while
  anything references it. *Install from GitHub* clones, parses `SKILL.md`, shows
  you the manifest and the tools it asks for, and only then installs.
  [Hosted copy](https://claude.ai/artifact/VgdQJScx6bb6kJjxCu6L7W) (private link).

- **[`capability-library-guide.html`](./capability-library-guide.html)** — the
  field guide to that screen. Leads with the idea everything else follows from —
  **a capability is not a pack** — diagrammed as one capability, a pack per
  provider, each mounted into a step. Then the three kinds, the rail's dots,
  what an amber tool chip actually means (installing grants nothing; the step's
  allowlist still decides), and the asymmetry that bites: tasks are pinned to a
  flow version, **flows are not pinned to a capability version**. Its
  walkthrough installs one from GitHub, then branches on whether the step you
  wire it into runs on Claude or Codex.
  [Hosted copy](https://claude.ai/artifact/TSKBXrSguykDxA2d4Q8wwe) (private link).

- **New project, three directions to choose from.** Each runs the same flow:
  project type (only *Software* for now) → where the code lives (GitHub now;
  GitLab, Bitbucket, Azure Repos and a local folder marked *coming soon*) →
  connect GitHub and pick a repository → clone it into Lamproom's projects
  folder (`~/Lamproom/projects/<repo>`) or a folder you name. A simulated clone
  streams git's progress, then Lamproom's set-up: base branch, `.lamproom/`
  kept out of commits, the check command found from the repo's manifest.
  Repos that are already a project can't be picked, and a taken default folder
  gets a `-2`.
  - **[`new-project-wizard.html`](./new-project-wizard.html)**: **chosen, built** (phases 1–2, 2026-11-12: the wizard on `gh` with a real clone, and the settings stored with where each comes from; see [Projects Index](../Lamproom/Projects/Projects%20Index.md)). A
    dialog over the projects list with a clickable step rail: Type → Source →
    Repository → **Settings** → Clone. What the repo fixes is shown, not asked:
    the name and `/p/` address come from the repo, the base branch follows
    GitHub's default branch, the flows come with the type. **Settings** has a
    page per setting, listed under the step in the rail (a filled mark is an
    override, red is an error); an *Overview* page shows them all. Each is
    inherited from the app or the project type, with an *override* switch:
    sandbox (repo trust: trusted / normal container / untrusted gVisor, plus
    resource limits kept in `.lamproom.yaml`), budget ($ a month, alert, then
    pause or ask), escalation (Slack channel, wait), memory (project scope),
    knowledge assets (both on for Software: Serena's symbol index, local and
    free; graphify's code graph, with a standing ochre warning that it sends
    the code to the AI service and what each rebuild costs against the budget; rebuilt when the base
    branch moves, daily or by hand, each stamped with its commit) and draft mode. Network access and the check command are proposed by an
    analysis agent after cloning, from the repo's files, and accepted on the
    done screen or left for the project page. The clone goes, by default,
    into your projects folder (an app setting) or, until you set one,
    Lamproom's `~/Lamproom/projects`; *Somewhere else* takes a folder for
    this project only (typed or picked from folders used before), optionally
    saved as your projects folder for new projects. A taken folder gets a `-2`. *Open* adds the project's card
    to the list behind. Opens on Settings for a Python (uv) repo with a budget
    override. GitHub states: *use another account* signs in as a second
    account; `partner-co` restricts apps, so its repos stay hidden until you
    request access and an owner approves; a mockup control (bottom left)
    makes GitHub reject the token, which blocks the clone until you reconnect,
    keeping the repo and settings. Keys: `↵` continues, `Esc` closes.
  - **[`new-project-task-source.html`](./new-project-task-source.html)**: **chosen, built** (2026-12-14, `feature/wizard-task-provider`; leftovers in [Deferred Work](../Lamproom/Deferred%20Work.md)), the
    wizard above with a **Tasks** step between Repository and Settings: Type → Source → Repository → **Tasks**
    → Settings → Clone. A project takes its tasks from exactly one source. Only a provider set up in app
    settings → Connections → Task providers can be picked: Jira when it is connected; a Markdown backlog
    always, since it is a file in the repo. A provider that is not set up stays in the list, hatched and
    marked *not set up*, with *Open Jira settings ↗* and *Check again*; the unbuilt ones (GitHub Issues,
    Linear, Webhook) sit on one *coming soon* line. *Define the task source later* starts with tasks made by hand. Picking Jira
    asks for the Jira project (the one whose name matches the repo is first) and a JQL filter, shows how
    many issues match, and syncs them automatically (every 15 min, hour or day, first sync right after the clone) or by hand; Markdown asks for the backlog file: the
    path starts as `BACKLOG.md`, and the repo's markdown files (listed through GitHub before the clone)
    can be picked instead, each with how many tasks the parser finds in it, or *prose: agent* when only
    the importer agent can read it. A path not on the base branch blocks Continue, as there is nothing to import. Or the file is *on this machine*: a
    real file chooser reads it once, shows how many tasks it holds and the first few, and imports it right
    after the clone. Either way a backlog is imported once and never synced. Once it is imported, Lamproom
    asks the user to delete the file themselves (it never touches it), so nobody edits a list the board
    no longer reads. The note belongs to the project, not the wizard: it is raised when the import
    finishes, which is before the knowledge maps are built, so it reaches the project's card and the
    Inbox even when the dialog was closed during the clone. *I've deleted it* dismisses it everywhere.
    `?task=done` opens on the finished clone; `?task=closed` closes the dialog mid-clone. Switching source, importing again or importing from another source happens later in the project's settings → Task source (start from a backlog file, move to Jira); tasks already on the board stay until the user deletes them. Review, the clone log and the projects list show the source.
    The mockup bar disconnects Jira in app settings, so a project already set to Jira marks the Tasks step;
    `?jira=off` opens with Jira not set up; `?task=markdown` opens on the Markdown option, `?task=local` with a file on this machine chosen.
  - **[`new-project-page.html`](./new-project-page.html)**: one page where each
    answered step folds into a one-line summary you can change; the clone
    log runs inline.
  - **[`new-project-workspace.html`](./new-project-workspace.html)**: type and
    source as segmented strips, a full repository browser, and a clone plan that
    ticks off each step as it runs. Keys: `j`/`k` move, `/` filter, `↵` clone.

- **[`workspaces.html`](./workspaces.html)**: every task workspace in one
  project's repo. A workspace is a git worktree at
  `.lamproom/worktrees/task-<id>` on branch `lr/task-<id>`. Each row shows the
  branch, commits ahead of and behind `main`, uncommitted files, the last run
  and its size. Rows that need you (unmerged commits, work left by a failed run)
  sit under one ochre band. Broken rows (a plain folder in the way, a switched
  branch) show the exact fix. **Clean up** follows the rules
  `pnpm lr-clean-workspace` enforces: it refuses while a run holds the lock,
  throws away uncommitted files only when you say so, and keeps an unmerged
  branch rather than deleting it. The running task finishes about 20 seconds in,
  and its Clean up becomes available. Every action shows its CLI line.
  Keys: `j`/`k` move, `↵` open, `c` clean up, `r` run again, `y` copy path,
  `Esc` close.

- **[`new-run-workspace.html`](./new-run-workspace.html)**: the shipped New
  run sheet with a **Workspace** field. A run can work in the repo folder, one
  run at a time, or in a task workspace. The id suggests itself from the task
  text and autocompletes existing ones. A live preview gives the path and
  branch, and says whether the workspace is new, picked up again, picked up
  with uncommitted files (needs allow-dirty), checked out again from a kept
  branch, or refused. It refuses while a run holds the workspace, for a bad id,
  or while the repo folder's lock is held. That last case is the point of the
  feature: in the repo folder a second run is refused, while a task workspace
  runs alongside. Start streams lr-run-flow's real output lines into a new run row.
  Keys: `n` new run, `Esc` close, `⌘↵` start, `↑`/`↓`/`↵` pick an id.

- **[`land-workspace.html`](./land-workspace.html)**: a proposal for landing
  a finished task, since who merges is still open in the docs. It has three
  stages. **Review** shows the branch against `main` and the check result, and
  warns that `main` has moved underneath the branch. Pick any commit, including
  the two new ones on `main`, to see only the files it changed. Each diff shows
  old and new line numbers and its `git show` command, and `[` and `]` step
  through the commits.
  **Land** offers merge, squash, or rebase then fast-forward. A dry run hits a
  real conflict in `src/webhooks/stripe.ts`; you can update from `main` or send
  the task back to the flow. **Clean up** lists what goes and what stays, and
  shows the exact refusal for a leftover untracked file. The branch can be
  deleted only because it has landed. *Clean up without landing* shows the
  other ending, where the branch is kept. Every action shows its host command.
  Keys: `1`–`3` stages, `[`/`]` previous or next commit, `e` expand all,
  `d` dry run.

- **[`model-classes.html`](./model-classes.html)**: superseded by
  `model-classes-map.html`, kept for the record. A proposed app-wide
  settings page, *Agents → Model classes*. Flow steps ask for a capability
  class (`deep`, `standard`, `fast`) instead of a model. The page maps each
  class to a model and an effort level for each agent CLI, Claude Code and
  OpenCode. There are three profiles (`quality`, `balanced`, `budget`), each a
  complete table, and one of them is in use for new runs. The cell editor
  marks aliases that follow the latest model, such as `opus` (Opus 5.5 today).
  It warns when an OpenCode model has no variant for the effort you picked and
  says which level it runs at instead. It also warns when an Opus or Haiku
  class sets no effort, because those models default to medium. The
  **Try it** panel works on unsaved edits. *One step* traces how a step
  resolves, layer by layer, and shows what Lamproom would launch. *A flow*
  lists every step of a repo flow under all three profiles, and flags steps
  that name a model directly and steps that can't run under the profile in
  use. The seeded `budget` profile has no OpenCode model for `deep`, so
  `opencode-trial.yaml`'s `plan` step shows that refusal.

- **[`model-classes-map.html`](./model-classes-map.html)**: the same settings
  page reduced to one table, with no flows in it. Tabs above the table pick the
  agent CLI, so more CLIs only add tabs. A tab carries a red count of cells
  with no model and a dot for unsaved edits. Classes go down the side and
  profiles across the top, and each cell shows a model and an effort meter.
  The meter has one block per effort level that model offers. Every Claude
  Code model has five; an OpenCode model has only the variants it lists, often
  none. The legend changes with the tab.
  The profile in use is the solid column; click another profile's name to
  switch. Clicking any cell opens an editor. On the OpenCode tab, `budget` has
  nothing set for `deep`, which shows the error case. There is no "model
  default" effort: a cell whose model takes effort needs a level. Switching to
  a model without the cell's level clears it, the cell turns red, and Save
  stays disabled until it has one.
  Keys: `[`/`]` previous or next profile, `Esc` close the editor.

- **[`board.html`](./board.html)**: a proposal for the project board
  (`/p/[slug]`) as a Kanban. Its statuses build on the triage labels
  Sandcastle's docs use, plus a new `backlog` and `needs-context` and
  Lamproom's own `in progress` and `done`. They split by who manages them.
  **You** manage `backlog`, `ready-for-agent`, `ready-for-human`, `done` and
  `wontfix`, and only those show by default. **Agents** manage `needs-triage`,
  `needs-info`, `needs-context` and `in progress`. `v` shows them as shaded,
  locked columns, and while they're hidden the strip still counts their cards
  and anything waiting on you. You can drag a card out of an agent status but
  never into one. Agents move cards in two places. The **triage agent** reads
  new issues in `needs-triage` and sorts them into `backlog` or `needs-info`.
  It also checks every card you move to `ready-for-agent`: drag *Sunset the v1
  /charges endpoint* there and it bounces to `needs-context`, with what's
  missing. `needs-context` means the ask is clear, but the agent couldn't find
  where in the code to start or which rule applies. That differs from
  `needs-info`, which waits on the person who filed it. *Gather with
  repo-analyst* attaches a `context.md` but doesn't move the card. **Start
  run** puts a card in `in progress`; the run stops at review for you, then
  closes the issue.
  How the board behaves depends on the **issue provider**, which you switch
  with the mockup control:
  - **Markdown**: `BACKLOG.md` *is* the board. The status headings are
    `## <status>` sections, and each move rewrites the file. There's nothing to
    sync, and edits made in your editor show up on save.
  - **GitHub Issues**: moves queue up as `gh issue edit … --add-label`
    commands. Nothing syncs on its own: pressing Sync now (`s`) pushes the
    queue and pulls remote changes, so there's no live two-way sync. If a
    card changed on both sides, sync stops for that card and asks you to keep
    yours or take theirs. A rejected token keeps the queue intact.
  - **Beads**: syncs through git (`bd sync`). Dependencies are native, so a
    blocked `ready-for-agent` card can't start. The `bd` command lines are
    illustrative.
  A task or bug is a white card with its type icon. An epic or story is a
  tinted container with an **EPIC** or **STORY** tag. In every column, cards
  are grouped under their epic, then their story. Each header shows progress
  and where the epic or story itself sits. The chevron folds a group, and the
  title opens it. The epic *International billing* (#212) holds two stories:
  #218 *Bill customers in their own currency*, which has been split into five
  tasks, and #241, which hasn't been split yet. The epic and #218 sit in
  `in tasks`. Nobody drags an epic or a story, and an epic never goes to
  `ready-for-agent` because it runs no flow. Every epic and story group starts
  folded. The epic picker at the top (`e` cycles it) shows one epic: the
  epic level drops away and its stories and tasks stay, folded the same way.
  A second epic, #213, holds the story #215. When its last task
  is done it runs `story-land` in `in progress`, and you land its story
  branch from the card to move it to `done`. The type filter at the top
  right shows one type at a time; it only changes the view. In `BACKLOG.md`,
  type and parent ride
  on the attribute block, as `{#amount-minor .task parent=bill-in-currency}`.
  Keys: `h`/`l` move between columns, `j`/`k` between cards, `↵` opens a card,
  `[`/`]` move the card to the next status you manage, `v` shows or hides
  agent statuses, `t` cycles the type filter, `e` cycles the epic picker, `s` syncs, `a` approves at a
  gate, `Esc` closes.

- **[`types.html`](./types.html)**: a proposal for statuses and task
  types (`/p/[slug]/settings/types`), following
  [Task Types And Statuses](../Lamproom/Board/Task%20Types%20And%20Statuses.md).
  - **Task types:** Bug, Task, Story and Epic are on the left. Each one picks only
    the **flow** its runs use: `bugfix`, `software-delivery`, or
    `story-breakdown` then `story-land`. An epic runs no flow, so the statuses
    that lead to a run are faded for it. The statuses are one list for the
    whole project.
  - **The graph:** the project's statuses sit in Jira's three categories (to do, in
    progress, done), with agent statuses shaded. Arrows are drawn only for
    moves with a rule. Statuses and moves the selected type doesn't use
    (`in tasks` for a bug or a task) are faded. Clicking a status lights its moves and lists who makes
    each one, and why, on the right. *Draw free moves* shows the hairball
    that drawing every arrow makes.
  - **New status** (`n`) asks for a name, a category, who manages it, which
    types use it (all by default) and where its cards come from. It refuses a name that
    can't be a heading or a label. It warns when an agent status has no way
    in, or no agent to move cards out. The provider control at the bottom
    right changes what the new status becomes: a `##` section in
    `BACKLOG.md`, a GitHub label, a label on a Beads status, or, for Jira,
    the steps a Jira admin follows to create the same status there (Lamproom
    matches Jira statuses 1:1 by name and flags the ones still missing).
  - **Choosing a flow:** a story's flow must end in a `task_list`, so picking
    `software-delivery` for Story warns that stories would build code
    directly.
  - **The Story type** shows #218 at the split step's approve gate. The
    proposed tasks link three issues that already exist instead of
    duplicating them, and mark which tasks have to wait for others. A
    checkbox turns on the story's acceptance review. *Approve* creates the
    two new tasks and the story branch, and moves the story to `in tasks`.
    When the last task is done, the story runs `story-land`: the acceptance
    review if ticked, then a land gate for the story branch.
  Keys: `1` to `4` switch types, `n` adds a status, `f` toggles free moves,
  `Esc` closes.

- **[`ready-for-agent.html`](./ready-for-agent.html)**: a proposal for what
  happens when you move a card to `ready-for-agent`; the plan is
  [Ready For Agent Plan](../Lamproom/Board/Ready%20For%20Agent%20Plan.md). A
  readiness strip over the board names the flow each type runs and how cards
  start; it turns ochre, with one fix, when the column can't do what it says.
  Each `ready-for-agent` card carries one reason and one action (*Won't run: no
  flow · Pick a flow*, *Waits for Start*, *Queued · next*, *Held: budget spent*).
  The task sheet says what a move will do before you make it. Cards drag between
  columns (native drag events), and `in progress` refuses a drop. **Flows &
  starting** (`f`) picks a flow per type and the start mode, with a run cap. A
  small engine runs `delivery`'s real steps: a dispatcher claims the oldest card
  while a slot is free, each run stops at the plan gate for *Approve plan*, then
  goes on to `ready-for-human` with *Land*. The mockup control switches between
  *No flow (today)*, *Wait for Start* and *Starts by itself*, and can spend the
  budget. `?s=auto` opens on the dispatcher.
  Keys: `f` flows, `[`/`]` move the open card, `Esc` closes.

## Conventions

Run `/mockup` and these are applied for you — the skill carries the tokens, a skeleton, the
field-guide pattern, and a linter for the mistakes that are invisible until you render
(`python3 ~/.claude/skills/mockup/scripts/check.py <file>`). The table below is the summary;
anything here overrides the skill's defaults.

| | |
|---|---|
| **Ground** | Warm paper `#FBFAF7`, white surfaces, hairline `#E4E1D8`. Light only — no dark variant. |
| **Signal colour** | Exactly three: petrol `#0E6E74` alive, ochre `#A35A00` wants you, brick `#B0231B` broken. *Done* is drained to stone grey on purpose — it's most of the screen, and colouring it would drown the part that needs you. |
| **Corners** | Zero radius, everywhere. |
| **Depth** | Hairlines and colour fields, not shadows. |
| **Type** | IBM Plex Mono is the primary voice (ids, steps, numbers, logs); IBM Plex Sans only for text a human wrote or reads as prose. |
| **Motion** | 150ms `cubic-bezier(.4,0,.2,1)`, `transform`/`opacity` only, and `prefers-reduced-motion` honoured. |
| **Data** | Mock data comes from Lamproom's own world — real step names, real models, plausible repos, and at least one detail only this product would have. |

Spend boldness in one place and keep everything around it quiet: in
`monitor.html` the accent runs at full strength on exactly one element, and
when nothing is waiting it disappears from the screen entirely.
