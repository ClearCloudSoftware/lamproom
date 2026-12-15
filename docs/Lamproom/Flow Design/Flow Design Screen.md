---
tags: [lamproom, flow-design, ui, screen]
module: Flow Design
---

# Flow Design Screen

The flow designer is built at `/flows` (`app/flows/`): a library rail, the canvas with a **yaml** tab, the inspector, the validation strip and a status bar, with **History**, **+ Step**, **Save** and **Run** in the topbar. What the mockup (`docs/mockups/flow-designer.html`, guide `docs/mockups/flow-designer-guide.html`) designs beyond it is below: adoption, preview, the shared library, draft mode, and how many tasks are on each version.

## Regions the mockup adds

| # | Region | Contents | Note |
|---|---|---|---|
| 1 | **Version chip** | Name, `@author vN`, and `adopted <date>` or `edited — saving makes v(n+1)` or `preview` | *"Which recipe, whose, which version, and whether you've changed it."* Built: the name, the file, `v<n>`, and `saved` or `edited — not saved` |
| 2 | **Library** | Domain chips, grouped entries | See [[Flow Library]] |
| 3 | **Canvas** | The preview bar | `previewing  @author/slug vN  <description>  [Use this flow] [Back to yours]`; see [[Adopting And Adapting A Flow]] |
| 6 | **Status bar** | `N flows in the library · N authors · N tasks still running on vN — they keep it until they finish` | *"Library totals, and how many tasks are still running on the version you're editing."* Built: `N flows in <dir>/` and a line that a run pins its own copy |

The topbar also holds a **draft mode** toggle ([[Flow Design Controls]]). With draft mode on, the canvas bar adds `draft mode — every step forced to haiku`.

## Step marks on the canvas

| State | Look | Means (guide) |
|---|---|---|
| preview | Ghosted, dashed | *"You are looking at a library flow, not yours."* |

The mockup's node also names the step's agent. A recipe has no agent reference: a step's role is its inline `system_prompt`, and the library holds skills only ([[Capability Library Decisions]]).

## States of the screen

| State | Chip | Strip | Inspector | Save |
|---|---|---|---|---|
| Adopted, valid | quiet | green | selected step | inert |
| Preview | `preview` | green — validation is not run on a preview | *"You are previewing a library flow. Use it, or go back to yours, to edit steps."* | disabled |

The mockup **opens** on *Software delivery @core v4* with `review` selected, the *Code review* group expanded, and one problem (`threat-model` needs `design.md`) while the chip still reads *adopted 12 Sep*. See [[Flow Design Open Questions]] #8.

## Related

- [[Flow Design Controls]]
- [[Flow Library]]
- [[Editing And Saving A Flow]]
- [[Version Pinning]]
