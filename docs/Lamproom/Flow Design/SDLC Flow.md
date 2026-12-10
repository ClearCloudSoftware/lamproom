---
tags: [lamproom, flow-design, seed, sdlc]
module: Flow Design
---

# SDLC Flow

`flows/sdlc.yaml` takes one task from triage to a reviewed branch that you land. It follows Warp's [Oz software factory template](https://github.com/warpdotdev-demos/oz-software-factory-template): triage, a spec only when the task needs one, implement, then a review with a security pass. A person still decides what ships. Built 2026-12-08 on `feature/sdlc-flow` to have Lamproom build a demo todo app from its `BACKLOG.md` (`alextiboldi/flowboard-demo-app`).

```mermaid
flowchart LR
  triage["triage (approval)"] -->|pass| implement
  triage -->|fail| spec["spec (approval)"]
  spec -->|pass| implement
  spec -.->|"fail ↺"| spec
  implement --> check
  check -->|pass| review
  check -.->|"fail ↺"| implement
  review -.->|"fail ↺"| implement
```

## Oz's phases in Lamproom

Oz runs each phase as its own cloud run and passes the issue between phases by changing its Jira status. Lamproom's engine passes the work within one run instead, and its gates do what Oz's status changes and human reviews do.

| Oz | Lamproom |
|---|---|
| Triage skill: one of Implementation, Spec, Needs Info or On Hold, as JSON | `triage` step, read-only, at a gate. It reports `pass` for Implement and `fail` for Spec or On hold. **Approve** sends the task to implement, **Reject** to a spec, and **Fail the flow** puts it on hold. Instead of Needs Info, it asks you with `ask_user` |
| Spec skill: `PRODUCT.md` and `TECH.md` in a specs PR, then *Spec Review* | `spec` step at a gate: `specs/<slug>/PRODUCT.md` and `TECH.md`, committed with the code. **Reject** with a note gets the spec written again |
| Implementation skill: validate, check against the spec, open a PR | `implement` step: installs dependencies, runs the check, compares its change with the spec. Lamproom commits its work on the task's branch when the step ends. No PR from the flow: when the run is done, you choose on `/workspaces/land`: land the branch, or **Pull request**, which pushes it with your own git login and opens a draft PR with `gh` (see [[Workspaces In The UI]]). The card is marked done with the PR's link |
| Validation in CI | `check` shell step: the project's `check_command` |
| Review skill and its security supplement: `review.json` | `review` step on the `deep` class, another model from implement's. It reads the branch's diff, never the implementer's notes, and writes labelled findings. Any 🚨 or ⚠️ finding fails it and sends the work back to implement |
| Merge by a person | Landing by a person |

Left out of the port: the weekly loop that learns from people's reactions to reviews (`improve-review-pr`), Slack posts at each phase (Lamproom already posts questions and gates), the split between core skills and `*-local` skills, and inline review comments anchored to diff lines. The prompts are condensed from Oz's skills (MIT; see `NOTICE`).

## Running it on a backlog

1. Create the project and accept the repo analyst's check command and network hosts. Lamproom writes the check command to `.lamproom.yaml` and commits it on the base branch, where each task workspace starts. If another branch is checked out, or git refuses the commit, the project page says the file is not committed (and the save shows git's reason): commit it on the base branch yourself.
2. Import the backlog: **Import** on the project page, or `POST /api/import/markdown?project=<id>` with `{ "path": "BACKLOG.md" }`.
3. Start an item with **New run**: flow `sdlc`, a task workspace named after the item, and the item's text as the task. Decide its gates on `/runs`. An item that needs the work of one that hasn't landed yet can start from that item's branch: pick it in **Builds on** (see [[Workspaces In The UI]]).
4. Land the reviewed branch on `/workspaces/land`, or choose **Pull request** there to push it and open a draft PR on GitHub (needs a GitHub origin and `gh` signed in). Then start the next item. An item started on its own sees only the base, not the code of one that hasn't landed, and the two collide at landing when they touch the same files. To make the second see the first, start it with **Builds on** set to the first. The review then compares the second task with the first task's branch, not with `main`, so it judges only the second task's own work.

## Calls made while building

Claude's calls, 2026-12-08, open to Alex's review:

- **One flow, not four.** The engine passes the work from step to step, with routes, gates and rework, rather than status labels passing it between runs.
- **A gate on triage.** With a small, clear backlog, Oz's rubric sends every item straight to implement, so the spec path would never run. The gate shows triage's call and lets you send any item to a spec. A person also screens every task before an agent works on it unattended.
- **Lamproom commits, not the implementer.** Landing refuses uncommitted work, and a Normal or Untrusted box mounts the repo's git folder read-only, so an agent in a box can't commit. In every tier Lamproom commits on your machine when an agent step ends (see [[Git Inside A Workspace]]). The implementer may run `pnpm` and the read-only `git` commands, and is told not to commit. `git push` stays refused by the guard: you push from the Land page.
- **Step prompts, not skills.** The Oz skills become `flows/prompts/sdlc-*.md`, as `delivery` does, without their tracker and PR steps.

## Related

- [[Seeded Flows]]
- [[Approval Gates]]
- [[Branching Joining And Loops]]
- [[Backlog File Shapes]]
- [[Deferred Work#SDLC flow]]
