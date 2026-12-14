---
tags: [lamproom, cost-and-control, control, draft-mode]
module: Cost And Control
---

# Draft Mode

> **Draft mode** — A switch that forces every step onto the cheapest, fastest AI while you're tinkering with the recipe rather than the code. (feature map §7)

> [!info] Built 2026-11-30
> Draft mode, set on a project or app-wide, runs every AI step on OpenCode with `openrouter/openrouter/free`, OpenRouter's free router. Claude Code steps move too, whatever model, class or effort a step names. Shell steps are untouched. An AI step with no `timeout_minutes` of its own is stopped after 30 minutes, so a step stuck on the free models' rate limits ends at the *run failed* gate instead of retrying all night. Before that, OpenCode retries a rate-limited call up to five times on its own, and Lamproom retries the failed step three times: with no long `retry-after`, a step that meets only 429s reaches the gate after about 15 minutes ([[Deferred Work#Draft mode]] item 3). It is a testing aid while Lamproom is being built, not the haiku/low switch the rest of this note describes. It stays until Alex says it ends (his answer of 2026-12-09); then it is removed or becomes a cheapest-paid-models mode, a choice made at that time. Design: `docs/superpowers/specs/2026-11-30-draft-mode-free-router-design.md`; what is left open: [[Deferred Work#Draft mode]].

Feature map §19 lists it again under Settings: *"Force everything onto cheap, fast AI while you iterate on recipes."*

## What it does

| Source | Wording |
|---|---|
| PRD §13 | *"Add a global **draft mode** toggle in settings that overrides every step to `--model haiku --effort low`, for when I am iterating on the flow itself rather than on code."* |
| PRD §16 acceptance | *"Draft mode forces every step to haiku/low"* |
| Drawio ideation card | *"Draft mode toggle — Overrides every step to --model haiku --effort low while iterating on the flow itself."* |
| Drawio functional card | *"Draft mode — force haiku / low effort while iterating"* |
| Backlog 3.2 | *"Draft mode: override to haiku/low and record actual model/effort on the run."* (**PRD/FIX**) |
| Backlog 8.3 | *"Draft mode toggle; theme light/dark/system …; escalation threshold in minutes."* |
| `06` §15 | Settings hold *"draft mode, escalation threshold (minutes), theme (light/dark/system), and a **memory** block"* |

> [!info] As built
> The sources above all say haiku and low effort. The code does not do that. A draft run moves every AI step to the OpenCode adapter on `openrouter/openrouter/free` and sends no effort at all (`flow-config.ts`, where `run.draft` is set; `DRAFT_MODEL` in `settings.ts`).

## A transform, not a special case

> **Genericize — draft mode as a `RunSpec` transformer:** don't special-case it in the runner. Model it as a pure function applied before `launch()` (`06` §15)

```ts
type SpecTransform = (spec: RunSpec) => RunSpec;
const draftMode: SpecTransform = s => ({ ...s, model: 'fast-cheap', effort: 'low' });
```

*"Provider-neutral, composable with any future override (force-local-model, cap-budget-globally, pin-a-model for an incident), and it records the *resolved* model/effort on the run so cost stays honest (12)."* The runner applies the chain: *"Draft mode is applied here as a `RunSpec` transformer … and the *actual* model/effort recorded on the run"* (`03` §6). Backlog 3.5: *"draft mode and the sandbox profile compose as `RunSpec` transformers."* The drawio *Runner* card: *"builds the RunSpec · draft-mode transform · writes per-run mcp.json + settings.json (hooks) · records model, effort, tier"*.

> [!warning] The shipped code differs
> No `mcp.json` or `settings.json` is written (2026-10-18). The Claude adapter passes MCP servers, the guard hook and `settingSources: []` to the Agent SDK in memory; the OpenCode adapter puts one per-run config in `OPENCODE_CONFIG_CONTENT`. See [[Claude Code Adapter]], [[OpenCode Adapter]] and [[Agent Providers Open Questions]] #4.

> [!info] As built
> Draft mode is not a `RunSpec` transformer applied before `launch()`. It is one branch in `loadFlow` (`flow-config.ts`): when the run's project is in draft mode, each AI step's adapter becomes `opencode`, its model becomes `DRAFT_MODEL` and its effort is dropped, whatever class, model or effort the step named. It has no model-and-effort pair like the `fast-cheap` and `low` above, and the diagram below shows the sources' idea, not the code.

```mermaid
flowchart LR
  SD[step_defs<br/>model · effort · limits] --> SPEC[RunSpec]
  SPEC --> T1[draftMode<br/>if settings.draft]
  T1 --> T2[sandbox profile]
  T2 --> L[launch]
  T1 -. resolved model/effort .-> RUNS[(runs.model<br/>runs.effort)]
```

## Why the run records what actually ran

Backlog 1.1: *"`runs.model`, `runs.effort` (draft mode must not corrupt cost views)"*. `06` §12: draft mode *"overrides model/effort *and records the actual ones used* so `runs.model` / `runs.effort` keep the rollups honest."* Without it, the *model × effort* rollup would book haiku spend to opus. See [[Spend Rollups]].

> [!info] As built
> A draft step's start line in the run log carries `, draft mode`, after the adapter and model (`flow-run.ts`, the `attempt` line), and the free router is priced at 0 in and 0 out, so a draft step books no spend. A run whose AI steps are all in draft mode skips the project's monthly cap check (`flow-run.ts`, the `this run spends nothing` line).

## In the flow designer

The flow-designer mockup has a **draft mode** toggle in its topbar (`flow-designer.html:234`). Turning it on:

- shows `haiku` on every node's model chip (`flow-designer.html:486`);
- drops the canvas bar's ceiling to `$0.05` per step (`:611`);
- adds *"draft mode — every step forced to haiku"* to the bar (`:612`).

> [!info] As built
> The flow designer has no draft mode switch and ignores draft mode (Deferred Work, "Draft mode" item 4). The switch is **Draft mode** on the app settings and on each project's settings (the project's value wins), and it is off by default (`settings.ts`, `draft: false`). Turning it on needs `openrouter/openrouter/free` approved on the models page first, and the page warns that it is free-tier ([[Deferred Work#Draft mode]]).

The flow-designer guide: *"**Draft mode isn't a version.** It forces every step onto the cheapest model while you're iterating on the *recipe* rather than the code, and the cost ceiling in the canvas bar drops to match. It's a switch on how runs execute, not an edit to the flow, so it never makes a new version and never shows as unsaved."* Its controls table: *"Not an edit — makes no version"*.

## Where the sources differ

| Point | Sources |
|---|---|
| Global setting or designer toggle | PRD §13 and feature map §19: a global setting. Mockup: a toggle on the flow designer. See Flow Design Open Questions #28 |
| Model id | PRD and drawio: `haiku`. `06` §15: the logical id `fast-cheap`. [[Capability Library Decisions]] D20 treats the Claude aliases as the logical ids in v1. See Flow Design Open Questions #15, [[Execution Open Questions]] #45, [[Agent Providers Open Questions]] #13 |
| Effort | PRD: `low`. The mockup changes only the model chip; effort chips stay as they were |
| Budget | No source changes `max_budget_usd`. The mockup's `$0.05` per step ceiling has no other source |
| Which runs | `06` §15 applies it *"before `launch()"*. So it reaches each new run, including later steps of tasks already running (**inferred**; [[Settings And Plumbing Open Questions]] #10 proposes the same). No source says whether that is intended |
| Shell steps | Not mentioned. A shell step has no model, so the transform should leave it alone (**inferred**; [[Cost And Control Open Questions]] #5) |
| Rollups | The run records the resolved model, but no source says whether draft-mode runs belong in *cost per finished task by flow version* |
| Visibility | `06` §15: *"the flow editor and board read settings for display toggles"*. Only the designer mockup shows the switch |
| Default | Off is **inferred**; no source states it ([[Settings Defaults]]) |

All of these are in [[Cost And Control Open Questions]] #5.

> [!info] As built
> - **Global setting or designer toggle:** a setting, app-wide and per project; no designer toggle.
> - **Model id and effort:** `openrouter/openrouter/free` on OpenCode for every AI step, Claude Code steps included; no effort.
> - **Budget:** no per-step ceiling. Draft steps cost nothing, and a run of only draft AI steps skips the monthly cap. An AI step with no `timeout_minutes` of its own is stopped after 30 minutes (`DRAFT_TIMEOUT_MINUTES`).
> - **Which runs:** the project's switch is read when a run starts. The run keeps what it started with: `--resume` does not read the recipe or the switch again, so flipping the switch does not change a run already going.
> - **Shell steps:** untouched. A shell step has no model, and only AI steps take the draft branch.

## The pitch

*"a global **draft mode** forces the cheapest models while iterating"* (`docs/pitch.md`, objection 4).

## Related

- [[Models And Effort]]
- [[Spend Caps And Limits]]
- [[Cost Runtime]]
- [[Cost Data Model]]
- [[Draft Mode Setting]]
- [[Draft Mode And Spec Transforms]]
- [[Settings Overrides And Spec Transforms]]
