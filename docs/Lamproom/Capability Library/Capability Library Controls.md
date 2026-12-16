---
tags: [lamproom, capability-library, ui, reference]
module: Capability Library
---

# Capability Library Controls

The controls on the [[Capability Library Screen]] that are not built. Install from git, Check for updates, search by name and description, Update to, and Remove with its confirm and its block while a step uses the plugin all exist on `/library`.

## In the topbar

| Control | What it does |
|---|---|
| **+ Define agent** | Opens a form: name, description, prompt, default model, default effort, allowed tools ([[Capability Library Decisions|D21]]). In the mockup it only selects `architect` and switches the kind filter to Agents. See [[Agent Capabilities]]. |

## In the rail

| Control | What it does |
|---|---|
| **Kind filter** | Narrows to skills or agents (packs deferred, D3). The count on each chip is how many are installed. |
| **Provider filter** | Narrows to capabilities packaged for one agent CLI. *Not in v1* (D1). |
| **Search by author** | Search matches name, author and description together. Type an author to see everything they published. A plugin's author is not stored: [[Capability Library Open Questions]] #26. |

## In the detail pane

| Control | What it does | Availability |
|---|---|---|
| **Duplicate to edit** | Copies a seeded agent into an editable one (D21). | Seeded agents. |
| **Remove** an agent | Deletes the agent after a confirm (D18). | **Disabled while any step references it** (D17), with the count shown beside the button. |

## Related

- [[Capability Library Decisions]]
- [[Capability Library Screen]]
