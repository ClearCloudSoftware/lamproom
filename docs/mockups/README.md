# Mockups

Clickable mockups of Lamproom screens, built before the code so the shape of a
module can be argued about while it's still cheap to change. The ones here show
screens, or parts of screens, that are not built yet; each entry says which.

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
  **Not built:** all of it; no page renders the monitor. Some of its pieces
  exist elsewhere: one run's flow bar and log on `/runs`, the burn rate and
  wasted spend on `/costs`, questions and gates on `/inbox`.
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
  `/flows` already has its canvas (draggable steps, fan-out, joins, pass/fail
  routes and the retry loop), the step inspector, and the live validator that
  blocks Save. **Not built:**
  - The library rail's domain filter (the role starter packs), and, where
    several authors publish a flow under the *same name*, one entry you expand
    to compare them — steps, gates, cost per task, adoption, fork lineage, and
    a line on what each one actually does differently.
  - Previewing one, which draws that author's real graph on the canvas, then
    *Use this flow* or *Back to yours*; the version chip then reads *adopted*.
  - The sandbox level on a step, and the draft-mode toggle that forces every
    step to haiku.
  [Hosted copy](https://claude.ai/artifact/4T1TN3NcZDkj1PdbnbXPEa) (private link).

- **[`flow-designer-guide.html`](./flow-designer-guide.html)** — the field guide to
  that screen. What to compare when two authors publish the same name (and in
  what order), how to read nodes and pass/fail routes, every step setting and
  what going wrong looks like, the version model, and what the validator checks.
  Its walkthrough borrows a step from `@team-sec/code-review` into your own
  flow, hits the validation wall, and fixes it.
  **Not built:** the same-name library and what to compare in it, and the
  walkthrough's borrowing of a step from another author's flow.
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
  **Not built:** all of it; there is no task page. `/runs` shows one run at a
  time, with the plan beside the diff but no verdicts.
  [Hosted copy](https://claude.ai/artifact/7ZQVVGGTbXkLYPwv5BPQGh) (private link).

- **[`task-detail-guide.html`](./task-detail-guide.html)** — the field guide to
  that screen. Its three sets of marks and why you mustn't read one as another,
  the four plan-vs-built verdicts with what each should make you do, the task
  lifecycle, and what the numbers don't say (agent time is not wall-clock).
  Its walkthrough is a decision rather than a tour: reading the evidence at a
  review gate item by item, then taking either branch and seeing what it costs.
  [Hosted copy](https://claude.ai/artifact/Ps7zX6Jn151u1m2jgr7Bh1) (private link).

- **[`capability-library.html`](./capability-library.html)** — the skills, agents
  and packs that steps draw on. `/library` already holds skills: the installed
  plugins, search, *Install from git* (it reads the manifest and the tools a
  skill asks for before installing), update, remove, which steps use each, and
  network tools in amber. **Not built:** the three kinds and the providers. A
  capability is the logical thing; a **pack is one packaging of it for one
  provider**, so each entry shows its Claude and Codex coverage and warns that
  a step can't use a capability with no pack for the provider it runs on.
  Agents are a kind of their own.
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
  **Not built:** capabilities and packs, the three kinds, the Codex branch of
  the walkthrough, and the *installing grants nothing* explainer.
  [Hosted copy](https://claude.ai/artifact/TSKBXrSguykDxA2d4Q8wwe) (private link).

- **[`board.html`](./board.html)**: the project board (`/p/[slug]/tasks`) as a
  Kanban. Its statuses build on the triage labels Sandcastle's docs use, plus
  `backlog`, `needs-context` and Lamproom's own `in progress` and `done`.
  `/p/[slug]/tasks` already has these statuses split by who manages them, the
  agents' statuses behind a toggle, epic and story groups that fold, the epic
  picker, the type filter, *Move to*, dragging a card between columns,
  *Start*, which opens New run for the card, and cards in `ready-for-agent`
  that start by themselves. **Not built:**
  - **The keyboard.** While the agents' statuses are hidden, the strip still
    counts their cards and anything waiting on you.
    Keys: `h`/`l` move between columns, `j`/`k` between cards, `↵` opens a card,
    `[`/`]` move the card to the next status you manage, `v` shows or hides
    agent statuses, `t` cycles the type filter, `e` cycles the epic picker,
    `s` syncs, `a` approves at a gate, `Esc` closes.
  - **The triage agent.** It reads new issues in `needs-triage` and sorts them
    into `backlog` or `needs-info`. The mockup also has it check every card
    you move to `ready-for-agent` (drag *Sunset the v1 /charges endpoint* there
    and it bounces to `needs-context`). That check was dropped on 2026-12-16:
    the flow's own first step does it, and a run it turns away sends its card
    to `needs-context`. `needs-context` means the
    ask is clear, but the agent couldn't find where in the code to start or
    which rule applies. That differs from `needs-info`, which waits on the
    person who filed it. *Gather with repo-analyst* attaches a `context.md` but
    doesn't move the card.
  - **Landing a story.** The epic #213 holds the story #215. When its last
    task is done it runs `story-land` in `in progress`, and you land its story
    branch from the card to move it to `done`.
  - **The issue provider**, switched with the mockup control:
    - **Markdown**: `BACKLOG.md` *is* the board. The status headings are
      `## <status>` sections, and each move rewrites the file. There's nothing
      to sync, and edits made in your editor show up on save. The built task
      source imports a backlog once and never syncs it instead.
    - **GitHub Issues**: moves queue up as `gh issue edit … --add-label`
      commands. Nothing syncs on its own: pressing Sync now (`s`) pushes the
      queue and pulls remote changes, so there's no live two-way sync. If a
      card changed on both sides, sync stops for that card and asks you to keep
      yours or take theirs. A rejected token keeps the queue intact.
    - **Beads**: syncs through git (`bd sync`). Dependencies are native, so a
      blocked `ready-for-agent` card can't start. The `bd` command lines are
      illustrative.

- **[`types.html`](./types.html)**: a proposal for statuses and task
  types (`/p/[slug]/settings/types`), following
  [Task Types And Statuses](../Lamproom/Board/Task%20Types%20And%20Statuses.md).
  **Not built:** the page. Tasks and bugs pick their flow on the project's
  General settings page instead; the rest is unbuilt.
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

- **[`overview-runs.html`](./overview-runs.html)**: the runs list on a
  project's Overview (`/p/[slug]`), with the old runs folded away so the
  Analysis, Knowledge and Memory cards stay near the top.
  - **Rows:** the five newest runs get a row each. So does any run still
    going or waiting on you, however old: the paused `sdlc` run from
    2026-12-08 stays up.
  - **The fold:** everything else is one *older runs* row. It shows how many
    runs it holds, the dates they span, how many finished and how many
    failed, and their total cost in the cost column, so the column still
    adds up. Clicking it unfolds the runs in place. While it's open, the row
    stays at the top of the window, so folding again is one click.
  - **Analysis and Knowledge** fold to one line each, closed on every
    visit. The line keeps what you'd check most: the stack, the check and
    app commands and the box image, or the commit and time of the last
    build. Clicking it opens the full card. Memory stays open.
  - **The mockup control** switches the rule to *last 7 days* (15 rows
    instead of 6 on this project) or back to *today's list* (both cards
    open). *Start a run*
    adds a run on top, so you can watch the oldest of the five fold away.

  **Not built:** the *last 7 days* rule; the Overview keeps the newest 5.
  The cards also open by themselves when something wants you: hosts to
  accept, or the Problems notice's link to the analysis.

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

- **[`plan-meter.html`](./plan-meter.html)**: Claude plan usage you can always
  see, following the git-excluded brief
  `docs/superpowers/specs/2026-12-17-claude-plan-usage.md`.
  - **The rail meter:** the sidebar footer, above Docs, shows the 5-hour and
    week windows on every page in both scopes: a bar, the percentage used and
    the time to reset. Its last line says how fresh the reading is (`as of
    15:48 · from a run` or `from Claude`). Clicking it opens the Claude plan
    section on `/costs`. With the rail collapsed it's two vertical bars, and
    hovering shows a card with every window, the Fable weekly limit included.
  - **Levels follow the server's meter** (`rate_limits.meter`: warning 75,
    critical 90). Below 75 the bars are grey. At 75 they turn amber and the
    last line names the reset time. At 90 they turn red. At the limit the bar
    is hatched and the block turns red: "Limited · Claude runs wait until
    16:25". A window past its reset with no new reading shows an empty
    outlined bar, "reset at …, no reading since", rather than its old figure.
  - **`/costs`:** the Claude plan section from the brief, with Refresh, the
    run that's reporting, and the money tiles without Claude, plus the muted
    list-price line.
  - **Scenarios** (the dashed panel): normal, near the 5-hour limit, limited
    until reset, setup-token only (readings only from runs), reset with no
    reading since, and Claude Code not installed (the meter disappears). The
    clock runs at a minute a second, so a running `sdlc` build step pushes
    the 5-hour window up and through the thresholds.
  - **Codex too** (`c`): a projection, since the Codex adapter isn't built.
    The meter shows one group per agent with a plan, Claude first. Each
    group has its own 5h and week rows and its own last line, so a Claude
    limit turns only Claude's group red. Collapsed, it's a pair of bars per
    agent (`cl`, `cx`); the hover card lists both. `/costs` gets a Codex plan
    section under Claude's.
  Keys: `1`–`6` scenarios, `c` adds Codex, `[` collapses the rail, `r`
  refreshes, space pauses.
  **Built** 2026-12-18; the Codex group and the `c` key are still a projection.
