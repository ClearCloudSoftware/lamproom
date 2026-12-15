---
tags: [lamproom, flow-design, lifecycle, versioning]
module: Flow Design
---

# Editing And Saving A Flow

**Save** is built: it writes the recipe file, records a numbered version in `flow_versions`, and is disabled while nothing changed, the check runs or fails, or the file changed on disk (`app/flows/designer.tsx`). The chip reads `v<n>` and `saved`, or `edited — not saved`. What is not built is adoption: no project points at a version, so the chip has no *adopted* state, and the button never reads *Save as v(n+1)*.

The flow-designer guide: *"You never edit a recipe in place. Editing produces a *new version*, and tasks already running keep the one they started on — which is why the status bar tells you how many are still on v4 while you're building v5."*

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> adopted
  adopted --> edited: you change anything
  edited --> wontsave: a step needs a file nothing writes
  wontsave --> edited: you fix it
  edited --> saved: Save as v5
  saved --> adopted: v5 becomes the version you're editing · v4 keeps running for tasks already on it
  state "won't save" as wontsave
```

States and edge labels from the guide's *Versions* diagram.

| State | Chip | Strip | Save |
|---|---|---|---|
| **adopted** — *v4, unchanged* | `adopted 12 Sep`, quiet | Green | Inert: *"there is nothing to save"* |
| **edited** — *saving makes v5* | `edited — saving makes v5`, amber | Green | Enabled |
| **won't save** — *doesn't hold together* | Amber | Amber, *won't save — n problems* | Disabled |
| **saved** — *v5, new version* | `adopted just now` | Green | Inert (inferred) |

The **saved** row comes from the guide's beat 9, which shows *"Green strip, Save enabled."* before you save.

## What saving does

**Save as v*n*** *"Writes a new version and points the project at it. Disabled while the recipe has problems, while previewing, and when nothing has changed."* (guide, *Every control*). The label always reads `Save as v(current + 1)`.

- Creates a new version; never overwrites (*"Saving does not overwrite v4 — it creates v5 and points your project at it."*).
- Points the project at it (adopted). See [[Flows And Flow Versions#Adopted version]].
- Leaves running tasks on their version (see [[Version Pinning]]).

**Use this flow** also counts as an edit: adopting a library flow marks it unsaved at once, and replaces what is on the canvas without asking ([[Adopting And Adapting A Flow]]).

## Related

- [[Flows And Flow Versions]]
- [[Flow Design Controls]]
- [[Adopting And Adapting A Flow]]
