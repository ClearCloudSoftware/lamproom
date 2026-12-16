---
tags: [lamproom, flow-design, ui, reference]
module: Flow Design
---

# Flow Design Controls

The controls of the [[Flow Design Screen]] that are not built. The topbar has **History**, **+ Step**, **Save** and **Run**; the canvas draws, relabels and removes routes; the inspector edits every key a recipe has except `guards`, and the strip's rows select what they name (`app/flows/`). *What it does* quotes the flow-designer guide's *Every control* tables.

## In the topbar

| Control | What it does | Effect |
|---|---|---|
| **draft mode** toggle | *"Forces every step onto the cheapest model while you iterate on the recipe. The cost ceiling in the canvas bar drops to match."* | Not an edit — makes no version |
| **Save as v*n*** | *"Writes a new version and points the project at it. Disabled while the recipe has problems, while previewing, and when nothing has changed."* | Creates a version |

PRD §13 has draft mode as a global settings toggle that overrides every step to `--model haiku --effort low`; the mockup's topbar toggle forces only the model. Draft mode is built as a project setting that runs every AI step on OpenRouter's free router; the designer ignores it. See [[Flow Design Open Questions]] #28. **Save** is built, but points no project at the version ([[Editing And Saving A Flow]]).

## In the library rail

| Control | What it does | Effect |
|---|---|---|
| **Domain chip** | *"Filters to one role pack. The number on each chip is how many flows are filed there."* | — |
| **Search** | *"Matches name, author and description together — type `@team-sec` to see everything one author published."* Built for name and description only | — |
| **A flow entry** | *"Single-author flows open directly. Where a name has several authors, it expands into the comparison instead."* Clicking again collapses it. | — |
| **A variant** | *"Previews that author's flow on the canvas, ghosted. Your own recipe is untouched."* Clicking the variant that is open on your canvas leaves preview. In the sample data that variant shows `★ org default`, which masks `open now` (see [[Flow Library]]). | — |
| **Use this flow** | *"Adopts the previewed flow as the one you are editing. Marks it unsaved immediately."* | Replaces what is on the canvas |
| **Back to yours** | *"Leaves preview and returns to your recipe, exactly as you left it."* | — |

> [!note] Mockup gap
> In the mockup, a single-author entry does nothing on click; only grouped entries expand. The guide says single-author flows *"open directly"*.

## In the inspector

| Control | Type | Range |
|---|---|---|
| **Sandbox** | Select, per step | `none`, `container`, `sealed container` |

A recipe's sandbox is the flow's (`sandbox:`, the inspector's **Sandbox** block with nothing selected); a per-step `sandbox` is refused as an unknown key. See [[Step Guardrails]].

## Keyboard

| Key | Action |
|---|---|
| `esc` | Leave preview (it already deselects) |

## Related

- [[Flow Design Screen]]
- [[Editing And Saving A Flow]]
- [[Adopting And Adapting A Flow]]
