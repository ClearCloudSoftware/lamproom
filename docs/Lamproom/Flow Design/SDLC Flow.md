---
tags: [lamproom, flow-design, seed, sdlc]
module: Flow Design
---

# SDLC Flow

`flows/sdlc.yaml` takes one task from triage to a reviewed branch that you land. It follows Warp's [Oz software factory template](https://github.com/warpdotdev-demos/oz-software-factory-template): triage, a spec only when the task needs one, implement, then a review with a security pass. A person still decides what ships. Built 2026-12-08 on `feature/sdlc-flow` to have Lamproom build a demo todo app from its `BACKLOG.md` (`alextiboldi/flowboard-demo-app`). The app step was added 2026-12-10. The demo app's check is only lint and a typecheck, which is why running the app adds something the check can't see.

```mermaid
flowchart LR
  triage["triage (approval)"] -->|pass| implement
  triage -->|fail| spec["spec (approval)"]
  spec -->|pass| implement
  spec -.->|"fail ↺"| spec
  implement --> check
  check -->|pass| run_app
  check -.->|"fail ↺"| implement
  run_app -->|pass| review
  run_app -.->|"fail ↺"| implement
  review -.->|"fail ↺"| implement
```

## Oz's phases in Lamproom

Oz runs each phase as its own cloud run and passes the issue between phases by changing its Jira status. Lamproom's engine passes the work within one run instead, and its gates do what Oz's status changes and human reviews do.

| Oz | Lamproom |
|---|---|
| Triage skill: one of Implementation, Spec, Needs Info or On Hold, as JSON | `triage` step, read-only, at a gate. It reports `pass` for Implement and `fail` for Spec or On hold. **Approve** sends the task to implement, **Reject** to a spec, and **Fail the flow** puts it on hold. Instead of Needs Info, it asks you with `ask_user` |
| Spec skill: `PRODUCT.md` and `TECH.md` in a specs PR, then *Spec Review* | `spec` step at a gate: `specs/<slug>/PRODUCT.md` and `TECH.md`, committed with the code. **Reject** with a note gets the spec written again |
| Implementation skill: validate, check against the spec, open a PR | `implement` step: is told to install dependencies, run the check and compare its change with the spec (nothing checks that it installed or compared; the `check` step that follows runs the check on its own). Lamproom commits its work on the task's branch when the step ends. No PR from the flow: when the run is done, you choose on `/workspaces/land`: land the branch, or **Pull request**, which pushes it with your own git login and opens a draft PR with `gh` (see [[Workspaces In The UI]]). The card is marked done with the PR's link |
| Validation in CI | `check` shell step: the project's `check_command`, then `run_app`, a step that starts the project's app and fetches its pages (see [[#Running the app]]) |
| Review skill and its security supplement: `review.json` | `review` step on the `deep` class, another model from implement's. It reads the branch's diff against the project's base branch, which every agent step is told (since batch 5), never the implementer's notes, and writes labelled findings. It also reads the app report. Any 🚨 or ⚠️ finding fails it and sends the work back to implement |
| Merge by a person | Landing by a person |

Left out of the port: the weekly loop that learns from people's reactions to reviews (`improve-review-pr`), Slack posts at each phase (Lamproom already posts questions and gates), the split between core skills and `*-local` skills, and inline review comments anchored to diff lines. The prompts are condensed from Oz's skills (MIT; see `NOTICE`).

## Running it on a backlog

1. Create the project and accept the repo analyst's check command and network hosts. Lamproom writes the check command to `.lamproom.yaml` and commits it on the base branch, where each task workspace starts. If another branch is checked out, or git refuses the commit, the project page says the file is not committed (and the save shows git's reason): commit it on the base branch yourself.
2. Import the backlog: **Import** on the project page, or `POST /api/import/markdown?project=<id>` with `{ "path": "BACKLOG.md" }`.
3. Start an item with **New run**: flow `sdlc`, a task workspace named after the item, and the item's text as the task. Decide its gates on `/runs`. An item that needs the work of one that hasn't landed yet can start from that item's branch: pick it in **Builds on** (see [[Workspaces In The UI]]).
4. Land the reviewed branch on `/workspaces/land`, or choose **Pull request** there to push it and open a draft PR on GitHub (needs a GitHub origin and `gh` signed in). Then start the next item. An item started on its own sees only the base, not the code of one that hasn't landed, and the two collide at landing when they touch the same files. To make the second see the first, start it with **Builds on** set to the first. The review then compares the second task with the first task's branch, not with the base branch, as the Land page's commit list and diff do until the first task lands, so it judges only the second task's own work.

## Running the app

After the check passes, the `run_app` step starts the project's app and fetches its pages, and the review reads the report. The project says how in `.lamproom.yaml` ([[Project Settings#The app check]]):

```yaml
app:
  command: pnpm dev --port $PORT
  paths: ["/", "/about"]
```

- **What it does.** It starts `command` on a free port (`$PORT`), waits up to 120 seconds for it to answer, and fetches each path, up to 60 seconds for each. It then stops the app and writes a report: a table of path, status, time and page title, then up to the last 80 lines of the app's own output (fewer when the report would pass 20,000 characters).
- **Pass and fail.** The step fails when the app never answers or stops first, or when any page answers with status 400 or more. A redirect inside the app is followed (up to 5; a sixth fails). A redirect to another site is reported and not followed, and does not fail the step. A failure goes back to `implement`, which gets the report and fixes it before anything else, like a failed check. The attempts are shared: the first run of `implement` and every rework of it, whether from the check, the app or the review, count toward its `max_attempts`, which is 3 by default. That is the first run and two reworks in all, so a failed `run_app` can use up an attempt the review would need. Past the limit the loop waits for you. The same failure twice goes to you at once: a failing app step is compared by the last 20 lines of its report, as a failing check is, so an app that fails the same way as its last failure stops the loop without using the rest of the attempts. To allow more, set `max_attempts` on the `implement` step in `flows/sdlc.yaml`.
- **The review.** It reads the report as data: page titles and the server's output come from the app the agent wrote, so it ignores any instruction in them. A failed page, a server error in the output or an app that never started is a finding.
- **No app.** A project with no `app:` key (a library, say) skips the step: it prints `no app: in .lamproom.yaml; not run`, passes, and the review takes that as no app to run, not as a problem.
- **No network in a box, no install.** In a box, the step is offline. On the host, for a Trusted project, the machine's network is open and the step is not sandboxed. Either way it installs nothing: it uses the dependencies `implement` was told to install in the task's workspace (its prompt asks for `pnpm install`; nothing checks that it did). An app that can't start without something else (a font or remote config it fetches at start in a box, a database, a service) fails, and the report shows it.
- **Resources.** A dev server often wants about 1 GB: raise `sandbox.memory_mb` in `.lamproom.yaml` if it is killed. Files the app writes while it runs (a build folder such as `.next/` or `dist/`, logs, a database file) and `.gitignore` doesn't list are committed onto the task's branch: Lamproom commits everything an AI step leaves in a task workspace except its own `.lamproom` folder, and the review and `implement` steps that follow the app step are AI steps. The check step's output is committed the same way, by the next AI step. Only a run in a task workspace on this machine commits like this: an OpenSandbox run commits nothing per step (Deferred Work, "SDLC flow" item 7). List your build, log and data output in the project's `.gitignore`. In a run in your own folder (no task workspace), Lamproom commits nothing and the files stay in the folder.
- **Vite.** It ignores `PORT`, so its command passes `--port $PORT`.
- **Not run under `runtime: opensandbox`.** The step is refused there.
- **Node in the image.** A flow's own `sandbox.image` needs Node 22.18 or later ([[Run Flow Reference#App steps]]).
- **Clean-up.** The app is stopped however the step ends. If the check is killed, a watchdog ends the app within about a second on macOS, Linux and in a box. Windows has no watchdog.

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
