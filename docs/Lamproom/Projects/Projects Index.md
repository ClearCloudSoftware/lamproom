---
tags: [lamproom, projects, index]
module: Projects
---

# Projects Index

Projects are built: `projects.json` in the data folder (`packages/cli/src/projects.ts`), the New Project wizard, project settings, Remove, and `lr-project`. These notes keep only what is not built. The wizard's sources list GitLab, Bitbucket, Azure Repos and *A folder on this machine* as coming soon (`app/projects/wizard/wizard.tsx`); `lr-project add` and `POST /api/projects` already register a local folder.

## Notes

- [[Project Settings]]: the flow and step levels missing from the settings order, the Writing and Research types, the rail's Memory item, and the settings a project never overrides
- [[Projects List Page]]: cards that count tasks by status, not runs
- [[Projects API And Routes]]: the board, per-project library and `/costs` from/to routes, and the `/p/[slug]/library` page
- [[Project Visibility]]: the feature-map idea of per-project access, against the single-user PRD
- [[Projects Roadmap]]: the unbuilt v1 items, ideas, out of scope
- [[Projects Open Questions]]: the questions still open

## Related

- [[Flow Design Index]]: flows belong to a project
- [[Capability Library Index]]: the per-project plugin store
- [[Task Detail Index]]: a task's repo, branch and workspace
- [[Cost And Control Index]]: spend per project
- [[Settings And Plumbing Index]]: global settings, the API surface, the database
- [[Intake And Import Index]]: import into a project, promote
- [[Workspaces Index]]: the worktrees cut from the project's repo
- [[Memory Index]]: the `project` memory scope
- [[Sandboxing Index]]: the isolation tier a repo's trust picks
