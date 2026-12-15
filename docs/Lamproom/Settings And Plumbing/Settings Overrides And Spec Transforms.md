---
tags: [lamproom, settings-and-plumbing, settings, rule]
module: Settings And Plumbing
---

# Settings Overrides And Spec Transforms

Built without a chain: draft mode is applied as the flow loads (`draftFor` in `packages/cli/src/flow-run.ts`), and the project's trust picks the box (`isolationFor` in `packages/cli/src/isolation.ts`). No `SpecTransform` exists in the code.

How a global setting reaches one run. The rule comes from `06` §15: *"don't special-case it in the runner. Model it as a pure function applied before `launch()`"*.

```ts
type SpecTransform = (spec: RunSpec) => RunSpec;
const draftMode: SpecTransform = s => ({ ...s, model: 'fast-cheap', effort: 'low' });
```

## The chain

```mermaid
flowchart LR
  SD["step_defs<br/>model · effort · limits · permission_mode"] --> B[RunSpec built by the runner]
  SET[(settings)] --> T1
  B --> T1["draftMode<br/>if draft mode is on"]
  T1 --> T2["sandbox profile<br/>global, then per-step override"]
  T2 --> G["permission gate<br/>bypass needs a sandbox tier"]
  G --> L["launch()"]
  L -. resolved values .-> R[("runs.model · runs.effort · runs.sandbox")]
```

| Rule | Source wording |
|---|---|
| Overrides are pure functions | *"Provider-neutral, composable with any future override (force-local-model, cap-budget-globally, pin-a-model for an incident)"* (`06` §15) |
| The runner applies the chain | *"the runner ([03 §6]) applies the transform chain"* (`06` §15); *"Draft mode is applied here as a `RunSpec` transformer"* (`03` §6) |
| Draft mode and sandbox compose | *"draft mode and the sandbox profile compose as `RunSpec` transformers"* (backlog 3.5) |
| Record the resolved values | *"it records the *resolved* model/effort on the run so cost stays honest"* (`06` §15); *"`runs.sandbox` records the tier that actually ran"* (PRD §11.1) |
| Settings never edit a flow | *"Draft mode isn't a version … never makes a new version and never shows as unsaved"* (flow-designer guide) |
| Other readers | *"the flow editor and board read settings for display toggles"* (`06` §15) |

## Precedence

Only two layered settings exist in the sources:

| Setting | Lower layer | Higher layer |
|---|---|---|
| Sandbox profile | `settings.sandbox_profile` | `step_defs.sandbox_profile` (backlog 1.1) |
| Draft mode | step's own `model`, `effort` | global draft mode wins, for every step (*"overrides every step"*, PRD §13) |

> [!example] Proposal — the order of the chain
> No source fixes the order. Draft mode before sandbox resolution is natural, because the two touch different fields. The permission gate must run last, because it checks the *resolved* tier. Listed in [[Settings And Plumbing Open Questions]] #10.

## Related

- [[Draft Mode And Spec Transforms]]
- [[Sandbox Profile Setting]]
