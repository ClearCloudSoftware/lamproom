---
tags: [lamproom, guide, doctor, agent-providers, capability-library, flow-design, execution, sandboxing, preview, cost-and-control]
---

# Running agent work in Lamproom

This page explains how Lamproom turns a task into finished work by running AI coding agents and shell checks through a flow. It starts with how to check that your machine is ready, then covers five components on one page: Flow Design, Execution, Agent Providers, Capability Library, and Sandboxing, then how to preview a task's app before you land it, and what the runs cost. It ends with a reference for every `lr-` terminal command. Each section distills the component's folder of notes. To go deeper, follow the links at the end of each section.

> [!note] Design versus build
> Much of Lamproom is designed further than it's built. Each section marks what is built, with the date it was built or corrected, and what is still design only. Where a note and the code disagree, the code-checked note wins.

## How the parts fit together

A task follows a *flow*, a recipe of steps and routes. *Execution* runs one step at a time and decides what comes next. Each agent step launches through an *agent provider*, which wraps one AI coding CLI. The *capability library* supplies the plugin skills a step names. *Sandboxing* decides where the process runs: on your machine, in a container, or in a remote box. The project's trust sets the floor; the flow's `sandbox:` can only raise it.

```mermaid
flowchart LR
  FD["Flow Design<br/>recipe YAML"] -->|"FlowDef, StepDef, FlowEdge"| EX["Execution<br/>engine + lr-run-flow"]
  CL["Capability Library<br/>plugins, skills"] -->|"CapabilityPack"| EX
  EX -->|"RunSpec"| AP["Agent Providers<br/>Claude Code, OpenCode"]
  AP -->|"NormalizedEvent, RunResult"| EX
  AP -->|"spawns through RunSpec.exec"| SB["Sandboxing<br/>ExecHost: host, docker, opensandbox"]
  EX -->|"shell checks through ExecHost"| SB
```

The components hand off through a few named types and keys:

| From | To | Hand-off |
|---|---|---|
| Flow Design | Execution | `loadFlow` validates the recipe; the `advance` engine runs core's `FlowDef`, `StepDef`, and `FlowEdge`. Each run pins its loaded flow in `runs/<stamp>-<name>/flow.json`. |
| Execution | Agent Providers | `lr-run-flow` builds a `RunSpec` per agent step and reads back `RunResult { usage, exitCode, outcome?, error? }` plus the `set_outcome` verdict. The engine never sees provider JSON. |
| Capability Library | Agent Providers | `RunSpec.capabilities`, a list of `CapabilityPack` records mounted as `plugin_dir`, `system_prompt`, or `native`. As built, a step names `skills:` and `plugins:` folders directly, or a library plugin as `/<plugin>:<skill>`, which resolves by name to the installed commit's folder. |
| Agent Providers | Sandboxing | `RunSpec.exec`, an `ExecHost`. Without it, adapters spawn on the host through `hostExecHost`. |
| Flow Design | Sandboxing | The flow-level `sandbox:` key (`runtime`, `image`, `env`, `egress`, `credentials`), which may only keep or raise the project's tier. A per-step `sandbox` key is an error. |

Three rules hold across every component:

- **Only a work outcome picks the next route.** A run ends `pass`, `fail`, or with no outcome. A rate limit, a crash, or a container that can't start is never a `fail`.
- **A missing outcome is never a pass.** A step with conditional routes that reports nothing waits at a gate.
- **A spent or stuck rework loop escalates to you.** It never fails the task. Only a person's **Fail the flow** ends a flow as `failed`.

Gate decisions carry different labels in the terminal and in the app. The terminal shows `Approve (pass)`, `Reject (fail)`, `Retry this step`, and `Fail the flow`; the runs page and the inbox show **Approve**, **Send back**, **Retry**, and **Fail**. This page uses the terminal labels.

The inbox (`/inbox`, first in the rail) gathers every question and gate waiting on you across runs, oldest first, with one card open at a time. Number keys pick, `↵` sends, `a` approves, `r` sends back with a reason, and `j`/`k` move. A run stopped at a gate, or while a step waited for your answer, shows there too; open it to resume.

Start by checking your machine, then follow one step from recipe to process:

1. [Check your machine](#check-your-machine): what your projects need, and whether it's up.
2. [Flow Design](#flow-design): the recipe.
3. [Execution](#execution): how a task moves through it.
4. [Agent Providers](#agent-providers): how each agent step launches.
5. [Capability Library](#capability-library): the plugin skills a step uses.
6. [Sandboxing](#sandboxing): where the process runs.
7. [Workspace preview](#workspace-preview): start a workspace's app with the project's secrets and click through it before you land.
8. [Cost](#cost): what your runs spent, what is burning now, and what was thrown away.
9. [Command line](#command-line): every `lr-` terminal command, what it changes and how it exits.

## Check your machine

Before you run a flow, check that this machine has what your projects need. `lr-doctor` lists every system Lamproom uses: Docker and its image, the agent CLIs and their logins, the agents' tokens, the model providers, GitHub, Slack and OpenSandbox. For each one it says whether it is installed, running and signed in, and gives the command that fixes whatever isn't. The **System status** page in Settings runs the same checks inside the app.

### Key concepts

| Term | Meaning |
|---|---|
| Needed | Something your projects use now: a broken needed check is a `fail`, and runs that use it are refused or fail. |
| Needed for new projects | Something only the trust level a new project gets would use (Normal today, Trusted on Windows). A broken one is a `warn`, so a fresh clone with no projects is still ready. |
| Optional | Something nothing uses yet, such as GitHub for the New Project wizard. A broken one is a `warn`, never a `fail`. |
| Status | `ok`, `warn`, `fail`, or `skip`. `skip` means the check wasn't run, because it isn't needed or because something it depends on is down (no image check while Docker is down); the detail says which. |
| Ready | No check is `fail`. Warnings don't change it. |

### How it works

The doctor first works out what your setup needs, from what Lamproom already knows:

- **Your projects' trust.** A Normal or Untrusted project runs its steps in containers, so it needs Docker, the `lamproom:cli` image and a Claude token (`CLAUDE_CODE_OAUTH_TOKEN`, or one saved in Settings → Agents). An Untrusted one also needs gVisor. A Trusted project runs its agents on this machine, so it needs the agent CLIs, and `uv` if its knowledge assets are on.
- **The trust a new project gets.** What only that would need is a warning. On Windows a new project starts Trusted, because Windows has no sandbox yet, so the doctor does not ask for Docker for it.
- **Windows.** No sandbox can start there, so the doctor asks for no image, gVisor, Claude token or OpenSandbox, and doesn't run Docker. Its `docker` check says `sandboxes aren't available on Windows`: skipped when nothing needs a sandbox, and a `fail` when a Normal or Untrusted project or a flow's `sandbox:` (Docker or OpenSandbox) would, since those runs are refused there. For projects its fix says to set them to Trusted or run Lamproom inside WSL2. A flow's own `sandbox:` is refused at any trust, so for a flow it says to run Lamproom inside WSL2 or take `sandbox:` out of that flow.
- **Your flows.** The agents the flows in the flows folder use decide whether OpenRouter, Ollama, Claude Code and OpenCode count. A flow's own `sandbox:` counts as it does when a run starts: a Docker sandbox makes Docker needed and adds its image, and a credential is needed in a container only when a step that uses it runs in one. A flow file that doesn't load is listed and skipped. In a project in draft mode, a flow with an AI step needs only OpenRouter, with OpenCode to reach it, since draft mode runs every AI step there; it needs neither Claude Code nor Ollama.

Then it runs 17 checks, each through the function the runs or the Settings pages already use, each with a 30-second timeout:

| Group | Check | What it probes |
|---|---|---|
| Core | `node`, `pnpm`, `git` | The version. Node below 22.18 fails, below 24 warns. pnpm warns when its major version isn't the pinned one. git below 2.38 warns: landing a workspace needs 2.38 or later. |
| Core | `data` | The data folder exists and is writable, and `settings.json` and `projects.json` parse. |
| Containers | `docker` | Docker is installed and its daemon answers; shows Docker's memory. On Windows it says sandboxes aren't available there instead. |
| Containers | `docker.image` | Each image a run would use exists: `lamproom:cli` (or `LAMPROOM_IMAGE`) and any image a flow's `sandbox:` names; with a Normal project on a project image, also `lamproom:kit` and that image. |
| Containers | `docker.version` | Docker is 28 or later, needed only when a Normal project runs in a project image (image mounts). |
| Containers | `docker.gvisor` | Docker has the `runsc` runtime. Never on macOS. |
| Containers | `token.claude` | `CLAUDE_CODE_OAUTH_TOKEN` is set, or a token is saved in Settings → Agents, and it has the shape `claude setup-token` makes. Never shown. |
| Agents on this machine | `claude` | Installed and logged in (`claude auth status`). |
| Agents on this machine | `opencode` | Installed. Its own login is shown but doesn't decide the status, because runs give it the OpenRouter key. |
| Agents on this machine | `uv` | Installed. Trusted projects build their knowledge assets with `uvx`. |
| Models | `openrouter` | The key (exported or saved in Settings) is accepted, and shows the credit left. With no key, it warns when OpenCode is installed and logged in, since runs on this machine then use that login; it fails when OpenCode has no login or a container needs the key. |
| Models | `ollama` | The server answers, and shows its models. |
| Connections | `github` | `gh` is logged in. |
| Connections | `slack` | The saved bot token is accepted. Skipped when no tokens are saved. |
| Connections | `opensandbox` | The server at `OPENSANDBOX_DOMAIN` answers and its images exist, when a flow uses `runtime: opensandbox`. |

The doctor changes nothing: it doesn't install, build, log in or edit a file. The one exception is the Ollama model list it refreshes in the data folder, as the Models page does. Keys and tokens appear only as "set" or their last four characters.

### Configure and use

To check your machine from a terminal, run this from the repo root:

```sh
pnpm lr-doctor
```

The output groups the checks and puts the fix under each problem:

```
Lamproom doctor · macOS arm64 · data data
Projects: api (Normal) · new projects: Normal

Containers                                  needed: api is Normal or Untrusted: their steps run in containers
  ✓ Docker       29.8.0, 7.7 GB memory
  ✓ Image        lamproom:cli, built 2026-11-16, 2.11 GB
  – gVisor       not needed: no Untrusted project
  ✗ Claude token CLAUDE_CODE_OAUTH_TOKEN is not set; checked in this terminal: the app opened from Finder or Explorer may not have it
                 → claude setup-token, then save it in Settings → Agents, or export CLAUDE_CODE_OAUTH_TOKEN where Lamproom runs

Not ready: 1 problem stops runs, 0 warnings.
```

It exits `0` when the machine is ready, `1` when a needed check fails, and `2` for a bad argument or a crash, so a script can gate on it.

To get the report as JSON, add `--json` and run pnpm silently, so its own banner stays out of the output:

```sh
pnpm -s lr-doctor --json | jq '.summary'
```

The report has `schema: 1`, the context it worked from (projects, the trust for new projects, what the flows use), a summary, and every check in a fixed order. Each check has `id`, `group`, `label`, `status`, `needed`, `why`, `detail` and `ms`, plus `fix` and `version` when there is one.

To check from the app, open **Settings → System status**. The page runs the checks when it opens; click **Check again** to run them again, and the copy button beside a fix to copy it. The app checks its own environment, which can differ from your terminal's. The desktop app opened from Finder or Explorer gets your shell's `PATH` but not its other variables, so a `CLAUDE_CODE_OAUTH_TOKEN` you exported in `.zshrc` shows as set in the terminal and missing in the app. Save the token under **Settings → Agents → Claude token** instead: Lamproom keeps it in `secrets.json` in its data folder, as it keeps the OpenRouter key, and an exported variable still wins over it. The page is the one that matches the app's runs.

### Limits and status

- **Built 2026-11-17:** `lr-doctor` with `--json`, and the System status page (`/settings/status`, from `GET /api/doctor`). The Docker and GitHub probes don't block, so the page never freezes the app while it checks.
- **Not checked:** whether the app server is up, whether the image is older than its Dockerfile, egress, and Codex (no adapter yet).
- **Known small gaps** are in [[Deferred Work#Machine doctor]].

### Related notes

- [[Deferred Work#Machine doctor|What's left for later]]

## Flow Design

Flow Design is where you define the *recipe* a task follows: a graph of steps, each one an agent or a check command doing one job, wired together by routes that fire always, on a pass, or on a fail. As built (2026-11-10), a flow is a YAML file that `pnpm lr-run-flow` runs, and you edit it by hand or on the **Flow Design** screen at `/flows` in the Next.js app. Execution takes over when a run starts.

### Key concepts

| Term | Meaning |
|---|---|
| Flow (recipe) | A reusable YAML file, `<name>.yaml`, named by its file name. It names no folder or task; each run gives them with `--folder` and `--task`. |
| Step | An entry under `steps:`. Its key is its only name and must match `^[a-z0-9][a-z0-9_-]*$`. |
| Agent step, shell step, manual step | A step with `shell:` is a shell step, or *check*: a plain command whose exit code is the verdict. A step with `manual:` is a manual step: a person does what it says and answers **Done** or **Not done**. A step with `app: true` is a shell step that starts the project's app and fetches its pages (`app:` in `.lamproom.yaml`); the SDLC flow runs one before its review. Any other step is an agent step and needs a `prompt`, `skill`, or `system_prompt`. |
| Route | `{ from, to, condition }` in the top-level `edges:` list. `condition` is `always` (the default), `on_pass`, or `on_fail`. At most one route goes from one step to another. |
| Outcome | `pass` or `fail`. A shell step's exit code sets it; an agent step sets it with the `set_outcome` tool. A missing outcome is never a pass. |
| Rework route | An `on_fail` route to its own step, or to a step that reaches it along `always` and `on_pass` routes. The only loops a flow may have. |
| Artifact contract | Each step lists the artifact types it `requires` and `produces`. Every `requires` entry must be produced by a step before it along forward routes. |
| Approval gate | `gate: approval` on a step: when its run ends, the step waits for a person. |
| `budget_usd` | The required top-level ceiling for the whole flow, in dollars. `0` means no ceiling. |
| `max_attempts` | How many times rework may run a step, counting the first run (default 3). Valid only on a step that a rework route leads back to. |
| Flow version | In the design, an immutable snapshot that every save creates. As built (2026-12-06), every saved text of a recipe is kept as a numbered version in SQLite, and a run records the version it started on in `flow.json`. A run still pins its own loaded copy. |

### How it works

A flow is a dataflow graph, not a call sequence. Each step runs with a fresh context, so steps hand off through declared artifacts: a step with `produces: [plan]` writes `plan`, and a later step with `requires: [plan]` gets it in its prompt as a file to read first. A project's **Artifacts** page lists every artifact its runs wrote and opens them rendered, one or two side by side.

Every reader loads a flow through one loader, `loadFlow` (`cli/src/flow-config.ts`), which calls core's pure `validateFlow` (`core/src/flow/flow.ts`). `lr-run-flow --check`, every run start, and every `/api/flows` route call it, so the designer and the CLI report the same problems word for word, and nothing launches until the checks pass. Errors include an unproduced input, two producers of one type, a missing or competing entry step, an unreachable step, forward routes that loop, and an unknown key. Warnings, which block nothing, include a join behind a conditional route and a rework step that produces nothing for its target to read.

At run time, the engine resolves routes in this order:

1. When a step finishes, its `always` routes fire, and its `on_pass` or `on_fail` routes fire on its outcome. A shell step that exits 126, 127 or 137 (killed, usually out of memory), exits 125 in a sandbox, or dies by a signal opens a *run failed* gate instead.
2. If several routes fire, their targets start at the same time (a fan-out). A step with several forward routes into it is a join: it waits for each upstream step that can still run.
3. A rework route reruns its target with the failing step's outputs added to its inputs, and resets the steps below it. The attempt counter lives on the target. When it is spent, the flow stops at a gate (`<target> has used <n> of <max> attempts`) offering **Retry this step** and **Fail the flow**. A spent loop escalates; it never fails the task by itself.
4. A gated step opens its gate whatever outcome its run reported. **Reject (fail)** is offered only when the step has an `on_fail` route. A rejection is a fail, so it also fires `always` routes; use `on_pass` for a route a rejection must not take.
5. Gates also open on a fail that no route handles, on a missing declared output (`did not write: <types>`), and on a conditional step that reported no outcome (`no outcome reported`).
6. The flow ends `done` when no step is pending, running, or waiting at a gate. Only **Fail the flow** ends it `failed`.

The design versions every edit and pins running tasks to theirs (`tasks.flow_id`). As built, a save still writes the YAML file in place, and pinning protects running work: each run stores its loaded flow in `runs/<stamp>-<flow name>/flow.json`, and `--resume` never re-reads the YAML. A library plugin is pinned too: `flow.json` keeps its commit folder's path, so an update never reaches a run that started. The `skills:` and `plugins:` folders aren't pinned; every launch reads them afresh. As built (2026-12-06), each saved text is also kept as a version in `lamproom.db`, and `flow.json` names the version the run started on (Claude's call, open to Alex's review; see *Limits and status*).

### Configure and use

To write a flow by hand, put the steps under `steps:` and the routes under `edges:`. This loop from Run Flow Review Loop sends work back to the implementer until a review passes:

```yaml
budget_usd: 6      # the most the whole loop may spend, every round included; 0 for no ceiling
entry: implement   # every step has an edge into it, so name the first
defaults: { adapter: claude-code, class: standard, limits: { max_turns: 30 } }   # the profile in use picks the model
steps:
  implement: { prompt: prompts/implement.md, produces: [notes], max_attempts: 3 }
  review:
    prompt: prompts/review.md
    requires: [notes]
    produces: [review_notes]
    guards: { deny_paths: ["src/**", "tests/**"] }   # it reports issues; it doesn't fix them
edges:
  - { from: implement, to: review }
  - { from: review, to: implement, condition: on_fail }   # the loop
```

`prompt` paths resolve against the flow file's folder, so a recipe and its `prompts/` folder move together.

To check a recipe on its own, run the following command from the repo root:

```
pnpm lr-run-flow --check flows/review-loop.yaml
```

A valid flow prints `-- flow ok: 2 steps, starting at implement`. Errors print as `<yaml path>: <field>: <message>` and exit with code 2; warnings print as `-- warning: <field>: <message>`. To check a run's inputs too, add `--folder <dir> --task <file>`.

To edit a flow on the **Flow Design** screen, follow these steps:

1. Run `pnpm dev`, and then open `http://127.0.0.1:5267/flows`.
2. In the library, select a flow, or enter a name and click **New flow**. A new file holds only `budget_usd: 0`.
3. To draw a route, drag from a step's right edge to another step. To change its condition, click its label; an `always` route shows its label only while you have it selected. To remove the selected step or route, press `Delete`.
4. To edit a step, select it and use the inspector. A step is an agent, a shell command or a person (**Runs**). An agent step has **Class**, **Permissions** and **Skills** groups beside its model and prompt. To edit the flow's **Budget**, **Starts at** (`entry`), `defaults` (with **Class**) and **Sandbox**, click the empty canvas.
5. Read the validation strip, which runs the check a quarter of a second after your last edit. To jump to a problem, click its row.
6. Click **Save**, or press `⌘S`. **Save** is disabled when nothing has changed, while the check runs or finds an error, and when the file changed on disk since you opened it. Each save is kept as a version. **History** lists them with the runs and spend of each; **View** shows one, and **Restore** loads it into the editor as an edit, which **Save** then makes the newest version. With an unsaved edit open, **Restore** asks once, and says the edit is dropped.

To start a run, click **Run**. The runs page opens its **New run** sheet on the flow (`/runs?new=<flow>`), where you set **Folder**, **Work in** (the repo folder itself, or a task workspace with its own worktree and branch; for a new task workspace, **Builds on** can start it from another task's branch that hasn't landed yet: it lists the task workspaces that have commits and haven't landed, a workspace with a run in it, uncommitted changes or a broken folder is listed but can't be picked, and it is locked when the task you typed already has a workspace, which keeps its own start), **Task**, and an optional **Budget**, tick *run even with uncommitted changes in the folder* if you want a run on a folder with uncommitted changes, and then click **Start run**. **Run** is disabled while the flow has unsaved edits or fails the check, because a run reads the saved file.

To start a run for a task on a project's board, click **Start** on its card in `ready-for-agent`, or open the task and click **Start** there. It opens the same **New run** sheet with the card's flow (the flow for its type, *Flow for tasks* or *Flow for bugs* on the project's General settings page, else the project's default flow), its folder, a task workspace named after the card, and the card's text filled in. A started run moves the card to `in progress`, and the card links to the run. When the run ends the card moves to `ready-for-human`, and a done run links to the **Land** page. A run that failed at its first step, because you chose *Fail the flow* at its `triage` or `reproduce` gate, sends the card to `needs-context` instead. Start is offered for a task or bug in `backlog`, `ready-for-agent` or `ready-for-human`. A run started from **New run** on its own never moves a card.

A project can also start its `ready-for-agent` cards by itself: choose *Start it by itself* and *Runs at once* (1 to 10) on its General settings page, or run `lr-project set <project> --auto-start on --runs-at-once <n>`. Every 20 seconds Lamproom starts the cards that have waited longest in `ready-for-agent` while fewer than that many of the project's cards are in progress, a run waiting on you at a gate included. It fills in what **Start** would. Each card it will pick up shows a bar at its bottom and the seconds left until then. A start that is refused (the budget is spent, Docker is down, `lr-run-flow` won't run the flow) puts the card back with the reason, *Held: …*, and it is tried again after 5 minutes; moving the card clears the reason. The card's button then reads **Start now**. A project created from 2026-12-16 on starts its cards by itself, 2 at a time; an older one waits for **Start** until you switch it.

### Limits and status

- **Built:** the `lr-run-flow` loader and validator (2026-10-23), the designer at `/flows` (2026-10-24), and the prompt-file editor and **Run** button (2026-11-10).
- **Versions, as built (2026-12-06).** Every saved text of a recipe is a row of `flow_versions` in `<data folder>/lamproom.db`, numbered 1, 2, 3 per file path, its real one: a flows folder reached through a link shares its versions, and a renamed recipe starts again at v1. **Save** first records the file as it is on disk when it was edited by hand since the last version, then the new text. A run records the version it started on as `recipe` in `flow.json`, recording a hand edit as a new version first, and the runs page shows `<flow> v<n>`. The YAML file stays the copy `lr-run-flow` reads, and a version is a record, not a branch: there is no adoption and no project holds one. Restore never changes the file until you Save. Claude's call (D6), open to Alex's review.
- **Manual steps, as built (2026-12-06).** `manual: <what the person does>` is a step that runs nothing: it asks whoever answers the run (the terminal, or the runs page under `--page`) **Done** or **Not done**, with a note. The question also reaches Slack, but only for a run started with `--page`, with Slack connected, after the project's escalation minutes, and a question that looks like it holds a secret goes as a link to Lamproom only. Claude's call (D5), open to Alex's review. The run page counts the time a manual step waits as **waiting on you**, not as agent time. A `shell: "true"` step with `gate: approval` still works as a sign-off.
- **No adoption or projects.** No project holds a flow, so nothing points a project at a version, and no screen groups cost by version yet.
- **No known-types list.** A typo in `requires` fails as *no step before it produces that*. Capability-contract, provider-match, and tool-intersection checks aren't built.
- **The sandbox key is per flow, and the project's isolation is its floor** (2026-11-13): the key may keep that tier or make it stricter, never weaker. The top-level `sandbox:` key sets `runtime` (`docker` by default, or `opensandbox`), `image`, `env`, `egress`, and `credentials`; a per-step `sandbox` is an unknown key. The designer edits it since 2026-12-06: a **Sandbox** block on the flow's own fields holds **Runs in** and **Image**, which says it is required while empty, then **Env** and **Egress** for docker, or **Egress** and **Credentials** for opensandbox (D7, Claude's call, open to Alex's review). A `sandbox:` that isn't a mapping is kept as written, for the check to name, until you pick a runtime. Clearing a model you typed brings back the class that typing it emptied, on a step and on the flow's defaults.
- **Placeholders aren't filled.** `{{…}}` reaches the agent as written.
- **Designed, not built:** the designer's draft-mode switch (draft mode itself is a project setting, below), `board_order` board columns, the library's domains, authors, variants, preview, and **Use this flow**, and the *unattended and unsandboxed* flag. The built library has search and a shape glyph derived from the routes.
- **Local only.** `pnpm dev` and `pnpm start` listen on 127.0.0.1 only. The flows API returns `403` unless the request's `Host` is `localhost`, `127.0.0.1`, or `[::1]`, and a request made by another site's page is refused, read or write.
- Many of these rules are decisions dated 2026-10-23 and 2026-10-24 that remain open to review.

### Related notes

- [[Flow Validation|Every check and its lr-run-flow message]]
- [[Editing And Saving A Flow|What Save does and when it is disabled]]
- [[Version Pinning|How a run keeps the flow it started on]]
- [[Flow Design Screen|Anatomy of the designer at /flows]]

## Execution

Execution is the part of Lamproom that moves a task through its flow. It runs each step as a headless agent session or a shell command, reads the outcome, and then advances, fans out, waits at a join, loops back for rework, or stops at a gate for you. The design splits this across the flow engine, the runner, and the job queue and worker. As built (2026-10-23), the engine is `packages/core/src/flow/`, a pure function from the flow, its state, and an event to the next state and the commands to carry out, and the terminal command `lr-run-flow` hosts it in place of the runner and the worker.

### Key concepts

| Term | Meaning |
|---|---|
| Step instance | One task's occupancy of one step definition, with a state, `attempts`, and an `outcome`. As built, `StepInstance` in `state.json`. |
| Run | One attempt at a step instance; a retry, rework, or resume adds a new run. As built, `RunRecord` in `state.json` plus a log, `<NNN>-<step>.jsonl`. |
| Outcome | `pass`, `fail`, or none. The outcome is the only thing the engine takes from a run to choose a route. |
| Rework | An `on_fail` route back to an earlier step. It reruns the target as its next attempt and wastes the superseded runs. |
| `max_attempts` | The cap on attempts at a rework target, first attempt included. A retry after an infra failure or a resume reruns the same attempt and doesn't count. The default is 3: one try and two reworks. Every loop into the same target shares one budget. |
| Fingerprint | A hash of a failing check's normalized output tail, or the same fixed mark for a manual step marked Not done (its note doesn't count). AI steps get none. The same fingerprint twice means the rework changed nothing. |
| Escalation | What a spent or stuck loop does: it starts nothing and puts a gate on the rework target for you to decide. |
| Gate | A decision the engine waits for. As built, three kinds: `verdict` (approval needed, no outcome reported, an unhandled fail, an unwritten output), `escalation`, and `run_failed`. |
| Infra failure | A run that ends with an error, such as a rate limit, a crash, a nonzero agent exit, or a timeout. It is never a `fail`. |
| Wasted spend | The cost of runs that a rework, an escalation, a **Retry this step** at a verdict gate, an interrupt, or an infra failure discarded (`wasted` on the run record). Runs that **Fail the flow** stops aren't wasted. |

### How it works

**Only a work outcome picks the next edge.** A shell step's exit code is its outcome: `0` sets `pass`, and anything else sets `fail`. An agent step's outcome is what it reported with the `set_outcome` tool, else the provider's `RunResult.outcome`, else none. A missing outcome is never a pass: if a step has an `on_pass` or `on_fail` route and reports nothing, it waits at a gate with the reason `no outcome reported`. At a verdict gate, your decision wins: **Approve (pass)** sets `pass` and **Reject (fail)** sets `fail`, whatever the agent concluded.

An infra failure never reaches the engine as a `fail`, and it never uses up an attempt. In the design, the runner classifies it. A transient failure (rate limited, overloaded, network error, killed by a signal) is retried as the same attempt after 30 s, 2 min, and 8 min, and anything else blocks the task. As built in `lr-run-flow` (2026-10-23), nothing retried automatically: the run was marked wasted and its step waited at a *run failed* gate, where **Retry this step** reruns the same attempt. As built (2026-12-06), an agent run whose error text reads as a rate limit, an overload or a network error runs again as the same attempt after 30 s, 2 min and 8 min, printing `-- <step>: retrying in 30 s (1 of 3)`. Each failed run is wasted and uses no attempt, and the fourth failure in a row opens the gate, `run failed: <error>; retried 3 times`. A `--resume` starts the count again: the run it starts is a first try. Shell steps, timeouts and stops never retry, and every other agent failure opens the gate at once (D2, Claude's call, open to Alex's review). For a shell step, exit `126`, exit `127`, exit `137` (killed, usually out of memory, on every tier), or a death by a signal is a setup failure, not a `fail`; under a sandbox (2026-11-10), so is exit `125`.

When a run ends without an error, `lr-run-flow` checks the following, in order, and the first match wins:

1. An output the run didn't write opens a gate: `did not write: <types>`.
2. An approval step opens a gate: `approval needed`, plus the outcome and reason the step reported, if any.
3. A step with a conditional route and no outcome opens a gate: `no outcome reported`.
4. A `fail` that no `always` or `on_fail` route handles opens a gate: `failed, and no edge handles a failure`, with the step's reason in parentheses after `failed` if it gave one.
5. Otherwise, the step is `done` and its `always` routes plus the routes matching its outcome fire.

If more than one route fires, the targets start concurrently; this is the fan-out. A step that has forward routes into it from several steps is a join: it waits while any of those steps is pending, running, or at a gate, or can still be reached from one that is. Rework routes never make a join.

On rework, the engine checks the loop guard before it starts anything. First it checks the budget: would the target's next run pass `max_attempts`? Then it checks whether the failing check, or the manual step marked Not done, has the same fingerprint as its previous failed run. If either is true, the loop escalates. **A spent or stuck loop is handed to you; it never fails the task.** In `lr-run-flow`, the target's gate reads `<target> has used <n> of <max> attempts` (or `<target> has used <n> attempts, past its max_attempts of <max>` after an earlier retry went past the budget) or `<step> failed the same way twice`, shows the failing step's `produces` artifacts, and discards everything below the target. You choose **Retry this step**, which grants one more attempt (past the budget, for a spent loop) and doesn't reset the counter, or **Fail the flow**. Only a person's **Fail the flow** ends a flow as `failed`.

```mermaid
flowchart TD
  R[Run ends] --> E{error?}
  E -->|yes| RF[run failed gate: Retry reruns same attempt]
  E -->|no| O{outcome}
  O -->|none, conditional routes| G[gate: no outcome reported]
  O -->|pass / fail| F[fire matching routes]
  F -->|on_fail to earlier step| L{spent or same fingerprint?}
  L -->|yes| ESC[escalation gate on target]
  L -->|no| RW[rework: next attempt]
```

### Configure and use

You configure execution in the flow file. The following excerpt from the lr-run-flow reference shows a join, a check step, and a rework route that spends the `implement` step's budget. The other steps and routes of that example are left out:

```yaml
budget_usd: 5                      # required: the most the whole flow may spend, in dollars; 0 for no ceiling
steps:
  implement: { prompt: prompts/implement.md, requires: [plan], produces: [notes], max_attempts: 2 }
  check: { shell: pnpm test, produces: [check_output] }   # exit 0 is pass
edges:
  - { from: implement, to: check }                       # check waits for both: a join
  - { from: tests, to: check }
  - { from: check, to: review, condition: on_pass }
  - { from: check, to: implement, condition: on_fail }   # rework: spends implement's attempts
```

To make a rework useful, give the failing step a `produces` artifact. The rework run reads only declared artifacts. If a check produces nothing, `--check` warns: `steps.check: reworks "implement" on a failure but produces nothing, so implement runs again without seeing why`.

To run a flow from the terminal, follow these steps:

1. Check the recipe. In the usage line, `--check | --mermaid` means one of the two options:

   ```
   pnpm lr-run-flow --check | --mermaid [--folder <dir> --task <file>] <flow.yaml>
   ```

2. Pick a folder that is inside a Lamproom project's repo: a run outside every project is refused. Add your repo with **New project**, or `pnpm lr-project add <repo folder>`. If the project has a monthly cap (its **Budget** setting) and its runs have spent it, the run is refused; on an *ask me first* project, add `--over-project-budget` to run anyway.

3. Start the run in that folder, with a task file. `--workspace <task id>` works in that task's own worktree and branch instead of the folder itself. Add `--from <task id>` to start a new workspace from another task's branch, `lr/task-<id>`, instead of from the repo's current commit; the new branch tracks that one. A workspace that exists ignores `--from`, and the line says so. The branch must exist, and a task can't build on itself:

   ```
   pnpm lr-run-flow --folder <dir> --task <file> [--workspace <task id> [--from <task id>]] [--budget-usd <n>] [--max-runs <n>] [--allow-dirty] [--page] [--over-project-budget] <flow.yaml>
   ```

4. Know how to get a file back. Before each agent step, `lr-run-flow` records the folder as a git snapshot and ends the step's launch line with its first 7 characters. If an agent wipes a file, restore it from the snapshot sha in that line or in the step's log, then look at the difference:

   ```
   git restore --source=<snapshot> -- <file>
   git diff <snapshot> -- <file>
   ```

5. At each gate, choose `Approve (pass)`, `Reject (fail)`, `Retry this step`, or `Fail the flow` (Reject appears only on a step with an `on_fail` route), and then optionally type a note at `Note for the next run (optional)`. The note goes to the runs that the decision starts.

To steer a run from the browser, start it with `--page`, or start it from the app: **Run** in a flow or **Start** on a card. The page then offers **Approve**, **Send back**, **Retry**, and **Fail** at each gate; the first answer, terminal or page, wins. **Stop run** works on any run whose host is alive. Since 2026-12-06 the page also offers **Pause**, which lets the runs going finish and starts nothing new, and, on a run that is still going, **Stop this run**, which ends only that run. **Settings → General → Runs at once** sets how many runs go at once on this machine.

To steer a run from another terminal, run `pnpm lr-inbox`: it lists every question and gate waiting on you. `pnpm lr-runs answer <run>` asks the oldest one there. `pnpm lr-runs stop <run>` and `pnpm lr-runs pause <run>` do what the page's **Stop run** and **Pause** do. Like the page, these commands answer only a run started with `--page`. In a Trusted project with no `sandbox:` key an agent runs as you, so it could run these commands too; a sandboxed one can't reach them, as long as nothing on this machine runs a `.git` the box planted in the worktree (a run with Docker boxes warns, as it ends, about each `.git` a box left in its folder, `-- warning: <path>/.git was not made by git for <repo>: …`, but doesn't remove it; a submodule's passes; 2026-12-14).

With Slack connected (**Settings → Connections → Escalation channels**), a question that waits longer than the project's escalation minutes is also posted to its Slack channel. Slack never shows a typed (text or number) answer, and a question that looks like it holds a secret is posted as a link to Lamproom only.

To work with a task's workspace from a terminal, run `pnpm lr-workspace`. Every subcommand takes `--folder <dir>` (default: where you ran pnpm) or `--project <slug|id>`, never both:

```
pnpm lr-workspace list [--json]
pnpm lr-workspace diff <task id> [--commit <sha>] [--patch]
pnpm lr-workspace update <task id>
pnpm lr-workspace land <task id> --strategy merge|squash|ff [--message <text>] [--dry-run] [--json]
pnpm lr-workspace clean <task id> [--force]
pnpm lr-workspace preview <task id> [--stop] [--json]
```

`list` shows each workspace's state, as the `/workspaces` page does, except that an unmerged workspace whose work is already in the base reads `landed`; the page doesn't check that, and still shows its commits as to land. `diff` shows the files a branch changes, and with `--patch` the patch. `update` replays the branch on the base. `land` merges the branch into the base branch of your checkout: `--strategy` is required, and `--message` defaults to the page's message. A land also marks the task's card done and ticks its box in the backlog file ; the box is in the card's own file (its recorded path, else `BACKLOG.md` at the top of the repo), and only a file inside the repo, tracked by git and in UTF-8 is ticked, in a commit `backlog: tick <key>` of that file alone; a card from Jira is left alone, a box already ticked is left without a word, and one that can't be committed is put back; a tick it skips is a `-- the backlog box for <key> was not ticked: <why>` line, or in the `--json` output. A land also comments on the Jira issue of a task that came from Jira (`Lamproom landed lr/task-<id> in <base> at <sha>`); a comment that fails is a `-- Jira <key> was not commented on: <why>` line and never undoes the land. `land --dry-run` prints the checks and any conflicts and changes nothing; with `--json` it prints the page's answer with the chosen strategy's own checks added, and exits 1 when landing would be refused. `clean` removes the workspace and keeps an unmerged branch. These commands refuse what the page refuses: a checkout with uncommitted changes, a run still working in the workspace (even one working in a subfolder of it), a broken workspace, uncommitted work in the workspace, a conflict (undone in full), and nothing to land. Neither `land` nor `clean` asks for `--yes`; a landed branch is a git commit you can undo with git.

To continue a run that was stopped, paused, or cut off by a crash, run the following command. After a spent budget, add `--budget-usd` with a higher ceiling, or `0` for none:

```
pnpm lr-run-flow --resume <run folder> [--budget-usd <n>] [--max-runs <n>] [--page] [--over-project-budget]
```

### Limits and status

- **Built (2026-10-23):** the engine and the `lr-run-flow` host, with fan-out, joins, conditional routes, approval gates, rework with `max_attempts` escalation, fingerprints, shell checks, the `requires` and `produces` contract, `budget_usd`, `--max-runs`, and `--resume`.
- **Pull request from the Land page (2026-12-10):** instead of landing, **Pull request** pushes the task's branch to your GitHub origin with your own git login and opens a draft pull request with `gh`. It needs a GitHub origin and `gh` signed in. A branch that changes `.github/` waits for your tick, an Untrusted project can't do it, and the pushed commits are unsigned. The task's card is marked done with the pull request's link. A task from Jira also gets a comment with the pull request's link, once; a failed comment is a note. Before pushing it checks that `gh` is signed in and that origin pushes to the project's own GitHub repository. It pushes with a lease and no hooks, and the backlog box is ticked on the branch first, so the pull request carries the tick. A branch that changes files under `.github/` is refused, listing up to 20 of them, until you tick that you allow it; the tick counts for the next push only. A branch already pushed with an open pull request is brought up to date instead of getting a second one. A stacked task's pull request goes into its parent's branch while the parent's own pull request is open, so it shows only its own commits.
- **Stacked tasks and Update (as built):** a task that builds on another can't be landed or sent as a pull request until the parent has landed (`builds on lr/task-<id>, which hasn't landed; land it first`), and the Land page links to the parent's Land page. When the parent has landed, the refusal is `update this branch first` and **Update** replays the task's own commits onto the base and takes the task off the stack; when the parent is gone it replays the branch onto the base. While the parent is still open, a branch that conflicts is offered **Update the branch onto <parent>**, which does not fix a conflict that comes from the base moving; with no parent it is **Update the branch from <base>**. Update needs the workspace idle and clean, and for a workspace whose folder was removed it says to start a run with the task id. The Land page offers **Merge commit**, **Squash** and **Rebase, then fast-forward**, each with the git commands it runs, and **Pull request**; clean up keeps a squashed branch, because git can't tell it was merged, and says how to delete it.
- **Built later:** the runs page (`/runs`), which steers runs through files in the run folder; a worktree per task (2026-11-13: `--workspace`, `pnpm lr-workspace`, and the `/workspaces` page); project memory (2026-11-16: when a project's *Project memory* is on, a run saves notes after it ends done and recalls them before each agent attempt); and (2026-10-24, corrected 2026-11-10) a flow-level `sandbox:` key, with `runtime: docker` (a container per step run) or `runtime: opensandbox` (one box per flow run).
- **Snapshot before every agent step (2026-12-09):** on the host and in Docker, new files too, but not ignored files and not `.lamproom/`. It is a git tree with no branch: git keeps it at least 2 weeks (its default `gc.pruneExpire`), and may remove it after that, the next time it cleans up. A folder outside git gets none, and a failed snapshot warns and the step launches anyway. OpenSandbox steps get none.
- **Artifacts kept (2026-12-09):** when a run ends, whatever the status, `lr-run-flow` copies its artifacts into `<run folder>/artifacts/`, so cleaning up a workspace no longer deletes them. Each copy overwrites the last and drops a kept file the agent has since deleted. A run that ended before this shows its artifacts as lost. The copy never follows a link: an artifact that is one is skipped, a link in `<run folder>/artifacts/` is replaced, and an `artifacts` that is itself a link keeps nothing, with `-- warning: the artifacts were not kept in the run folder: <folder> is a link; remove it: …`.
- **Design only:** the `apps/worker` process, the SQLite `jobs` table with leasing, the `VIBE_MAX_RUNS` cap, task statuses such as `blocked`, and Cancel.
- **Built on 2026-12-06 (Claude's calls D1 to D6, open to Alex's review; the handoff is Run Engine Gaps Handoff):**
  - **Retries:** a rate limit, an overload or a network error on an agent run reruns the same attempt after 30 s, 2 min and 8 min, up to 3 times (D2).
  - **A queue and a cap:** one `run_queue` table in `lamproom.db` lines up the agent and shell runs of every `lr-run-flow` on this machine, and the app setting **Runs at once** (`maxRuns`, default 4, `0` for no limit) caps how many go at once. It is a table and a cap, not the `jobs` table or a worker (D1).
  - **Stop one run and Pause:** **Stop this run** on the runs page ends one run as `stopped by you`, and its step waits at a *run failed* gate for **Retry** or **Fail**. **Pause** lets the runs going finish, starts nothing new and ends the flow `paused`, exit 3 (D3).
  - **Park and resume:** an agent's question left unanswered for 20 minutes parks the run, which then holds no slot and bills nothing; the answer resumes the same attempt (D4).
  - **Manual steps** (D5) and **flow versions** (D6): see *Flow Design*.
- **Not built:** Cancel, a Pause that keeps a run's process suspended, and parking an approval question (a Trusted project's *ask before edits*). Ctrl+C and **Stop run** still stop every run, which `--resume` reruns at the same attempt without asking, unless the agent was waiting on a question: that run parks instead.
- **How runs start (decided 2026-12-09):** the web app starts runs itself. **Start** and **Resume** make `POST /api/runs` and `POST /api/runs/:run/resume` launch a detached `lr-run-flow --page`, so a run keeps going when the web server reloads. There is no separate worker. In the desktop app, quitting stops these runs (`--resume` continues them), and if any are still going, a dialog lists them and asks you to stop them and quit or cancel. A run started from a terminal, or by another Lamproom server, keeps going when the app quits; the dialog only says how many there are. If the app can't read its server's list of runs within 3 seconds, the dialog still asks, and says the list couldn't be read. `pnpm dev` has no such dialog: stopping the server leaves its runs going.
- **Open to review:** many `lr-run-flow` rules are Claude's calls (2026-10-23), such as the one-`on_fail`-route rule and an escalation discarding everything below its target.

### Related notes

- [[Stopping And Cancelling|Stop, Cancel, Pause, and shutdown, designed and built]]
- [[Execution Open Questions|Where the sources disagree or leave a gap]]

## Agent Providers

Agent Providers is the layer that lets Lamproom drive different AI coding CLIs through one contract, the `AgentProvider` port. You describe a run once, as a `RunSpec`, and get back one stream of normalized events and one `RunResult`, whichever CLI ran it. As built (2026-10-18, fixed 2026-10-22), two real providers implement the port, Claude Code and OpenCode, plus Replay, a zero-spend test double. The port lives in `packages/core/src/ports/`, and the adapters live in `packages/adapters/src/agent/<claude|opencode|replay>/`.

### Key concepts

| Term | Meaning |
|---|---|
| `AgentProvider` | The port. It has four members: `id`, `capabilities`, `resolveModel`, and `launch`. Code outside the adapters programs against it. Only the CLI imports an adapter: `cli/src/run.ts` constructs the providers, and `cli/src/config.ts` borrows OpenCode's `allowsAnyShell` check. |
| Adapter | An implementation of the port. An adapter does exactly two mappings: `RunSpec` to the provider's native options, and the provider's native stream to `NormalizedEvent`. |
| `RunSpec` | Everything needed to launch one attempt of one step: `prompt` (a six-part `PromptParts`, plus an optional recalled-memory part), `model`, `effort`, `toolPolicy`, `tools`, `capabilities`, `cwd`, `exec`, `resume`, `limits`, `permissionMode`, `systemPrompt`, `guards`, and `approve`. |
| `AgentRun` | The live handle that `launch()` returns without blocking: `sessionId` and `pid` (both promises), `events`, `result`, and `stop()`. |
| `RunResult` | `{ usage, exitCode, outcome?, error? }`. A set `error` means the run failed, even at exit code `0`. An unset `outcome` is never a pass. |
| `NormalizedEvent` | One of ten kinds: `assistant_text`, `thinking`, `tool_use`, `tool_result`, `system`, `usage`, `result`, `warning`, `error`, and `plan` (a subscription plan's windows, see [Cost](#cost)). Each event can carry the native message as `raw`. |
| Provider capability | One of twelve flags, such as `effort`, `resume_fork`, `mcp_tools`, `native_cost`, `tool_hooks`, and `plan_usage`, that says what a CLI supports. |
| Logical model id | A provider-neutral model name that `resolveModel` maps to a native id. As built, there is no shared vocabulary (see *Limits and status*). |
| Approved model | An OpenCode model you approved under **Settings → Agents → OpenCode models**. An OpenCode step runs only on one, free or paid. |
| `GuardRules` | `RunSpec.guards`: `writeRoots`, `denyPaths`, and `denyCommands`. An adapter with `tool_hooks` checks every tool call against them inside the agent. |
| `ExecHost` | The seam that decides *where* a process runs, separate from *which* agent runs it. Adapters spawn through `RunSpec.exec`. |
| Ask-user shim | `packages/ask-user`, an MCP server named `lamproom` that gives the agent `ask_user` and `ask_user_batch`, plus `set_outcome` in a flow step that needs a verdict. It forwards each call to the address in `LAMPROOM_ASK_SOCKET`: a Unix socket, or `host:port` with `LAMPROOM_ASK_TOKEN` inside a Docker sandbox. |

### How it works

The caller builds a `RunSpec`, and the adapter does the rest. As built, the caller is `pnpm lr-run-agent` (one run) or `pnpm lr-run-flow` (a flow of runs); the runner that the design names as the caller isn't built.

1. The caller builds a `RunSpec` from its YAML and calls `provider.launch(spec)`.
2. The adapter maps the spec to native config:
   - **Claude Code** passes Agent SDK `query()` options. The SDK runs the installed `claude` CLI on your subscription login, and the adapter strips `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from its environment.
   - **OpenCode** starts one `opencode serve` per run on `127.0.0.1`, with the whole config in `OPENCODE_CONFIG_CONTENT`. It turns `toolPolicy` and `permissionMode` into ordered permission rules and answers every `permission.asked`, because an unanswered request hangs the run.
3. Both adapters inject each server in `tools` and pre-approve it, so no allow list can lock out `ask_user`. An explicit deny still wins.
4. The adapter normalizes the native stream (SDK messages on Claude, server SSE events on OpenCode) into `NormalizedEvent`s. Tool events keep the provider's own tool names and inputs, so a reader that looks inside a tool event has to know the provider.
5. When the run ends and its process exits, `result` settles. A `stop()` before the result settles it with exit code `130` and `error: 'stopped'`. A stopped or failed run reports its last running `usage`, not zero.

```mermaid
flowchart LR
  Y[lr-run-agent or lr-run-flow] -->|RunSpec| P{{AgentProvider port}}
  P --> C[ClaudeCodeProvider<br/>Agent SDK, claude CLI]
  P --> O[OpencodeProvider<br/>one opencode serve per run]
  P -.-> R[ReplayProvider<br/>tests only]
  P -->|NormalizedEvent, RunResult| Y
```

### Configure and use

To run one agent with either provider, use `lr-run-agent`:

1. Write a task file, for example `task.md`.
2. Write a YAML file that names the adapter, model, folder, and prompt. Unknown keys are errors, so a typo never runs with a default:

   ```yaml
   adapter: claude-code          # required
   model: sonnet                 # required
   effort: high
   folder: proj                  # required
   prompt: task.md               # required
   permissions:
     mode: acceptEdits
     allow: [Read, Write, "Bash(pnpm *)"]
     deny: [WebFetch]
   guards:
     deny_paths: ["docs/**"]
   limits:
     budget_usd: 0.50
     max_turns: 20
   ```

3. Run `pnpm lr-run-agent task.yaml`. The command prints each event, asks the agent's questions in the terminal, and logs the run to `runs/<YYYY-MM-DDTHH-MM-SS>-<adapter>.jsonl`. It exits `0` on success, `1` on failure, `2` on a config error (before anything launches), and `130` when stopped.

If you set `adapter: opencode`, write `model` as `providerID/modelID`, for example `openrouter/deepseek/deepseek-v4.1-flash` or `ollama/gemma4:26b-64k`. A Claude alias such as `sonnet` fails there.

An OpenCode step also needs an **approved** model. Its models come from OpenRouter, whose key can be saved in Lamproom, or from Ollama on this machine:

1. For OpenRouter, go to **Settings → LLM Provider → OpenRouter**, paste your key, and click **Save**. Click **Test** to see its credit limit and spend. Without a saved key, OpenCode uses its own login (`opencode auth login`); a key in `OPENROUTER_API_KEY` wins over the saved one.
2. Go to **Settings → Agents → OpenCode models** and tick each model a step may use, on the **OpenRouter** or **Ollama** tab. Free models need ticking too. Ticking a free OpenRouter model first warns you that its provider may keep your prompts, which include the project's code.
3. Pick the model from the dropdown in the flow designer, or name it in the YAML. The dropdown marks free models `· free` and local ones `· local`.

A run on a model that is not approved, no longer listed, or dearer than when you approved it is refused before anything launches: `model: <model> is not an approved model; approve it in Settings → Agents

To run a step on **Ollama** (local and free):

1. Start Ollama on this machine and pull a model that takes tools, such as `ollama pull qwen3-coder:30b`. **Settings → LLM Provider → Ollama** shows whether Lamproom reaches it.
2. On the **Ollama** tab of **Settings → Agents → OpenCode models**, tick the model. Only local models that take tools are offered: embedding models, and Ollama's cloud models (which run on ollama.com), are left out.
3. Name it `ollama/<name:tag>`, exactly as `ollama list` shows it.

Lamproom uses only Ollama on this machine, at `OLLAMA_HOST` (default `127.0.0.1:11434`); an address elsewhere is refused. Sandboxed steps reach it as `host.docker.internal`, so Ollama can stay on 127.0.0.1. If Ollama does not answer when a run starts, its local steps are refused: `Ollama does not answer on …; start it, then run again`. A local run costs $0, so only `limits.max_turns` or a timeout stops it.

A small context window **warns** but never refuses: below 32,768 tokens, `<model> runs with a <n>-token window, which an agent can outgrow; set num_ctx on the model, or OLLAMA_CONTEXT_LENGTH`. Lamproom reads the window from the model's `num_ctx`, else `OLLAMA_CONTEXT_LENGTH`, else from Ollama while the model is loaded. When none of those says, Ollama picks a default from the machine's memory that Lamproom cannot see: the page shows *default*, and nothing warns. On a machine with little memory that default can be 4,096 tokens, so set `num_ctx` on the model there. On OpenCode, an allow entry that globs to any shell command (`*`, `b*`, `Bash(?*)`) needs `permissions.allow_unrestricted_shell: true`.

To mix providers in one flow, set `adapter` per step in a `lr-run-flow` recipe. Each agent step is one `lr-run-agent` run, and `defaults` supplies the shared keys:

```yaml
budget_usd: 5
defaults: { adapter: claude-code, class: standard, limits: { max_turns: 30 } }   # the profile in use picks the model
steps:
  tests:
    adapter: opencode              # a second provider in the same flow
    model: openrouter/deepseek/deepseek-v4.1-flash   # model: names a model directly, in place of class:
    prompt: prompts/tests.md
```

In a flow, a step asks for a **class** (`deep`, `standard` or `fast`) rather than a model. The profile in use (`quality`, `balanced` or `budget`), set under **Settings → Agents → Model classes**, gives the class a model and an effort level for each agent CLI. A step that names neither `class:` nor `model:`, here or in `defaults`, gets `standard`. `class:` may sit in `defaults`; `effort:` on a step wins over the table's. To pin one model, write `model:` instead of `class:`; `--check` then warns that the step names a model directly. A step cannot set both. A class with no model for that CLI in the profile, or an effort the model does not take

From the repo root, run it with `pnpm lr-run-flow --folder proj --task task.md flows/delivery.yaml`, or check it first with `pnpm lr-run-flow --check flows/delivery.yaml`. Each agent run may spend only what is left of the flow's `budget_usd`; the provider stops the run at that cap. For routes, gates, and resuming, see [Flow Design](#flow-design) and [Execution](#execution).

Lamproom's own flows are in `flows/`, and each file opens with a comment that says what it does and when to use it. **Start** on a card fills in the flow for the card's type, else the project's default flow; a new software project runs `feature` for tasks and `bugfix` for bugs when the flows folder has them. To run another, pick it in **New run**.

To add a provider, follow the acceptance test from the design:

1. Implement `AgentProvider` under `adapters/src/agent/<name>/`: the option mapping, the stream parser, session resume, and the `capabilities` set.
2. Record a native stream and write the parser tests against it.
3. Translate the provider's tool names onto the Claude names that `checkToolCall` (`core/src/guard.ts`) knows, and pass the folder the shell is in. If you skip this step, the guard allows everything.
4. Construct the provider in the composition root. As built, that is `defaultProvider` in `cli/src/run.ts`.
5. Repeat by hand the port promises that the real adapters keep: exit code `130` on stop, `127` on a missing binary, `pid` of `-1` when nothing spawned, and `sessionId` that rejects when no id arrives. No shared conformance suite exists.

### Limits and status

- **Built (2026-10-18, fixed 2026-10-22):** the port, the Claude Code and OpenCode adapters, Replay, `lr-run-agent`, and the ask-user shim. The decisions behind the 2026-10-22 fixes are open to Alex's review.
- **Built (2026-10-23):** `lr-run-flow`, which runs several agent and shell steps as one flow. It is a terminal stand-in for the runner.
- **Not built:** the runner, job queue, database (`runs`, `run_events`), the designed run routes over `run_events` (the app's `app/api/runs/` routes read `lr-run-flow`'s run folders instead), `PricingService`, `SpecTransform`, and context-replay for resume. Draft mode is built without a transform: a project setting that puts every AI step on OpenCode with OpenRouter's free router (2026-11-30).
- **Capability negotiation is almost all design.** Only park and resume (`resume_fork`) and the plan-usage view (`plan_usage`) read `provider.capabilities`. Claude Code declares all twelve flags and OpenCode the first eleven, although OpenCode honours several in part: `plugins` mounts only `<dir>/skills`, `partial_stream` emits one `usage` event per step, and the adapter enforces `budget_cap` itself and never trips on an unpriced model.
- **Built (2026-11-13):** approved OpenCode models and a saved OpenRouter key. **Built (2026-11-15):** Ollama on this machine as a second source, local models only. Only OpenRouter and Ollama models can be approved, so an OpenCode step on another provider is refused.
- **No shared logical model vocabulary.** The Claude adapter passes aliases through as written. `lr-run-agent` builds OpenCode with an empty `models` table, so OpenCode needs `providerID/modelID`.
- **The neutral vocabulary is Claude Code's.** `toolPolicy` entries and the six `PermissionMode` values are Claude's; OpenCode emulates them, and a pattern can match on one provider and not the other.
- **Guards have gaps.** Only file-edit tools and recursive `rm` are checked against paths; Claude's `Monitor` tool is checked like `Bash`. Any other permitted shell command can write anywhere, and a script, `eval`, or `git clean` gets around the `rm` rule.
- **Sandboxing.** The provider notes (2026-10-22) predate the sandbox runtimes and say only the host `ExecHost` tier exists. Since 2026-10-24, `lr-run-flow` sets `RunSpec.exec` from a flow-level `sandbox` key (`runtime: docker` or `opensandbox`); see [Sandboxing](#sandboxing).
- **Codex is designed, not built.** `codex` is only a name in `ProviderId`. Whether OpenCode is in v1, and whether Codex is still next, is undecided (open question #38).
- **Exit classification is crude.** Claude's rate-limit report becomes a `plan` event, but it has no retry records and nothing classifies a run that hit a plan limit; OpenCode's retry status is surfaced as a `warning` event, but no adapter classifies the failure. A signal kill shows as exit code `1`, so a future runner has to match `error` text to classify failures.

### Related notes

- [[Agent Providers Index|Map of every Agent Providers note]]
- [[Normalized Event Envelope|The ten event kinds and where each comes from]]
- [[Capability Negotiation|Designed graceful degradation per missing capability]]
- [[Adding A Provider|The acceptance test for a new adapter]]
- [[Agent Providers Open Questions|Where the sources disagree or leave a gap]]

## Capability Library

The Capability Library is one app-wide library of Claude plugins, at `/library`. You install a plugin from a git URL, and any step in any flow names its skills as `/<plugin>:<skill>`, with no path. Built on 2026-12-06 as a skills-only slice of the 2026-10-15 design ([[Capability Library Decisions]]). Agents, seeded skills, bundle packs and provider packs aren't built.

### Key concepts

| Term | Meaning |
|---|---|
| Plugin | The unit of install: one git repository at one commit. Its skills are installed, updated and removed together. |
| Skill | A packaged instruction, described by a `SKILL.md`. A step invokes it fully qualified as `/<plugin>:<skill>`, so two plugins can both ship `code-review`. |
| Library store | `<data>/skills/<plugin>/<commit>/`: one folder per installed commit, for the whole app. `<data>` is `LAMPROOM_DATA_DIR`, else `data/` in the app's folder. |
| `plugins` table | One row per plugin in `lamproom.db`: its name, URL, installed commit, and the remote's HEAD at the last check. Skills are read from the plugin's files whenever they're shown, never stored. |
| Used by | The steps of the recipes in the flows folder whose `skill:` names the plugin. A recipe's `defaults.skill` counts once, as step `defaults`. |
| Amber | A mark on a plugin that ships `hooks/` or `.mcp.json`, and on a skill whose `allowed-tools` names `Bash`, `WebFetch` or `WebSearch`. It informs; it blocks nothing. |

### How it works

You install in two moves, so nothing reaches the library before you confirm.

1. **Preview.** The host clones the remote's default branch one commit deep into `<data>/skills/_staging/<uuid>/`, records the commit and deletes `.git`. The plugin's name is the `name` in `.claude-plugin/plugin.json`, else the URL's last part without `.git`, in lowercase, with any other character turned into `-`. The preview lists every skill with its description, its tools and its `SKILL.md`.
2. **Confirm.** The checkout moves to `<plugin>/<commit>/` and the row is written. Close the dialog instead and nothing reaches the library. A preview lasts an hour: after that it can't be confirmed, and the next preview or confirm deletes it from `_staging`.

A preview of an installed plugin from its own URL is an *update*; a trailing `/` on either URL makes no difference. It also lists the skills the new commit adds and drops. An update moves the row to the new commit. Then it deletes the plugin's older commit folders that no unfinished run in the app's runs folder names, and keeps the rest until a later update, because a run that mounted one may still be going.

git never waits for you. It runs with no terminal prompt, ssh in batch mode (no passphrase or host-key question, so an ssh key has to be in your agent), and a timeout on every call. A failure reports git's reason, or ssh's own when ssh failed.

The preview refuses, and leaves nothing behind:

- A URL that isn't `https://`, `ssh://`, `file:///`, or written `git@host:path`. Git's other transports can run commands, and plain `http` can be changed on the way.
- A repository that holds a link leading out of it. Links inside the repository are allowed, and the check never follows them.
- A plugin with no skill: each lives in `skills/<name>/SKILL.md`, or in a skills folder that `plugin.json` names.
- A `plugin.json` that isn't JSON.
- A `plugin.json` name with anything but lowercase letters, digits, `-` and `_`, and the name `local`, which a step's `skills:` folders use.
- A name already installed from another URL (`409`).

Confirm refuses an update that drops a skill or command a step uses, under any name the step's check accepts (a skill's folder or its `name:`), a plugin whose name another URL took after your preview (`409`), and a stale preview: one whose plugin another tab or `lr-library` installed, updated or removed after the fetch (`409`). The checks and the write are one database transaction, so two confirms can't both pass. After a refusal the preview is used up: fetch again.

### Use in a step

A step names a library skill as `skill: /<plugin>:<skill>`:

```yaml
steps:
  review: { prompt: prompts/review.md, skill: /grill-me:grill-me }
```

When the step's `plugins:` list holds no plugin of that name, the check asks the library. If the plugin is installed, its commit folder is mounted like a `plugins:` folder and the skill must be in it. If it isn't, the check refuses the step: `no plugin "x" in plugins: or in the library; install it on the Library page`. A folder in `plugins:` wins over the library. A bare `/name` and `/local:<name>` mean a `skills:` folder, and the library is never asked for `local`. The flow designer's **Skill** field suggests every installed skill as `/<plugin>:<skill>` and links to the Library page. Every check asks the library: `lr-run-flow`, `lr-run-agent`, the flow designer and the run sheet.

A run pins what it resolved. `flow.json` keeps each step's plugin folders as absolute paths, and `--resume` never reads the recipe again, so a run that started before an update keeps its commit to the end. Where the folder is mounted depends on the runtime:

| Runtime | The plugin folder |
|---|---|
| Host | The agent reads it where it is. |
| Docker | Mounted read-only at its own path. The data folder stays hidden behind a tmpfs, and the deeper mount shows through it. |
| OpenSandbox | Copied into the box, like a `plugins:` folder. |

Your project's trust decides where a step runs, and a plugin's hooks run as the agent does. In a Trusted project that is on this machine, so read the amber marks before you install. Plugin MCP servers don't start, whatever the plugin ships. A plugin's tool that a flow's `permissions.allow` names runs without asking, in a Trusted project too: naming it is the flow author's yes.

### Configure and use

Open **Library** in the app-wide rail. The top bar counts plugins and skills and holds **Check for updates** and **+ Install from git**. The rail lists a plugin per row with a dot: amber for *update available*, solid for *in use*, hollow for *used by nothing*. The detail shows the source, the commit, each skill and *Used by*.

To install a plugin, do the following:

1. Click **+ Install from git**, paste a URL, and click **Fetch**. It takes the remote's default branch only.
2. Read what the preview found: the name, the commit, and every skill as `/<plugin>:<skill>`, with its tools and amber marks.
3. Click **Install `<name>`**, or close the dialog and nothing reaches the library.

To update a plugin, do the following:

1. Click **Check for updates**. It runs one `git ls-remote` per plugin. Nothing polls, and an unreachable remote's reason shows against its plugin.
2. On a plugin with an amber dot, click **Update to `<commit>`**, and read the skills it adds and drops.
3. Confirm. Lamproom refuses the update (`409`) when the new commit drops a skill or command that a step uses.

To remove a plugin, click **Remove** and confirm. The button stays disabled while any step uses the plugin. Lamproom also refuses (`409`) while an unfinished run in the app's runs folder has the plugin's folder mounted. A stopped or crashed run is paused, and still counts: a resume mounts the folder again. Resume it to the end, or delete its run folder if you won't. A run that has ended is never affected.

The routes under `/api/library` are in [[Capability Library API And Routes]]. The store on disk:

```
<data>/skills/
├── _staging/<uuid>/        # one preview, deleted on confirm, or by the next preview or confirm once it is an hour old
└── lr-dependency-audit/
    ├── b62f10d…/           # installed commit
    └── 9c41e07…/           # older commit, kept after an update while an unfinished run names it
```

### Limits and status

- **Built (2026-12-06):** the store, the `plugins` table, install, update and remove with their refusals, update checks, used-by, the `/library` page, the `/api/library` routes, the check of `/<plugin>:<skill>` in every runner, and the designer's Skill suggestions.
- **Skills only.** There are no agents, seeded skills, bundle packs or provider packs. A step's role stays its inline `system_prompt`, and a step mounts only the plugin its `skill:` names.
- **Old commit folders go only at the next update.** A folder an unfinished run kept stays until the plugin updates again, and a run in a folder `LAMPROOM_RUNS_DIR` names doesn't keep one.
- **Used by is partial.** It sees only the recipes in the flows folder, not recipes elsewhere on disk, and the runs in the app's runs folder, not runs in a folder `LAMPROOM_RUNS_DIR` names.
- **One kind of URL.** Any git URL over https, ssh or `file:///`, at the remote's default branch. There's no branch, tag or subfolder, and a repository whose only skill is a `SKILL.md` at its root doesn't install.
- **Plugin MCP servers don't start.** The Claude Code adapter sets `strictMcpConfig: true`, and OpenCode mounts only a plugin's `skills/` folder.
- **Stand-in kept:** `lr-run-agent` and each agent step of `lr-run-flow` build their runs from the YAML. Their `plugins:` folders become `plugin_dir` packs, and their `skills:` folders are copied into a temporary plugin named `local`, so `/name` becomes `/local:name`.
- **Built (2026-10-18):** the Claude Code adapter passes each `plugin_dir` to the Agent SDK's `plugins` option and fails a run whose plugin doesn't load. A live test confirmed `/<plugin>:<slug>` invokes headless.
- **Provider scope:** OpenCode reads a plugin's skills, so it needs no pack format of its own. Provider packs and Codex are deferred.
- **Left for later:** [[Deferred Work#Skills library]].

### Related notes

- [[Capability Library Decisions|The design decisions, and what shipped as written]]
- [[Capability Library Screen|The /library page]]
- [[Capability Library API And Routes|The /api/library routes]]
- [[Capability Versus Provider Pack|Capability versus provider pack: the core split]]
- [[Capabilities In Flows|How steps reference skills and agents]]
- [[Capability Tools And Egress|Network tools and the egress allowlist]]
- [[Capability Library Open Questions|Open questions about the library]]

## Sandboxing

Sandboxing runs agent and shell steps inside a security boundary, a container or a remote box, instead of directly on your machine. Agents run headless and read untrusted content, so a prompt injection can redirect them; a sandbox limits what they can reach. It has no screen of its own: it sits under the runner as the `ExecHost` port, and the project's isolation setting decides it, which a flow-level `sandbox:` key can only make stricter.

### Key concepts

| Term | Meaning |
|---|---|
| Isolation tier | How strong the boundary is. The design defines `IsolationTier = 'host' \| 'container' \| 'gvisor' \| 'microvm'`, weakest to strongest. lr-run-flow builds four: no sandbox (host), `runtime: docker`, `runtime: opensandbox`, and Docker under gVisor, which only an Untrusted project gets. No microVM tier exists. The project's trust picks the floor (host for Trusted, Docker for Normal, gVisor for Untrusted). |
| `ExecHost` | The port that decides *where* a process runs, independent of *which* provider runs it. A provider builds the command; the `ExecHost` spawns it. That makes any provider work at any tier ("2×N, not N×M"). |
| `SandboxProfile` | The settings an `ExecHost` applies: `tier`, `image`, `egressAllow`, `limits`, `mounts`, `env` (the names of this machine's variables the process gets, never their values), and `nonRoot`. |
| Egress allowlist | The outbound hosts a sandbox can reach; everything else is denied. The load-bearing control: prompt injection can't change what the firewall permits. |
| Credential injection | The box holds a fake key; a proxy outside swaps in the real one on requests to the provider's host, so the environment holds nothing worth stealing. |
| The box | One OpenSandbox sandbox that holds a whole flow run. lr-run-flow stays on the host and drives the box through a relay. |
| `changes.patch` | The diff an OpenSandbox run writes to its run folder at the end. Your folder is never edited; you review the patch and apply it. |
| Permission gate | The design rule that `bypassPermissions` is allowed only on a sandbox tier. Not built as designed; see the limits that close this section. |
| In-agent guards | Checks inside the agent that deny out-of-scope tool calls, such as writes outside the write roots or `git push`. |

### How it works

A run must start in a folder a Lamproom project owns, and the project's trust decides the sandbox (`cli/src/isolation.ts`): Trusted with no `sandbox:` key leaves `RunSpec.exec` unset, so both provider adapters spawn on the host with `hostExecHost` (`adapters/src/exec/host.ts`), a shell check is a plain host process, and an agent's file edits and shell commands ask you first (a plugin's tool the flow allows by name does not ask). A Trusted agent runs as you, so it can answer your questions too, and only a sandbox stops it, as long as nothing on this machine runs a `.git` the box planted in the worktree (a run with Docker boxes warns, as it ends, about each `.git` a box left in its folder, `-- warning: <path>/.git was not made by git for <repo>: …`, but doesn't remove it; a submodule's passes; 2026-12-14). **Allow from now on** saves a shell rule for a command prefix such as `pnpm test`, and the rule covers that prefix only when every word after it is plain: no option (a word starting with `-`), no force or delete refspec (a word starting with `+` or `:`), no `NAME=value`, and no quotes, braces, globs, `~`, `$`, backslash or backtick. git's `config`, `submodule`, `bisect`, `filter-branch`, `difftool` and `mergetool` are never saved. Trusted means trusted: with **every file edit** allowed and a saved command, an agent can edit `package.json` and run it, so grant both only to a project you would let the agent run commands in. Normal with no key runs `{ runtime: docker, image: lamproom:cli }`. Untrusted runs Docker under gVisor, or is refused. A flow's own `sandbox:` key replaces the default when it is as strong. Whenever there is a sandbox, lr-run-flow (`cli/src/flow-exec.ts`) sets `spec.exec` for every agent run and sends shell checks through the same `ExecHost`. 
```mermaid
flowchart LR
  RF["lr-run-flow (host)"] -->|"RunSpec.exec"| EH["ExecHost"]
  EH --> H["host: child process"]
  EH --> D["docker: one container per step run"]
  EH --> O["opensandbox: one box per flow run"]
```

The three levels behave differently:

| | Trusted, no `sandbox:` | `runtime: docker` (default; Normal's too) | `runtime: opensandbox` |
|---|---|---|---|
| Where steps run | Host | One `docker run --rm` container per step run | One box per flow run |
| Network | Open | Agent containers on the run's internal network, out only through its egress proxy (model APIs plus `egress`, `[]` by default); check containers `--network none` | Deny by default, plus the `egress` allowlist |
| Keys | Host environment | Fakes of the two agent credentials; the proxy adds the real values. Any other `sandbox.env` name goes in as it is, agent containers only | Fakes in the box; the real values are injected outside |
| Your folder | Edited in place | Bind-mounted, edited in place | Untouched; the run ends with `changes.patch` |

Under `runtime: docker`, every container runs as uid 1000 with `--read-only`, a tmpfs `/tmp`, `--cap-drop ALL`, `--security-opt no-new-privileges`, and `--pids-limit 512` (`adapters/src/exec/docker.ts`). The run's temp folder and the artifacts folder are mounted read-write. Lamproom's `packages/` and `node_modules/`, the step's plugin folders and the project's git dir are mounted read-only, each at its host path. The run folder and the rest of Lamproom's repo are not mounted, and a box never sees the runs folder, even when the project's folder holds it. A Unix socket can't cross Docker Desktop's VM, so the `ask_user` shim reaches the broker over TCP: `LAMPROOM_ASK_SOCKET` is `host.docker.internal:<port>`, and a per-run `LAMPROOM_ASK_TOKEN` authenticates it. An `app: true` step runs in the same kind of box, offline, with the same read-only mounts of Lamproom's `packages/` and `node_modules/`, which hold the app check; a flow's own `sandbox.image` needs Node 22.18 or later to run it, as it does for the shim.

Under `runtime: opensandbox`, `flow-run.ts` drives one box (`adapters/src/exec/opensandbox/box.ts`) through these stages:

1. Run the usual host checks: folder lock, clean tree, and run folder.
2. Create the box from `image` with `networkPolicy.defaultAction: 'deny'` and one allow rule per `egress` host, turn on the credential proxy, and create a `bearer` vault binding for each credential set on the host. A credential that isn't set prints `-- warning: sandbox: <NAME> is not set; steps that need it will fail`.
3. Upload `git archive HEAD` of your folder, unpack it at the folder's own absolute path, commit it, and tag it `lamproom-base`.
4. Start `relay.cjs` as uid 1000 with a random 192-bit token, and save `{ id, token }` to `sandbox.json` (mode 0600) so `--resume` can find the box.
5. Run each step through the relay: one HTTP-upgrade connection per process, carrying framed stdio. Artifacts go in before every process; an agent step's outputs and verdict come back after it.
6. End the run. If the run ends `done` or `failed`, lr-run-flow writes `git diff --binary` against `lamproom-base` to `<run folder>/changes.patch` and kills the box. If the run is `paused` or `stopped`, lr-run-flow keeps the box (24 h TTL) for `--resume`.

The box can't dial the host: questions reach the host broker through a reverse tunnel on the relay.

### Configure and use

To run a flow in OpenSandbox, follow these steps:

1. Set up the server and images as described in `docker/README.md`, section 3. Give the server an `api_key`, set `publish_host = "127.0.0.1"`, and set `[egress] mode = "dns+nft"`, because the credential vault refuses DNS-only mode.
2. Add a flow-level `sandbox:` key. Steps don't take a `sandbox` key; a per-step one fails as `unknown key`.

   ```yaml
   budget_usd: 1
   sandbox: { runtime: opensandbox, image: lamproom:sandbox }
   steps:
     implement: { adapter: claude-code, class: standard, prompt: implement.md, produces: [notes] }
     check: { shell: pnpm test, produces: [check_output] }
   edges:
     - { from: implement, to: check }
   ```

3. Export the server address and the real credentials on the host, run the flow, and apply the patch after you review it:

   ```sh
   export OPENSANDBOX_DOMAIN=127.0.0.1:8080 OPENSANDBOX_API_KEY=<server api_key>
   export CLAUDE_CODE_OAUTH_TOKEN=<from claude setup-token> OPENROUTER_API_KEY=<key>
   pnpm lr-run-flow --folder ~/code/app --task task.md flow.yaml
   git -C ~/code/app apply "$PWD/runs/<run>/changes.patch"
   ```

   Replace `<server api_key>` with the server's `api_key`, and `<run>` with the run folder's name. Run the last command from the folder you started `lr-run-flow` in; at the end of the run, `lr-run-flow` prints the exact `git apply` command with the patch's absolute path.

To control what the box can reach, set `sandbox.egress`. It defaults to the API hosts of the steps' adapters: `api.anthropic.com` for a `claude-code` step, `openrouter.ai` for an `opencode` step whose model starts with `openrouter/`, and `host.docker.internal` (this machine, where Ollama runs) for one whose model starts with `ollama/`. An explicit list replaces the defaults, so add `registry.npmjs.org` if a step installs packages. Entries are host names or `*.domain`; an IP address is an error.

To choose which keys are injected, set `sandbox.credentials`. Only `CLAUDE_CODE_OAUTH_TOKEN` and `OPENROUTER_API_KEY` are accepted.

To unblock a denied host during an OpenSandbox run, answer the **run failed** or escalation gate at the terminal prompt `Host to allow before the retry`, or on the runs page if you started the run with `--page`. On the page, enter the host in the host field, or click **Use <host>** for the host the failed run most likely needed, and then click **Allow host & retry**. The page never fills it in for you: the agent wrote the output that names the host, so check it's a host you expect the step to need. The live box can reach the host at once, and lr-run-flow adds it to `sandbox.egress` in the run's `flow.json`, never to the recipe.

A Normal project already runs each step in a local container (`lamproom:cli`, or the project's own image: see *Project box images* below) with no `sandbox:` key. To choose the image or the variables yourself, or to run a Trusted project's steps in one, set `sandbox: { runtime: docker }` with an `image`, and list in `env` the variables agent containers need. `credentials` is an error under Docker, and `env` is an error under OpenSandbox. Docker takes `egress` too: the hosts agents may reach besides their model APIs, `[]` by default. A Docker run starts its own egress proxy, and agent containers hold fakes of the two credentials, one set for each step run. The proxy counts what each model call costs against the budget. The proxy runs in `lamproom:cli` (or `LAMPROOM_IMAGE`) whatever `image` names, so a flow with an agent step needs that image too: without it, the start is refused with `the egress proxy: no image lamproom:cli; …`. For each other name in `env`, `--check` and every start print `-- warning: sandbox: <NAME> goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY`. Under OpenSandbox, they print `-- warning: sandbox: agents' edits stay in the sandbox; the run ends with changes.patch to review`.

### Limits and status

- **Built 2026-10-24, corrected 2026-11-10:** `runtime: docker` (per-step-run containers, hardened as described earlier in this section) and `runtime: opensandbox` (one box per run, egress allowlist, credential vault, `changes.patch`). The flow's key is optional and set once per flow; without it the project's tier applies. `flow.json` pins the tier in `config.sandbox` and `config.isolation`, and the run page shows it.
- **Docker's egress proxy (built 2026-12-06).** Lamproom's own proxy, one per run, on an internal network. Agent containers hold fakes; the proxy adds the real keys, lets out only the allowed hosts, and counts the spend of every model call: once the flow's budget or the project's cap is spent, it refuses further model calls. An agent waiting on a question may still spend during its park grace to save its place. Not counted this way: a Trusted run on this machine, an OpenSandbox run, Ollama (it is free), and a box that holds a real key of its own.
- **Permission gate not built as designed.** No tier relaxes the refusal: on every tier, `bypassPermissions`, `auto`, or an unrestricted shell allow entry is refused unless the step sets `permissions.allow_unrestricted_shell: true`. `permissions.mode` defaults to `acceptEdits`.
- **Project box images (built 2026-12-16).** A Normal project's boxes need not be `lamproom:cli`. At run start the image is the first of: the flow's own `sandbox.image`; `sandbox.image` in the repo's `.lamproom.yaml` (Settings → Sandbox, **Box image**); the image Lamproom maps from the analysis's `toolchains` (a fixed table in `packages/cli/src/box-image.ts`: `python:<v>-slim`, `mcr.microsoft.com/dotnet/sdk:<v>`, `rust:<v>-slim`, `golang:<v>`, `eclipse-temurin:<v>-jdk`, `gcc:14` whatever the version; a bare .NET `8` is `sdk:8.0`; the analyst never names an image); else `lamproom:cli`. An override of `lamproom:cli` itself means no project image. A shell step, an AI step and the app check all run in it, and the log says which: `-- box image: python:3.12-slim (from .lamproom.yaml)`, or `(for Python 3.12, from pyproject.toml)` when the analysis chose it. The tier is pinned in `flow.json` with the image, so `--resume` keeps the image the run began with, not a newer one. The flags don't change: `--cap-drop ALL`, `no-new-privileges`, `--read-only`, user `1000:1000`, the proxy's egress. The image's own entrypoint, user and `HOME` are ignored.
  - **The kit.** Lamproom's own programs (Node 24, git, ripgrep, `claude`, `opencode`, the ask shim's runtime) come from `lamproom:kit`, mounted read-only at `/opt/lrkit`, so the image needs nothing of Lamproom's and works on glibc and Alpine alike. Build it once with `docker build -f docker/kit.Dockerfile -t lamproom:kit .`. The image's `PATH` comes first and the kit's last, so a project on `node:20` gets its own Node 20 in the agent's shell while Lamproom's programs still run on the kit's Node 24. An image with no `PATH` gets Docker's default plus the kit. The mount needs Docker 28 or later; an older Docker, or a missing image or kit, or an image for the other CPU architecture, refuses the run at its start with the reason, never falls back to `lamproom:cli`. A missing image is pulled at the start; the log says `-- still pulling <image> (Ns)` every 15 s, so a start from the app isn't given up on while it lasts.
  - **The project home.** Every Docker box of one project mounts `<data>/homes/<project id>` at `/home/lamproom` as its `HOME`, so caches (`~/.cache`, `~/.cargo`, `~/.nuget`) survive between steps and runs, and two runs at once share it; nothing locks or wipes it. `CARGO_HOME` and `GOPATH` point into it (`~/.cargo`, `~/go`), as the rust and golang images keep theirs on the read-only root. The agents' own state (`~/.claude`, `~/.config/opencode`, `~/.local/share/opencode`, `~/.local/state/opencode`, and the caches `~/.cache/opencode` and `~/.cache/claude-cli-nodejs`, which hold code the agents load) is a fresh tmpfs in each box, and `CLAUDE_CONFIG_DIR` points inside it. `lr-project remove --purge` deletes the home.
  - **What is refused.** An Untrusted project with a project image (gVisor with image mounts is untested). A flow with its own `sandbox:` key, OpenSandbox included, keeps its own image and ignores the project's. A Trusted run on this machine ignores the image. `lr-doctor`'s `docker.image` and `docker.version` checks look at the kit, the project images and Docker 28; a project image not pulled yet passes, as the first run pulls it.
- **Resource limits.** Memory and CPUs are the project's, set in `.lamproom.yaml` in the repo, never in a flow. Docker caps every container at 512 processes and, when the project file sets no memory, at a quarter of Docker's memory. OpenSandbox uses the SDK's defaults, 1 CPU and 2 GiB, unless the project file sets them. `timeout_minutes` is the wall clock: 30 minutes by default for a shell step, none for an agent step, except in a draft run, where an agent step gets 30 minutes too. A step's own `timeout_minutes` always wins. No mapping from `max_turns` or `max_budget_usd` to physical limits exists.
- **OpenSandbox limits.** The box holds only the last commit (no `node_modules`, submodules, or LFS objects), so install dependencies in a first shell step. Shell steps share the agents' allowlist. Anyone who can call the server can run root commands in the box.
- **Failure handling.** A sandboxed shell check that exits 125 is a setup failure (*"exit code 125: the sandbox could not start the command"*) and opens a **run failed** gate. The 2026-11-10 Docker fixes are tested only without a Docker daemon.
- **Built 2026-11-13:** the project's trust is the floor (Trusted: the machine with approvals; Normal: Docker; Untrusted: Docker under gVisor, refused where Docker has no `runsc`), and a run outside every project is refused. `--resume` first refuses a `flow.json` that does not match its signature (`flow.json.sig`, an HMAC under `<data>/run-key`), so any edit to it, or a run paused before runs were signed, is refused with *start the flow again*; it then works the isolation out again from the project's current trust and refuses if it changed. Untrusted boxes get only the agents' credentials, never the flow's `sandbox.env`.
- **Design only:** the `microvm` tier, `settings.sandbox_profile`, a per-step override, the `lamproom-runner` image, and an injection scan over artifacts.
- **Residual risk, by design:** a hardened sandbox *"cannot stop a malicious repo from exfiltrating whatever is inside the sandbox … to whatever the allowlist permits."* Run trusted repos, keep the allowlist tight, and mount no host secrets. Plain containers also share the host kernel.

### Related notes

- [[Sandboxing Open Questions|Every gap and contradiction in the sources]]

## Workspace preview

Before you land a task, you can start its workspace's app and click through it in your browser. **Preview** on the Workspaces page, or `pnpm lr-workspace preview <task id>`, starts the app from the task's workspace and gives you a link on `127.0.0.1`. It works for any language the project's box image has. The app gets the project's secrets as environment variables, so it can reach a database you already run.

### Key concepts

| Term | Meaning |
|---|---|
| App command | The command that starts the app, such as `pnpm dev --port $PORT`. It serves on the port in `$PORT`. It is `app:` in the repo's `.lamproom.yaml`, the same command an `app: true` step runs. |
| Secret | An environment variable the project keeps for its previews, such as `DATABASE_URL`. Lamproom keeps it in `secrets.json` in the data folder, which only you can read. |
| Preview | One task workspace's app, running in the background until you stop it. One preview a workspace; several workspaces can each have one, each on its own port. |

### Set the app command

Usually you don't: when the project's analysis finds a command that starts the app, runs and previews use it as it is, with no Accept, and the same goes for the check command it finds. The analysis card on the Overview shows each one as **in use**.

To use another command, open the project's **Settings → General**, where the analysis's command shows greyed in **App command** (or **Check command**), and type yours. Lamproom saves it in the repo's `.lamproom.yaml` and commits it on the base branch; it then overrides the analysis's, and the card says **overridden**. Clear the field to go back to the analysis's. The network hosts the analysis finds still wait for **Accept**, because they open the sandbox to more of the network.

A preview reads `app:` from the workspace's own `.lamproom.yaml`, so it shows the app as it would land. When that file has none, it uses the base branch's, so a workspace cut before you set the command can still preview. The sandbox settings and the Network list always come from the base branch, as for runs, so a task's branch can't widen what its preview may reach.

### Set secrets

Open the project's **Settings → Secrets**. Type a name and a value and click **Add**. A saved secret shows its name and *set*; Lamproom never sends its value back to the page. To change one, type a new value beside it and click **Replace**. To remove one, click its delete button. From a terminal, use `pnpm lr-project secret`:

```
echo -n 'postgres://me@db.local/app' | pnpm lr-project secret set my-app DATABASE_URL
pnpm lr-project secret list my-app
pnpm lr-project secret unset my-app DATABASE_URL
```

`set` reads the value from standard input, never from an argument, so it isn't in the process list. An `echo` you type is still in your shell history; to keep it out, give the value from a file: `pnpm lr-project secret set my-app DATABASE_URL < db-url.txt`.

- **Names:** letters, digits and `_`, not starting with a digit, at most 64 characters. Lamproom refuses a name the preview sets itself: `PATH`, `HOME`, `PORT`, `SHELL`, `CLAUDE_CONFIG_DIR`, the proxy's `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` in any case, the variables of Lamproom's kit and the box's home, and anything starting with `LAMPROOM_`. It also refuses anything starting with `DOCKER_`, in any case, because such a variable would steer the Docker client that starts the box, and `__proto__`.
- **Values:** 1 to 8192 characters, with no NUL.
- **Who gets them:** only the app of a preview, on every trust level, Untrusted included. Lamproom never gives them to agent steps. An app can still write its own environment into a file in the workspace or the project's home; a later agent step can read that file, and a run's commit can take it. Lamproom passes them by name, so a value is never on a command line, in the preview's state file or in what Lamproom writes to its log, nor in a run folder. If the app prints one, it is in the app's output, which the log holds.
- **What the app can reach with them:** every host on the project's **Network** list. In a box, that list is the only way out.

Removing the project forgets its secrets.

### Start, open and stop a preview

On the **Workspaces** page, each task's row has **Preview**:

1. Click **Preview**. The row shows a blinking square, *starting…*, and the app's last line of output.
2. When the app answers, the row shows the link. Click it to open the app in a new tab.
3. Click **Stop** when you are done. If the app left files that Git sees in the workspace, the row says how many. Landing refuses a workspace with uncommitted files, so commit them or delete them first. If the preview hasn't stopped after 10 seconds, the row says so; click **Stop** again.

If the app exits, or doesn't answer within 5 minutes, the row shows *failed* and why, such as `the app exited (1)`. Click **Log** for the last 80 lines of the app's output, and **Preview again** to start over.

**Preview** is greyed out while a run is using the workspace, and when the project has no app command; then the row links to Settings → General.

From a terminal, `pnpm lr-workspace preview <task id>` starts the preview, waits up to a minute and prints the link. `--stop` stops it; if the preview hasn't stopped after 10 seconds, it says so and exits 1, and you run it again. See [lr-workspace](#command-line--lr-workspace).

A preview stops by itself when:

- you land or clean up the workspace. This happens even when the land is then refused.
- a run starts or resumes in the workspace. The run's log says `-- stopped the preview of task <id>: a run uses the workspace`, and when the app left files that Git sees, how many: the run's first commit takes them. A run and a preview never share a workspace, because a step commits every file in it, the preview's build output too. If the preview hasn't stopped after 10 seconds, the run refuses to start: stop the preview, then start the run again.
- you remove the project.
- you quit the desktop app that started it. A preview started from a terminal or by `pnpm dev` keeps going until you stop it.

### Where the app runs

- **Normal and Untrusted projects:** in a box, built like a run's step box: the project's image, Lamproom's kit, the project's home, its memory and CPU limits, and gVisor for Untrusted. The task's workspace is mounted read-write, so the app can write caches and build output; nothing else of your Mac is. The box gets its own proxy, which lets it reach the hosts on the Network list and nothing else. It has no AI credentials. Inside the box, Lamproom forwards to the app's port, so an app that listens only on `localhost` works without a `--host 0.0.0.0` flag. The link is a relay on `127.0.0.1` that answers only requests addressed to `127.0.0.1:<port>` or `localhost:<port>`, and refuses any other name with `403`, so another website can't read the app through your browser.
- **Trusted projects:** on your Mac, as their runs are, with `PORT` set to a free port and `HOST=127.0.0.1`. `HOST` is only a hint: a dev server that ignores it may listen on every address of your Mac. The link is a relay on `127.0.0.1` that answers only to `127.0.0.1` and `localhost`, so a website can't read the app through it. The app's own port isn't guarded: a dev server that ignores `HOST` listens on every address of your Mac, and anything that can reach that port reaches an app holding your secrets.

A preview's state and the app's output are in `previews/<project id>/<task id>.json` and `.log` in the data folder. If the preview's background process is killed outright, the next look at the preview (the page, or `lr-workspace preview`) removes its box, proxy and network. A Trusted project's app has no box: it keeps running on your Mac, so stop it yourself.

### Limits and status

- **Built (2026-12-17):** the Preview button on the Workspaces page, `lr-workspace preview`, Settings → Secrets and `lr-project secret`, the App command field and the analysis's proposal.
- **No live reload.** The proxy doesn't pass websockets, so a dev server's live reload doesn't work. To see a change, stop the preview and start it again.
- **No services beside the app.** A preview uses a database you already run: put its address in a secret and its host on the Network list.
- **Only task workspaces.** You can't preview the base branch or a run on a folder.
- **This machine only.** The link is on `127.0.0.1`.
- **Not run on Windows yet.**
- The desktop app's quit dialog lists the runs it will stop, but not the previews.

## Cost

The **Cost** page (`/costs`, in the rail's All projects scope) shows what your runs spent per day, what the agents running now spend per hour, and which step runs were thrown away. It reads the run folders, the same source as a project's monthly budget, so its numbers for a project agree with the budget's.

Claude runs on your subscription, so its dollars are no money spent. They leave those figures. In their place the page, the rail and **Settings → Agents** show the plan itself: how much of Claude's 5-hour and weekly windows you have used, and when each resets.

### Key concepts

| Term | Meaning |
|---|---|
| Spent | The sum of a run's step runs' `costUsd` in its `state.json`, leaving out Claude's. A cost that isn't a positive number counts as $0, because an agent on a Trusted project can write that file. |
| Kept | Spend on step runs that aren't wasted. |
| Wasted | Spend on step runs the engine marked `wasted` ([[#Execution]], *Wasted spend*). Runs that **Fail the flow** stops aren't wasted. |
| Burn rate | What the agent step runs going now spent in the last 10 minutes, per hour. |
| Unpriced | A step run whose `costUsd` is `null`: a run stopped before its result. It counts as $0, and the page says how many the window has. A Claude step run is never counted here. |
| Without a live price | A live agent run with tokens but no price, such as an OpenCode model Lamproom can't price. The burn rate leaves it out. |
| Plan window | One of the limits of a subscription: the share used (0 to 100, or more once usage ran past the cap) and when it resets. Claude has a 5-hour window and a weekly one for all models, and may have weekly ones for one model. A plan has no token count to subtract, so Lamproom shows a percentage used and a time. |
| List price | What Anthropic's API would charge for the same tokens. Claude reports it for every run, but a subscription doesn't bill it. |
| Plan meter | The block above **Docs** in the rail's footer that shows the plan windows. |

### How it works

- **Claude step runs are plan runs.** Lamproom passes no API key to Claude, so it always runs on the subscription. Which steps ran on Claude is read from the run's pinned flow (`flow.json`), so a step moved to OpenCode by draft mode counts as money, and a run from before flows were pinned counts as money. Claude step runs leave **Burn now**, **Today**, **Last N days**, **Wasted**, the bars and the **Wasted runs** table. Under the money figures a muted line gives their list price over the same days as **Last N days**: *Claude at list price: $X, not billed*. It is left out when $X is $0.
- **A step run's cost counts on the day it was spent**, in local time. The project budget counts its month and the project page its last seven days the same way, so the figures agree. A run that pauses for days books its later spend on the days it was spent. A step that runs over midnight counts on the day it ended. A run from before this was recorded, or a step with no recorded time, counts on the day its run started.
- **Why a step run was wasted** comes from its record:

  | Shown as | Record | Cause |
  |---|---|---|
  | `failed: <error>` | `wasted: true` and any other `error` | An infra or setup failure ended it. |
  | `interrupted` | `wasted: true, error: 'interrupted'` | Stopped, or cut off by a crash, before it ended. |
  | `redone` | `wasted: true` with no `error`, or `error: 'superseded'` | A rework, an escalation or a **Retry this step** at a verdict gate discarded it; `superseded` is a run still going when the rework came. |

  A wasted step run that cost nothing (a shell step, or one that never launched) isn't listed.
- **The burn rate** is Σ over live agent step runs of (cost now − cost 10 minutes ago) × 6. A step run is live when its record says `live`, it isn't `queued`, and its run's host is alive (`running` or `waiting`). Shell steps aren't agents, and a Claude step is on the subscription, so neither counts. A step run's cost at a moment is its last `usage` event's `costUsd` up to then, which OpenCode reports as it runs. Before any tokens, the cost is 0. (Claude reports cost only with its result, so the run page's footer and the Docker proxy price it from tokens at Anthropic's list price for its model, `packages/cli/src/live-cost.ts`.) A run waiting at a gate or a question adds nothing, so the rate falls to $0 when agents wait on you.
- **OpenCode's own figure is taken as given** outside Docker, including the $0 it reports for a model it can't price; the run warns about that as it ends. In a Docker run the proxy's count is used when it is higher, and it counts each OpenRouter call at what OpenRouter says it billed (its answer's `usage.cost`, with the provider's own charge added for a call on your own provider key), or at the price saved when the model was approved when the answer gives none, so that $0 no longer hides spend. The burn rate above still reads the CLI's live figures, not the proxy's. A Trusted run, an OpenSandbox run, Ollama and a box with a real key of its own are not counted by the proxy.
- **Budgets and caps still count Claude at list price.** A step's or a flow's `budget_usd`, a project's monthly cap and an internal step's budget are limits on the list price, and nothing about them changed, only the wording. Wherever one shows a Claude figure it says so: *$12.40 (incl. $9.10 Claude at list price, not billed) of $50 this month*. A Claude step's `budget_usd` field in the flow designer reads *list price, not billed*. A project's run rows, its last seven days, the Remove dialog and a flow's version history show money only, with the Claude part in a tooltip where there is room.
- **The run page shows a Claude step's tokens where a money step shows dollars.** Its list price is in the tooltip. The run header's *bill* and *burned on redone work* are money, with the list price in their tooltip. The run's log lines drop the `$` and keep it in a tooltip.
- **The plan windows come from two places.** Every row says which: *as of 20:41, from a run* or *from Claude*.
  - **A run** reports the windows while it works, whichever sandbox it runs in. Claude's CLI sends an unlisted rate-limit report whenever a window's percentage, reset time or status changes. Lamproom turns it into a `plan` event, shows it in the step's log (`plan · 5-hour 42 % · week 63 %`) and keeps the latest reading of each window. It costs nothing and works with a `claude setup-token` token too. A run that fails to save the reading still passes.
  - **A probe** asks the installed `claude` CLI for the same figures when no run is going, and also covers the weekly windows that belong to one model. It sends no prompt and uses no tokens. It runs only when a page asks (the rail, `/costs` or **Settings → Agents**), never in the background, and at most once in 5 minutes (**Refresh** on `/costs` allows once a minute). The pages share one call, which stops after 20 seconds. A probe that fails is not retried for the same time and keeps the readings you have. It needs the CLI's `claude /login`: a probe runs without the saved or exported `CLAUDE_CODE_OAUTH_TOKEN`, because a setup-token cannot read plan usage. With only a setup-token you get run readings only.
  - The newest reading of each window wins. A window whose reset time has passed shows an outlined empty bar and *reset at 23:00, no reading since*, not its old percentage.
- **A bar turns amber at 75 % and red at 90 %**, or at the levels Claude's own meter reported on the last probe. At 100 % it is striped. The windows count every use of the account, in claude.ai, the desktop app and your own Claude Code sessions as well as Lamproom's runs.
- **Only the app's `runs/` folder is read.** A run you put elsewhere with `LAMPROOM_RUNS_DIR` isn't counted. In Windows `cmd.exe`, set it as `set "LAMPROOM_RUNS_DIR=D:\runs"`, so no space lands in the value.

### Configure and use

1. Click **Cost** in the rail (All projects scope).
2. Pick **All runs** or one project, and **7 days**, **30 days** or **90 days** (the default is 30, today included). The URL keeps both (`/costs?days=7&project=api`), so a link opens the same view.
3. Read the figures: **Burn now**, **Today**, **Last N days**, and **Wasted** with its share of spend. The bars show each day's kept spend in grey with wasted in brick on top; hover a bar for its figures.
4. Click a row's run in **Wasted runs** to open it, or its project to open the project. The table lists the 50 costliest wasted step runs and says how many more there are.

The page refreshes every 10 seconds. `GET /api/costs?days=7|30|90&project=<slug>` serves it, on localhost only; a project that doesn't exist answers 404 `no project <slug>`, and another window answers 400.

To watch the Claude plan:

1. **The rail's plan meter** is always in view above **Docs**, in both scopes. It shows `Claude plan · Max`, then a row each for `5h` and `week` with a thin bar, the percentage used and the time to reset (`2h 10m`, or `Thu 03:00` once it is a day away). Its last line says when it was read (`as of 15:48 · from a run`), or raises an alert instead:
   - amber at the warning level: `5h at 83% · resets 16:38`;
   - red at the critical level: `5h nearly used · resets 16:38`;
   - at 100 % the block turns red: `Limited · Claude runs wait until 16:25`. The words are a hint: Lamproom does not hold or delay a run for it, and a run that hits the limit fails as before;
   - past a reset: `5h reset at 15:40 · no reading since`.

   With no reading yet it says *Plan usage shows once a run reports it. Sign in with claude /login to see it any time.* When the rail is collapsed the meter becomes two vertical bars, `5h` and `wk`; hover them for a card with every window, the one-model weekly ones included. Click the meter to open `/costs#claude-plan`. It shows nothing when Claude Code isn't installed.
2. **The Claude plan section of `/costs`** sits above the money figures. Each window has a row: its name (*5-hour session*, *Week, all models*, then any others), a bar, `42 % used · 58 % left`, `resets in 2 h 10 m (23:00)` and when it was read. Hover *as of* to see which source it came from. **Refresh** asks Claude now. If the probe failed, a line says *Could not ask Claude just now*, with the reason. If the CLI can't read plan usage and no run has reported yet, the section says *Plan usage needs a `claude /login` on this machine; runs on a setup-token report it while they run.*
3. **Settings → Agents → Claude Code** shows the same rows, compact, under the login line.

The section and the meter refresh every minute. That never probes more than the 5-minute rule allows.

`GET /api/plan-usage` serves them, on localhost only. It answers `{ agents: [...] }` with an entry for each installed agent CLI that reports a plan (only Claude so far), each with `id`, `name`, `plan`, `levels`, its `windows` (`id`, `usedPct`, `resetsAt`, `label`, `source` as `run` or `probe`, `seenAt`) and the last `probe` (`at`, and an `error` or `unavailable`). `?refresh=1` asks again when the last probe is over a minute old, not five. With nothing installed it answers `{ agents: [] }`.

### Limits and status

- **Built 2026-12-08** at `/costs`, from `GET /api/costs` (`packages/cli/src/costs.ts`).
- **Built 2026-12-18:** the Claude plan windows (the rail's meter, the section on `/costs` and in **Settings → Agents**, `GET /api/plan-usage`) and Claude's dollars out of the money figures. The plan's readings are kept in the `plan_usage` table of `lamproom.db`, one row per agent and window.
- **The readings come from the agent's own output.** Nothing in Lamproom depends on them, so a wrong figure can mislead you but can't unlock anything.
- **Claude's plan name and the amber and red levels are known only after a probe**, and are forgotten when the app restarts. Until then the meter says `Claude plan` and uses 75 % and 90 %.
- **The one-model weekly windows come from the probe only.** A run reports the 5-hour window, the weekly window for all models and any window Claude names its own way, which shows under its own name.
- **Claude's rate-limit report is unlisted** (it has no type in the SDK, and the current CLI hasn't been checked against a real run yet). It can change with a Claude Code update. If no `plan` line shows in a Claude step's log, the run readings stop and the probe is the only source.
- **Not built:** spend per step definition, per model × effort, cost per finished task by flow version ([[Spend Rollups]]), and a rate table ([[Pricing Service]]).
- Known small gaps are in [[Deferred Work#Cost page]].

### Related notes

- [[Costs Page|What the screen must show, from the sources]]
- [[Spend Rollups|The rollups still to build]]

## Command line

Every `lr-` command is a script. Run it with `pnpm` in Lamproom's own folder, like `pnpm lr-project list`. Each command prints its usage with `--help` (or `-h`). The usage blocks below are what `--help` prints, so when this page and `--help` differ, `--help` is right. Each section says what the command changes and how it exits.

### Rules every command follows

| Rule | What it means |
|---|---|
| Help | `--help` or `-h` prints the usage on screen and exits 0, wherever you type it in the command, up to a `--`. After `--`, every word is text, in every command. To pass the text `--help` as a flag's value, write it with `=`, like `--name=--help`. |
| Folders | A command uses the same folders as the app. The data folder is `LAMPROOM_DATA_DIR` (default: `data/` in Lamproom's folder), and the runs folder is `LAMPROOM_RUNS_DIR` (default: `runs/` in Lamproom's folder). `lr-project` and `lr-library` also read the flows folder, `LAMPROOM_FLOWS_DIR` (default: `flows/`). Because of this, a terminal and the app can steer the same run. A relative path you type is read from the folder where you ran `pnpm`. |
| Naming a project | A project is named by its slug or its id. `pnpm lr-project list` shows both. |
| `--json` | These commands print JSON for scripts when you add `--json`: `lr-project list` and `memory`, `lr-runs list` and `show`, `lr-inbox`, `lr-workspace list`, `lr-library list` and `check`, `lr-settings show`, `lr-import markdown` and `jira`, and `lr-doctor`. `lr-run-flow` and `lr-run-agent` have no `--json`. It prints what the app's page reads, with none of the `--` lines. Add `-s` (`pnpm -s lr-inbox --json`) to drop pnpm's own banner. |
| `--yes` | Something that cannot be undone needs `--yes`: `lr-project remove`, `lr-project forget --all` and `lr-library remove`. Without it the command says what it would do and stops. The exception is `forget --all` on a project with no memories, which has nothing to forget and exits 0. `lr-library add` asks you first, and `--yes` answers for you. |
| No terminal | A command that has to ask you something and has no terminal exits 2 at once. It never waits for input. The message names what to add: `--yes` for `lr-library add`, `--answers` for `lr-runs answer`, or `LAMPROOM_JIRA_TOKEN` for `lr-import jira-login`. |
| Output | A line that starts with `-- ` says what happened. A line that starts with `→ pnpm` suggests the next command. A row is one line. Text that an agent, a plugin repo or a memory note wrote can't drive your terminal: a control character in it shows as `?`. |
| Errors | A refusal prints `lr-<name>: <why>` on stderr. A bad argument prints the usage on stderr, after a `lr-<name>: <why>` line when the command can say what was wrong. |

The exit codes are the same for every command, except `lr-doctor`, `lr-run-flow` and `lr-run-agent`, which have their own and list them in their sections.

| Exit | Meaning |
|---|---|
| 0 | Done. |
| 1 | Refused. The command understood you and won't do it, and says why. |
| 2 | A bad argument, or a question it has no way to ask. |
| 130 | You pressed Ctrl+C at a question, or while the command waited. |

A flag value is checked in two places, and that decides between 1 and 2. The command checks the shape of a value first, and a wrong one exits 2. Then the same save the app's pages use checks the rest, and what it refuses exits 1. So `lr-project set --escalation-channel web` exits 1, because the save refuses a channel that isn't written like `#billing-alerts`, while `--escalation-nudge-min 500` exits 2, because the command itself wants a whole number from 1 to 120.

### Who can run these commands

These commands run as you, and so can anything else that runs as you. That includes an agent in a Trusted run that you allowed to run a command such as `pnpm`. The commands that change settings are `lr-library add --yes`, `lr-settings set`, `lr-project set` with approvals or trust, and `lr-project forget --all --yes`. A sandboxed run can't reach them, as long as nothing on this machine runs a `.git` the box planted in the worktree (a run with Docker boxes warns, as it ends, about each `.git` a box left in its folder, `-- warning: <path>/.git was not made by git for <repo>: …`, but doesn't remove it; a submodule's passes; 2026-12-14). The other ways an agent on your machine gets in are listed under [[Deferred Work#Decisions in lr-project, lr-runs and lr-inbox|A Trusted run's agent can answer for you]].

### On Windows

A command that holds a quote needs it escaped. `lr-settings set '<json>'` works as written in a shell that reads single quotes, such as macOS's zsh or bash. cmd.exe and older PowerShell don't. In cmd.exe, put the JSON in double quotes and put a backslash before each quote inside it:

```
pnpm lr-settings set "{\"maxRuns\":8}"
```

In older PowerShell, keep the single quotes and add the backslashes:

```
pnpm lr-settings set '{\"maxRuns\":8}'
```

Both rely on the Windows rule that a backslash before a quote is a quote in the text. On macOS the text this leaves, `{"maxRuns":8}`, was checked to parse as JSON and to save. These two forms have not been run on Windows. If one fails there, change the setting on the Settings page.

Lamproom starts `git` and the agent CLIs by their full path, found in the absolute folders on your `PATH`, because Windows would look for a bare name in the project's folder first, where a repo could ship its own `git.exe`. A program it can't find there is refused with `<name> is not installed, or not on PATH: install it, then start Lamproom again`. This has not been run on Windows yet.

The commands that suggest a next command quote a path with a space, and every Windows path (`C:\…`), in single quotes, as a POSIX shell does. PowerShell and Git Bash accept that; cmd.exe doesn't, so there quote the path with double quotes yourself. A name that holds a `'` is escaped the POSIX way, which PowerShell may not read as one word.

### lr-doctor

Checks that this machine has what your projects need: Docker, the agent CLIs and their logins, and the rest. It is the same check as the System status page.

```
usage: pnpm lr-doctor [--json]
```

| Command | What it does | What it changes |
|---|---|---|
| `lr-doctor` | Prints a table of every check, with the command that fixes what isn't ready. `--json` prints the whole report. | Nothing. |

| Exit | Meaning |
|---|---|
| 0 | Nothing the machine needs is broken. |
| 1 | Something needed is broken. |
| 2 | A bad argument, or the doctor crashed. |

### lr-project

Registers repos as projects, changes a project's settings, and lists or forgets what runs remembered about it.

```
usage: pnpm lr-project list [--json]
       pnpm lr-project add <repo folder> [--name <name>] [--trust trusted|normal|untrusted] [--check-command <command>]
       pnpm lr-project set <project> [--name <name>] [--flow <flow>] [--type-flow task|bug=<flow>]... [--auto-start on|off] [--runs-at-once <1-10>]
            [--base-branch <branch>]
            [--trust trusted|normal|untrusted|inherit] [--check-command <command>]
            [--budget-usd <dollars>|inherit] [--budget-alert-at <1-100>] [--budget-on-limit pause|ask]
            [--memory on|off|inherit] [--draft on|off|inherit]
            [--escalation-channel <#channel>] [--escalation-nudge-min <1-120>] [--escalation inherit]
            [--knowledge-serena on|off] [--knowledge-graphify on|off] [--knowledge-rebuild push|daily|manual] [--knowledge inherit]
            [--memory-mb <n>|none] [--cpus <n>|none]
            [--allow-host <host>]... [--drop-host <host>]...
            [--allow-edits] [--revoke-edits] [--allow-shell <prefix>]... [--revoke-shell <prefix>]... [--clear-approvals]
       pnpm lr-project memory <project> [--json]
       pnpm lr-project forget <project> <memory id> | --all --yes
       pnpm lr-project secret list <project> [--json]
       pnpm lr-project secret set <project> <NAME>     (the value comes on standard input)
       pnpm lr-project secret unset <project> <NAME>
       pnpm lr-project remove <project> --yes [--purge]
<project>: its slug or id. An empty --check-command, --flow or --base-branch removes it; with no default flow, each run
names one. --type-flow gives tasks or bugs their own flow; bug= with no flow sends bugs back to the default flow.
--auto-start on starts a card moved to ready-for-agent by itself, while fewer than --runs-at-once of the project's
cards are in progress; off leaves each for Start. inherit drops the project's own value; a setting of
several fields (budget, escalation, knowledge) keeps the fields you don't give at the values they have now.
--memory-mb and --cpus are the repo's sandbox limits, saved in its .lamproom.yaml; none removes one. --allow-host and
--drop-host edit the hosts a sandbox may reach. --allow-edits and --allow-shell save a rule that lets an agent edit files
or run commands starting with <prefix> without asking; --revoke-edits, --revoke-shell and --clear-approvals take them
away. --clear-approvals cannot go with another approvals flag. remove --purge deletes the project's runs, knowledge
assets and box home too.
memory lists what runs saved about a project, newest first. forget takes one memory by its id or the first 8 or more
characters of it, or every memory with --all --yes, which cannot be undone.
secret keeps the variables a workspace preview's app starts with, such as DATABASE_URL, for every trust level and never for
an agent. set reads the value from standard input, never from an argument:
  echo -n 'postgres://...' | pnpm lr-project secret set <project> DATABASE_URL
list prints names only. Removing a project forgets its secrets.
```

| Command | What it does | What it changes |
|---|---|---|
| `list` | Lists each project: its slug, trust, repo folder and name. `--json` prints each project's record with its settings as they stand now. | Nothing. |
| `add` | Registers a repo folder as a software project. The folder may start with `~`, `~/` or `~\`, for your home folder. Its name is the folder's name, unless `--name` gives one. `--trust` and `--check-command` set those two at once, and `add` prints the check command it saved. When the repo's `.lamproom.yaml` doesn't pass, the project is still added, but the check command isn't saved, and `add` says so: `-- check command: not saved, .lamproom.yaml does not pass: <why>`. | Adds the project to `projects.json` in the data folder. A check command goes into the repo's `.lamproom.yaml`, which is committed when the base branch is checked out. On another branch the file stays uncommitted. If git refuses the commit (a signing program, no user name), or can't read the repo at all, the file stays uncommitted too, and `add` prints why. |
| `set` | Changes the settings in the next table. It prints the project's trust, budget and check command afterwards, and one line for each setting you changed, like `-- memory: on (this project)`. A trust change also prints the page's warnings for this machine. A change to the check command or the limits that leaves `.lamproom.yaml` uncommitted says so and why, as the page does: another branch is checked out, git refused the commit, or git can't read the repo. | `projects.json`, and the repo's `.lamproom.yaml` for the check command and the limits. |
| `memory` | Lists what runs saved about the project, newest first, each with its short id, date, run and whole note. The first line says how many there are and whether memory is on for the project. `--json` prints the notes. | Nothing. |
| `forget <project> <memory id>` | Forgets one memory. Give its whole id, or the first 8 or more characters of it, in any case. A whole id wins over a longer one it starts, and a whole id shorter than 8 characters (from an older Lamproom) works too. | The project's memory. |
| `forget <project> --all --yes` | Forgets every memory of the project. It can't be undone. The project stays. It also deletes the files the project's memory was kept in before Lamproom used a database (`<data>/memory/<project id>.json.imported` and `.corrupt`), even when no memory is left. | The project's memory. |
| `secret list` | Lists the names of the project's secrets, one a line. `--json` prints `{ "names": [...] }`. It never prints a value. | Nothing. |
| `secret set` | Saves a secret. The value comes on standard input, never from an argument, so it isn't in the process list: `echo -n 'postgres://…' \| pnpm lr-project secret set <project> DATABASE_URL`. One trailing line break is dropped. A name the box sets itself is refused (see [Workspace preview](#workspace-preview)). | `secrets.json` in the data folder. |
| `secret unset` | Forgets one secret. | `secrets.json` in the data folder. |
| `remove` | Removes the project from Lamproom. It stops the project's previews first, and refuses if one won't stop. | Deletes the project's record, its memory, its secrets, its imported tasks, its import history and its previews' files. The repo and its `.lamproom.yaml` stay, and so do its runs unless you add `--purge`, which deletes the project's runs, its knowledge assets and its box home too: the Cost page loses their spend. It refuses while one of the project's runs is going in the runs folder the command reads. |

What `set` can change. A value of `inherit` drops the project's own value, so the project follows Lamproom's setting again. A setting that has several fields (budget, escalation, knowledge) keeps the fields you don't give at the values they have now. If a field was inherited, that saves it into the project, as the page does when you turn an override on.

| Flags | Setting | Saved in |
|---|---|---|
| `--name` | The project's name, as on the Settings page. The slug stays. | `projects.json` |
| `--flow` | The flow a new run of the project starts on. It must be a flow in the library. An empty one leaves the project with none, so each run names one. | `projects.json` |
| `--base-branch` | The branch work starts from and lands in. It must be a branch of the repo, or the branch checked out before the repo's first commit. An empty one leaves the project with none. | `projects.json` |
| `--trust` | Where the project's agents run: Trusted, Normal or Untrusted. | `projects.json` |
| `--check-command` | The command that checks an agent's work. An empty one removes it. | The repo's `.lamproom.yaml` |
| `--budget-usd`, `--budget-alert-at`, `--budget-on-limit` | The monthly cap in dollars, the percent at which Lamproom alerts you, and whether a run that hits the cap pauses or asks first. The alert and the limit action need a cap, so give `--budget-usd` too if the project has none. | `projects.json` |
| `--memory`, `--draft` | Project memory on or off, and draft mode on or off. | `projects.json` |
| `--escalation-channel`, `--escalation-nudge-min`, `--escalation` | The Slack channel an unanswered question goes to, and how many minutes it waits first (1 to 120). | `projects.json` |
| `--knowledge-serena`, `--knowledge-graphify`, `--knowledge-rebuild`, `--knowledge` | Which code maps the project builds, and when they rebuild: on every push, daily or manually. | `projects.json` |
| `--memory-mb`, `--cpus` | The repo's sandbox limits: at least 64 MB, and more than 0 CPUs, and no more than this machine has (its memory and its CPUs). `none` removes one limit and leaves the other. | The repo's `.lamproom.yaml` |
| `--allow-host`, `--drop-host` | The hosts the project's sandbox may reach. Repeat the flag for more than one. Hosts are kept in lower case, once each, at most 20. | `projects.json` |
| `--allow-edits`, `--revoke-edits`, `--allow-shell`, `--revoke-shell`, `--clear-approvals` | The saved approvals that let an agent edit files, or run commands that start with a prefix, without asking. A rule that the app would not save is a bad argument (exit 2): one that starts with a shell or a program that runs what it is given, or that holds a line break. `--clear-approvals` can't go with another approvals flag. Asking for the same host or rule to be both added and removed is a bad argument. | `projects.json` |

| Exit | Meaning |
|---|---|
| 0 | Done. |
| 1 | No project has that name. `add` of a folder that can't be registered. The app's rules refuse a value, such as `--escalation-channel` with a name that isn't a Slack channel, a `--flow` that isn't in the library, or a `--base-branch` the repo doesn't have. The repo's `.lamproom.yaml` doesn't pass, so its limits can't change. `--budget-alert-at` or `--budget-on-limit` for a project with no monthly cap, without `--budget-usd`. `remove` or `forget --all` without `--yes`. A memory id that matches none or several. A project that still has a run going, or a preview that won't stop, for `remove`. `secret set` with an empty value, a name that isn't a variable name or that the box sets itself, or a value over 8192 characters. |
| 2 | A flag value the command itself can't use, such as `--escalation-nudge-min 500`, a limit above this machine's, an empty `--name` or a rule that can't be saved. Flags that can't go together. `set` with nothing to set. `forget` with a memory id and `--all`, or with neither. A memory id shorter than 8 characters that is no memory's whole id. `secret` without `list`, `set` or `unset`, or with a name missing. |

### lr-runs

Lists runs, shows one, and steers a run that another process hosts: the app or a terminal. It works through the same files in the run folder as the runs page. `<run>` is a run folder's name in the runs folder, or its path.

```
usage: pnpm lr-runs list [--json]
       pnpm lr-runs show <run> [--json]
       pnpm lr-runs stop <run> [--step <run number>]
       pnpm lr-runs pause <run>
       pnpm lr-runs answer <run> [<ask id>] [--answers <json>]
       pnpm lr-runs dismiss <run>
<run>: a run folder's name in the runs folder, or its path.
```

| Command | What it does | What it changes |
|---|---|---|
| `list` | Lists the runs: name, status, flow, spend, folder, and how many questions wait on you. `--json` prints the runs. | Nothing. |
| `show` | Shows one run: its steps, its open questions, its artifacts and its patch. `--json` prints the run. | Nothing. |
| `stop` | Asks the run to stop. With `--step`, it stops only that step run, and the step waits at a gate for Retry or Fail. | Writes a file in the run folder that the run's host reads. |
| `pause` | Asks the run to pause: the runs going finish and nothing new starts. | Writes a file in the run folder that the run's host reads. |
| `answer` | Asks the run's oldest open question in the terminal. With an ask id, it answers that one. With an ask id and `--answers` it asks nothing. | Writes the answer. Slack's message says it was answered in Lamproom. |
| `dismiss` | Takes a paused run's gates out of the inbox, as **Dismiss** does on the inbox page. A gate the run stops at again after you continue it comes back. | Writes a `dismissed` file in the run folder. |

`answer` works only on a run started with `--page`, as the app starts its runs. It asks the oldest question first; one whose time can't be read comes after the rest, as in the inbox. It prints `-- answered` as soon as the answer is written, before it waits on Slack to repaint the question's message. If the run's host stops while you answer, the answer isn't taken, and `answer` prints the `--resume` line that continues the run. To continue a paused run, use the `pnpm lr-run-flow --resume <run folder>` line that `show`, `stop`, `pause` and `dismiss` print.

| Exit | Meaning |
|---|---|
| 0 | Done. |
| 1 | No such run. Nothing to answer, or no open question with that id. A run whose host stopped while you answered. A run that can't be stopped or paused as it is. `dismiss` on a run that isn't paused. |
| 2 | A bad argument. `--step` that isn't a number. `--answers` that isn't a JSON object, or without the ask id. No terminal to ask in and no `--answers`. |
| 130 | Ctrl+C at a question. Nothing is answered. |

### lr-inbox

Lists what waits on you, oldest first: each question and gate, with the command that answers it, then the steps running now.

```
usage: pnpm lr-inbox [--json]
```

| Command | What it does | What it changes |
|---|---|---|
| `lr-inbox` | Prints each card with a `→ pnpm lr-runs answer …` line, or for a paused run the `--resume` line and a `dismiss` line. `--json` prints the cards and the steps running. | Nothing. |

| Exit | Meaning |
|---|---|
| 0 | Done, even when nothing waits. |
| 1 | The inbox couldn't be read. |
| 2 | A bad argument. |

### lr-workspace

Lists, compares, updates, lands and cleans up the workspaces of tasks: one git worktree and branch (`lr/task-<id>`) for each. It does what the Workspaces and Land pages do, with the same checks. Every command takes `--folder <dir>` (default: where you ran `pnpm`) or `--project <slug|id>`, never both.

```
usage: pnpm lr-workspace list [--folder <dir>] [--project <p>] [--json]
       pnpm lr-workspace diff <task id> [--commit <sha>] [--patch]
       pnpm lr-workspace update <task id>
       pnpm lr-workspace land <task id> --strategy merge|squash|ff [--message <text>] [--dry-run] [--json]
       pnpm lr-workspace clean <task id> [--force]
       pnpm lr-workspace preview <task id> [--stop] [--json]
Every command takes --folder <dir> (default: where you ran pnpm) or --project <slug|id>.
```

| Command | What it does | What it changes |
|---|---|---|
| `list` | Lists each workspace: its state, how many commits it is ahead of and behind the base, its branch and path. An unmerged workspace whose work is already in the base reads `landed`, though a squash land leaves its branch ahead; a workspace whose folder is gone keeps reading `branch-only`. Finding that takes a few git calls a workspace. `--json` prints the repo and the rows, and adds `landed: true` to any row whose branch is ahead of the base but whose work is already in it, whatever its state. | Nothing. |
| `diff` | Lists the files the branch changes, or with `--commit` the files of one commit. `--patch` prints the patches. A task that builds on another task's branch is compared with that branch until it lands, so only the task's own changes show; then with the base. | Nothing. |
| `update` | Replays the branch on the base branch. A conflict is undone in full, and the files are named. | The task's branch. |
| `land` | Merges the branch into the base branch of your checkout. `--strategy` is required. The commit message is the page's, unless `--message` gives one. `--dry-run` prints the checks and any conflicts and changes nothing. Its checks include the strategy's own: `ff` needs the workspace folder, a `--message` can't be empty, and a squash whose changes cancel out has nothing to land. | A commit on the base branch, in your checkout. With `ff` there is no commit of its own: the branch is replayed on the base, and the base moves forward to it. Then, for a task started from a markdown backlog card, a second commit `backlog: tick <key>` holds the card's box in the backlog file alone, and the card goes to done. A task from Jira gets a comment on its issue. `--json` prints the result, with any skipped tick or failed comment in `notes`. You can undo it with git. |
| `clean` | Removes the workspace. It keeps a branch that has commits not merged yet, and says so. A squashed branch counts as not merged, because git can't tell. Like the page, it refuses while the repo's checkout is on no branch (a detached HEAD), since what counts as merged is judged against the branch checked out. | Deletes the workspace's folder, and its branch when it is merged. |
| `preview` | Starts the task's preview and waits up to a minute for the app to answer, then prints its address: `-- preview of task <id>: http://127.0.0.1:<port>`. A slower app prints `starting… run again to see the address`. Run it again while a preview is going and it prints the address again. `--stop` stops it, and says when the app left files that Git sees in the workspace. `--json` prints the preview's state, or with `--stop` whether it stopped. See [Workspace preview](#workspace-preview). | Starts a background process, and with it a box, its proxy and a relay. Its state and the app's output are in `previews/` in the data folder. |

Every command names a task's branch and the base branch in full (`refs/heads/…`), so a tag of the same name never stands in for either. These commands refuse what the pages refuse. That is a checkout with uncommitted changes to tracked files, a run still working in the workspace (even in a subfolder of it), a broken workspace, uncommitted work in the workspace, a branch with nothing to land, and a conflict. `clean` takes `--force` to remove a workspace that holds uncommitted work. Neither `land` nor `clean` asks for `--yes`, because a landed branch is a git commit you can undo. `land` (not `--dry-run`) and `clean` stop the task's preview first, even when the land is then refused, and refuse if it won't stop.

| Exit | Meaning |
|---|---|
| 0 | Done. |
| 1 | A refusal from the list above, a `--folder` that is in no project, or a `--project` that doesn't exist. `land --dry-run` when a check fails. A preview that may not start, or that failed: the line says why. `--stop` with nothing running is not a refusal: it says so and exits 0. A `--stop` whose preview hasn't stopped after 10 seconds exits 1. |
| 2 | A bad argument: no `--strategy` for `land`, a malformed task id (it starts with a letter or digit, then letters, digits, `_` or `-`), or both `--folder` and `--project`. |

### lr-library

Lists, installs, checks and removes the plugins in the skills library, so a machine set up without a browser can still install the skills its flows use. It does what the Library page does, with the same rules.

```
usage: pnpm lr-library list [--json]
       pnpm lr-library add <git url> [--yes] [--allow-hooks]
       pnpm lr-library check [--json]
       pnpm lr-library remove <name> --yes
<git url>: https://…, ssh://…, git@host:path or file:///…. add shows what the plugin holds and asks before installing; give the URL of an installed plugin to update it.
```

| Command | What it does | What it changes |
|---|---|---|
| `list` | Lists each plugin: name, short commit, number of skills, URL, and which flows use it. `--json` prints the plugins. | Nothing. |
| `add` | Fetches the plugin and shows its name, its source, each skill with the tools it may use, and any hooks, LSP servers or MCP servers. Then it asks before it installs. The URL of an installed plugin updates it, with or without a trailing `/`: the preview names the commit installed now and the skills it has (`-- <commit> has: a, b`), then the new commit's skills. | The library folder, `skills/` in the data folder, and the plugin's record in `lamproom.db`. An update also deletes the plugin's older commit folders that no unfinished run names. Saying no, or Ctrl+C, installs nothing and leaves no fetched files. If those files can't be deleted (a virus scanner holding them on Windows), `add` warns and keeps its exit code, and a fetch an hour later clears them. |
| `check` | Asks each plugin's remote for its latest commit, and says which have an update. A remote that doesn't answer in 30 seconds counts as unreachable. `--json` prints the plugins and the errors. | The latest commit and the time it checked, which it records in `lamproom.db` for each plugin. |
| `remove` | Removes a plugin. It refuses while a flow uses it, or while an unfinished run has it mounted. | Deletes the plugin's files from the library folder and its record in `lamproom.db`. |

With no terminal, `add` needs `--yes`. A plugin that ships hooks or LSP servers, which are commands Claude Code runs by itself in every step that mounts the plugin, needs `--allow-hooks` too whenever you give `--yes`, with a terminal or without. Hooks count wherever the plugin declares them: a `hooks/` folder, `hooks` in `plugin.json`, or `hooks:` in a skill's or an agent's front matter; so do LSP servers, in `.lsp.json` or `lspServers`. Without `--yes`, the question you answer says the plugin ships hooks. With `--yes`, `add` never asks, at a terminal too.

| Exit | Meaning |
|---|---|
| 0 | Done. Saying no at the question counts: it prints `-- not installed`. `check` exits 0 when every remote answered. |
| 1 | A refusal the Library page would give, after a yes too: another process installed, updated or removed the plugin since the fetch, or installed another repo under its name. `check` when a remote couldn't be reached. `remove` without `--yes`. |
| 2 | A bad argument. `add` with no terminal and no `--yes`. `add` of a plugin with hooks, with `--yes` but no `--allow-hooks`. |
| 130 | Ctrl+C at the question. |

### lr-settings

Shows and changes Lamproom's own settings: runs at once, the default trust, the budget, draft mode, the agents, the model classes and the rest. It changes them under the Settings page's rules, so what the page refuses, the command refuses.

```
usage: pnpm lr-settings show [<key>] [--json]
       pnpm lr-settings set '<json>'
set takes the keys to change, like '{"maxRuns":8,"draft":false}'. A key that holds an object (budget, escalation, knowledge, agents, internal, opencodeModels, modelClasses) is replaced whole, so give all of its fields.
```

| Command | What it does | What it changes |
|---|---|---|
| `show` | Prints one row for each setting, or for the one `<key>` you name. It adds a `-- problem:` line when the settings file holds something wrong. `--json` prints the settings and the problem. | Nothing. |
| `set` | Changes the keys in the JSON you give and prints each key as it was saved. A key you leave out stays as it is. A setting that holds an object is replaced whole, so give all of its fields: `{"budget":{"capUsd":5}}` is refused, because the alert and the limit action are missing. A key that Lamproom doesn't know is refused. | `settings.json` in the data folder. Keys that the file holds and Lamproom doesn't know stay in it. |

The keys are `trust`, `escalation`, `memory`, `knowledge`, `draft`, `budget`, `projectsFolder`, `maxRuns`, `address`, `agents`, `modelClasses`, `internal` and `opencodeModels`. It never touches your tokens or keys: they are kept in their own file. Approve OpenCode models on the **OpenCode models** page (Settings → Agents), which checks each model against a live list. Quote the JSON for your shell: see [On Windows](#command-line--on-windows).

| Exit | Meaning |
|---|---|
| 0 | Done. |
| 1 | The save refused it: a key Lamproom doesn't know, a value the Settings page would refuse, or a settings file that doesn't parse. |
| 2 | A bad argument: JSON that isn't an object, an empty object, or a `show` key that isn't a setting. |

### lr-import

Imports a backlog into a project's tasks, and saves or removes a Jira token. `markdown` and `jira` do what the project's import dialogs do. A project runs one import of each source at a time, so a markdown import and a Jira import can run together.

```
usage: pnpm lr-import markdown <file> --project <project> [--json]
       pnpm lr-import jira-login --base-url https://<site>.atlassian.net --email <email> [--jql <default query>]
       pnpm lr-import jira --project <project> [--jql <query>] [--json]
       pnpm lr-import jira-logout
<project>: its slug or id. <file> is read here, so it may be anywhere on this machine (at most 256 KB).
markdown: the importer agent reads the backlog first, the parser if it can't. Ctrl+C marks the import failed and stops
waiting; the importer's run keeps going (see pnpm lr-runs list), up to its own budget.
jira-login: saves a Jira API token. The token is never an argument: set LAMPROOM_JIRA_TOKEN, or type it at the hidden
prompt. It is never printed. jira: --jql, else the default query saved with the login or in the app. Ctrl+C marks the
import failed and stops it. jira-logout: removes the saved Jira credential, API token or OAuth sign-in, as the app's
Disconnect does; the default query stays.
One import of a project's backlog, and one of its Jira issues, runs at a time.
```

| Command | What it does | What it changes |
|---|---|---|
| `markdown` | Reads a backlog file, which can be anywhere on this machine and at most 256 KB, and imports it. The importer agent reads it first, and the parser if the agent can't. It prints `-- imported: <n> created, <n> updated`, and a note when the parser read it. `--json` prints only the final import row. | The project's tasks. The importer's run is a real run: it can spend up to its own budget, and `pnpm lr-runs list` shows it. |
| `jira-login` | Saves a Jira API token. `--base-url` must be exactly `https://<site>.atlassian.net`. `--jql` saves a default query. The token is never an argument. Type it at the hidden prompt, or set `LAMPROOM_JIRA_TOKEN` for a script. Typing `LAMPROOM_JIRA_TOKEN=… pnpm lr-import jira-login …` puts the token in your shell history. It is printed nowhere. | `jira.json` in the data folder, the same file the app's Jira page uses. |
| `jira` | Imports Jira issues, with `--jql`, or else the default query saved with the login or in the app. It prints `-- imported: <n> created, <n> updated`. `--json` prints only the final import row. An OAuth sign-in that has to be refreshed uses the client secret saved on the app's Jira page, else `ATLASSIAN_CLIENT_SECRET`, from the environment or from the repo's `.env.local`, as the app reads it. | The project's tasks. |
| `jira-logout` | Removes the saved Jira credential, an API token or an OAuth sign-in, as **Disconnect** on the app's Jira page does. It prints `-- Jira credentials removed`, or `-- no Jira credentials saved` when there was none. The default query stays. | `jira.json` in the data folder. |

If an import of that project and source is already running, in the app or in another terminal, the command doesn't wait. It exits 1 and names the process and the import. Ctrl+C marks your import failed (`interrupted from the terminal`) and exits 130, even when it comes while the import is being started. The importer's run for a markdown import keeps going.

| Exit | Meaning |
|---|---|
| 0 | Done. |
| 1 | No such project. A file that is missing, unreadable, empty or over 256 KB. An import of that project and source already running. An import that failed. No Jira credentials saved, or no query given and no default saved. A `--base-url` that isn't `https://<site>.atlassian.net`. |
| 2 | A bad argument: no `--project`, no file, or no `--base-url` and `--email`. `jira-login` with no terminal and no `LAMPROOM_JIRA_TOKEN`. An argument after `jira-logout`. |
| 130 | Ctrl+C at the token prompt, or while an import runs. |

### lr-run-flow

Runs a flow in a project's folder, or continues a run. It is the host that the app starts for each run. For the flow file, gates, budgets, sandboxes and resuming, see [Execution](#execution).

```
usage: pnpm lr-run-flow --folder <dir> --task <file> [--workspace <task id> [--from <task id>]] [--budget-usd <n>] [--max-runs <n>] [--allow-dirty] [--page] [--over-project-budget] <flow.yaml>
       pnpm lr-run-flow --check | --mermaid [--folder <dir> --task <file>] <flow.yaml>
       pnpm lr-run-flow --resume <run folder> [--budget-usd <n>] [--max-runs <n>] [--page] [--over-project-budget]
```

| Command | What it does | What it changes |
|---|---|---|
| `--check` or `--mermaid` | Checks a flow file, or draws it. It runs nothing. | Nothing. |
| `--folder … --task … <flow.yaml>` | Runs the flow in the folder. `--workspace <task id>` works in that task's own worktree; `--from <task id>` (with `--workspace`) starts a new one from that task's branch. | A run folder in the runs folder, the project's files (the agents' work), a git snapshot before each agent step, and with `--workspace` a worktree and branch. |
| `--resume <run folder>` | Continues a stopped, paused or cut-off run. | The same run folder. |

| Exit | Meaning |
|---|---|
| 0 | The flow is done. |
| 1 | The flow failed: a person chose **Fail the flow**, or `lr-run-flow` itself hit an error after saving its state. |
| 2 | Bad usage, config or flow, no project, uncommitted changes, another run in the folder, or a refused `--resume`. Nothing launched. |
| 3 | Paused: a gate nobody can answer, a spent budget, or a click on **Pause**. |
| 4 | Refused: the project's monthly cap is spent and its budget says *ask me first*. `--over-project-budget` lifts it. |
| 130 | Stopped with Ctrl+C. |

### lr-run-agent

Runs one agent from a task file, without a flow. For the task file, see [Agent Providers](#agent-providers).

```
usage: pnpm lr-run-agent <task.yaml>
```

| Command | What it does | What it changes |
|---|---|---|
| `lr-run-agent <task.yaml>` | Runs the agent, prints each event and asks its questions in the terminal. | A log in a `runs/` folder where you ran `pnpm` (not the runs folder above), named `<time>-<adapter>.jsonl`, and whatever the agent does in its folder. |

| Exit | Meaning |
|---|---|
| 0 | The run succeeded. |
| 1 | The run failed. |
| 2 | A config error, before anything launched. |
| 130 | Stopped. |
