---
tags: [lamproom, flow-design, decisions]
module: Flow Design
---

# Flow Design Open Questions

Questions still open about the parts of Flow Design that are not built: the shared library, adoption, pinning a version on a task, per-step sandboxes, prompt placeholders and draft mode in the designer. Each keeps its number, as other notes cite them; the questions the code or Alex answered are gone. Anything another note labels a **proposal** is listed here too.

## Where flows live and who owns them

### 2. What is an author, and what identifies a flow?

A recipe is identified by its file name, and its saved texts by number (`flow_versions`); there is still no author. Who authors a flow is left to the library (Alex's call, 2026-10-23).

The PRD says *"No auth, no multi-tenancy, no user table. Do not add them 'for later'"* (§2), and its key is `UNIQUE (project_id, name, version)`. The mockups identify a flow by **name + author + version** (`Software delivery @core v4`, preview slug `@core/software-delivery`). Authors need identities. The feature map calls identities the one new foundation the teams ideas need (*Across everything → Teams & collaboration*).

### 3. Library metadata has no home in the schema

A recipe file refuses unknown keys, so a `domain:` key is an error. Two fields are derived, as built: the description is the file's first line when it is a comment (`# …`), and the shape glyph comes from the routes. Domain, org default, fork lineage, the difference line, runs, last used and cost have no home yet. See [[Flow Library]].

The library rail shows a domain, description, ★ org default, *forked from*, a difference line, runs, last used, ~$/task, steps, gates and a shape glyph. None of these is a PRD column. **Proposal** in [[Flow Data Model]]: store domain, description, org default, fork lineage and difference line on the flow. Derive steps, gates, shape, runs, last used and cost from the graph, the tasks and the cost ledger.

### 4. Editing someone else's flow

Save writes the recipe file and records a new version of it; there is no fork. How a fork is made is left to the library (Alex's call, 2026-10-23).

In the mockup, **Use this flow** copies the previewed flow and keeps its author and version, so saving makes `v(n+1)` under that same author. Should adopting create a fork under your name? The rail already shows `forked from @core v5`, but no source says how a fork is made. Separately, the capability-library guide's walkthrough wires a new step into `Code review @team-sec v2` and the version stays `v2`. That contradicts *"editing the graph forks a new version"* (architecture README). See [[Adopting And Adapting A Flow]].

## Versions and pinning

### 7. When does a task pin its version — promote or start?

Start is built, on a card and its sheet; promote is not, and no task pins a version yet.

**Pin at promotion** (backlog → todo):

- PRD §5, `tasks.flow_id`: *"null while in backlog, pinned on promotion"*.
- PRD §12: `POST /api/tasks/:id/promote -- backlog -> todo, pin flow, create worktree`.
- Backlog Story 2.1: *"Pin `tasks.flow_id` at promotion; project flow edits never move in‑flight tasks."*

**Pin at start** (todo → running):

- PRD §4: *"Flows are version-pinned at task start."*
- The architecture README: *"a task pins its version at start"*.
- Drawio *Functional components*: card *Start task / pin flow version*. Drawio *Lamproom ideation*: card *Flow = versioned DAG*, *"Tasks pin flow_id at start"*.
- Feature map §3: *"Kicking off a task gives it a clean, private copy of the code to work in and locks in the recipe it will follow."*

The two only differ if promote and Start are separate actions. Decision **D1** recommends that they are (*"Explicit Start button on card + sheet; promote stays cheap"*), but D1 is only a default recommendation, not decided (D3 is marked *"Decided 2026-10-15"*), and Story 2.1 still says *"decide auto‑start on promote vs explicit Start"*. PRD §5 splits even within one table: `tasks.flow_id` is *"pinned on promotion"*, while `tasks.capability_pins` is *"set when the task starts"* ([[Capability Library Decisions|D10]]). With a separate Start, a task's flow version and its capability versions would be fixed at different moments, and a flow saved between promote and Start would not reach a task already in Todo. Which column the pin reads (presumably `projects.default_flow_id`) is not stated either. See [[Version Pinning]], [[Starting A Task]] and [[Projects Open Questions]] #7.

### 8. Can a saved version fail validation?

The designer never saves a recipe that fails the check (422), and a hand-edited file that fails it cannot be run. Adoption is not built, so the case below, an adopted version that stops validating, cannot arise yet.

The mockup opens with the chip reading *adopted 12 Sep* (nothing edited), yet the strip says *won't save — 1 problem* (`threat-model` needs `design.md`). A saved version should never be invalid. One can become invalid later, if the validation rules change or a capability is removed. Removal protects only some versions: Remove *"is disabled while any step uses the plugin (counting each flow's latest version and any version a running task pins)"* (PRD §13), and [[Capability Library Decisions|D17]] adds *"Old, unpinned flow versions do not block removal."* So an older version that no task pins can name a skill that is gone (see [[Version Pinning]]). What does the designer show for an adopted version that no longer validates, and can tasks still start on it?

## Steps

### 13. Sandbox levels, and the unattended rule

The levels are built per flow, not per step: the project's trust sets the floor, and a recipe's `sandbox:` (`runtime: docker` or `opensandbox`) can only make it stricter. No level relaxes the `bypassPermissions` or `auto` refusal. Still open: a level per step, its values, and which rule the *unattended and unsandboxed* flag follows.

Sandbox values differ by source:

- Mockup: `none | container | sealed container`
- PRD §13 settings: `host / container / microVM`
- `08-sandboxing.md`, `01-ports.md`: `host | container | gvisor | microvm`
- Drawio *Harness architecture*, card *Tiers*: *"host (no box, approval mode only) · container (default when autonomous) · gVisor runsc (untrusted repos, Linux hosts) · microVM / docker sandbox"*; card *Workspace manager*: *"host · docker · gVisor"*

*Sealed container* is defined only as *"a sealed container with no network"* (guide). It could be a stronger tier ([[Step Guardrails]]'s proposal) or a `container` with an empty allowlist; a container with no network at all could not reach the model endpoint, so the second reading only fits shell steps ([[Sandboxing Open Questions]] #7). 
Backlog Story 1.1 adds an optional `step_defs.sandbox_profile` override. PRD §11.1 says the settings `sandbox_profile` is *"overridable per step"* (`PRD.MD:515`) but has no step column for it. The mockup flags a step with no gate and no sandbox as *unattended and unsandboxed*, and the guide says the real product *"refuses outright"*. The PRD rule is narrower: *"`bypassPermissions` is only allowed when the step runs in a sandbox tier"* (§11.1). The mockup has no `permission_mode` field. **Proposal** mapping in [[Step Guardrails]]. 
### 14. Per-step egress edits made outside the designer

**Allow host & retry** is built, at a *run failed* or escalation gate: it lets the run's box (OpenSandbox) or proxy (Docker) reach the host and adds it to `sandbox.egress` in the run's pinned `flow.json` (`allowHost` in `packages/cli/src/flow-run.ts`), never to the recipe, so it makes no version: a resume of that run keeps the host, and a new run of the flow does not get it. The list is the flow's, not the step's.

The monitor and the inbox offer **Allow host & retry**, which *"adds api.stripe.com to this step's egress allowlist"* so that *"the next task down this flow will not pay the same toll"*. That changes a step definition from outside the designer. Does it create a flow version? Partly answered: the PRD keeps the allowlist in `settings.sandbox_profile` (*"tier, image, egress allowlist, limits"*), *"overridable per step"* (§11.1, `PRD.MD:515`), so a per-step allowlist is expected. Whether that override lives on the flow version is still open.

The flow designer cannot show or edit a per-step list. Four other mockups speak of one: the capability library (*"a step using it will still fail closed until you add the host it needs to that step's allowlist"*), the monitor (sample task *"Default-deny egress allowlist, per step"*), the inbox (*"api.stripe.com was not on this step's allowlist"*) and task detail (*"npmjs.org is now on this step's allowlist"*). The flow-designer inspector has a **Sandbox** select and no allowlist field. Which list a step uses (global, replaced or merged per step) is [[Sandboxing Open Questions]] #10. 
### 16. Prompt template placeholders

PRD §7 and `03` §6 list `{{task_title}} {{task_body}} {{acceptance_criteria}} {{non_goals}} {{artifact:<type>}} {{worktree}}`. Backlog Story 3.2 lists only `{{task_title}} {{task_body}} {{artifact:<type>}} {{worktree}}`. The `PromptParts.preamble` comment says *"task title + body"*. The mockup has no prompt-template field.

As built in lr-run-flow (2026-10-23), no placeholder is filled in (the lr-run-flow plan's Left out list): a `{{…}}` in the run's task file or a step's prompt file reaches the agent as written, and lr-run-flow warns, `-- warning: --task: {{…}} is not filled in; the agent reads it as written` (or `steps.<step>.prompt: …`).

## Routes and topology

### 21. StepExecutor generalisation

Architecture README, open decision 1: `shell` is in scope. *"Still open: make `step_defs.kind` an executor interface so a step can also be an HTTP call, pure transform, or human task."* The drawio card *StepExecutor generalization* is amber, not v1. 
## Validation

### 26. Provider-match severity

> [!check] **Moot in v1 — D1.** No provider-match check while there is one provider.

The capability-library mockup and guide say the flow editor refuses to save a step whose provider has no pack for its capability. `01-ports.md` calls a capability-contract violation a design-time **warning**. The flow-designer mockup has no provider check at all. Same question as [[Capability Library Open Questions]] #13. See [[Flow Validation]].

## Screen, content and API

### 28. Draft mode: global switch or designer toggle?

PRD §13 and feature map §19 make draft mode a global setting, and `docs/pitch.md` calls it *"a global **draft mode**"*. The drawio puts the toggle on the costs screen (*Lamproom ideation* group *Costs & settings*; *Logical components*: *Costs /costs — "rollups and draft-mode toggle"*) and, on the *Harness architecture* page, under *Library · Costs · Settings*. The mockup puts a **draft mode** toggle in the designer's topbar. Does it flip the global setting? The guide calls it *"a switch on how runs execute, not an edit to the flow"*. The mockup forces only the model (`haiku`), not the effort. See [[Draft Mode]].

As built (2026-11-30), draft mode is a project setting, a testing aid that runs every AI step on OpenRouter's free router, and the designer ignores it.

### 30. API for the library

The designer's routes cover a library of recipe files: list, create, read, save over a version, a live check, the versions, and a step's prompt file. Preview, adopt or fork, and a project's flow version wait for a shared library and for adoption.

The PRD has three flow endpoints. The mockup also needs to list the library with stats, preview a version, adopt or fork, and set a project's flow. **Proposal** in [[Flow Design API And Routes]].

## Naming and seed details

### 32. The `researcher` template

> [!check] **Out of v1 — D31.** Web research conflicts with default-deny egress; the template returns when open-web research has an egress answer.

The current backlog Story 1.2 says only that *"The `researcher` web-research template is out of v1 until open-web egress has an answer."* Its shape was given, before commit `8561b85`, as *"scope → web research → summarize → grounding ✋, `on_fail` loop"*. The loop's target, each step's kind, model, `requires` and `produces` were never stated. [[Seeded Flows]] draws the loop back to `summarize` as a guess. The feature map still promises *"a research pipeline"* (§2).

## Look and packaging

### 35. Are role starter packs bundle packs?

The feature map's role starter packs bundle *"the skills, tools, and design system that role reaches for"* with a seed flow (§2 ideas, appendix). It never links them to the capability library's bundle packs (*"skills + agents + flows as one unit"*, drawio). [[Bundle Packs]] used to read them as an extension of bundle packs; that is an inference. The counts differ too: the feature map has six packs, with business analyst and product owner combined, while the flow-designer guide has seven domains (*"Analysis, PO/PM, SDLC, QA, Platform, Design, Marketing"*). See [[Role Starter Flows]].

## Added in the second grounding pass

### 36. Where does the adoption date live?

> [!check] **Moot for now.** Nothing is adopted: a project names a default flow by its recipe name (`defaultFlow`), not a version.

The version chip reads `adopted 12 Sep` and, after **Use this flow**, `adopted just now`. PRD §5's `projects` row has `default_flow_id` and `created_at`, and `flows` has its own `created_at`, but nothing records when a project switched to a version. [[Flow Data Model]] proposes a new column such as `projects.default_flow_adopted_at`. Alternatives: show the version's `created_at` instead (wrong after adopting an old version), or derive it from an audit log no source defines. 
### 38. Steps that cannot run on the host tier

PRD §11.1: *"On the host tier, a step that mounts a git-installed plugin does not run"* ([[Capability Library Decisions|D15]]), and *"Probe for Docker at startup; if absent, fall back to the host tier and disable `bypassPermissions`."* So a step with sandbox `none`, or any step on a machine without Docker, can be valid in the designer and refused at run time. No source says whether the designer warns about this (a design-time check, like the PRD's *"the flow editor says so"* for missing hooks, §7) or only the run fails. See [[Step Guardrails]].

As built (checked 2026-12-15), neither rule exists. A recipe has no tier until a project runs it: the project's trust decides, and a recipe's `sandbox:` can only make it stricter. Library plugins, cloned from git, mount on every tier, and nothing disables `bypassPermissions` by tier. A sandboxed step whose container cannot start waits at a *run failed* gate (for a check, `exit code 125: the sandbox could not start the command`), and an OpenSandbox box that cannot open stops the start with exit 2. The designer does not warn.

## Related

- [[Flow Design Index]]
- [[Capability Library Open Questions]]
