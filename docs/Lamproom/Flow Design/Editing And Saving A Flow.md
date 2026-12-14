---
tags: [lamproom, flow-design, lifecycle, versioning]
module: Flow Design
---

# Editing And Saving A Flow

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

The **saved** row comes from the guide's beat 9, which shows *"Green strip, Save enabled."* before you save. The mockup's Save button has no click handler, so the state after saving is not built.

As built in the flow designer (2026-10-24), the chip names the file (`flows/delivery.yaml`) and reads `saved`, or `edited — not saved` in amber. "Edited" means the draft differs from the file as last read or saved, so undoing a change by hand clears it.

## What counts as an edit

*"**edited** · any change — even dragging a step — marks the recipe unsaved."* (guide walkthrough). In the mockup these set the unsaved flag:

- dragging a step;
- changing any inspector field;
- dropping a need (`×`);
- **+ Step**, **Delete this step**;
- **Use this flow** (adopting a library flow marks it unsaved immediately).

Not an edit: **draft mode** (*"never makes a new version and never shows as unsaved"*), previewing, filtering or searching the library, selecting a step. Whether a drag alone should make a version is open — [[Flow Design Open Questions]] #6.

As built in the flow designer (2026-10-24), a drag is not an edit: positions are not saved ([[Canvas Layout And Board Order]]). Drawing, relabelling or deleting a route is.

## When Save is disabled

**Save as v*n*** *"Writes a new version and points the project at it. Disabled while the recipe has problems, while previewing, and when nothing has changed."* (guide, *Every control*). The mockup's code is exactly that:

```js
$('#save').disabled = !dirty || !!preview || problems.length > 0;
```

The label always reads `Save as v(current + 1)`.

As built in the flow designer (2026-10-24), **Save** is disabled when nothing has changed, while the check of the latest edit is still running, while that check finds a problem, and while the file has changed on disk since it was opened. The check is `lr-run-flow --check`'s own: the designer posts the draft to `/api/flows/<name>/check`, which runs the same loader on it, so the strip shows lr-run-flow's lines (`steps.plan: requires "brief", and no step before it produces that`). The button reads **Save**, not *Save as v(n+1)*, and the chip names the version. `⌘S` saves too. By hand, `pnpm lr-run-flow --check <flow.yaml>` still checks a recipe on its own, printing `-- flow ok: N steps, starting at <entry>`, or the problems with exit 2. See [[Flow Validation]].

## What saving does

- Creates a new version; never overwrites (*"Saving does not overwrite v4 — it creates v5 and points your project at it."*).
- Points the project at it (adopted).
- Leaves running tasks on their version (see [[Version Pinning]]).
- In the API: `PUT /api/flows/:id -- creates a new version` (PRD §12). Backlog Story 8.2 BUG: *"Save as new version; redirect from a slug prop, not `location.pathname`."*

As built in the flow designer (2026-10-24), a save writes the recipe file in place: there were no versions, and there is still no project to point at one. As built (2026-12-06), each save is also kept as a numbered version in `lamproom.db`, after a hand edit of the file is recorded first, and **History** lists them with **View** and **Restore** ([[Flow Design Screen#Versions and History]]). If the database cannot record a version, the file is still written and the notice says *saved, but no version was recorded*; the next save that works puts that text in History. The button still reads **Save**. What versions protect is kept another way. A run pins its own copy of the flow (`flow.json` in its run folder), so a save never changes a run already started, as the status bar says. The save writes the edit into the file's own YAML. Lines whose meaning did not change are written back as they were, comments and spacing included, so a save changes only the lines it must; a no-op save leaves the file byte for byte. The server checks the result again before writing. It refuses a recipe that fails the check (HTTP 422, with the problems) and a file that changed on disk since it was opened, or was deleted (409); the strip shows the refusal as a `not saved` row (Claude's call, 2026-10-24, open to Alex's review).

A prompt file is saved apart from the recipe (2026-11-10). Its editor's **Save**, or `⌘S` inside it, writes only that file through `PUT /api/prompts`, with the same guard: a file that changed on disk since the editor opened it gets 409. The recipe's **Save** never writes a prompt file. A saved prompt file re-runs the check, which can clear a problem about a missing file. An inline system prompt is part of the recipe and is saved with it. See [[Flow Design Screen#Prompt files]].

## Leaving without saving

No source designs a discard or *unsaved changes* prompt. In the mockup, **Use this flow** replaces the canvas without asking (its effect column says *"Replaces what is on the canvas"*).

As built in the flow designer (2026-10-24), opening another flow or starting a new one with unsaved edits asks first (*Discard your changes to delivery.yaml?*), and so does leaving the page. A file edited by hand while open is read again when the window regains focus, if there are no unsaved edits to lose.

With unsaved edits, the designer does not wait for a 409 (corrected 2026-11-10). When the window regains focus and the file has changed on disk, a notice appears under the topbar, *"delivery.yaml changed on disk while you were editing it, so Save would be refused."*, and **Save** is disabled. Its **Load the file from disk** button asks *"Drop your edit and load the file as it is on disk?"* and then loads it. A 409 from a save reads the file again, so the same notice follows.

## Related

- [[Flows And Flow Versions]]
- [[Flow Validation]]
- [[Flow Design Controls]]
- [[Adopting And Adapting A Flow]]
