---
tags: [lamproom, settings-and-plumbing, index]
module: Settings And Plumbing
---

# Settings And Plumbing Index

The settings and plumbing are built: `/settings` and `lr-settings` (`settings.json`, `packages/cli/src/settings.ts`), the SQLite database and its migrations (`packages/cli/src/db.ts`, `schema.ts`), the API under `app/api/`, and live updates over SSE. These notes keep only what is not built.

## Notes

- [[Appearance And Theme]] — the light/dark/system theme setting and dark tokens; the app is light only
- [[Memory Settings Block]] — the memory adapter, endpoint or key ref, scopes and recall limit
- [[Sandbox Profile Setting]] — an app-wide image, egress allowlist and limits, and a per-step override
- [[Settings Overrides And Spec Transforms]] — settings reaching a run as a chain of `RunSpec` transforms
- [[Code Layout And Dependency Rule]] — the lint rule that would keep `packages/core` to its ports
- [[Domain Schema]] — the PRD tables and columns SQLite lacks, and the append-only journal
- [[Settings And Plumbing API And Routes]] — the PRD routes and pages still missing, mapped to their sets
- [[Settings And Plumbing Roadmap]] — the unbuilt v1 and backlog items, beyond the PRD, ideas, out of scope
- [[Settings And Plumbing Open Questions]] — the questions still open

## Related

- [[Cost And Control Index]] — draft mode's effect on cost
- [[Execution Index]] — the runner that applies the transforms
- [[Monitor Index]] — the run event stream
- [[Escalation And Notifications Index]] — the escalation threshold
- [[Projects Index]] — projects, repos, check command
