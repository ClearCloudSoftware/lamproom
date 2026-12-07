---
tags: [lamproom, flow-design, decisions]
module: Flow Design
---

# Flow Design Open Questions

Places where the sources disagree or leave a gap. Each needs a decision before building. Questions settled by the [[Capability Library Decisions]] (2026-10-15) carry their outcome. Questions that Alex or the lr-run-flow host answered on 2026-10-23 carry the answer ([[Run Flow Reference]]), and so do those the flow designer answered on 2026-10-24 ([[Flow Design Screen#As built in the flow designer (2026-10-24)]]) and those the code answered by 2026-11-10 ([[Flow Design And Execution Gap Audit]]). Anything another note labels a **proposal** is listed here too.

## Where flows live and who owns them

### 1. Per project, or one shared library?

> [!check] **Answered — Alex's call (2026-10-23).** A flow is a reusable recipe, not one task's run: the folder and the task belong to each run, as the PRD's task references a flow. As built in lr-run-flow, a flow file has no `folder:` or `task:` (`flow.yaml: folder: not in a flow file: a flow is a reusable recipe, and each run gives its folder with --folder`); a run gives them, `pnpm lr-run-flow --folder <dir> --task <file> <flow.yaml>`, so one recipe runs in any folder. No project holds a flow file; the flow designer's library, built since, is one folder of recipe files ([[Flow Library]]). See [[Run Flow Reference]].

The PRD makes a flow belong to a project: `flows.project_id`, the route `/p/[slug]/flow`, and *"Editing a project's flow never moves an in-flight task"* (§4). Backlog Story 8.2 adds a *"Reuse… picker (steps or whole flow from other projects, key uniquified)"*. Story 1.3 creates flow v1 from a flow type when a project is made. The flow-designer mockup instead shows one shared, multi-author library (`@core`, `@alex`, `@team-sec`, `@pm-guild`, `@growth`) that a project *adopts* from. The capability-library mockup ships flows inside bundle packs. The monitor mockup runs one `v4` flow across tasks from six repos (`lamproom/api`, `core`, `docs`, `providers`, `runner`, `web`). See [[Flow Library]] and [[Flows And Flow Versions]].

### 2. What is an author, and what identifies a flow?

> [!check] **Answered — Alex's call (2026-10-23).** A flow is a reusable recipe, apart from any task that runs it. As built in lr-run-flow, a recipe's name is its file's name without the extension, and the file has no name, author or version key (`flow.yaml: name: unknown key`); nothing versions it yet (#4). Who authors a flow is left to the library.

> [!check] **Answered in part by the flow designer, 2026-11-10.** The library identifies a recipe by its file name. A 12-character sha1 of the file's text names the copy the designer opened, and Save uses it only to refuse writing over a file that changed on disk; no run records it. There is still no author.

The PRD says *"No auth, no multi-tenancy, no user table. Do not add them 'for later'"* (§2), and its key is `UNIQUE (project_id, name, version)`. The mockups identify a flow by **name + author + version** (`Software delivery @core v4`, preview slug `@core/software-delivery`). Authors need identities. The feature map calls identities the one new foundation the teams ideas need (*Across everything → Teams & collaboration*).

### 3. Library metadata has no home in the schema

> [!check] **Answered by lr-run-flow, 2026-10-23.** Not in the flow file, for now: its schema is strict, so a `description:` or `domain:` key is refused as unknown. Fields beyond what a run needs are decided with the canvas (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

> [!check] **Answered in part by the flow designer, 2026-11-10.** Two fields are derived, not stored. The description is the file's first line when it is a comment (`# …`), and the shape glyph comes from the routes: more than one forward `always` route out of a step is a fan, a rework route a loop, and a step with both a forward `on_pass` and a forward `on_fail` route a branch. Domain, org default, fork lineage, runs, last used and cost have no home yet. See [[Flow Library]].

The library rail shows a domain, description, ★ org default, *forked from*, a difference line, runs, last used, ~$/task, steps, gates and a shape glyph. None of these is a PRD column. **Proposal** in [[Flow Data Model]]: store domain, description, org default, fork lineage and difference line on the flow. Derive steps, gates, shape, runs, last used and cost from the graph, the tasks and the cost ledger.

### 4. Editing someone else's flow

> [!check] **Answered — Alex's call (2026-10-23).** A flow is a reusable recipe. As built in lr-run-flow, nothing versions it yet: an edit changes the file in place, each run pins the copy it loaded in its run folder's `flow.json`, and `--resume` reads that copy, so an edit never reaches a run already started. A hash of the recipe would now identify a flow version, but none is recorded until something reads it, the flow library or the Monitor (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]). How a fork is made is left to the library.

> [!check] **Answered in part by the flow designer, 2026-11-10.** Editing happens in place: Save writes the file over itself, and it is refused when the file's hash changed since it was opened. The hash is not recorded in `flow.json`, so it identifies no version a run can name. There is no fork.

In the mockup, **Use this flow** copies the previewed flow and keeps its author and version, so saving makes `v(n+1)` under that same author. Should adopting create a fork under your name? The rail already shows `forked from @core v5`, but no source says how a fork is made. Separately, the capability-library guide's walkthrough wires a new step into `Code review @team-sec v2` and the version stays `v2`. That contradicts *"editing the graph forks a new version"* (architecture README). See [[Adopting And Adapting A Flow]].

## Versions and pinning

### 5. Persist node positions?

> [!check] **Answered by lr-run-flow, 2026-10-23.** Not in the flow file: its schema is strict, with no position field, and a step's key is its only name. A canvas that keeps positions keeps them in its own file, decided with the canvas (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

> [!check] **Answered by the flow designer, 2026-10-24.** No, as backlog D4 has it: the canvas lays a flow out from its routes, the same way on every open, so it keeps no positions at all. A dragged step stays put until a flow is opened again, this one included (Claude's call, 2026-10-24, open to Alex's review; see [[Canvas Layout And Board Order]]).

The flow-designer guide: *"Position is for your reading comfort, and it's saved with the version so the recipe looks the same to whoever opens it next."* Backlog decision **D4** and the drawio card *D4 · Don't persist node positions* (page *Lamproom ideation*): *"No; dagre is deterministic."* Backlog Story 8.2 still lists *"**Decide** whether to persist node positions (needs a layout column)."* See [[Canvas Layout And Board Order]].

### 6. Does a layout-only change make a new version?

> [!check] **Answered by the flow designer, 2026-10-24.** No: positions are not saved (#5), so a drag is not an edit and never marks the recipe unsaved. There were no versions either then: Save wrote the file in place, and a run pinned its own copy (Claude's call, 2026-10-24, open to Alex's review; see [[Editing And Saving A Flow]]). Since 2026-12-06 each save is a numbered version ([[Flows And Flow Versions]]).

In the mockup, dragging a step marks the recipe unsaved (*"any change — even dragging a step — marks the recipe unsaved"*). Saving after a drag creates a version that runs exactly like the last. Follows from #5.

### 7. When does a task pin its version — promote or start?

**Pin at promotion** (backlog → todo):

- PRD §5, `tasks.flow_id`: *"null while in backlog, pinned on promotion"*.
- PRD §12: `POST /api/tasks/:id/promote -- backlog -> todo, pin flow, create worktree`.
- Backlog Story 2.1: *"Pin `tasks.flow_id` at promotion; project flow edits never move in‑flight tasks."*

**Pin at start** (todo → running):

- PRD §4: *"Flows are version-pinned at task start."*
- The architecture README: *"a task pins its version at start"*.
- Drawio *Functional components*: card *Start task / pin flow version*. Drawio *Lamproom ideation*: card *Flow = versioned DAG*, *"Tasks pin flow_id at start"*.
- Feature map §3: *"Kicking off a task gives it a clean, private copy of the code to work in and locks in the recipe it will follow."*

The two only differ if promote and Start are separate actions. Decision **D1** recommends that they are (*"Explicit Start button on card + sheet; promote stays cheap"*), but D1 is only a default recommendation, not decided (D3 is marked *"Decided 2026-10-15"*), and Story 2.1 still says *"decide auto‑start on promote vs explicit Start"*. PRD §5 splits even within one table: `tasks.flow_id` is *"pinned on promotion"*, while `tasks.capability_pins` is *"set when the task starts"* ([[Capability Library Decisions|D10]]). With a separate Start, a task's flow version and its capability versions would be fixed at different moments, and a flow saved between promote and Start would not reach a task already in Todo. Which column the pin reads (presumably `projects.default_flow_id`) is not stated either. See [[Version Pinning]], [[Starting A Task]], [[Promoting A Task]] and [[Projects Open Questions]] #7.

### 8. Can a saved version fail validation?

> [!check] **Answered by the flow designer, 2026-11-10.** Not one the designer saved: Save is refused with 422 while the edit fails the check. A file edited by hand can still fail it. It opens with its problems in the strip (*won't save*), its **Run** button is disabled, the *New run* sheet lets you pick it but not start it, and lists its problems with a *Fix in the designer* link that opens it there, and `lr-run-flow` refuses it with exit 2. There are no versions or capability removals yet, so the case the question describes, an old adopted version, cannot arise.

The mockup opens with the chip reading *adopted 12 Sep* (nothing edited), yet the strip says *won't save — 1 problem* (`threat-model` needs `design.md`). A saved version should never be invalid. One can become invalid later, if the validation rules change or a capability is removed. Removal protects only some versions: Remove *"is disabled while any step uses the plugin (counting each flow's latest version and any version a running task pins)"* (PRD §13), and [[Capability Library Decisions|D17]] adds *"Old, unpinned flow versions do not block removal."* So an older version that no task pins can name a skill that is gone (see [[Version Pinning]]). What does the designer show for an adopted version that no longer validates, and can tasks still start on it?

## Steps

### 9. Does a step name its provider?

> [!check] **Moot in v1 — D1.** v1 is Claude-only, so no step needs a provider field. Returns with the second provider.

> [!check] **Answered by lr-run-flow, 2026-10-23.** Yes, as the lr-run-flow plan decided: each step names its provider with `lr-run-agent`'s `adapter` key (`claude-code` or `opencode`), and the flow's `defaults:` supplies it to a step that does not. `adapter` is the key a canvas would write; `provider:` is refused as unknown. See [[Run Flow Reference]].

The build overtook D1: OpenCode was built on 2026-10-18 as a second real provider; Codex is designed, not built. `lr-run-agent` takes the provider per run from its YAML (`adapter:`), and lr-run-flow per step. Whether OpenCode is in v1 is [[Agent Providers Open Questions]] #38, open.

The capability-library guide: *"Steps name their provider individually — one flow can mix them."* `01-ports.md` and `05` §13 assume a step has a *target provider*. Neither the PRD `step_defs` table, backlog Story 8.2's inspector list, nor the flow-designer mockup has a provider field. The same question, with a proposed nullable `step_defs.provider`, is [[Agent Providers Open Questions]] #14.

### 10. Step kind and capability in the designer

> [!check] **Model resolved — D27.** `kind` is `ai | shell | manual`; an `ai` step names an agent, a skill or both. Still open: the flow-designer inspector needs agent and skill pickers and the shell and manual kinds.

> [!check] **Answered by lr-run-flow, 2026-10-23.** A lr-run-flow step has no `kind` key (it is refused as unknown): a step with `shell:` is a check, and any other is an `ai` step that needs `prompt`, `skill` or `system_prompt`, in any combination. There is no manual kind (#39) and no named agent: the agent is the step's inline `system_prompt`, as the lr-run-flow plan's Left out list has it. The rules for each kind stay in lr-run-flow's loader until the canvas or the worker reads flow files too, when the engine's `StepDef` gains a `kind` (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

> [!check] **Answered by the flow designer, 2026-11-10.** The step panel's **Runs** select offers *an agent* or *a shell command*, so the shell kind is in the designer. **Skill** is free text (`/plugin:name`), the agent is the inline **System** prompt, and there is no picker and no manual kind. The designer reads flow files through lr-run-flow's loader, so the step rules did not move and `StepDef` has no `kind` ([[Flow Definition Internals]]).

Before D27, the PRD and the backlog gave a step a `kind` (`skill | agent | shell | manual`) and one `skill_id` or `agent_id`. Since `8561b85` both read `ai | shell | manual` (PRD §5, §13; backlog Story 8.2). The flow-designer inspector has only a free-text **Agent** field. It has no kind, no skill picker, no check step and no manual step. The capability-library mockup's *used by* data has steps that use **both** a skill and an agent: `plan` uses skill `plan-implementation` and agent `architect`, and `review` uses skill `code-review` and agent `reviewer`. One `kind` cannot express that. See [[Step Kinds]].

### 11. Retries versus `max_attempts`, and what happens at the cap

> [!check] **Answered by lr-run-flow, 2026-10-23.** The PRD's `max_attempts`, with no Retries field, as the lr-run-flow plan decided: it defaults to 3, counts the step's attempts, the first included, and is read only by a rework route back to the step, so setting it on any other step is an error (`steps.review.max_attempts: no rework route leads back to review, so nothing reads it`). At the cap the target waits at an escalation gate (`impl has used 3 of 3 attempts`) offering Retry and Fail the flow; a spent loop never fails the flow by itself. See [[Run Flow Reference]].

The mockup's **Retries** field (0–5, default 2) is *"How many redos a rework loop gets before the task stops and waits for you: one more try with a note, or fail it."* The PRD's `max_attempts` (default 3) *"counts total runs of the step, first try included"*. Its counter lives on the rework **target**, and at the cap Lamproom escalates instead of failing (§8, decision **D3**, decided 2026-10-15). **Proposal:** Retries = `max_attempts − 1`. The sources that failed the task at the cap (the monitor, task-detail and flow-designer guides, PRD §16, backlog Story 10.1 and the drawio card *D3 · max_attempts = attempts allowed*) were brought in line with D3 on 2026-11-10. See [[Step Guardrails]].

### 12. Is the per-task cost ceiling really a ceiling?

> [!check] **Answered — Alex's call (2026-10-23).** A flow has a budget ceiling, which can be set to 0 for none. As built in lr-run-flow, it is the required top-level `budget_usd:`, the most the whole flow may spend in dollars, retries, rework and resumes included; `--budget-usd <n>` overrides it for one run or resume. Each agent run may spend only what is left, and once a run ends with the ceiling spent, lr-run-flow stops the live runs and pauses (exit 3) until `--resume <run folder> --budget-usd <more>`. Runs launched together may each spend all that is left, and a run with no known price adds nothing. The key's name, that it is required, the per-run cap and the pause are Claude's calls, 2026-10-23, open to Alex's review; see [[Step Guardrails#Ceiling per task]] and [[Run Flow Reference#Rules this command settles]].

The canvas bar shows *est. $X ceiling per task*: the sum of every step's budget. Budget is *"the most this step may spend on one attempt"*, so retries, rework loops and infra retries can all go past the figure. In draft mode the mockup counts a flat `$0.05` per step, which no other source states.

### 13. Sandbox levels, and the unattended rule

> [!check] **Answered by lr-run-flow, 2026-11-10.** The levels are the host (a Trusted project, no `sandbox:` key; since 2026-11-13 the project's trust sets the floor: [[Repository Trust And Sandboxing#Built]]), `runtime: docker` (one container per step run) and `runtime: opensandbox` (one box per flow run), set once per flow; a per-step sandbox is `unknown key`. No level relaxes the `bypassPermissions` or `auto` refusal: either needs `permissions.allow_unrestricted_shell: true` on every tier. The *unattended and unsandboxed* flag is not built. See [[Step Guardrails#The sandbox rule]].

Sandbox values differ by source:

- Mockup: `none | container | sealed container`
- PRD §13 settings: `host / container / microVM`
- `08-sandboxing.md`, `01-ports.md`: `host | container | gvisor | microvm`
- Drawio *Harness architecture*, card *Tiers*: *"host (no box, approval mode only) · container (default when autonomous) · gVisor runsc (untrusted repos, Linux hosts) · microVM / docker sandbox"*; card *Workspace manager*: *"host · docker · gVisor"*

*Sealed container* is defined only as *"a sealed container with no network"* (guide). It could be a stronger tier ([[Step Guardrails]]'s proposal) or a `container` with an empty allowlist; a container with no network at all could not reach the model endpoint, so the second reading only fits shell steps ([[Sandboxing Open Questions]] #7). Full vocabulary list: [[Isolation Tiers]].

Backlog Story 1.1 adds an optional `step_defs.sandbox_profile` override. PRD §11.1 says the settings `sandbox_profile` is *"overridable per step"* (`PRD.MD:515`) but has no step column for it. The mockup flags a step with no gate and no sandbox as *unattended and unsandboxed*, and the guide says the real product *"refuses outright"*. The PRD rule is narrower: *"`bypassPermissions` is only allowed when the step runs in a sandbox tier"* (§11.1). The mockup has no `permission_mode` field. **Proposal** mapping in [[Step Guardrails]]. The rule itself is [[Permission Gate]].

### 14. Per-step egress edits made outside the designer

> [!check] **Answered by lr-run-flow, 2026-11-10.** **Allow host & retry** is built for OpenSandbox runs only, at a *run failed* or escalation gate. It lets the live box reach the host and adds it to `sandbox.egress` in the run's pinned `flow.json`, never to the recipe, so it makes no version: a resume of that run keeps the host, and a new run of the flow does not get it. At *run failed*, the retry reruns the same attempt. The list is the flow's, not the step's. See [[OpenSandbox Runtime]].

The monitor and the inbox offer **Allow host & retry**, which *"adds api.stripe.com to this step's egress allowlist"* so that *"the next task down this flow will not pay the same toll"*. That changes a step definition from outside the designer. Does it create a flow version? Partly answered: the PRD keeps the allowlist in `settings.sandbox_profile` (*"tier, image, egress allowlist, limits"*), *"overridable per step"* (§11.1, `PRD.MD:515`), so a per-step allowlist is expected. Whether that override lives on the flow version is still open.

The flow designer cannot show or edit it. Four other mockups speak of a per-step list: the capability library (*"a step using it will still fail closed until you add the host it needs to that step's allowlist"*), the monitor (sample task *"Default-deny egress allowlist, per step"*), the inbox (*"api.stripe.com was not on this step's allowlist"*) and task detail (*"npmjs.org is now on this step's allowlist"*). The flow-designer inspector has a **Sandbox** select and no allowlist field. Which list a step uses (global, replaced or merged per step) is [[Sandboxing Open Questions]] #10. See [[Egress Allowlist]] and [[Egress Denials]].

### 15. Model ids and effort values

> [!check] **Answered by lr-run-flow, 2026-10-23.** Native ids, per adapter: a Claude alias or id on `claude-code`, a `providerID/modelID` id on `opencode` (`steps.tests.model: opencode model must be "providerID/modelID"`), so moving a step to the other adapter means rewriting its `model`. Logical ids wait for a models table (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]). `effort` takes all five values, `low` to `max`.

The PRD and every mockup use the Claude aliases `haiku`, `sonnet` and `opus`. They are not native ids: PRD §5 comments `agents.default_model` as *"a Claude alias, used as the logical model id"*, and the CLI reports a native id such as `claude-fable-5-1` (`docs/old/stream-sample.jsonl`). `01-ports.md`: *"Step defs reference logical ids (`reasoning-high`, `fast-cheap`, `default`)"*. `06` §15 draft mode sets `model: 'fast-cheap'`. For v1, [[Capability Library Decisions|D20]] makes the aliases the logical ids; the abstract names are open until a second provider ([[Logical Model Ids]], [[Agent Providers Open Questions]] #11). The code has answered that for now: with OpenCode built (2026-10-18), there is no shared vocabulary; Claude takes an alias or any id its CLI accepts, OpenCode a `providerID/modelID` id, and nothing maps `reasoning-high`. Effort: the mockup offers `low | medium | high`; the PRD and `agent-provider.ts` allow `low | medium | high | xhigh | max`. See [[Models And Effort]].

### 16. Prompt template placeholders

PRD §7 and `03` §6 list `{{task_title}} {{task_body}} {{acceptance_criteria}} {{non_goals}} {{artifact:<type>}} {{worktree}}`. Backlog Story 3.2 lists only `{{task_title}} {{task_body}} {{artifact:<type>}} {{worktree}}`. The `PromptParts.preamble` comment says *"task title + body"*. The mockup has no prompt-template field.

As built in lr-run-flow (2026-10-23), no placeholder is filled in (the lr-run-flow plan's Left out list): a `{{…}}` in the run's task file or a step's prompt file reaches the agent as written, and lr-run-flow warns, `-- warning: --task: {{…}} is not filled in; the agent reads it as written` (or `steps.<step>.prompt: …`).

## Routes and topology

### 17. Editing routes on the canvas

> [!check] **Answered by the flow designer, 2026-10-24.** As backlog Story 8.2 has it: drag from a step's right edge to another step to draw a route, click its label to cycle `always → on_pass → on_fail` (the labels read `passed`, `failed` and, on a rework route, `failed ↺`), and `Backspace` or `Delete` removes the selected route (or step). A route drawn back to a step before it starts as `on_fail`, a rework. A selected route also opens in the inspector, with its condition and **Delete this route**. Routes that point back arc over the top, as in the mockup, not under the row (Claude's call, 2026-10-24, open to Alex's review; see [[Flow Design Controls]]).

The feature map promises *"drag steps, draw connections"* (§2). Backlog Story 8.2: *"drag‑to‑connect, edge label cycles `always → on_pass → on_fail`"*. The mockup has no way to draw, select, relabel or delete a route. Routes only appear with **+ Step** and disappear with **Delete this step**.

### 18. Where **+ Step** wires a new step

> [!check] **Answered by lr-run-flow, 2026-10-23.** For the validator: an unwired step is flagged on the step itself. With `entry: plan` it reads `steps.new: no route leads here from the entry step "plan"`; without `entry:`, each step no route leads to gets its own problem, the real entry included: `steps.new: no route leads here, nor to "plan"; a flow starts at one step, so route the others in` (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]). Where **+ Step** wires the step is the canvas's to decide.

> [!check] **Answered by the flow designer, 2026-10-24.** After the selected step, on an `always` route, as the proposal below has it; with nothing selected, the step is added unwired, and the check flags it. The new step is `step-n`, with no keys of its own, so it fails `--check` until it has a `prompt`, `skill` or `system_prompt` (Claude's call, 2026-10-24, open to Alex's review).

The mockup wires the new `step-n` off `review` on the passed route, whatever is selected. It adds that edge even when `review` no longer exists. It reads as a placeholder. **Proposal:** add the step unwired (the validator then flags it unreachable), or after the selected step.

### 19. Joins behind conditional routes

> [!check] **Answered by lr-run-flow, 2026-10-23.** As the lr-run-flow plan decided, a join waits for each step with a forward route into it, an `on_fail` route included (rework routes never make a join), as long as that step may still fire it; so a join whose conditional route never fired runs without that input once nothing can still feed it. `--check` warns about a conditional route into a join (`steps.d: waits for "b", whose route here is conditional; if it does not fire, d runs without it`) and about one further up, on the way to it. See [[Run Flow Reference]].

PRD §8: a join *"starts only once every upstream step instance for this task is `done`"*. Backlog Story 5.2: *"join waits for every non‑`on_fail` upstream instance"*. Neither says what happens when an upstream route is conditional and never fires. That is the same root cause as the backlog BUG that strands a task in `running`. Should validation warn about a join behind a conditional route? See [[Branching Joining And Loops]].

### 20. Downstream attempts on rework

> [!check] **Answered by lr-run-flow, 2026-10-23.** They reset, as the lr-run-flow plan decided: a rework starts every step below its target again from attempt 1, and only the target's count carries. See [[Run Flow Reference]].

Backlog Story 5.2 (**DEC**): *"Downstream steps reset `attempts` on every loop; only the loop target is capped. Decide if downstream should also count."*

### 21. StepExecutor generalisation

Architecture README, open decision 1: `shell` is in scope. *"Still open: make `step_defs.kind` an executor interface so a step can also be an HTTP call, pure transform, or human task."* The drawio card *StepExecutor generalization* is amber, not v1. See [[Step Kinds]].

## Validation

### 22. Does an `on_fail` back-edge count as ancestry?

> [!check] **Answered by lr-run-flow, 2026-10-23.** No, as proposed and as the lr-run-flow plan decided: each `requires` must be produced by a step before it along forward routes, and rework routes do not count. A rework adds the failing step's outputs to its target's inputs by itself, leaving out any that run did not write. See [[Run Flow Reference]].

PRD §6: every `requires` entry *"is produced by some ancestor step in the DAG"*. A flow with a rework loop is not strictly acyclic. The mockup's `ancestors()` follows every edge, `fail` included, so `build` counts `review` as an ancestor through the back-edge. `board_order` ignores `on_fail` edges (`02` §2), and so do joins (backlog Story 5.2). On rework the new run also reads the failing step's artifacts (PRD §8) without declaring them. **Proposal:** compute ancestry over forward edges only, and treat rework inputs as implicit. See [[Artifact Contract]].

### 23. "Exactly one entry" or "exactly one producer"?

> [!check] **Answered by lr-run-flow, 2026-10-23.** Both, as the lr-run-flow plan decided: a flow starts at exactly one step, and no two steps produce one type (`steps.b: produces "plan", which "a" also produces`). The entry is the step no route points to; a flow in which every step has a route into it, such as one that loops back to its first step, names it with a top-level `entry:`, the flow-level form of the PRD's `is_entry` (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

Backlog Story 5.1: *"every `requires` produced by an ancestor, exactly one entry, known types"*. `02` §2: *"every `requires` entry is produced by some ancestor; exactly one producer; known types"*. 5.1's *"exactly one entry"* reads two ways:

- **One entry step.** Backlog Story 8.2's inspector lists a field *entry* (*"advance mode, entry, requires"*), and the PRD has an `is_entry` column. On this reading the two sources state two rules: one entry step, and one producer per artifact type.
- **Each `requires` entry.** `02` §2 has *"exactly one producer"* where 5.1 has *"exactly one entry"*, so 5.1 may mean that each `requires` entry has exactly one producer.

[[Execution Open Questions]] #65 weighs the same two readings. The mockup checks neither. It takes the first step with no incoming route as the entry and flags every other such step as unreachable. See [[Flow Validation]].

### 24. Artifact type keys or filenames?

> [!check] **Answered by lr-run-flow, 2026-10-23.** Type keys, as the lr-run-flow plan decided: lowercase letters, digits, `-` and `_`, so a file name such as `plan.md` is refused (`steps.plan.produces.0: name may only use lowercase letters, digits, - and _`). Each artifact is saved as `<type>.md` in the run's artifacts folder, `<folder>/.lamproom/<run folder>/`, with no `NN-` prefix, and each attempt overwrites it. There is no type registry (#25). See [[Run Flow Reference]].

The PRD uses type keys (`research_brief`, `plan`, `check_output`) stored as `NN-<type>.<ext>`. The mockups use filenames (`brief.md`, `plan.md`, `changes.patch`). The capability-library mockup's `SKILL.md` manifests declare `produces: plan.md`. A *known types* check needs a type registry either way.

### 25. Which artifact types are seeded?

> [!check] **Answered by lr-run-flow, 2026-10-23.** None are seeded: artifact types are an open set, any lowercase name, with no known-types check. A typo in `requires` still fails (`steps.review: requires "notes", and no step before it produces that`); one in `produces` that nothing requires passes (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

PRD §6 seeds ten: `research_brief`, `questions`, `answers`, `plan`, `explainer`, `implementation_notes`, `test_notes`, `check_output`, `review`, `summary`. Backlog Story 1.1: *"the nine PRD types + `sources`, `grounding_report`"*. PRD §6 lists ten and the backlog says nine, so the backlog count probably predates `check_output`.

### 26. Provider-match severity

> [!check] **Moot in v1 — D1.** No provider-match check while there is one provider.

The capability-library mockup and guide say the flow editor refuses to save a step whose provider has no pack for its capability. `01-ports.md` calls a capability-contract violation a design-time **warning**. The flow-designer mockup has no provider check at all. Same question as [[Capability Library Open Questions]] #13. See [[Flow Validation]].

## Screen, content and API

### 27. List editor or canvas?

> [!check] **Answered by the flow designer, 2026-10-24.** A canvas, with React Flow (xyflow), as the mockup, the drawio *Harness architecture* page and backlog Story 8.2 design it (Alex's call, 2026-10-24: *"Use the tanstack libraries and reactflow"*). The **yaml** tab shows the recipe as text beside it. See [[Flow Design Screen#As built in the flow designer (2026-10-24)]].

PRD §13: *"A node graph is nice but not required for v1. A vertical list of steps with an 'add step' button and a connections panel is acceptable."* The drawio *Flow editor* card agrees (*"A node graph is nice, not required for v1."*). The original design brief is in between: *"a pure vertical list understates the structure. But a full node-graph editor is expensive to build. Propose the cheapest thing that communicates branching honestly"*. The flow-designer mockup, the drawio *Harness architecture* page (*"xyflow canvas"*) and backlog Story 8.2 (*React Flow canvas*) design a canvas. The feature map wants both: *"on a canvas … or as a simple list"*.

### 28. Draft mode: global switch or designer toggle?

PRD §13 and feature map §19 make draft mode a global setting, and `docs/pitch.md` calls it *"a global **draft mode**"*. The drawio puts the toggle on the costs screen (*Lamproom ideation* group *Costs & settings*; *Logical components*: *Costs /costs — "rollups and draft-mode toggle"*) and, on the *Harness architecture* page, under *Library · Costs · Settings*. The mockup puts a **draft mode** toggle in the designer's topbar. Does it flip the global setting? The guide calls it *"a switch on how runs execute, not an edit to the flow"*. The mockup forces only the model (`haiku`), not the effort. See [[Draft Mode Setting]] and [[Draft Mode]].

Neither is built (2026-11-10): no code implements draft mode ([[Models And Effort#Draft mode]]).

### 29. The seeded flow

> [!check] **Resolved — D26.** *Software delivery*: the PRD's nine steps (check step and both gates kept) with the mockup's role names and agent + skill pairs. See [[Seeded Flows]].

PRD §15 seeds nine steps (research, grill, plan, explain, implement, tests, check, review, summarize), with gates on `explain` and `review`. Backlog Story 1.2 agrees: *"Flow template as JSON: *Software delivery* (the 9‑step table, exact agent/skill pairs, models/efforts/gates/edges)"*. The old design handoff shows `standard-flow · 8 steps` and *"Plan needs approval"*. The mockups use *Software delivery @core v4*: six steps (research, plan, build, tests, review, summarize), only `review` gated, and no check step. That is the library row and the monitor. The flow-designer canvas opens it with seven, adding the borrowed `threat-model` step. See [[Seeded Flows]].

### 30. API for the library

> [!check] **Answered in part by the flow designer, 2026-10-24.** For a library of recipe files: list, create, read, save over a version, and a live check. Preview, adopt or fork, and a project's flow wait for a shared library and for projects (Claude's call, 2026-10-24, open to Alex's review; see [[Flow Design API And Routes#As built in the flow designer (2026-10-24)]]). Since then, `GET` and `PUT /api/prompts` read, create and write a step's prompt file (2026-11-10).

The PRD has three flow endpoints. The mockup also needs to list the library with stats, preview a version, adopt or fork, and set a project's flow. **Proposal** in [[Flow Design API And Routes]].

## Naming and seed details

### 31. Edge condition names

> [!check] **Answered by lr-run-flow, 2026-10-23.** As proposed, by Alex's call on where routes live: a flow file lists its routes in a top-level `edges:` list of `{ from, to, condition }`, the fields of a `step_edges` row, and `condition` is `always` (the default), `on_pass` or `on_fail`; `pass` or `fail` is refused (`edges.0.condition: must be always, on_pass or on_fail`). Display labels are the canvas's; `--mermaid` draws `pass`, `fail` and, on a rework route, `fail ↺`. See [[Run Flow Reference]].

The schema uses `always | on_pass | on_fail`. The mockup's data uses `always | pass | fail` and labels routes *passed* and *failed ↺*; the guide says *on passed* and *on failed*. **Proposal:** `pass` → `on_pass`, `fail` → `on_fail`, and keep *passed* / *failed ↺* as display labels. See [[Connections And Routes]].

### 32. The `researcher` template

> [!check] **Out of v1 — D31.** Web research conflicts with default-deny egress; the template returns when open-web research has an egress answer.

The current backlog Story 1.2 says only that *"The `researcher` web-research template is out of v1 until open-web egress has an answer."* Its shape was given, before commit `8561b85`, as *"scope → web research → summarize → grounding ✋, `on_fail` loop"*. The loop's target, each step's kind, model, `requires` and `produces` were never stated. [[Seeded Flows]] draws the loop back to `summarize` as a guess. The feature map still promises *"a research pipeline"* (§2).

### 33. Dependencies the contract cannot see

> [!check] **Answered by lr-run-flow, 2026-10-23.** Validation ignores them: only `requires` is checked, so a check wired before the code it checks passes `--check` (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

The seeded `check` step requires nothing but must run after `implement` and `tests`: it reads the worktree, not an artifact. A validator that only checks `requires` cannot tell whether a check step is wired after the code it checks. Should a check step implicitly require the code-producing steps, or should validation ignore this? See [[Check Steps]].

## Look and packaging

### 34. Light or dark?

> [!check] **Answered by the flow designer, 2026-10-24.** Light only, with no dark variant, as `docs/mockups/README.md` sets for every screen (*"Light only — no dark variant."*), and as Alex prefers. The web app's tokens follow that README (`app/globals.css`).

PRD §13: *"Dark-first, dense, keyboard-friendly."* (`PRD.MD:575`). The old design handoff (`docs/old/design/README.md`) draws dark artboards (e.g. header background `#0c0c0e`) and adds *"1f — Light mode"* as a variant. Every mockup is light only (`color-scheme:light`), as is the drawio *Harness architecture* tech card (*"shadcn/ui + Tailwind (light, zero radius, IBM Plex)"*). Backlog 9.1 says *"light default"*, and Story 8.3 and feature map §19 offer a light / dark / system switch. Does the flow designer ship light only, or light by default with a dark theme?

### 35. Are role starter packs bundle packs?

The feature map's role starter packs bundle *"the skills, tools, and design system that role reaches for"* with a seed flow (§2 ideas, appendix). It never links them to the capability library's bundle packs (*"skills + agents + flows as one unit"*, drawio). [[Bundle Packs]] used to read them as an extension of bundle packs; that is an inference. The counts differ too: the feature map has six packs, with business analyst and product owner combined, while the flow-designer guide has seven domains (*"Analysis, PO/PM, SDLC, QA, Platform, Design, Marketing"*). See [[Role Starter Flows]].

## Added in the second grounding pass

### 36. Where does the adoption date live?

> [!check] **Moot for now — the flow designer, 2026-11-10.** Nothing is adopted: a project points at no flow. The designer's chip reads `saved` or `edited — not saved`.

The version chip reads `adopted 12 Sep` and, after **Use this flow**, `adopted just now`. PRD §5's `projects` row has `default_flow_id` and `created_at`, and `flows` has its own `created_at`, but nothing records when a project switched to a version. [[Flow Data Model]] proposes a new column such as `projects.default_flow_adopted_at`. Alternatives: show the version's `created_at` instead (wrong after adopting an old version), or derive it from an audit log no source defines. See [[Project Default Flow]].

### 37. Must every step have a budget and a turn cap?

> [!check] **Answered by lr-run-flow, 2026-10-23.** Both stay optional, as the lr-run-flow plan decided, with a warning rather than a refusal: in a flow with no ceiling (`budget_usd: 0`), an agent step left with neither `limits.max_turns` nor `limits.budget_usd` after `defaults` gets `-- warning: steps.<name>: no limits.max_turns or limits.budget_usd, and the flow has no budget; nothing stops a looping agent`, from `--check` and before a run. With a ceiling, each agent run may spend only what is left of it (#12). A flow's `defaults:` can set both for every agent step; lr-run-flow reads no settings. See [[Run Flow Reference]].

`docs/pitch.md`: *"Every step has a budget and a turn cap"*. PRD §5 makes both optional: `max_turns INTEGER` and `max_budget_usd REAL`, nullable, with no default. The flow-designer guide warns that *"No ceiling means a looping agent has no financial brake"*, and the mockup's **Budget** accepts `0` and has no "none" value; it has no turn field at all. Should validation require both on `ai` steps, or should settings supply defaults? See [[Step Guardrails]] and [[Spend Caps And Limits]].

### 38. Steps that cannot run on the host tier

PRD §11.1: *"On the host tier, a step that mounts a git-installed plugin does not run"* ([[Capability Library Decisions|D15]]), and *"Probe for Docker at startup; if absent, fall back to the host tier and disable `bypassPermissions`."* So a step with sandbox `none`, or any step on a machine without Docker, can be valid in the designer and refused at run time. No source says whether the designer warns about this (a design-time check, like the PRD's *"the flow editor says so"* for missing hooks, §7) or only the run fails. See [[Step Guardrails]] and [[Permission Gate]].

As built (2026-11-10), neither rule exists. The tier is the flow's `sandbox:`, plugins are folders, not git installs, and nothing probes for Docker or disables `bypassPermissions` by tier. A sandboxed step whose container cannot start waits at a *run failed* gate (for a check, `exit code 125: the sandbox could not start the command`), and an OpenSandbox box that cannot open stops the start with exit 2. The designer does not warn.

### 39. What does a manual step do?

> [!check] **Answered by lr-run-flow, 2026-10-23.** Left out then: lr-run-flow had no manual step, and the stand-in was a step that did nothing and waited for a person, `shell: "true"` with `gate: approval` (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]). Since 2026-12-06 a step with `manual:` is that task ([[Run Flow Reference#Manual steps]]).

`kind='manual'` is in the schema and the step form (PRD §5, §13; backlog Story 8.2), but no source says how a manual step starts, who completes it, how it finishes, or which outcome it sets for conditional edges. The feature map's ideas (*"a manual or approval step can name who does it"*) and the StepExecutor's *"human task"* (#21) point at it without defining it. See [[Step Kinds]].

## Related

- [[Flow Design Index]]
- [[Flow Design Sources]]
- [[Capability Library Open Questions]]
