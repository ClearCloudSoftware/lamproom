# Lamproom — Component & Feature Map

A plain-English tour of what Lamproom doesn't do yet, broken into components, features, and the smaller
pieces inside them — and a place to **braindump** new ideas. The `💡` slots are yours to fill.

## How to use this

- Skim to find the part your idea touches, then drop a bullet under its **`💡 Ideas`** line.
- A brand-new *component* idea (something Lamproom doesn't do at all yet) goes in the
  [Parking lot](#parking-lot) at the bottom.
- An idea that spans lots of components (safety, design, testing…) goes in
  [Across everything](#across-everything).
- Keep it rough. This is a thinking space, not a spec — anything that firms up graduates to the vault in `docs/Lamproom/`.

**Legend:** `💡` a slot for your ideas · `❓` a decision we still owe ourselves · `→` where to read the deep version.

## Contents

- **A. Working with your code** — [1 Projects](#1-projects) · [2 Flows](#2-flows) · [3 Tasks](#3-tasks) · [4 The engine](#4-the-engine) · [5 The board](#5-the-board)
- **B. Running the agents** — [6 Agent providers](#6-agent-providers) · [10 Sandboxing](#10-sandboxing)
- **C. You in the loop** — [11 Questions](#11-questions) · [12 The inbox](#12-the-inbox) · [13 Notifications](#13-notifications)
- **D. Files & building blocks** — [15 Artifacts](#15-artifacts) · [16 The library](#16-the-library) · [17 Importing work](#17-importing-work)
- **E. Seeing & steering** — [18 Cost tracking](#18-cost-tracking) · [19 Settings](#19-settings)
- **F. What it remembers** — [21 Memory](#21-memory)
- **G.** [Across everything](#across-everything) · [Parking lot](#parking-lot)

---

## A. Working with your code

### 1. Projects
*Your codebases and the settings for how agents work on each one.*

- **Connect a codebase from the app** — Point Lamproom at a folder on your machine that holds a git repository, from the New Project wizard. Today the wizard only clones from GitHub, and a local folder is added from the terminal (`pnpm lr-project add <folder>`).
- **Task counts on the home screen** — Each project's card shows how many of its tasks are in each state. Today it counts runs.

**💡 Ideas:**

- **Who can see each project** — a teammate can be given access to a project and its repo, or not, so not everyone sees every codebase.

### 2. Flows
*The recipe a task follows — an ordered set of steps, each one an agent doing a single job.*

- **Agent steps** — A step can run a defined **agent** from the library (a role with its own personality and instructions), not only a saved skill or a prompt.
- **A ready-made research recipe** — A research pipeline ships beside the software-development ones, so research work doesn't start from a blank page either.

**💡 Ideas:**

- **Assign a step to a person or role** — a manual or approval step can name who does it (a specific teammate, or a role like "reviewer"), so the recipe itself says who owns each human part.
- **Role starter packs** — ship a ready-made recipe per function (UX/UI, business analyst, cloud/DevOps, QA, marketing…), each bundling the skills, tools, and design system that role reaches for, plus sensible default models and guardrails. Assign a task or step to a function and its workflow is already wired instead of a blank page. → [Appendix: Role starter flows](#appendix-role-starter-flows)

### 3. Tasks
*The individual pieces of work — a feature, a bug, a question — that move through a recipe.*

- **Add a task by hand** — Type a title and description on the board. Today tasks come only from a backlog file, Jira or GitHub.
- **Pause, send back, or cancel** — Send a task back to the backlog (keeping its workspace), or cancel it — which stops any running agents and tidies up.
- **A detail view per task** — Open a task to see its whole story: each step, how long it took, what it cost, whether it needed approval, links to everything it produced, and a side-by-side "what we planned vs what got built."
- ❓ Should moving a card to *ready-for-agent* start it by itself, or only the **Start** button?

**💡 Ideas:**

- **An owner per task** — a task can belong to a teammate; hand it off or reassign it as it moves.
- **Pull a teammate in** — @mention someone on a task to drop a light "take a look" into their inbox, no formal gate needed.
- **Separation of duties** — whoever ran the build can't be the one who approves its own review.

### 4. The engine
*The behind-the-scenes decision-maker that works out what happens next after each step.*

**💡 Ideas:**

- **Route the next human step to a teammate** _(your handoff example)_ — when a step finishes, the engine drops the following approval/manual step into another person's queue (a finished build sends code-review to the reviewer), who can start their own work from there.
- **Two sign-offs on one gate** — a step can require approval from two people (say security and a lead) — the same "join" that waits for parallel branches, applied to humans.

### 5. The board
*The at-a-glance view of every task and where it stands.*

- **Cards that tell you the state** — Each card shows the current step, a live running cost, and a badge when a task has split into parallel branches. Today a card shows its run's state (running, waiting on you, paused, failed) and links to it.
- **Drag only where it's honest** — Drag cards between the columns you own (backlog, ready-for-agent, ready-for-human…), but not into the ones a run or an agent owns: dragging there would misrepresent what's happening. Today a card moves from its sheet's *Move to* row.
- **Keyboard-friendly** — Move around and open cards without reaching for the mouse.

**💡 Ideas:**

- **Show who owns what** — each card shows its owner and who a waiting gate is on ("waiting on Alice" vs "waiting on you"); filter the board to yourself, a teammate, or unassigned, and see who the bottleneck reviewer is.

---

## B. Running the agents

### 6. Agent providers
*The layer that lets Lamproom drive different AI coding tools (like Claude or Codex) interchangeably.*

- **Know each tool's abilities** — Tools differ in what they support (thinking effort, resuming a session, reporting cost). When you design a flow, Lamproom checks what each can do and hides the options a tool can't handle.
- ❓ Is Codex still the next tool to add? Claude Code and OpenCode both run today, and OpenCode showed the "swap the AI" design holds.

**💡 Ideas:** _(add ideas)_

### 10. Sandboxing
*Running each agent inside a locked-down box so a misbehaving or manipulated agent can't touch the rest of your machine or the internet.*

- **Hard limits** — The box also stops a run that goes past its time, not only one that uses too much memory or processing. Today a step's time limit is kept by the runner; a Docker box doesn't enforce one.
- **The safety rule** — Fully-autonomous mode (no approval on each action) is allowed when the agent is inside a box, and refused outside one. Today it is refused on every tier unless the step opts in.

**💡 Ideas:** _(add ideas)_

---

## C. You in the loop

### 11. Questions
*How a working agent pauses to ask you something and waits for the answer.*

- ❓ Keep a short "undo" window after you answer, or make answers final.

**💡 Ideas:** _(add ideas)_

### 12. The inbox
*One screen that gathers every question waiting on you, across all tasks, so you can clear them fast.*

- **Grouped by task** — Everything waiting on one task sits together. Today each batch of questions, gate or failure is its own card, oldest first.
- **More in the context panel** — Beside what's running right now: what it's costing, and roughly when the next decision will land.

**💡 Ideas:**

- **A "my inbox" filter** — each teammate sees only what is waiting on them.
- **A shared pool to claim from** — unassigned questions and gates sit in a team queue anyone can pick up, like support tickets.

### 13. Notifications
*When a question sits unanswered, Lamproom nudges you on another channel so nothing stalls silently.*

- **More than one channel** — Email and other chat tools can plug in too, not just Slack.

**💡 Ideas:**

- **Nudge the right person** — escalate a waiting question to the assigned teammate's own DM instead of one shared channel.
- **An escalation ladder** — if they don't answer in time, bump it up to their backup or lead (an SLA-style hop, reusing the existing nudge timer).

---

## D. Files & building blocks

### 15. Artifacts
*The documents agents produce as they work — a research brief, a plan, a summary — kept as real files.*

**💡 Ideas:**

- **Discuss an artifact** — comment on the plan or the review and @mention a teammate, so the conversation lives next to the document it is about.

### 16. The library
*Your reusable building blocks: skills (packaged instructions) and agents (defined roles) that steps draw from.*

- **Define agents** — Create a named role with its own instructions, preferred AI model, and allowed tools, then reuse it across recipes.
- **A starter set** — Comes with a handful of ready skills and agents so the sample recipes work out of the box.

**💡 Ideas:**

- **A shared, governed library** — teammates publish flows, agents, and skills the whole team draws from, with an owner who controls who can change the "golden" recipes everyone relies on.
- **Team guardrails vs personal defaults** — the team can pin rules nobody can quietly lift (a review step must wait for approval, a budget cap holds), kept separate from each person's own preferences.

### 17. Importing work
*Bring an existing backlog into Lamproom — from a document, Jira or GitHub today, and later from tools like Linear.*

- **More sources** — Linear and webhooks plug into the same path as the document, Jira and GitHub. The New Project wizard shows them as coming soon.

**💡 Ideas:** _(add ideas)_

---

## E. Seeing & steering

### 18. Cost tracking
*A clear picture of where the money goes — because running agents costs real money.*

- **Break it down every way that matters** — Spend per step (so you can see what a particular skill really costs you) and per AI model, beside the spend per project over time that the cost page shows today.
- **Cost per finished task** — Tracked across recipe versions, so you can tell whether a change made things cheaper or more expensive.

**💡 Ideas:**

- **Spend by person and team** — break the bill down by teammate and by team, not only by project, step, and model.
- **A team budget** — give a team a monthly cap and alert its lead as it fills.

### 19. Settings
*The global switches.*

- **Appearance** — Light, dark, or follow the system.

**💡 Ideas:** _(add ideas)_

---

## F. What it remembers

### 21. Memory
*What Lamproom carries from one task to the next, so agents stop starting from scratch every time.*

Today Lamproom keeps one kind of memory, a project's, and hands an agent the relevant notes before each step.

- **Remember your answers** — When you answer a question in the inbox, or reject a step with a reason, Lamproom remembers it. The next task doesn't ask you the same thing again — the screen you live in gets quieter over time. Today it keeps only the options you pick and a manual step's notes, in the project's memory.
- **Three more kinds of memory** — About *you* (how you like things done), about an *agent or skill* (what that role has picked up), and within a *task* (so attempt 2 knows why attempt 1 failed).
- **It sorts itself out (later)** — Once memory has proven it earns its keep, a drop-in memory layer (Mem0) takes over: a new fact that contradicts an old one replaces it ("now uses vitest, not jest") instead of piling up, so the memory stays true without you curating it.
- **Proof it earns its keep** — Turn memory on and runs get cheaper (less re-deriving) and the inbox gets lighter — and both show up on the cost view and the inbox, so you can tell whether to keep it on.

**💡 Ideas:**

- **A shared team memory** — today the "about you" memory is one person's; a team could share a pool of standing decisions and conventions, so a question answered once helps everyone instead of just the person who answered it.

---

## Across everything

Themes that touch many parts at once — dump ideas here when they don't belong to a single box.

- **Look, feel & accessibility** — readable in dark as well as light, fully usable from the keyboard everywhere, and friendly to screen readers.
  - **💡** _(add ideas)_
- **A clear record** — an honest, unchangeable log of what every agent did and what it cost, so you can always look back.
  - **💡** _(add ideas)_
- **Keeping the pieces swappable** — the chat channel can change without rewriting the rest, as the AI tool and where work runs already can.
  - **💡** _(add ideas)_
- **Memory across tasks** — the inbox stops re-asking settled questions, and memory is paid for only if it lowers cost. → [Memory](#21-memory)
  - **💡** _(add ideas)_
- **Teams & collaboration** — the cross-cutting foundation every team idea above sits on: identities for the people involved, light roles and permissions (who can edit recipes, approve gates, install skills, see costs, open a repo), and a *who* stamped on every human approve/reject/answer in the record. This is the one genuinely new foundation the team ideas need — and the fork between staying a local tool with named teammates and becoming a shared service everyone logs into (see Parking lot).
  - **💡** _Local-collab first — named people, assignees, and per-person routing need no accounts server; full roles and per-repo access are the heavier, later step._

---

## Parking lot

Whole new components that don't exist yet. Seeded with a few starters — add your own.

- **💡 Run agents in the cloud, not just your laptop** — so a big job doesn't tie up your machine, and work can leave the desk.
- **💡 Auto-pick the AI per step** — let Lamproom choose the best or cheapest model for each step instead of you setting it by hand.
- **💡 A shareable recipe library** — export a recipe and share it with other people.
- **💡 Kick off work from outside** — start a task straight from a GitHub issue, a Slack message, or on a schedule.
- **💡 More steps that aren't AI** — besides plain commands and manual steps, a step could also call a service.
- **💡 A trends dashboard** — throughput over time, how fast questions get answered, cost per feature.
- **💡 Replay any past run** — step through exactly what happened, to debug it after the fact.
- **💡 Check for hidden manipulation** — scan the files agents produce (and the untrusted things they read) for prompt-injection before the next step trusts them.
- **💡 A shared team tier** — the multi-user version: accounts, roles, per-repo access, and runs that happen on a shared server rather than one laptop. The big fork the pitch keeps flagging as "a later, separate decision" — keep the collaboration ideas above working locally first, so this stays optional rather than a rewrite.
- **💡** _(add your own)_

---

## Appendix: Role starter flows

*Refining the "role packs" idea — and a shared reference for what each function actually does.*

A predefined flow is just a **DAG**, and so is the way a role actually works: a handful of core responsibilities in a rough order, with a review or two and the odd loop back. So Lamproom can ship a **starter pack per function** — the role's flow already wired, pre-loaded with the **skills, tools, and design system** that role reaches for, plus its sensible default models and guardrails. Assign a task (or a single step) to a function and its pack is waiting, instead of a blank canvas.

What makes this more than a template gallery:

- **Packs are seed flows, not screenshots.** Each DAG below is a candidate flow Lamproom seeds — the same engine as the built-in dev pipeline, tuned per role — so it's versioned and editable like any recipe once you adopt it. It extends today's ready-made recipes into a per-role library.
- **The arrows *between* roles are the handoffs.** One role's output — a signed-off story, a design spec, a verified build — becomes the next role's inbox item. That's exactly the [role-assigned routing](#2-flows) the teams feature adds; the last diagram shows the whole relay.
- **The pack carries the role's toolbox.** UX gets the design-system skills and tokens; cloud gets the infra-as-code and deploy tools; the business analyst gets the requirements and story-writing skills — presented by function so nobody hunts for them.

Each role lists its **top ~5 core responsibilities** and sketches them as a simple DAG. A company has more roles — security, data, support, tech lead — but they follow the same shape; these are the common delivery six.

### Business analyst / Product owner
*Owns what to build and why.* **Top responsibilities:** elicit requirements · model the domain · write user stories with acceptance criteria · prioritize the backlog · get stakeholder sign-off.

```mermaid
flowchart LR
  A[Elicit requirements] --> B[Model domain and process]
  B --> C[Write user stories]
  C --> D[Prioritize backlog]
  D --> E{Stakeholder sign-off}
  E -->|approved| F[Handoff to design]
  E -->|changes| A
```

### UX / UI designer
*Owns how it looks and feels.* **Top responsibilities:** user research · information architecture and flows · wireframes · UI design against the design system · prototype and usability-test before handoff.

```mermaid
flowchart LR
  A[User research] --> B[IA and user flows]
  B --> C[Wireframes]
  C --> D[UI design via design system]
  D --> E[Prototype]
  E --> F{Usability test}
  F -->|passes| G[Handoff specs to dev]
  F -->|issues| C
```

### Software developer
*Owns turning the spec into working code.* **Top responsibilities:** plan the implementation · build the feature · write tests · pass code review · merge and integrate. (This is Lamproom's own built-in pipeline — a fan-out to build and tests, a join at review, and a rework loop.)

```mermaid
flowchart LR
  A[Plan implementation] --> B[Implement]
  A --> C[Write tests]
  B --> D{Code review}
  C --> D
  D -->|approved| E[Merge and integrate]
  D -->|changes| B
```

### Cloud / DevOps engineer
*Owns getting it running and keeping it up.* **Top responsibilities:** provision infrastructure as code · build the CI and CD pipeline · deploy releases · watch health and roll back on failure · monitor and alert.

```mermaid
flowchart LR
  A[Provision infra as code] --> B[Build CI and CD pipeline]
  B --> C[Deploy release]
  C --> D{Health checks}
  D -->|healthy| E[Monitor and alert]
  D -->|failing| F[Roll back]
  F --> C
```

### QA / Test engineer
*Owns proving it works.* **Top responsibilities:** plan the testing · author test cases · execute and automate · triage defects back to dev · run regression and sign off.

```mermaid
flowchart LR
  A[Test plan] --> B[Author test cases]
  B --> C[Execute and automate]
  C --> D{Defects found}
  D -->|yes| E[Log and triage]
  E --> C
  D -->|no| F[Regression and sign-off]
```

### Marketing / Product marketing
*Owns telling the world.* **Top responsibilities:** positioning and messaging · create content · plan the launch · run the campaign · measure and iterate.

```mermaid
flowchart LR
  A[Positioning and messaging] --> B[Create content]
  B --> C[Plan launch]
  C --> D[Run campaign]
  D --> E{Measure results}
  E -->|on target| F[Scale up]
  E -->|missed| B
```

### Across the team — the handoff relay
Packs together: each role's flow feeds the next, and Lamproom routes the handoff into the next person's inbox. The back-edges are what make it a team, not a conveyor belt — QA bounces defects to dev, and market feedback re-opens analysis.

```mermaid
flowchart LR
  BA[Business analyst] --> UX[UX / UI designer]
  UX --> DEV[Developer]
  DEV --> QA[QA engineer]
  QA --> CD[Cloud / DevOps]
  CD --> MKT[Marketing]
  QA -->|defects| DEV
  MKT -->|feedback| BA
```
