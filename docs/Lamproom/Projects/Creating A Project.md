---
tags: [lamproom, projects, behaviour, create]
module: Projects
---

# Creating A Project

> **Create a new project** — *A short form: name it and choose which recipe new tasks should follow (or start empty).* (feature map §1)

> [!check] Built, 2026-11-13: the repo analyst
> Once a GitHub clone is registered, the clone job is done and the wizard finishes. The code maps build in the background, then the repo analyst starts (`startAnalysis` in `packages/cli/src/analysis-run.ts`); the clone log gets `-- analysis started: run <name>`, or `-- analysis not started: <why>`, when it settles; `<why>` is the first line of the refusal that says why, not lr-run-flow's own `-- checking Docker` progress line. A refusal never fails the clone. The project page shows the build under *Knowledge*; if the analysis could not start, the Analysis card offers **Analyse**, and pressing it shows why. The analyst is a run of the new project: its isolation, its monthly cap, its run folder in `runs/`. The record keeps only the run's name (`analysis.run`); the pages read its status and its `proposal` (`analysisView`), parsed as untrusted JSON (`parseProposal` in `analysis.ts`: one-line commands of at most 500 characters, host names only, short lists). The wizard's done screen and the project page show the proposals with **Accept**: the check command goes to the repo's `.lamproom.yaml`, the hosts to the record's `networkHosts` ([[Project Settings]]). A local project gets **Analyse** instead. The review step shows the analysis price beside a checkbox, *analyse the repo after cloning*, ticked by default. When a local (Ollama) or free OpenRouter model is approved, the analysis runs on it for $0: the first local model, else the first free one. When none is approved, the step says the analysis costs up to the analyst's budget and links to where you approve one; do that first, then come back. Unticked, the clone skips the analysis: the done card then says no analysis runs and points at the **Analyse** button, and the clone log reads `analysis not started: unticked in the wizard`. On the done card **Analyse** waits until the clone's log says the knowledge build started or was refused (or the analysis did), so a click can't race the automatic analysis (the button shows greyed from the moment the clone is done, even before the projects list has the new project); the wizard keeps reading the clone after it is done until that line arrives. A clone with no analysis to follow never waits. Only the wizard's done card says the analysis starts on its own, because only the wizard knows its box was ticked; the project page's Analysis card says just that Analyse waits for the knowledge build. Pressing Analyse as the automatic analysis starts never makes two: both start through the folder lock, so one is refused.

## What the sources specify

| Source | Says |
|---|---|
| Feature map §1 | The form asks for a **name** and a **recipe**, or *"start empty"* |
| Feature map §1 | *"Connect a codebase — Point Lamproom at a folder on your machine that holds a git repository."* |
| Backlog Story 1.3 | *"New‑project dialog with flow‑type select ("Empty" allowed); choosing one creates flow v1."* (**NEW**) |
| Backlog Story 1.3 | *"Empty state, error handling on submit (non‑JSON error bodies)."* (**BUG**) |
| PRD §12 | `POST /api/projects` |
| PRD §12 | handlers *"validate with zod, call a function in `packages/core`, return JSON"* |
| PRD §15 | *"Registering a project copies the seeds into its store under Lamproom's commit; upgrading Lamproom stages new seed commits as an available update rather than applying them."* |
| Capability Library D6 | *"Seeds are copied into each project's store on project registration and on Lamproom upgrade, filed under Lamproom's commit (`<plugin>/<lr-sha>/`)."* |
| Backlog Stories 0.3, 2.1 | `.lamproom/skills/` and `.vibe-worktrees/` go into the repo's `.git/info/exclude` |

The schema needs `name`, `slug` and `repo_path` (all `NOT NULL`, PRD §5). The feature map's form names only *name* and *recipe*; the repo path comes from *"Connect a codebase"*. Neither names a slug or check command field. See [[Projects Open Questions]] #3.

## Inputs

| Input | Column | Specified by | Status |
|---|---|---|---|
| Name | `name` | feature map §1 | sourced |
| Repo folder | `repo_path` | feature map §1 (*Connect a codebase*), PRD §5 | sourced, not as a form field |
| Flow type, or *Empty* | creates flow v1; `default_flow_id` | backlog Story 1.3 | sourced |
| Slug | `slug` | — | **proposal:** derived from the name, editable, uniquified |
| Check command | `check_command` | — | **proposal:** optional field on the same form |

## Registration, step by step

Every step below is sourced unless marked *(proposal)*; their **order** and their grouping into one request are a **proposal** (see [[Projects Open Questions]] #3 and #8).

```mermaid
sequenceDiagram
  participant U as You
  participant W as apps/web
  participant C as packages/core
  participant DB as lamproom.db
  participant R as repo_path
  U->>W: POST /api/projects {name, repo_path, flow type}
  W->>C: validate (zod), createProject
  C->>R: check it is a git repo (proposal)
  C->>DB: INSERT projects
  C->>DB: INSERT flows v1 from the flow type (Story 1.3)
  C->>DB: UPDATE projects.default_flow_id (proposal)
  C->>R: copy seed plugins to .lamproom/skills/<plugin>/<lr-sha>/ (PRD §15, D6)
  C->>DB: INSERT plugins + skills for the seeds
  C->>R: append .lamproom/skills/ to .git/info/exclude (Story 0.3)
  W-->>U: JSON
```

`.vibe-worktrees/` is not added at creation: backlog Story 2.1 lists *"append `.vibe-worktrees/` to `<repo>/.git/info/exclude`"* among the **Promote** steps. It does not say *first* promotion; appending on every promote repeats the line *(inferred)*. See [[Workspaces Open Questions]] #7.

## Flow types

The flow-type select's options are not listed. The sources ship these flows:

- *Software delivery*, the seeded flow (PRD §15). See [[Seeded Flows]].
- A *research pipeline*: *"Ships with a couple of complete ones (a full software-development pipeline and a research pipeline)"* (feature map §2). Backlog Story 1.2: *"The `researcher` web-research template is out of v1 until open-web egress has an answer."* Capability Library D31 agrees.
- Role starter flows (feature map appendix), an idea. See [[Role Starter Flows]].

Backlog Story 8.2 also lists *"Start from flow type"* (**NEW**) in the flow editor.

## Agents

`agents.project_id` is `NOT NULL`, so the seeded agents (`scout`, `architect`, `developer`, `tester`, `reviewer`, `scribe`, PRD §15) need a row per project. Capability Library D12: *"Seeded agents are files in Lamproom's repo and take the same path"* as seed plugins. So creating a project presumably also inserts the seeded agent rows *(inferred)*. No source says so directly. See [[Seeded Capabilities]] and [[Projects Open Questions]] #8.

## Errors

Only one is named: the backlog BUG about *"non‑JSON error bodies"* on submit (Story 1.3). Duplicate slug (`UNIQUE`), a missing folder, a non-git folder and a path already used by another project are not addressed. See [[Project Rules And Edge Cases]]; the general error shape is [[Settings And Plumbing Open Questions]] #18.

## Related

- [[Project Default Flow]]
- [[Project Repository]]
- [[Seeded Capabilities]]
- [[Projects API And Routes]]
- [[Projects List Page]]
