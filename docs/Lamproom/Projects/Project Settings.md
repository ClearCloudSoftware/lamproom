---
tags: [lamproom, projects, settings]
module: Projects
---

# Project Settings

Which settings a project can set for itself, where each value comes from, and where it is stored. This note answers [[Projects Open Questions]] #16 (per-project trust) and #23 (which settings are per project). It was worked out with Alex on 2026-11-12, while the [[Creating A Project|new project wizard]] was being designed. Each part below is marked as built, decided or proposed.

> [!important] The one rule
> A value about **the code** is stored in the repo. A value about **trust, money or this machine** is stored in Lamproom. A cloned repo must never be able to grant itself trust, network access or budget.

## What the sources say

The docs name five app-wide settings: draft mode, the sandbox profile, theme, the escalation wait (*nudge timing*) and memory (PRD §11.1, §11.2, §13; feature map §19). All five are global. The only narrower level is *"sandbox, overridable per step"*. No source has a project level between the two, so the project level below is this note's proposal, which Alex adopted.

## Precedence: app → project type → project → flow → step

The narrowest level that sets a value wins. Every setting shows where its value comes from (*app settings*, *Software type*, *this project*) and has an **override** switch. Turning override on starts from the inherited value, so nothing changes until it is edited.

- **App:** Lamproom's own defaults, on `/settings`.
- **Project type:** the defaults one kind of work needs. This is how *"Software is sandboxed, Writing may not be"* works.
- **Project:** this codebase's overrides, on its own settings, `/p/<slug>/settings`.

The side rail has one **Settings** item, last in its list. In a project's scope (under Memory) it opens that project's settings; in All projects it opens `/settings`. Both look alike: a section per page beside a sidebar listing them. A project's sections are General (its name, default flow, check command and base branch), then one per setting it inherits (`/p/<slug>/settings/budget` and so on), each saved on its own page. Decided by Alex, 2026-11-30.
- **Flow and step:** what a recipe or one step sets, such as a flow's `budget_usd` or a step's `sandbox:`.

> [!check] Built, 2026-11-12
> The first three levels: `resolveSettings(app, type, overrides)` in `packages/cli/src/settings.ts`, shared by the wizard and the project page. The flow and step levels are still the flow's own keys, not yet merged into this order.

### What a type sets

| | Software | Writing (later) | Research (later) |
|---|---|---|---|
| Isolation | container | none (on the machine) | container |
| Internet from the sandbox | the AI service and package registries | the AI service only | the AI service and the open web (deferred: open-web egress has no design yet) |
| Flows | `delivery`, `review-loop` | its own | its own |
| Knowledge assets | Serena and graphify on, rebuilt when the base branch moves | — | — |

Steps run without permission prompts by default, and that is allowed only inside a sandbox ([[Repository Trust And Sandboxing]]). So a project or type with no sandbox runs its steps either asking before each tool use or without shell tools, and the settings page says so.

## The settings a project has

| Setting | What the sources say | Stored in | Status |
|---|---|---|---|
| **Repo trust**, which picks the isolation tier: *Trusted* (on the machine), *Normal* (container), *Untrusted* (gVisor) | Backlog D7/D8: *"host only with an explicit trusted-repo opt-out"*, *"gVisor/microVM opt-in per untrusted repo"*. Where the opt-out lives is [[Sandboxing Open Questions]] #5. | Project record | Built (2026-11-13): lr-run-flow decides where a run works from it, and refuses a folder no project owns. Untrusted needs gVisor's `runsc` in Docker, so on macOS its runs are refused, with no container fallback ([[Repository Trust And Sandboxing#Built]]). |
| **Budget**: dollars a month, an alert percentage, and on reaching it either *pause new runs* or *ask me* | Nothing per project. Budgets exist per step (`max_budget_usd`), per flow (`budget_usd`, built), as a global-cap idea and as a team idea (*"a monthly cap; alert its lead as it fills"*). | Project record | Built, 2026-11-13. lr-run-flow adds up what the project's runs have spent this calendar month and refuses a start or resume at the cap; *ask me first* lets one through with `--over-project-budget`, which the runs page sends from **Start anyway** / **Resume anyway**. Each agent run is also capped at what is left, and the run pauses once it is spent. The alert shows on the start line, as a problem line on the project's card and page, and as the month's spend in the page's header, amber past it; the alert and the cap are also posted to the project's escalation channel in Slack, once each a month ([[Slack Escalation Handoff]]). The analysis agent's cost counts, as its runs are run folders ([[Run Flow Reference#Stopping and resuming]]). |
| **Network hosts** the sandbox may reach beyond the AI service (npm, PyPI, crates.io) | The allowlist is *"the model endpoint and the package registries a build needs"* ([[Egress Allowlist]]), so it depends on the repo. | Project record, never the repo: a repo file that widens network access is a route out for its code. | Built, 2026-11-13. The repo analyst proposes the hosts after a clone; **Accept** adds them to the record's `networkHosts` (`PATCH /api/projects/:id`, host names only, at most 20). An OpenSandbox box's egress is the flow's own hosts plus these (`isolationFor` in `isolation.ts`). Docker boxes, the Normal default, take the same hosts through the run's egress proxy (built 2026-12-06, [[Docker Egress Proxy Handoff]]). |
| **Resource limits** (memory, CPUs) | — | The repo's `.lamproom.yaml` | Built ([[Run Flow Reference#Project file]]). |
| **Check command** | `projects.check_command` | The repo's `.lamproom.yaml` | Built. The repo analyst proposes it after a clone, and **Accept** writes it to `.lamproom.yaml` (`setCheckCommand`); the wizard doesn't ask for it ([[Project Check Command]]). |
| **App check**: how to start the app, and which pages to fetch | — | The repo's `.lamproom.yaml` | Built, 2026-12-10: the `app:` key, the runner, and the flow step `app: true` that the SDLC flow runs before its review. See [[#The app check]]. |
| **Escalation**: Slack channel and minutes before a question goes there | The data model records a channel per question (`questions.slack_channel`), so a channel per project fits. PRD §10 fixes the wait at 5 minutes; elsewhere it's a setting. | Project record | Built, 2026-11-15. A question a run asks the page, unanswered for the project's minutes (resolved at each check, so a change applies to questions already waiting), is posted to its channel in Slack and can be answered there; the first answer, in Lamproom, Slack or the terminal, wins, and the message is repainted. The budget alert and cap are posted to the same channel once a month each. Without Slack connected (Settings → Connections → Escalation channels) each question is logged once and waits in Lamproom. See [[Slack Escalation Handoff]]. |
| **Memory**: whether to remember facts about this codebase (the `project` scope) | *"Recall `user` into every run; `project` … per step"*. The adapter and endpoint stay app-wide. | Project record; the memories in the `memories` table of `<data>/lamproom.db`, never the repo or a run folder. | Built, 2026-11-15. After a run of the project ends done, lr-run-flow saves notes from its agent steps' summary and review artifacts (types named `summary` or `review`, alone or as a `_` part, like `review_notes`) and the choices a person made (`Q: … A: …`; typed answers are never kept) and the notes written at manual steps; before each agent attempt it recalls the notes sharing words with the step, as a 7th prompt part labelled background, at most 6,000 characters. Read at every recall and at the commit, so a change applies to a run already going. The project page's Memory card lists them, with **Forget** and **Forget all**, also while memory is off. Lamproom's own runs neither save nor recall ([[Project Memory Handoff]]). |
| **Knowledge assets**: Serena, graphify, and when to rebuild (on push, daily, by hand) | No source; Alex's direction. Both are free: graphify's code map is parsed, with no AI calls (`graphify update`); its paid document extraction is not used. | Project record; the maps go in the repo's `.lamproom/knowledge/`, out of commits; the record keeps the last build's run and commit (`knowledgeBuild`). | Built, 2026-11-15. A build is a run of the project, one shell step (`startKnowledgeBuild` in `knowledge-run.ts`), so it runs in the project's sandbox: on this machine through `uvx` when Trusted, else in a box from the image, offline. It starts after a clone (before the repo analyst), from **Build**/**Rebuild** on the project page, and from the server's scheduler (`instrumentation.ts`, every 10 minutes): *on push* when the checked-out base branch has moved past the commit last mapped, *daily* a day after the last build. Agent steps in the repo's own folder get Serena as a read-only MCP server and a line pointing at graphify's report ([[Knowledge Assets Handoff]]). As of 2026-12-14: a build is refused while git tracks anything under `.lamproom/`; a clone's wait for its build (25 minutes) starts once the build is out of the machine's queue; a task worktree's Docker run mounts the maps into its agents' boxes only, not its checks'; a run gets no maps through a link at `.lamproom/knowledge`, in the repo's own folder too; and with both maps off the scheduler removes `.lamproom/knowledge/` (not while a run holds the repo's folder or a task worktree's, nor while `settings.json` falls back, nor when git tracks something there). |
| **Draft mode**: every AI step on OpenRouter's free router | A global setting (PRD §11.1). | Project record | Acted on since 2026-11-30: every AI step runs on OpenCode with OpenRouter's free router. |
| **Base branch** | — | Not a setting | Follows GitHub's default branch. |

## The app check

A project can tell Lamproom how to start its app. Put an `app:` key in `.lamproom.yaml`:

```yaml
app:
  command: pnpm dev --port $PORT
  paths: ["/", "/about"]
```

- `command` starts the app. It must serve on `$PORT`: Lamproom picks a free port and sets `PORT` before it runs the command. Vite ignores `PORT`, so pass `--port $PORT` as above. It may run over several lines and hold tabs, but no other control character.
- `paths` are the pages to fetch. They default to `["/"]`. Each starts with `/` (not `//`), and you can list up to 20.
- The check waits up to 120 seconds for the app to answer, then fetches each page, with up to 60 seconds for each.
- It fails when the app never answers or stops first, or when any page answers with status 400 or more. A redirect inside the app is followed, up to 5 times; a sixth fails the check. A redirect to another site is reported and not followed.
- It stops the app, then prints a table (path, status, milliseconds, page title) and up to the last 80 lines of the app's output (fewer when the report would pass 20,000 characters).
- The app never outlives the check: when the check is stopped, even killed, the app and what it started end within about a second or two (on Windows, only when the check is stopped, not killed).
- The check makes no request outside the app. It runs as the `command` does, so the command has the same power as `check_command`.

A flow step with `app: true` runs the check ([[Run Flow Reference#App steps]]). The [[SDLC Flow]] has one, `run_app`, between the project's check and its review. A project with no `app:` key skips the step and passes.

What the step needs:

- **A box has no network.** The step runs in the project's sandbox box when it has one, with Lamproom's code mounted read-only, and on the host when the project is Trusted, where the machine's network is open. In a box the app can't fetch anything: an app that loads a font, remote config or a database when it starts fails, and the report shows it.
- **The dependencies must already be in the folder.** The step installs nothing. In the SDLC flow the `implement` step is told to install them (its prompt asks for `pnpm install` before it finishes; nothing checks that it did), and the app step uses what it left in the task's workspace. An app that can't start without something else (a database, a service, a download) is not covered: no step prepares it.
- **Memory.** A dev server often wants about 1 GB. Raise `sandbox.memory_mb` in the same file if the app is killed (exit 137).
- **What the app writes.** In a task workspace, Lamproom commits everything an AI step leaves behind except its own `.lamproom` folder. In the SDLC flow an AI step (the review, or `implement` on a rework) follows the app step, so files the app wrote while it ran and `.gitignore` doesn't list (`.next/`, `dist/`, logs, a database file) end up in the task's commits. Put a project's build, log and data output in its `.gitignore`. In a run in your own folder Lamproom commits nothing, and the files stay in the folder.
- **Node in the image.** A flow's own `sandbox.image` needs Node 22.18 or later ([[Run Flow Reference#App steps]]).
- **By hand.** Run the check from the project's folder: `node <Lamproom>/packages/cli/src/app-check.ts '{"command":"pnpm dev --port $PORT","paths":["/"]}'`, where `<Lamproom>` is the folder Lamproom is in. The command runs in that folder. This takes raw JSON; the step itself passes the same settings as base64url.
- **Clean-up.** The app is stopped however the check ends. On macOS and Linux a watchdog also ends it within about a second if the check is killed; Windows has no watchdog.

The step is refused under `runtime: opensandbox`.

## App settings a project does not override

| App setting | Why not |
|---|---|
| Theme | It's about the app, not the code. |
| Memory adapter and endpoint, Slack credentials | They're about this machine and its accounts. |
| The GitHub connection | It's the installed `gh` login (Connections). |
| The projects folder | It's where new clones go, chosen per clone in the wizard. |
| Platform constants | They're not choices. |

**Maybe later:** a per-project cap on concurrent runs (`VIBE_MAX_RUNS`), so one project can't take every worker slot.

**Later:** *team guardrails* (feature map §16, *"rules nobody can quietly lift"*) would lock an app setting so no project can override it. Not for v1, given PRD §2.

## Where each value is stored

- **About the code** (resource limits, the check command): the repo's `.lamproom.yaml`, so it travels with the code. Its schema has no key for trust, network or budget.
- **About your judgement, money or this machine** (trust, budget, network hosts, escalation, memory, knowledge, draft mode): the project record's `overrides` in `projects.json`. A key that is present is overridden ([[Project Record]]).

> [!note] From a terminal
> `pnpm lr-project set <project> …` changes a project's trust, budget, memory, draft mode, escalation, code maps, sandbox limits, network hosts and saved approvals, and its check command, from a terminal, under the pages' rules. All the commands are in [[Running Agent Work#Command line]].

## Related

- [[Projects Open Questions]]: #16 and #23, which this note answers
- [[Repository Trust And Sandboxing]]: how trust picks an isolation tier
- [[Settings Catalogue]]: the app-wide settings
- [[Settings And Plumbing Open Questions]]: #1, which settings exist
- [[Egress Allowlist]]: the hosts a sandbox may reach
- [[Project Record]]: the record that holds the overrides
- [[Project Check Command]]: the repo's check command
- [[Creating A Project]]: the wizard's Settings step
