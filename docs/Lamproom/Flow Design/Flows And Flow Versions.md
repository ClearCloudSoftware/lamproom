---
tags: [lamproom, flow-design, concept, versioning]
module: Flow Design
---

# Flows And Flow Versions

## A flow is a versioned DAG

> **Flow** — a versioned DAG of step definitions belonging to a project. Editing a flow creates a new version rather than mutating the old one. — PRD §4

The architecture README describes the same graph in more detail:

- *"**Nodes** (`step_defs`) are agent or skill invocations, each pinned to its own model, effort, permissions, and tool policy."*
- *"**Edges** (`step_edges`) are *typed transitions* — `always | on_pass | on_fail` — so the graph branches on an upstream node's **outcome**, not merely on completion."*
- *"**Artifacts flow along the edges.**"*
- *"**Topology beyond a chain:** fan-out (one node → many concurrent), join (many → one, waits for all), and loop-back (`on_fail` to an earlier node, guarded by `max_attempts`)."*

## Four layers

The PRD separates design-time from run-time objects. *"Get these three distinctions right; everything else follows."* (PRD §4)

```mermaid
flowchart LR
  F[Flow version] -->|has many| SD[Step definition]
  SD -->|one task's occupancy| SI[Step instance]
  SI -->|one attempt| R[Run]
```

Flow Design owns the first two. The drawio card *Step def → step instance → run* (page *Lamproom ideation*): *"Rework loops create attempt 2, 3, 4 against the same instance."*

## Versions are immutable

| Rule | Source |
|---|---|
| *"Editing creates a new version. Tasks pin flow_id at start; in-flight tasks never move."* | drawio card *Flow = versioned DAG* |
| *"Editing a recipe creates a new version instead of changing the old one, and any task already running keeps the version it started on — so edits never disrupt work in progress."* | feature map §2 |
| *"You never edit a recipe in place. Editing produces a *new version*"* | flow-designer guide, *Versions* |
| *"Saving does not overwrite v4 — it creates v5 and points your project at it."* | flow-designer guide, walkthrough |
| `PUT /api/flows/:id -- creates a new version` | PRD §12 |
| `UNIQUE (project_id, name, version)` | PRD §5 `flows` |

Old versions can be archived (`flows.is_archived`, PRD §5); no source describes when.

As built in lr-run-flow (2026-10-23), there are no flow versions. A flow is a YAML file named by its file name. Each run pins its loaded copy in `runs/<stamp>-<flow name>/flow.json`, and `--resume` never re-reads the YAML, so an edit never reaches a run under way. `flow.json`'s `version: 1` is the file format `--resume` checks, not a flow version: runs of an edited YAML and of the original can be told apart only by their `flow.json` files, so cost cannot yet be trended by version. Now that a flow file is a reusable recipe (Alex's call, 2026-10-23), a hash of it would identify a flow version, but none is recorded until something reads it, the flow library or the Monitor (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]).

As built in the flow designer (2026-11-10), the library hashes each file it reads: a 12-character sha1 of its text, which names the copy the designer opened. Save uses it only to refuse writing over a file that changed on disk ([[Editing And Saving A Flow]]). The hash was not recorded in a run's `flow.json`, so runs could not be grouped by version.

As built (2026-12-06), a recipe has versions, kept apart from the project and the task. Claude's call (D6), open to Alex's review:

- **Where.** Every saved text is a row of `flow_versions` in `<data folder>/lamproom.db`, numbered 1, 2, 3 for each file path (the recipe's real path, so a flows folder reached through a link shares its versions; a renamed recipe starts again at v1), with its hash, when it was saved and `by`: `designer` for a save or a new flow, `disk` for a text found changed on disk. The YAML file stays the copy `lr-run-flow` reads, so a hand edit still works.
- **When one is made.** **Save** first records the file as it is on disk, if it was edited by hand since the last version, then the new text. If the database cannot record a version, **Save** and a new flow still write the file and warn that no version was recorded (the warning gives the error's first line, cut at 200 characters); the next save that works records that text as a `disk` version, then its own. A run does the same for the file it starts on. A text identical to the latest version is not a new one, and a restored old text is a new version, so the numbers only go up.
- **What a run records.** `recipe: { version, hash }` in its `flow.json`. A run started before this, or one whose database failed (`-- warning: the recipe's version was not recorded: <why>`), has none. The runs page shows `<flow> v<n>`.
- **What is not built.** There is no adoption, no project that points at a version, no archiving, and nothing yet trends cost by version; the **History** sheet shows each version's runs and spend. The path is the key, so a recipe moved or renamed starts at v1.

## Adopted version

A project points at one version, the one new tasks start on. The feature map: *"A default recipe per project — Each project remembers which recipe to use"* (§1). Reading that as the PRD's `projects.default_flow_id`, and as the board's *"active flow"* (PRD §13), is an inference: the column has no comment, and the PRD never says what moves it. The mockup shows it in the version chip: `Software delivery  @core v4  adopted 12 Sep`. Saving *"Writes a new version and points the project at it"* (guide, *Every control*). The PRD stores no adoption date ([[Flow Design Open Questions]] #36). How a project gets its first flow (*"choose which recipe new tasks should follow (or start empty)"*, feature map §1; backlog Story 1.3) is in [[Project Default Flow]] and [[Creating A Project]].

## Why versions matter beyond safety

- **Cost by version** — *"Cost per completed task … trended by flow version"* (PRD §13; drawio *Cost per completed task*). The feature map: *"Tracked across recipe versions, so you can tell whether a change made things cheaper or more expensive."* (§18)
- **Portability** — *"Flow versions as immutable JSON, pinned per task → portable, shareable config."* (architecture README, *What the spec already got right*). `02` §2 proposes making flows *"exportable across projects"*. See [[Flow Storage]].

## Who owns a flow

The PRD scopes a flow to one project (`flows.project_id`). The mockups show a shared library where flows have **authors** and a project adopts one. These are not reconciled — see [[Flow Design Open Questions]] #1 and #2, and [[Flow Library]]. As built in lr-run-flow (2026-10-23), a flow is a reusable recipe that names no folder or task, which each run gives (Alex's call); no project holds it. The flow designer's library is a folder of recipe files, `flows/` in the app's folder or `LAMPROOM_FLOWS_DIR` ([[Flow Library]]).

## Related

- [[Version Pinning]]
- [[Editing And Saving A Flow]]
- [[Flow Data Model]]
- [[Step Definitions]]
- [[Run Engine Gaps Handoff]]
