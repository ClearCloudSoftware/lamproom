---
tags: [lamproom, flow-design, concept, versioning]
module: Flow Design
---

# Flows And Flow Versions

Versions are built: every saved text of a recipe is a numbered row of `flow_versions` (`packages/cli/src/flow-versions.ts`), a run records `recipe: { version, hash }` in its `flow.json`, and the designer's **History** lists each version with its runs and spend. What is not built: adopting a version, a project that points at one, archiving, and cost trended by version.

## Adopted version

A project points at one version, the one new tasks start on. The feature map: *"A default recipe per project — Each project remembers which recipe to use"* (§1). Reading that as the PRD's `projects.default_flow_id`, and as the board's *"active flow"* (PRD §13), is an inference: the column has no comment, and the PRD never says what moves it. The mockup shows it in the version chip: `Software delivery  @core v4  adopted 12 Sep`. Saving *"Writes a new version and points the project at it"* (guide, *Every control*). The PRD stores no adoption date ([[Flow Design Open Questions]] #36). Today a project names a default flow by its recipe name (`defaultFlow` in `projects.json`), never a version.

Old versions can be archived (`flows.is_archived`, PRD §5); no source describes when.

## Cost by version

*"Cost per completed task … trended by flow version"* (PRD §13; drawio *Cost per completed task*). The feature map: *"Tracked across recipe versions, so you can tell whether a change made things cheaper or more expensive."* (§18). **History** shows each version's runs and what they cost; `/costs` does not group by version ([[Costs Page]]).

## Who owns a flow

The PRD scopes a flow to one project (`flows.project_id`). The mockups show a shared library where flows have **authors** and a project adopts one. As built, a flow is a reusable recipe that names no folder or task (Alex's call, 2026-10-23), and the library is one folder of recipe files with no authors. How authors and forks would work is [[Flow Design Open Questions]] #2 to #4, and [[Flow Library]].

## Related

- [[Version Pinning]]
- [[Editing And Saving A Flow]]
- [[Flow Data Model]]
