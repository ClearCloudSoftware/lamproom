---
tags: [lamproom, agent-providers, reference, cli]
module: Agent Providers
date: 2026-10-19
---

# Run Flow Reference

Every field of the YAML file that `pnpm lr-run-flow --folder <dir> --task <file> <flow.yaml>` reads, and how a flow runs: routes, loops, joins, gates, the budget, stopping and resuming, and the files it writes. A flow is a graph of steps. An agent step is one `lr-run-agent` run, with any provider; a shell step is one command. A flow file is a reusable recipe: each run gives it the folder to work in and the task. The `lr-run-agent` keys themselves are in [[Run Config Reference]]; why flows work this way is in [[Multi-Agent Orchestration Analysis]].

Code: `packages/cli/src/flow-config.ts` (the file), `flow-run.ts` (the command), `flow-exec.ts` (one step run), `isolation.ts` (where a run works); the rules live in the engine, `packages/core/src/flow/`.

## At a glance

```yaml
budget_usd: 5                      # required: the most the whole flow may spend, in dollars; 0 for no ceiling
defaults: { adapter: claude-code, class: standard, limits: { max_turns: 30 } }   # the profile in use picks the model
steps:
  plan: { prompt: prompts/plan.md, produces: [plan], gate: approval }   # prompts/ sits beside this file
  implement: { prompt: prompts/implement.md, requires: [plan], produces: [notes], max_attempts: 2 }
  tests:
    adapter: opencode              # a second provider in the same flow
    model: openrouter/deepseek/deepseek-v4.1-flash   # model: names a model directly, in place of class:
    prompt: prompts/tests.md
    requires: [plan]
    produces: [test_notes]
    write_roots: [tests]           # this step may only edit files under <folder>/tests
  check: { shell: pnpm test, produces: [check_output] }   # exit 0 is pass
  review: { prompt: prompts/review.md, requires: [notes, test_notes, check_output], produces: [review_notes] }
edges:
  - { from: plan, to: implement }                        # plan fans out to implement and tests
  - { from: plan, to: tests }
  - { from: implement, to: check }                       # check waits for both: a join
  - { from: tests, to: check }
  - { from: check, to: review, condition: on_pass }
  - { from: check, to: implement, condition: on_fail }   # rework: spends implement's attempts
  - { from: review, to: implement, condition: on_fail }  # implement reads review_notes next time
```

Saved as `delivery.yaml`, it runs with `pnpm lr-run-flow --folder proj --task task.md delivery.yaml`: the run says where every step works and what the task is, so one flow file serves every run. `--check delivery.yaml` prints `-- flow ok: 5 steps, starting at plan`, with or without `--folder proj --task task.md`, once the OpenCode model it names is approved (*Settings → Agents → OpenCode models*; see [[OpenCode Models]]). `max_attempts` sits on `implement` because only a step that rework routes lead back to reads it.

## Commands

```
pnpm lr-run-flow --folder <dir> --task <file> [--workspace <task id>] [--budget-usd <n>] [--max-runs <n>] [--allow-dirty] [--page] [--over-project-budget] <flow.yaml>
pnpm lr-run-flow --check | --mermaid [--folder <dir> --task <file>] <flow.yaml>
pnpm lr-run-flow --resume <run folder> [--budget-usd <n>] [--max-runs <n>] [--page] [--over-project-budget]
```

Any other mix of options prints these three lines, the first headed `usage:`, and exits 2: a run without both `--folder` and `--task`, for example, a check with only one of them, or a resume with either.

| Command | What it does |
|---|---|
| `pnpm lr-run-flow --folder proj --task task.md flow.yaml` | Checks the flow, then runs it in this terminal |
| `--folder <dir>` | The existing folder where every step works. One folder per run; parallel steps share it. Pinned in `flow.json`, so `--resume` takes none |
| `--task <file>` | A non-empty file. Its text starts every agent step's prompt |
| `--budget-usd <n>` | The most this run may spend, in dollars, in place of the flow file's `budget_usd`; `0` for no ceiling (see *Stopping and resuming*). Anything else is `--budget-usd: must be a number of dollars, 0 or more; 0 means no ceiling`, exit 2 |
| `--over-project-budget` | Starts or resumes a run although its project's monthly cap is spent, when the project's budget says *ask me first*; a *pause new runs* project is refused anyway. Not pinned: every start and resume asks again (see *Stopping and resuming*) |
| `--check` | Checks only: prints each warning as `-- warning: …`, then `-- flow ok: <n> steps, starting at <entry>`. With `--folder` and `--task` it checks them too, as a run would. Without them it checks the recipe on its own: `lr-run-agent`'s checks get the flow file's folder as a stand-in folder and the flow file itself as a stand-in task |
| `--mermaid` | Prints the graph as a Mermaid `flowchart LR`. Approval steps read `<step> (approval)`; routes draw as `-->`, `-->\|pass\|` and `-->\|fail\|`; rework routes as dotted `-.->\|fail ↺\|` |
| `--max-runs <n>` | At most `n` runs of this flow at once; with `1`, parallel branches take turns. No limit by default. It counts agent and shell runs, not manual steps. It is this flow's own cap: the machine-wide **Runs at once** setting (see *The run queue*) applies on top of it. Anything but a whole number above 0 is `--max-runs: must be a whole number above 0`. It is pinned in `flow.json`, so `--resume` keeps it unless `--max-runs` is given again |
| `--workspace <task id>` | Works in that task's own worktree and branch (`lr/task-<id>`) under the project's repo, made or picked up again, in place of `--folder` itself (the folder's place in the repo carries over); prints `-- workspace <path> on branch <branch>, new` or `, picked up again`. The flow is loaded again to work there, so its checks cover the worktree. Not allowed with `--check`, `--mermaid` or `--resume`; a failure is `<flow.yaml>: --workspace: <why>`, exit 2 (see [[Creating A Workspace]]) |
| `--allow-dirty` | Runs even with uncommitted changes in the folder (see *Safety*). Not allowed with `--check`, `--mermaid` or `--resume` |
| `--resume <run folder>` | Continues a stopped, paused or crashed flow (see *Stopping and resuming*) |
| `--page` | The runs page (`/runs` in the app) may also decide gates, answer the agents' questions and stop the flow (see *The runs page*). Without a terminal, the page is the only one asked. Not allowed with `--check` or `--mermaid` |

`--folder` and `--task` resolve against the folder you run the command from.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | The flow is done |
| 1 | The flow failed: a person chose *Fail the flow*. An error in `lr-run-flow` itself also ends with 1, after it stops every run and saves the state, so `--resume` can continue |
| 2 | Bad usage, config or flow, no project, or a tier this machine cannot give (see *Projects and isolation*), uncommitted changes, another `lr-run-flow` in the folder, a run folder it cannot use, or a refused `--resume`, a spent budget or a *pause new runs* cap included; nothing launched |
| 3 | Paused: at a gate, with no terminal to answer it, because the flow has spent its budget, because a person clicked **Pause** on the runs page, or while a parked agent waits for its answer (2026-12-06) |
| 4 | Refused, nothing launched: the project's monthly cap is spent and its budget says *ask me first*, so `--over-project-budget` would lift it. A start or a `--resume`. The runs page offers **Start anyway** or **Resume anyway** on this code alone |
| 130 | Stopped with Ctrl+C |

## Rules for the whole file

- **Keys** are the ones listed here, at every level; anything else is an error (`flow.yaml: steps.plan.promt: unknown key`).
- **Names.** Step names and artifact types become file names, so they may use only lowercase letters, digits, `-` and `_`, starting with a letter or digit. A step name needs a letter, though: an all-digit name is refused. Lowercase only, because macOS treats `Plan.md` and `plan.md` as one file. Otherwise: `flow.yaml: steps.Plan: name may only use lowercase letters, digits, - and _`. JavaScript moves an all-digit key to the front of an object whatever the file's order, so a step named `7` or `007` (quoted or not) gets `steps.<name>: a step name needs a letter; JavaScript would move it to the front`, with the name as written (`steps.7: …`, `steps.007: …`). YAML reads an unquoted `true` as a boolean: write such a step name in quotes, `"true":`; unquoted, it gets `steps.true: YAML reads this name as a boolean; quote it: "true"`. An edge end or `entry` that YAML reads as a number gets `edges.2.to: YAML reads 7 as a number; quote the step name`.
- **The flow's name** is the YAML file's name without its extension; there is no `name` key.
- **Relative paths** in the flow file (`prompt`, `plugins`, `skills`, in a step or in `defaults`) resolve against the flow file's own folder, so a flow file and its prompts move together and run from anywhere. The YAML path, `--folder` and `--task` resolve against the folder you ran the command from, as for `lr-run-agent`. `write_roots` are paths inside the folder, relative to it, and resolve against `--folder`.
- **A recipe holds no run.** A flow file with a `folder` or `task` key gets only these errors: `flow.yaml: folder: not in a flow file: a flow is a reusable recipe, and each run gives its folder with --folder`, and `flow.yaml: task: not in a flow file: a flow is a reusable recipe, and each run gives its task with --task`.
- **Errors** print one per line as `<yaml path>: <field>: <message>`, with exit 2. Shape errors come first: unknown keys, wrong types and missing fields. Only once they are fixed are names checked: bad names, step names YAML reads as numbers, and yamlgraph's `START` and `END`. Nothing else is checked until those are fixed too. Then every other problem is listed at once: the run's folder and task, the graph, each step's prompt, shell steps, write roots, and each step's `lr-run-agent` checks (`steps.tests.model: opencode model must be "providerID/modelID"`, or, since 2026-11-13, `steps.tests.model: <model> is not an approved model; …`, and since 2026-11-15 `… is no longer in Ollama; …` or `Ollama does not answer on …`; see [[OpenCode Models]]). Errors about the run's inputs name the flag: `flow.yaml: --folder: not a directory: <path>`, `flow.yaml: --task: not a file: <path>`, `flow.yaml: --task: file is empty`. Each step's `lr-run-agent` checks run only once the folder and the task are fine. Within the graph, an edge naming an unknown step, a repeated edge or an unknown `entry` hides the other graph errors; a forward loop hides the reachability, producer and `requires` errors; and `max_attempts` is checked only when the graph has no other error.
- **Warnings** don't stop a run. `--check` and a normal start print each as `-- warning: …`: an agent step with no limits in a flow with no ceiling (*Step fields*), a join that may run without one of its branches (*Joins*), a check whose only routes are `always`, so a failure goes on (`steps.check: a failed check still goes on to review; give the route condition: on_pass to stop on a failure`; none when the step has `gate: approval` or no route out), a rework from a step that produces nothing (*Loops*), `{{…}}` left in the task or a prompt file, which nothing fills in (`--task: {{…}} is not filled in; the agent reads it as written`, only when `--task` is given, or `steps.plan.prompt: …`), and an agent step that opted in to an unrestricted shell ([[Run Config Reference#Unrestricted shell]]): `steps.build: unrestricted shell: commands can write outside <folder>`, or `outside the folder` when `--check` has no `--folder`. Also in the flow file's own words: an agent step whose `skill:` names a plugin that is not in `plugins:` (`steps.a.skill: plugin "x" is not in plugins:, so nothing checks it; the agent must already have it`); an empty `shell:` with no `--folder` (`steps.check.shell: empty, so it runs the check_command in .lamproom.yaml of the folder it runs in; a run where none is set is refused`); a step that names its model directly (`steps.a.model: names a model directly; class: lets the profile in use pick it`, once for `defaults`); an `effort` from `defaults` that a step's own model does not take (`steps.a.effort: <model> has no <effort> effort; the <effort> from defaults is dropped`); an OpenCode model that is free on OpenRouter, or a local one with a small context window (`steps.a.model: <model> is …`, see [[OpenCode Models]]); and, with a `sandbox:`, `sandbox: <NAME> goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY` for a Docker one that lists another variable in `env`, or `sandbox: agents' edits stay in the sandbox; the run ends with changes.patch to review` for an OpenSandbox one.

## Flow fields

| Field | Required | Default | Meaning |
|---|---|---|---|
| `budget_usd` | yes | | The most the whole flow may spend, in dollars; `0` means no ceiling. `--budget-usd` replaces it for a run or a resume (see *Stopping and resuming*). Missing, it is `budget_usd: required: the most the whole flow may spend, in dollars; 0 for no ceiling`; below 0, `budget_usd: must be 0 or more; 0 means no ceiling` |
| `entry` | no | the step no edge points to | The step the flow starts at. A flow where every step has an edge into it, such as one that loops back to its first step, must name it. An unknown step is `entry: unknown step "x"` |
| `defaults` | no | none | Any `lr-run-agent` key except `folder`, applied to every agent step. A step's own key replaces the default whole: a step with `limits: { max_turns: 5 }` drops a default `budget_usd` |
| `steps` | yes | | A mapping of step name to step; at least one |
| `edges` | no | `[]` | The routes between steps, in the order written (see *Edges, loops and joins*) |
| `sandbox` | no | the project's: the machine for a Trusted one, a `lamproom:cli` container for Normal or Untrusted (under gVisor) | Where steps run, at least as strong as the project's trust gives ([[Repository Trust And Sandboxing#Built]]): `runtime` (`docker`, the default, or `opensandbox`), `image` (required), `env` (Docker only: the names of this machine's variables the container gets, never values), `egress` and `credentials` (OpenSandbox only). It is the flow's; a step has no `sandbox` key. Memory and CPU limits are not here: they are the project's (see *Project file*). See [[OpenSandbox Runtime]] |

## Projects and isolation

A run needs a project, and the project's trust decides where its steps work: the machine (Trusted), a `lamproom:cli` container (Normal) or a container under gVisor (Untrusted). The table and the reasons are in [[Repository Trust And Sandboxing#Built]]; `isolation.ts` and `isolate` in `flow-run.ts` decide it. `--check` and `--mermaid` run nothing and need no project. A run is refused, exit 2 with nothing launched, for each of these; `--resume` asks again and refuses as `<run folder>: cannot resume: <line>` (see *Stopping and resuming*).

| Refusal | Line (`<folder>` is the run's) |
|---|---|
| No project | `<folder>: not in a Lamproom project (none in <data folder>/projects.json); create one for this repo first` |
| Docker down, slow or missing the image | `Docker is not running`, `Docker did not answer in 10 s`, or `no image lamproom:cli; build it from the repo root: docker build -f docker/Dockerfile -t lamproom:cli .` (`LAMPROOM_IMAGE` or the flow's `sandbox.image` names another tag). For any Docker box, Normal and Untrusted included |
| A credential not set | One line per variable the agents need: `CLAUDE_CODE_OAUTH_TOKEN is not set: a container cannot use this machine's login. Run claude setup-token and set CLAUDE_CODE_OAUTH_TOKEN where Lamproom runs`; for OpenRouter, `Save the key in Settings → LLM Provider → OpenRouter, or set OPENROUTER_API_KEY` |
| Untrusted without gVisor | `Untrusted runs need gVisor, and this machine's Docker has no runsc runtime; set the project to Normal, or run it on a Linux host with gVisor`, on macOS too |
| Untrusted with OpenSandbox | `Untrusted runs need gVisor; this flow's OpenSandbox box is not gVisor` |
| Trusted with no one to answer | `this project is Trusted, so agents ask before edits and shell commands, and no one can answer here; run it in a terminal or from the runs page`: agent steps, and neither a terminal nor `--page`. Also at `--resume` |
| A planted `.git` | `<flow.yaml>: --folder: <path>/.git was not made by git for <repo>; a sandboxed step may have written it. Remove it and check the repo.` `<path>` is the first `.git` found walking up from the folder to the repo's top, so a `.git` planted in a subfolder is named, not only `<folder>/.git`. The same check refuses a `.git` that is a link or a file at the repo's top, or a folder inside the git dir. A folder in no git repository passes, with a warning |
| Windows | `sandboxes need Linux paths: …`, for a flow with its own `sandbox:` or a project that is not Trusted; run Lamproom inside WSL2 |
| A `settings.json` that does not parse | `<flow.yaml>: <why>; fix or delete it, then start again` (`, then resume again` for a resume). A key the schema refuses falls back alone: `-- settings.json: <why>; this run uses Lamproom's default for each` |
| The project's monthly cap | See *Stopping and resuming* |

A Normal project's agent containers hold fake keys and reach only their model APIs and the allowed hosts, through the run's egress proxy ([[Docker Egress Proxy Handoff]]). Every run prints `-- isolation:` (see *The terminal shows*).

## Project file

A sandboxed run reads `.lamproom.yaml` in `--folder`, the repo it works in, as it starts; it is meant to be committed with the repo. What a step may use depends on the repo and the machine, not on the recipe, so a flow cannot set these (Alex, 2026-11-10). The project page and the new project wizard write `check_command` and the `sandbox` limits here, keeping the file's other keys and comments. They then commit the file, and nothing else, when the project's base branch is checked out, because a run in a task worktree reads the copy cut from that branch's last commit (2026-12-08). On another branch, or when git refuses the commit (a hook, signing), the file stays uncommitted and the project page says so. Trust, network access and budget are never read from this file: they are Lamproom's, on the project record, so a repo cannot grant itself any of them; a file that names them fails the check below.

```yaml
check_command: pnpm lint && pnpm test   # what a step with an empty shell: runs
sandbox:
  memory_mb: 4096   # every container (Docker) or the box (OpenSandbox); a whole number, 64 or more
  cpus: 2           # 1.5 is a CPU and a half
```

| Key | Default | Meaning |
|---|---|---|
| `check_command` | none | The project's check: what a shell step whose `shell:` is empty runs (`shell:` or `shell: null`). A run with such a step in a folder whose file sets none is refused: `steps.check.shell: empty, so it runs the project's check_command, and <folder>/.lamproom.yaml sets none`. `--check` without `--folder` has no project, so it passes. The project page sets it (see [[Projects Index]]) |
| `sandbox.memory_mb` | Docker: a quarter of what `docker info` reports, or no limit when it reports nothing. OpenSandbox: the SDK's 2 GiB | `--memory` on each Docker container, agents' and checks' alike; the box's `memory` under OpenSandbox |
| `sandbox.cpus` | Docker: no limit. OpenSandbox: the SDK's 1 | `--cpus`; the box's `cpu` |

Any other key, or a wrong value, stops the run before it starts, with exit code 2: `<folder>/.lamproom.yaml: sandbox.memory_mb: Invalid input: expected number, received string`. A run without `sandbox:` reads the file only for an empty `shell:`. The limits are pinned in `flow.json` (`config.sandbox.limits`), so `--resume` keeps them. The terminal says them after the run folder: `-- sandbox limits: 1983 MB of memory (a quarter of Docker's), any CPUs`, with ` (from .lamproom.yaml)` when the file set one. A step killed at its limit ends as `exit code 137: killed by SIGKILL, out of memory most likely (the sandbox's limit is <n> MB; see .lamproom.yaml)` (`cli/src/project.ts`). The limit is per container, so parallel steps at their limit can still fill Docker's memory.

## Step fields

A step is an **agent step** unless it has `shell` or `manual`.

| Field | Default | Checked | Meaning |
|---|---|---|---|
| `class` | from `defaults`, else `standard` | `deep`, `standard` or `fast`; not together with `model` | The usual way to choose a model: the profile in use gives the class a model and an effort for the step's `adapter`. A class with no model for that CLI is refused: `steps.a.class: no <cli> model for <class> in <profile>`. The run records the class and the profile in `flow.json`. See [[Model Catalogue]] |
| `model` | from `defaults` | as `lr-run-agent` checks it | A model named directly, in place of `class`. `--check` warns that the step names a model directly |
| any other `lr-run-agent` key but `folder` | from `defaults` | as `lr-run-agent` checks it | `adapter`, `effort`, `system_prompt`, `plugins`, `skills`, `skill`, `permissions`, `guards`, `limits`: see [[Run Config Reference]] |
| `prompt` | none | an existing, non-empty file, relative to the flow file | The step's own instructions, after the task text. An agent step needs `prompt`, `skill` or `system_prompt` |
| `requires` | `[]` | each produced by a step before this one | Artifact types this step reads. They are listed in its prompt under *Read these first:* |
| `produces` | `[]` | no two steps produce one type | Artifact types this step must write. They are listed under *Write your output to:*, each at `<folder>/.lamproom/<run folder name>/<type>.md` |
| `gate: approval` | none | | A person approves this step's work before the flow moves on, even when the agent reports an outcome. A shell step may have one too |
| `max_attempts` | `3` | a whole number, 1 or more, on a step a rework edge leads back to | The most attempts rework may give this step (see *Loops*). Every attempt counts: the first run, each rework, and each Retry at a gate other than *run failed*. Only rework is checked against it, so Retries at a verdict gate can make the next rework escalate at once. On any other step it is an error: `steps.review.max_attempts: no rework route leads back to review, so nothing reads it` |
| `manual` | none | not empty; not together with `shell` | What a person does, which makes this a manual step (see *Manual steps*) |
| `shell` | none | | A command, which makes this a shell step. Empty (`shell:`), it runs the project's `check_command` (see *Project file*) |
| `write_roots` | the folder | each a path inside the folder, relative to it; agent steps only | The only folders this agent step may edit files in, under `--folder`. An absolute path, `~` or `..` is `steps.tests.write_roots.0: must be a path inside the folder, relative to it`. Its artifacts folder is always allowed, so `write_roots: []` leaves it only that |
| `timeout_minutes` | shell: `30`; agent: none, `30` in a draft run | above 0 | A run that lasts longer is stopped, and waits at a *run failed* gate: `run failed: timed out after <n> minutes`. The clock stops while one of the run's questions waits for a person, and for good once the run parks. An agent step has no default, since its `limits` bound it, except in a draft run, where it gets `30` unless the step sets its own |

The closing line of an agent step's prompt is `lr-run-agent`'s. When the step's verdict is read, because an `on_pass` or `on_fail` edge leaves it or it has `gate: approval`, the step is offered the `set_outcome` tool, and its closing gains: *"Before you stop, report your verdict with the set_outcome tool: "pass" if the work meets the task, "fail" if it does not, with a one-line reason."* Any other agent step has no such tool, and an outcome its provider reports is ignored, so a last step that sums up the work can never hold a finished flow at a gate.

When the run has no ceiling (`--budget-usd 0`, or `budget_usd: 0` without `--budget-usd`), `--check` and a normal start warn, without failing, about an agent step with neither `limits.max_turns` nor `limits.budget_usd`: `steps.<name>: no limits.max_turns or limits.budget_usd, and the flow has no budget; nothing stops a looping agent`. With a ceiling, each run is capped by what is left of it.

### Shell steps

- `sh -c <command>` runs in the folder. Exit 0 is `pass`, anything else is `fail`, except a shell that could not run its command or died by a signal. Those are setup failures, which wait at a *run failed* gate: `exit code 127: command not found`, `exit code 126: the command cannot run`, `killed by <signal>`, `exit code 137: killed by SIGKILL, out of memory most likely` (a child, or a container, killed by SIGKILL: the shell or `docker` hands it on as 137), and in a sandbox `exit code 125: the sandbox could not start the command`. A crash such as 139 (SIGSEGV) is the check's own `fail`.
- It ignores `defaults`, and a `lr-run-agent` key or `write_roots` on the step itself is an error: `steps.check.model: not used by a shell step`.
- Its output, stdout and stderr in order of arrival, is not shown as it comes. The last 20,000 characters of it go into the run log's `result` line (`output`), and into the step's one artifact when it declares one (`produces: [check_output]`). The last non-empty line is printed, cut at 300 characters: `-- check: last output: 3 failing`. A check that is stopped or times out keeps the output it had.
- `$LAMPROOM_ARTIFACTS` holds the artifacts folder, so a check can read what earlier steps wrote. `$LAMPROOM_NOTE` holds a person's note for this run, when a gate decision gave one.
- Its environment has no variable whose name ends in `_KEY`, `_TOKEN`, `_SECRET` or `_PASSWORD`, in any case. The removed names are printed at start: `-- shell steps run without: …`.
- Its input is empty, so a command that waits for input sees end-of-file.
- It runs in its own process group, so stopping it also stops the commands it started. It ends when its shell exits, and whatever it left running in the background is stopped then (SIGTERM, then SIGKILL 2 s later), so `pnpm start > server.log 2>&1 & pnpm e2e` ends with the tests. The run log's `pid` line names the group and when it started, so the next `lr-run-flow` can stop it should this one be killed with `kill -9` (see *Safety*).

### Manual steps

As built (2026-12-06), a step with `manual: <what the person does>` runs nothing. It asks whoever answers the run, the terminal or the runs page under `--page`, and the step waits for the answer. A **Pause** ends a manual step that is waiting as interrupted, not failed, so no *run failed* gate opens, and `--resume` asks it again. Claude's call (D5), open to Alex's review.

- **The question.** `<step>: <what the person does>`, with a choice of **Done** or **Not done**, then a note. When the step lists an artifact it `produces`, the note is required and is asked as `What you did, saved as <path>`; otherwise it is `Note for the next step (optional)`. The question's help line names the step's input files that exist (`See: …`) and any note a gate decision gave.
- **The result.** **Done** is a `pass` and **Not done** a `fail`. The note, when there is one, is the run's reason, and with a `produces` type its text is written as that artifact. A note that is not empty is also kept for project memory. The run costs $0 and has no timeout. It takes no turn in the run queue and does not count toward `--max-runs`. The terminal prints `-- <step> attempt <n> (manual)`, and `--mermaid` labels the node `<step> (manual)`.
- **Not done is a fail.** Not done twice is flagged like a check that fails the same way twice: when an `on_fail` route would rework a step and the step's last two failed runs were both Not done, the target's gate reads `<step> failed the same way twice`. The note does not count, and a Done between them does not reset it. It follows an `on_fail` route, and with no route for a fail the step waits at the usual gate (`failed, and no edge handles a failure`). A manual step whose only routes are `always` carries on after **Not done**, so `--check` warns: `steps.sign-off: "Not done" still goes on to <steps>; give the route condition: on_pass to stop on it`.
- **What a manual step may not have.** `--check` refuses each of these:

| Message | Cause |
|---|---|
| `steps.<name>.manual: say what the person does` | an empty `manual:` |
| `steps.<name>: set shell or manual, not both` | both keys |
| `steps.<name>.<key>: not used by a manual step` | an `lr-run-agent` key (`adapter`, `class`, `model`, `effort`, `permissions`, `limits` and so on), `write_roots` or `timeout_minutes` |
| `steps.<name>.gate: a manual step already waits for a person` | `gate: approval` |
| `steps.<name>.produces: a manual step writes one artifact, the person's note` | more than one `produces` type |

- **Without anyone to answer.** A run with a manual step and no terminal and no `--page` is refused, with exit 2, at the start and at `--resume`. The start says `<flow.yaml>: this flow has a manual step, and no one can answer here; run it in a terminal or from the runs page`; `--resume` says `<run folder>: cannot resume: this flow has a manual step, and no one can answer here; run it in a terminal or from the runs page`.
- **Slack.** A manual step's question is posted to Slack only for a run started with `--page` (the runs page), with Slack connected (a bot token set), once it has waited the project's escalation minutes, and a question that looks like it holds a secret is posted as a link to Lamproom only. A run in a terminal without `--page` never reaches Slack.

## Edges, loops and joins

An edge is `{ from, to, condition }`. `condition` is `always` (the default), `on_pass` or `on_fail`. At most one edge goes from one step to another. yamlgraph's habits get an error that says what to write instead:

| Written | Error |
|---|---|
| `to: [a, b]` | `edges.0.to: one step name; write one edge per pair of steps` |
| `condition: score < 0.8` | `edges.4.condition: must be always, on_pass or on_fail` |
| `from: START` or `to: END` | `edges.7.from: no START or END here; a flow starts at the step no edge points to (or the one entry: names) and ends when nothing is left to run` |

- **The entry** is the step `entry:` names, or else the step no edge points to. A flow that loops back to its first step has no such step, so it must name it: `build → check` plus an `on_fail` edge `check → build` needs `entry: build`. Without it: `steps: no entry step: every step has a route into it; name the first one with entry:`. Rework edges are not used to guess, because they can point at the wrong step: in the loop `draft → judge`, `judge → critique` (`on_fail`), `critique → draft`, the step only a rework edge points to is `critique`, but the flow starts at `draft`. A flow has exactly one entry; when several steps have no edge into them, each gets an error: `steps.a: no route leads here, nor to "b"; a flow starts at one step, so route the others in`. `--check` names the step a flow starts at.
- **A step finishes, then its routes fire**: every `always` edge, plus the edge matching its outcome. A rework edge fires last, after the others fired with it, so the order edges are written in changes nothing. Each target starts as soon as nothing live can still feed it (see *Joins*), so fired routes run in parallel (up to `--max-runs`).
- **A fail that no edge handles** (no `always` or `on_fail` edge) waits at a gate. **A pass that fires no route** ends its branch.
- **Joins.** A step with several edges into it waits for each of those steps while it is waiting to start, running or waiting for a decision, or while a step in one of those states can still reach it. A join behind a conditional edge that never fires runs once nothing can still feed it; `--check` warns: `steps.d: waits for "a", whose route here is conditional; if it does not fire, d runs without it`. A conditional edge further up, without which one branch never runs while the join still can, gets `steps.d: waits for "c", which runs only if the conditional route a → b fires; if it does not, d runs without it`. A condition above the fork, which cuts off every branch at once, gets no warning.
- **The flow is done** when no step is waiting to start, running, or waiting for a decision.

### Loops

- **Rework.** An `on_fail` edge back to the step itself, or to a step before it along `always` and `on_pass` edges, is a rework edge. Every other edge is forward, and forward edges may not loop: `steps: routes loop without an on_fail route back: a, b`.
- **A rework edge is its step's only `on_fail` edge.** A rework resets the steps after its target, so another `on_fail` route fired by the same failure would act on steps being reset: `steps.check: on a failure it would rework "impl" and also take the on_fail route to "notify"; a rework route must be its step's only on_fail route`. Forward `on_fail` edges on their own are fine.
- **What rework does.** It reruns the target with the failing step's artifacts added to its inputs, less any the failing run did not write this time, so a stale copy from an earlier round is not passed on. Every run so far of the target and of the steps after it counts as wasted, a run of those steps still going is stopped, and those steps start again from attempt 1. A step after the target that a route from outside the reset had already fed, a join, waits again with that input, and runs once nothing can still feed it.
- **Only artifacts carry the failure.** The reason an agent gave with `set_outcome` stays in its run record, its outcome file and its log; it does not reach the rework run. A step that sends work back should produce something, or the target runs again without seeing why; `--check` warns: `steps.check: reworks "impl" on a failure but produces nothing, so impl runs again without seeing why`. A person's note at a Reject does reach it (see *Gates and their choices*).
- **The attempt budget belongs to the target.** Every loop into it shares it, so a failed check and a failed review draw on the same `max_attempts`.
- **When it is spent**, the target waits at an escalation gate (`impl has used 3 of 3 attempts`), and nothing runs it. The escalation also stops and discards what runs after the target, the failing step included, since Retry and Fail the flow would both discard it; nothing after the target can fail into the gate meanwhile.
- **Stuck checks.** A shell step that fails with the same output as its previous failure escalates at once (`check failed the same way twice`), whatever is left of the budget, and stops what runs after the target as above. "The same" compares the last 20 non-empty lines, with absolute paths cut to their file name, then UUIDs, hex ids of 7 or more characters that contain a digit, durations with their unit (`980ms`, `1.02s`, `2 min`), day and month names, and digits removed, so timings, dates, ids and paths don't count. A failing check that prints nothing is never stuck.

A worked example, a reviewer agent that sends the work back to its implementer, is in [[Run Flow Review Loop]].

## How a step's outcome is decided

- **Agent steps.** The verdict the agent reported with `set_outcome`; else the provider's own result; else none. A missing outcome is never a pass. A step whose edges and gate don't read the verdict keeps none (see *Step fields*).
- **Did the agent write its outputs?** An output counts as written only if this run wrote it: a copy left by an earlier attempt doesn't count. A missing one sends the step to a gate (`did not write: plan`).
- **A failed run** (a provider error, a limit hit, a crash, an agent CLI's nonzero exit, a timeout, or a shell step that could not run its command or died by a signal) sends the step to a *run failed* gate. It never uses up an attempt. Until 2026-12-06 nothing retried it by itself. Now an agent run whose error text reads as a rate limit, an overload (`overloaded`, or a status 429, 500, 502, 503, 504 or 529 after `API Error`, `HTTP` or `status`) or a network error (`ECONNRESET`, `ETIMEDOUT`, `socket hang up`, `fetch failed` and the like) runs again as the same attempt first, after 30 s, 2 min and 8 min (see *Automatic retries*).
- **No outcome.** A step with `on_pass` or `on_fail` edges and no outcome waits at a gate (`no outcome reported`). A step with only `always` edges needs none.
- **A missing input** doesn't stop a step: it runs, and `-- plan: missing input notes; it runs without it` is printed, for agent and shell steps alike. An agent step's preamble, the task text, ends with *"Missing inputs (an earlier step did not write them): notes"*, after any note and before the files to read, the outputs and the step's own prompt.

## Gates and their choices

A gate stops one step until a person decides; other branches keep running. In a terminal, `lr-run-flow` prints `-- <step> needs a decision`, then asks:

- **The decision**, headed `<step>: <reason>`, with `See: <paths>` naming the evidence files that exist; at a *run failed* gate, the run's log too, `<run folder>/<NNN>-<step>.jsonl`;
- **A note**, *Note for the next run (optional)*. It goes to the runs the decision starts: Approve's to the steps its `on_pass` and `always` routes start, Reject's to the steps its `on_fail` and `always` routes start (a rework target included), and Retry's to the run it starts. With no note typed, a Retry at a *run failed* or verdict gate passes on the note the attempt started with, and a Retry at an escalation the note of the Reject that led to it. An agent run gets the note at the end of its preamble, the task text: *"A person's note for this attempt: <note>"*; a shell run gets it as `$LAMPROOM_NOTE`. After *Fail the flow* nothing runs, and the note is kept only in `flow.jsonl`.

| Reason | When | Choices |
|---|---|---|
| `approval needed`, plus `; it reported <outcome>` and `: <reason>` when set | an approval step finished | Approve, Reject, Retry, Fail |
| `no outcome reported` | a conditional step reported no outcome | Approve, Reject, Retry, Fail |
| `failed, and no edge handles a failure`, with `(<reason>)` after *failed* when set | a fail that no edge handles | Approve, Retry, Fail |
| `did not write: <types>` | an agent run left an output unwritten | Approve, Reject, Retry, Fail |
| `<target> has used <n> of <max> attempts`, or `<target> has used <n> attempts, past its max_attempts of <max>` when Retries already took it past | a loop's budget is spent | Retry, Fail |
| `<step> failed the same way twice` | a stuck check | Retry, Fail |
| `run failed: <error>` | the run itself failed or timed out | Retry, Fail |
| `run failed: <error>; retried 3 times` | an agent run failed with a transient error a fourth time, after three automatic retries | Retry, Fail |
| `stopped by you` | a person clicked **Stop this run** on the runs page | Retry, Fail |

Reject is offered only when the step has an `on_fail` edge.

| Choice | Label | Effect |
|---|---|---|
| `approve` | Approve (pass) | The step passes, over the agent's own verdict |
| `reject` | Reject (fail) | The step fails, and its routes fire as for any fail: its `on_fail` route, and its `always` routes too. Use `on_pass` for a route a Reject must not take |
| `retry` | Retry this step | At a *run failed* gate, the same attempt again. At a spent loop, one attempt past the budget, so the next failure escalates at once. At a stuck check with attempts left, the next attempt, within the budget: it escalates again only if the check fails the same way or the budget runs out. At an escalation the target reruns with its `requires` plus the failing step's outputs the gate showed. At any other gate, the next attempt; the run it replaces counts as wasted. A Retry is never refused at `max_attempts`, but its attempt counts toward it |
| `fail` | Fail the flow | Stops every running step and ends the flow as failed. Only a person fails a flow |

- **Questions take turns.** Gates and agents' questions (`-- <step> asks:` heads an agent's batch) are asked one at a time, first come first served. Lines printed meanwhile wait until the prompt closes.
- **Without a terminal** (input piped in), a gate waits unanswered. When nothing else can run, the flow pauses with exit 3, printing `-- waiting for a decision: <steps>` and `-- continue with: pnpm lr-run-flow --resume <run folder>`. Agents' questions are answered *"No one can answer questions in this run."*, as in `lr-run-agent`.

## Stopping and resuming

- **Ctrl+C** (or SIGTERM, or closing the terminal) prints `-- stopping`, takes down any open prompt, stops every run, and exits 130 with the `--resume` hint. The runs it cuts off print no end line. Ctrl+C at a prompt counts the same. A second press more than 300 ms later quits at once: it kills (SIGKILL) every run still going, each check's process group and each agent's CLI, with the CLI's process group on this machine on macOS and Linux (on Windows, the CLI's tree), removes the live agent runs' `/tmp/lr-*` folders, and leaves the lock behind, so the next `lr-run-flow` in the folder warns that this one ended without cleaning up (see *Safety*).
- **The budget.** `budget_usd`, or `--budget-usd` when given, is the most the whole flow may spend: the sum of its runs' recorded costs (`costUsd`), resumes included. A run whose cost is unknown adds nothing, and outside Docker an OpenCode model with no price adds $0 (in a Docker run the egress proxy counts each call at the price saved when the model was approved, so that $0 no longer hides spend). Each agent run may spend only what is left: its `limits.budget_usd` becomes the lower of its own and the ceiling less what is spent, and its provider stops the run there, which fails it (a *run failed* gate). Outside Docker, runs launched together may each spend all that is left, and a provider stops a run only once it has reached its cap, so a flow can end a little past its ceiling. In a Docker run the egress proxy prices every model call and `lr-run-flow` adds each one to the budget as it is spent, so a step run costs the higher of what the proxy priced and what its CLI reported, never the sum. The flow stops at the first call that takes the total past the ceiling: the proxy refuses the boxes' later model calls and the live runs are stopped. The call that crosses the line still finishes, and runs going at once may each finish one. An agent waiting on a question is the exception: when a stop over the budget parks it, the proxy is not told, so the agent can spend during its park grace to save its place. A Trusted run, an OpenSandbox run, Ollama and a box with a real key of its own are not counted this way. The ceiling is checked again as each run ends. When a run ends and the flow has spent its ceiling, and the flow has not ended, `lr-run-flow` stops the live runs, which count as wasted, records runs still waiting for a `--max-runs` slot as `not launched`, and takes down any open gate prompt. The flow then pauses, with exit 3:
  ```
  -- flow paused: 2 runs, $0.20 of $0.15 spent, $0.00 wasted
  -- the budget is spent: $0.20 of $0.15
  -- continue with: pnpm lr-run-flow --resume <run folder> --budget-usd <more>
  ```
  When a step waits at a gate, `-- waiting for a decision: <steps>` comes before the budget line. `flow.json` pins the ceiling as `config.budgetUsd`. A `--budget-usd` given to `--resume` replaces it there, larger, smaller or `0` for none, so the next resume keeps it too. With room left under the ceiling, `--resume` reruns the runs the ceiling cut off, asks again any gate left open, and carries on.
- **The project's monthly cap.** A project's *Budget* setting (`budget.capUsd`, `alertAt`, `onLimit`; [[Project Settings]]) caps what all its runs spend in a calendar month, local time. Each step run's cost counts in the month it was spent (its record's `costAt` in `state.json`), toward the innermost project whose repo holds its folder; a record without a `costAt` counts in the month its run folder's name says the run started, and one in a folder named without a time counts in no month in the project's other runs' sums, but in the current month in the run's own check, as a resume reads it (`projectSpendUsd` in `cli/src/projects.ts`, `budget.ts`). A resumed run is checked against this month's spend, so what it spent in an earlier month does not count against this one, and a run that crosses into a new month is checked against the new month from its next check. With no cap nothing below happens. Otherwise, as the run starts or resumes:
  - Spent at or past the cap, it is refused with exit 2 (exit 4 for *ask me first*, which the flag lifts): `project <name> has spent $<spent> of its $<cap> for <Month>; raise its monthly cap in the project settings, or wait for <Next>`. For *ask me first* the line goes on `; to run it anyway, add --over-project-budget`, and with that flag the run goes ahead with `-- project budget: over its $<cap> for <Month>; running anyway (--over-project-budget)`, capped by the flow's own budget only, until the run next pauses; a run that crosses into a new month in the meantime stays without a project cap until then.
  - Otherwise it prints `-- project budget: $<spent> of $<cap> spent in <Month>` after the isolation line, and `-- warning: project <name> has spent <pct>% of its $<cap> for <Month>` past the alert percentage.

  While it goes, each agent run's `limits.budget_usd` is also no more than what is left of the cap, read again from every run folder each time, so another run's spend counts as it is written; the cap is read again too, so one raised, lowered or removed on the project page applies at the next check. When the cap is spent the flow pauses as on its own ceiling, with `-- the project's budget for <Month> is spent: $<spent> of $<cap>` and `-- continue with: pnpm lr-run-flow --resume <run folder>` (plus ` --over-project-budget` for *ask me first*; with the flow's own budget spent too, both lines are printed and the hint carries ` --budget-usd <more>` as well). Agent runs going at once, parallel steps of one run included, may each spend what was left, so the cap can be passed by up to one agent run per agent run going at once (`projectCap` in `cli/src/flow-run.ts`). The runs page shows the refusal with **Start anyway** or **Resume anyway**, which send the flag.
- **`--resume <run folder>`** continues from the folder's `flow.json` and `state.json`, printing `-- resuming <run folder>` in place of the start lines. It takes no `--folder` or `--task`: `flow.json` pins the run's folder (`config.folder`). The YAML is not read again, so a fixed prompt takes a new run; skill and plugin folders are read at every launch, so they are not pinned. It keeps the `--max-runs` the flow started with, unless `--max-runs` is given again, and the ceiling, unless `--budget-usd` is given. Before it goes on, it stops what the last host left running in this run folder, as a stale lock does (see *Safety*), in case that lock was deleted by hand: `-- stopped 1 run the last lr-run-flow left running`. Uncommitted changes are not checked, because the tree now holds the flow's own edits. A run that was cut off counts as wasted, and its step runs again at the same attempt. A run still waiting for a `--max-runs` slot was never launched: it is recorded as `not launched`, not wasted, has no log, and starts on resume. Open gates are asked again.
- **It refuses**, with exit 2, as `<run folder>: cannot resume: …`:
  - `no state.json`; `state.json is not JSON; start the flow again`; `state.json is not a flow's state; start the flow again`;
  - `no flow.json`;
  - `flow.json is not the one this run wrote (edited, or from before runs were signed); start the flow again`, when `flow.json.sig` is missing or does not match the file; checked before any field of the pin is read, so a run paused before runs were signed cannot resume. When `<data folder>/run-key` cannot be used, the line names it instead: `<data folder>/run-key is not a Lamproom key: delete it and start the flow again` (deleting it makes every earlier run unresumable);
  - `flow.json is not JSON`; `made by a different version of lr-run-flow`;
  - `the flow already ended (done)`, or `(failed)`;
  - `its project's isolation changed since it started, or its flow.json was edited; start the flow again`, when the pin does not hold a folder, sandbox and isolation of the shape Lamproom writes, or its sandbox or isolation is not what the project gives now: a pin read as untrusted input, since an agent may have written it, and it must never take the run below its project's tier;
  - `folder not found: <path>`, when the run's folder has been moved or deleted (it is never made again);
  - a `settings.json` that does not parse (`<why>; fix or delete it, then resume again`);
  - the project: `its project is gone`; `its folder is no longer in its project <name>`; `the pin names project <id>, but the folder belongs to <name or no project>; start the flow again`;
  - the isolation refusals of *Projects and isolation*, as the project is now (Docker down, a credential not set, gVisor gone), each on its own line, and the Trusted one: no one can answer;
  - `its OpenSandbox box is not recorded in sandbox.json; start the flow again`, for a run in a box with no `sandbox.json`; and `<why>: its edits cannot be resumed; start the flow again`, when the recorded box cannot be reached (a fresh box would not hold the flow's edits);
  - `the budget is spent, $0.20 of $0.15; give a larger one, or 0 for none, with --budget-usd`, while what the runs have spent reaches the ceiling it would use, the pinned one or the `--budget-usd` given;
  - the project's cap line above, while the project's runs that month, this one included, have spent its cap (exit 4 for *ask me first*);
  - the lock line, when another `lr-run-flow` holds the folder.

## Automatic retries

As built (2026-12-06), `lr-run-flow` retries an agent run that failed for a reason waiting may cure. Claude's call (D2), open to Alex's review.

- **Which failures.** Only an agent run's own error, and only when its text matches a rate limit, `too many requests`, an overload (`overloaded`), a status `429`, `500`, `502`, `503`, `504` or `529` said as one (after `API Error`, `HTTP` or `status`, so OpenCode's `reached the limit of 500 steps` is not one) or a network error (`ECONNRESET`, `ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, `EAI_AGAIN`, `socket hang up`, `fetch failed`, `network error`). The match reads the error text (`isTransient` in `cli/src/flow-exec.ts`), since no adapter classifies its failures. Shell steps, timeouts, a stop (**Stop this run**, Ctrl+C), a run that could not be set up, and every other failure are not retried: they open the *run failed* gate at once.
- **What happens.** The failed run is wasted and uses no attempt. The host waits 30 s, then 2 min, then 8 min, and the step runs again as the same attempt, printing `-- <step>: retrying in 30 s (1 of 3)`, `retrying in 2 min (2 of 3)` and `retrying in 8 min (3 of 3)`. The run's record in `state.json` carries `retry`, and the runs page adds `· retry <n> of 3` to the step's cell.
- **The fourth failure** opens the gate: `run failed: <error>; retried 3 times`. A person's **Retry** there starts the attempt again with its retry count at zero.
- **While one waits.** A retry waiting out its backoff is a queued run. **Stop this run** removes it (`stopped by you`), and Ctrl+C or **Pause** records it as a run that never launched, for `--resume` to start.

## The run queue

As built (2026-12-06), one line holds the runs of every `lr-run-flow` on this machine, so a cap holds across flows. Claude's call (D1), open to Alex's review.

- **The setting.** **Settings → General → Runs at once** is the app setting `maxRuns`: a whole number from 0 to 64, default 4, and `0` for no limit (`a whole number from 0 to 64; 0 for no limit`). It caps the agent and shell runs going at once on this machine. `--max-runs` is separate, and caps one flow.
- **The line.** The table is `run_queue` in `<data folder>/lamproom.db` (migration `0004_run-queue.sql`): a row per run, with its host, its host's pid, `queued` or `running`, and when it joined. Before it launches a run, a host joins the line and then claims a slot. A claim counts the running rows, checks that the run is first in line (by when it joined) and takes the slot, all in one immediate SQLite transaction, so two hosts cannot both take the last slot. A run is launched only when its claim succeeds. A run whose claim fails waits, and the host looks again at once when one of its own runs ends and every second otherwise (a slot another host frees can sit idle up to a second).
- **What it prints.** `-- <step> waits its turn: this machine runs <n> at once (Settings → General → Runs at once)`, once for each run. While a run of this flow waits for a slot and none of its runs is going, `host.json` says `queued` and the runs page shows the run as `queued`, with a banner.
- **What gives a slot back.** A run's end, **Stop this run**, **Pause** (the runs waiting give up their places at once), a stop, and the host's own end. A host killed outright cannot: the next claim, from any host, removes the rows of a pid that no longer exists (`process.kill(pid, 0)`; `EPERM` counts as alive). A pid reused by another process keeps a dead host's rows until that process ends (a `ponytail:` note in `cli/src/run-queue.ts`).
- **Lowering the setting** stops nothing. No new run starts until fewer runs than the cap are going. The setting is read afresh at each look.
- **Manual steps and parked runs take no turn.** A manual step never joins the line, and a parked run has ended, so it holds no slot.
- **A broken database.** When `lamproom.db` cannot be opened, the run goes on without the cap: `-- run queue: not opened: <why>; this run starts without waiting its turn`.

## Stop one run, pause and park

As built (2026-12-06), the runs page can end one run, hold a flow back, and park an agent that waits. Claude's calls (D3 and D4), open to Alex's review.

- **Stop this run.** `POST /api/runs/<run>/stop` with the body `{ "run": <run id> }` writes `<run folder>/stops/<run id>`; with no body it still stops the whole flow, as before. The host checks every 400 ms, removes the file and stops that run, which ends with the error `stopped by you`, wasted. Its step waits at a *run failed* gate with that reason, offering **Retry** (the same attempt) and **Fail**; the gate is that run's pause, and the other branches go on. The route refuses with `run <n> is not going; nothing to stop`, or `the run is <status>; nothing to stop`. A run that is still queued, or waiting out a retry, is never started and ends the same way at cost $0.
- **Pause.** `POST /api/runs/<run>/pause` writes `<run folder>/pause`; the host removes it, prints `-- pausing: the runs going now finish, and nothing new starts`, and writes `"pausing": true` to `host.json`. The runs going finish and nothing new starts: queued runs give up their places, and each is recorded as never launched once nothing is going. Open gate prompts are taken down and asked again at `--resume`. When nothing is going, the flow exits as paused, with **exit 3**, printing the usual `-- continue with: pnpm lr-run-flow --resume <run folder>`. A run waiting on an agent's question does not hold the pause: it parks (below). The route refuses with `the run is <status>; nothing to pause`. A Pause that arrives while the flow is already stopping is ignored. A `pause` file or `stops/` folder a crashed host left behind is removed when the next host starts, so it cannot hit the run that resumes.
- **Park.** An agent's question left unanswered for 20 minutes parks its run. The broker answers `no_answer_yet`, the agent writes what it has done and what is left to `<folder>/.lamproom/<run folder name>/.parked/<NNN>-<step>.md` and ends its turn, and the run ends. It has 2 minutes to do that before it is stopped. Questions the agent asked meanwhile, queued behind the one on screen, park with it and are asked again together. The host prints `-- <step> parked: its question waits for you; nothing runs or bills meanwhile`, and the step stays `running`. The parked run holds no slot and bills nothing, and its cost counts as spent, not wasted. The question is still asked, in the terminal and on the page, under `-- <step> asks:`. **Stop**, **Pause**, Ctrl+C and the desktop app quitting park an agent that is waiting in the same way, instead of cutting it off: the host prints `-- stopping: <n> agent(s) waiting on a question save their place first`, and a flow that ends paused prints `-- waiting for an answer: <steps>`. On Windows, quitting the app still ends the process tree, so the agent is cut off (see [[Deferred Work#Run engine gaps]]).
- **The answer.** It starts a new run of the same attempt, which resumes the parked one: a fork of its session where the provider can fork (`resume_fork`) and the session survives, which is on this machine and, while the box lasts, in an OpenSandbox box; in a Docker container, or when the session id is unknown, a fresh run whose prompt carries the task, a pointer to the notes file and the answers. Either way the prompt says `Your questions have been answered:`, one line a question, then `Carry on where you left off.`. The resumed run takes a turn in the run queue like any other. A transient failure of a resumed run retries as a resume of the same parked run, so the answers are not lost. So does a person's **Retry** at the *run failed* gate, which also carries the note typed with it. Only the first pick-up of a parked run forks its session: a later one (that Retry, or a restart after a resume was cut off) replays, with the whole task, the pointer to its notes and the answers. A fork whose session is gone (the CLI ends before it starts one, spent nothing, with an error that is not a transient one) starts over in the same run in the same way: the host prints `-- <step>: its earlier session is gone; it starts over with your answers`. A **Retry** of a run that resumed nothing starts the step fresh, as before. An approval question (a Trusted project's *ask before edits*) is not parked.
- **`--resume`** asks a parked run's questions again. The run viewer reads such a step as `waits for your answer`, and a banner on a paused run names it.

## The runs page

`/runs` in the app lists the run folders in the app's runs folder (`runs/` in Lamproom's own folder, or `LAMPROOM_RUNS_DIR`), where `lr-run-flow` puts its runs too, from whatever folder you start it and shows one run: a summary, a cell per step, each run's log, artifacts, `changes.patch`, spend and the sandbox. When a run ends, whatever the status (a pause included), `lr-run-flow` copies its artifacts, the top-level `*.md` files and never a link, into `<run folder>/artifacts/`, overwriting; the page reads the live folder while it exists and that copy once a cleanup deletes it, and counts a run with neither as lost. A copy that fails prints `-- warning: the artifacts were not kept in the run folder: <why>` and changes nothing else. A crash makes no copy; the next end of a `--resume` makes it, and a resume never copies back. The copy has no size limit. It reads the run folder only, so any run shows, with or without `--page`. With `--page` the page can also act:

- **Questions.** Every batch the terminal would ask, a gate's decision or an agent's question, is also written to `<run folder>/asks/<id>.json` as `{ id, heading, questions, at }`. The page answers by writing `<run folder>/answers/<id>.json`; the first answer, terminal or page, wins and the other is withdrawn. Both files go once it is settled.
- **Stop.** A `<run folder>/stop` file stops the flow as one Ctrl+C does; `--resume` continues it. This works with or without `--page`: every host watches for the file. Another stop file while it stops is a repeat, never the quit-at-once second Ctrl+C.
- **Stop one run and Pause.** `<run folder>/stops/<run id>` stops one run, and `<run folder>/pause` pauses the flow (see *Stop one run, pause and park*). Both work with or without `--page`.
- **Host.** `<run folder>/host.json`, `{ pid, page }`, is there while a `lr-run-flow` drives the run; the page reads a run with no live host as paused. It also says `"pausing": true` after a Pause and `"queued": true` while every run this flow has waits for a slot (see *The run queue*).
- **Resume.** The page's *Resume* runs `lr-run-flow --resume <run folder> --page` in the background, with `--budget-usd` when a new budget is given; its output goes to `<run folder>/resume.log`. A refusal comes back to the page with lr-run-flow's words, as for a new run. A refusal for an *ask me first* project's cap (exit 4) also offers **Resume anyway**, which adds `--over-project-budget`; New run offers **Start anyway** the same way.
- **Allow host & retry.** At a *run failed* or escalation gate of an OpenSandbox run, a third question, *Host to allow before the retry*, takes a host name. With Retry, the box is let reach it at once and the host is added to `sandbox.egress` in `flow.json`, so a resumed run's box allows it too.

## Safety

- **Uncommitted changes.** Checks can run `git checkout .` or `git clean`, so a run refuses to start when tracked files in the folder have changes: `flow.yaml: --folder: uncommitted changes in 1 file(s); commit or stash them first, or pass --allow-dirty`. Untracked files don't count, because the flow's own new files usually are untracked, and `.lamproom/` never counts. Every agent step on the host or in Docker also starts with a snapshot of the folder (see *Guards*), so a file an agent wipes can be brought back. Outside a git repository it warns instead: `-- warning: <folder> is not in a git repository; nothing can undo the flow's edits`.
- **One `lr-run-flow` per folder.** `<folder>/.lamproom/lock` holds the running host's process id and the run folder's absolute path, `{ pid, runDir }`, written whole through a temp file, so it is never read half-written. It is taken before the uncommitted-changes check, so a second `lr-run-flow` is told that another one is working, not to stash the first one's edits: `flow.yaml: --folder: another lr-run-flow (pid 4242) is working here on /…/runs/<stamp>-flow; if it is not, delete <lock path>`. Taking it makes only `.lamproom/`, never the folder itself.
  - A lock whose process is gone is moved aside, checked and replaced, and what that host left running is stopped: the process of each run in its run folder whose log has a `pid` line and no `result` line. A process is signalled only while its start time still matches the `pid` line's `started`, since its pid may belong to another process by now; on macOS and Linux, a process group (a check's, or an agent's on this machine) is signalled even when its shell or CLI has gone, so a server it started in the background stops too; on Windows only a shell or CLI still running is stopped, with its tree. Each gets SIGTERM, then SIGKILL if it outlasts 2 s. The warning counts the runs, a whole group as one: `-- warning: a lr-run-flow (pid 4242) ended without cleaning up; stopped 1 run it left running`, or `… stopped 2 runs …`, or just `-- warning: a lr-run-flow (pid 4242) ended without cleaning up` when nothing was left. With no run folder to look in (a lock taken before the run folder was made, or a run folder that has gone), it ends `; check that none of its agents or checks are still running`. A process whose start time does not match is left alone: `-- warning: pid 4243 (<run log>) is running but may not be the process its run started; check it yourself`.
  - On macOS and Linux, an agent's CLI on this machine runs in a process group of its own, which its `pid` line names (`"group":true`), so what it started is stopped with it. A host that ends while such a group still runs kills it (SIGKILL) on its way out; a host that dies without exiting, as with `kill -9` or Ctrl+\ (SIGQUIT, which `lr-run-flow` doesn't handle), leaves it to the next run. On Windows the line says `"group":true` too, but there are no groups: a stop ends the CLI's tree while the CLI runs, and what the CLI started in the background outlives it ([[Deferred Work#Run flow safety and leftovers]]). A boxed agent's line names none: it ends with its box.
  - A lock that cannot be read refuses: `flow.yaml: --folder: cannot read <lock path>; if no lr-run-flow is working here, delete it`.
  - On exit a host removes the lock only while it is its own.
  - If a check deletes the lock (`git clean -fdx`), the next state save takes it again. If another `lr-run-flow` took the folder meanwhile, both go on working, with `-- warning: a check deleted this folder's lock, and another lr-run-flow (pid 4242) took it; both are working here now`.
  - One race is left: three hosts starting together on a stale lock can let two of them in.
  - On a disk without hard links (FAT, some network mounts) the lock is created in place instead; a host that catches it half-written refuses, as for any lock it cannot read.
- **The runs folder is off limits.** When `runs/` sits inside the folder, agent steps' file tools may not write to it: their guards deny `runs/**` (the path from the folder), other runs' folders included, since their `state.json` is what a project's monthly cap adds up. A runs folder that is the folder itself denies only `<run folder>/**`. The guard reads that path as a glob, so a run whose path from the folder to the run folder holds any character but letters, digits, `_`, `.`, `-`, `/` and space is refused: `flow.yaml: runs: the run folder sub[1]/runs/… is inside --folder, and its path has characters the guard cannot match exactly; start lr-run-flow from another folder`. If a check deletes the run folder, the next save makes it again and writes `flow.json` and `state.json` again, so the flow can still be resumed; the earlier run logs and `flow.jsonl` lines are lost.
- **Guards** are `lr-run-agent`'s, per step, plus `write_roots`, plus `DISCARD_COMMANDS` (in `flow-run.ts`): agent steps may not run git commands that throw away uncommitted edits, which in a flow are the earlier steps' work. They are `git checkout` with `--`, `.` or `-f`/`--force`; `git switch` with `--discard-changes` or `-f`/`--force`; `git restore`, except a staged-only `--staged`; `git clean`, except a dry run (`-n`, `--dry-run`); and `git stash`, except `git stash list` and `git stash show`. Like `lr-run-agent`'s rules they match anywhere in a command, so a commit message that quotes one is refused too. `git checkout <path>` without `--` gets through, since it looks like a branch switch; the snapshot is the floor for that. **Snapshot before every agent step:** `lr-run-flow` records the folder as a git tree just before each agent step that runs on the host or in Docker, tracked and untracked files but not ignored ones, and not `.lamproom/` or the runs folder. The launch line ends with its first 7 characters (`-- build attempt 1 (claude-code sonnet, snapshot a1b2c3d)`), the step's log holds the full sha on its `start` line, and the first one prints `-- snapshots: git restore --source=<snapshot> -- <file> brings a file back as it was before that step; each agent step's line ends with its snapshot` (use the sha from the step you want to go back to). To see what changed, run `git diff <snapshot> -- <file>`. The snapshot is a git tree with no branch or tag, and it touches neither your staged changes nor your stash. Git's own cleanup removes it after about 2 weeks. A folder outside git gets none, and a snapshot that fails prints `-- warning: <step>: no snapshot: <why>` and the step starts anyway. Like `lr-run-agent`'s, the guards don't cover what an agent's shell commands write, and shell steps are not guarded at all.

## Files written

| Path | What |
|---|---|
| `runs/<YYYY-MM-DDTHH-MM-SS>-<flow name>/` | The run folder, in the app's runs folder (`runs/` in Lamproom's own folder, wherever you ran the command from), or in `LAMPROOM_RUNS_DIR` when it is set (as the runs page reads it, so a run + New run starts lands where the page lists runs). The `-- run folder` line gives the path from where you ran the command when the run folder is under it, else the whole path, so `--resume` takes it from anywhere. A `LAMPROOM_RUNS_DIR` that names another folder than Lamproom's own `runs/` adds `-- warning: LAMPROOM_RUNS_DIR puts this run in <dir>: the app lists it and counts its spend only if it reads that folder too, and the project budget here counts only the runs in it`. In Windows `cmd.exe`, write `set "LAMPROOM_RUNS_DIR=D:\runs"`, so no space lands in the value. It is claimed by making it, so a name taken, even this second by another host, gets `-2`, `-3`, … In the flow name, any character but letters, digits, `_`, `.` and `-` becomes `_`: `a[1].yaml` runs in `<stamp>-a_1_` |
| `…/flow.json` | `{ version: 1, config, artifactsDir, maxRuns, recipe }`: the loaded flow, pinned for `--resume`. `config` holds the run's folder and ceiling too (`config.folder`, `config.budgetUsd`), and `maxRuns` is `null` for no `--max-runs`. Since 2026-12-06, `recipe` is `{ version, hash }`: the recipe's version number in `flow_versions` (a hand edit recorded as a new version first) and its 12-character sha1. It is left out when the database could not record the version (`-- warning: the recipe's version was not recorded: <why>`), and `--resume` keeps it |
| `…/flow.json.sig` | The hex HMAC-SHA256 of `flow.json`'s text, keyed by `<data folder>/run-key`. `--resume` refuses a `flow.json` it does not match. Written with `flow.json` each time it is written: at start, a new `--budget-usd` on resume, an allowed host, and when a check deleted it |
| `…/state.json` | The engine's state after the last transition. Written whole or not at all, through `state.json.<pid>.tmp`. A run is `queued: true` until the host launches it; `costUsd` is `null` when the provider reported no price. Since 2026-12-09 it carries `choices`, the choices a person made in the run and the notes written at manual steps (at most 50), which a done run's project memory is written from; a state without it counts as none. Since 2026-12-06 a run may also carry `retry` (which automatic retry it is, 1 to 3), `parked` (its questions, notes file and session id), `answers` and `resumes` (the parked run it picks up) |
| `…/flow.jsonl` | One line per transition: `{ at, event, commands }`, which says why the engine did what it did. Each launch is a `launched` event |
| `…/<NNN>-<step>.jsonl` | One log per launched run, `NNN` being the run id: `start`, `pid` (an agent CLI's process id, or a check's process group; `"group":true` for a check, and for an agent on this machine, whose shell or CLI leads a process group of its own on macOS and Linux (Windows has none: there the flag means its tree); and `started`, when that process started, as `ps -o lstart=` prints it), each event, questions and answers (with a `batch` number), and the `result`. A shell run's `result` holds `exitCode`, `outcome` or `error`, `fingerprint` and `output`, its last 20,000 characters. An agent run's holds the provider's `result`, plus `error` when the host stopped the run: `stopped`, or `timed out after <n> minutes` |
| `…/<NNN>-<step>.outcome.json` | The verdict the agent reported with `set_outcome`. A step in a Docker box writes it in its own temp folder (`LAMPROOM_OUTCOME_FILE`), and the host keeps it here afterwards; the run folder is never mounted |
| `…/sandbox.json` | `{ id, token }` of an OpenSandbox run's box and its relay token, readable only by you. `--resume` reconnects to that box; without it, such a run cannot resume |
| `…/changes.patch` | An OpenSandbox run's edits, a git patch, written when the flow ends done or failed; the box is removed after. The terminal prints how to apply it |
| `…/host.json` | `{ pid, page }`, and `pausing` or `queued` when true, there while a `lr-run-flow` drives the run (see *The runs page*) |
| `…/asks/`, `…/answers/` | The questions open now, and the answers to them (see *The runs page*). Both are cleared at `--resume` |
| `…/stop` | An empty file the runs page writes to stop the flow |
| `…/stops/<run id>` | An empty file the runs page writes to stop one run; the host removes it (see *Stop one run, pause and park*) |
| `…/pause` | An empty file the runs page writes to pause the flow; the host removes it |
| `…/resume.log` | The output of a `--resume` the runs page started |
| `<folder>/.lamproom/<run folder name>/.parked/<NNN>-<step>.md` | What a parked agent wrote before it ended its turn, for the run that resumes it to read |
| `<folder>/.lamproom/<run folder name>/<type>.md` | The artifacts. In an OpenSandbox run its `.outcomes/` holds the verdicts that came back from the box, which are never sent in again |
| `<data folder>/run-key` | 32 random bytes, hex, readable only by you (mode 0600; Windows ignores the mode). Made by the first run that needs it and never changed; it signs every run's `flow.json`. Boxes never see the data folder |
| `<folder>/.lamproom/lock` | Present while a `lr-run-flow` works in the folder: `{ pid, runDir }`, the run folder's absolute path |

`lr-run-flow` never touches `.gitignore`. At start it adds `.lamproom/` to the repository's local exclude file (`.git/info/exclude`; `excludeLamproom` in `@lamproom/adapters`), as the design does for `.lamproom/skills/` ([[Execution Storage]]), so `git add -A` leaves the artifacts and the lock alone.

The terminal shows, in order:
- at start, a line before each setup step that can take a while, only when it runs: `-- fetching the OpenRouter model list` when an OpenRouter model is approved and no list is saved yet or the saved one is over an hour old, `-- checking Docker` before the project's Docker checks, and `-- making the workspace <path>` before a task's worktree is made; then `-- workspace <path> on branch <branch>, new` (or `, picked up again`) when `--workspace` was given, then any `-- warning: …` lines (the flow file's warnings, a stale lock and what was stopped, a folder outside git), then `-- flow <name>: <n> steps in <folder>, a budget of $<ceiling>`, or `…, no budget ceiling`, `-- run folder <run folder>`, `-- isolation: <Trusted | Normal | Untrusted> (<host | container | gvisor | opensandbox>), from project <name>` (with `; agents ask before edits and shell commands` for a Trusted project's agents), the project budget lines when the project has a cap, `-- sandbox limits: …` for a sandboxed flow, `-- shell steps run without: …` when the flow has a shell step and there are secrets to remove, and, for an OpenSandbox run, `-- sandbox <id>: <folder> at its last commit; egress <hosts>` plus `-- warning: sandbox: <NAME> is not set; steps that need it will fail` for each credential the box lacks; `--resume` prints instead `-- checking Docker` for a run in a Docker box, any stale-lock warning, `-- stopped <k> runs the last lr-run-flow left running` when there were some, and `-- resuming <run folder>`;
- as each run starts, `-- <step> attempt <n> (<adapter> <model>)` or `(shell)`, then `-- memory: recalled <k> notes for <step>` when the project keeps memory (or `-- memory: not read: <why>; <step> runs without it`) and `-- <step>: missing input <type>; it runs without it` for each input not written;
- while an agent step runs in a Trusted project, each edit or shell command it asks to make: `-- <step>: allowed by a saved rule (<rule>)`, or the question *Edit <path>?* / *Run <command>?* with the choices Allow, Allow from now on and Deny, then `-- <step>: allowed <what>` or `denied <what>` (`denied <what>: no one could be asked` when nobody could answer, `could not save the rule: <why>` when Allow from now on failed); and its event lines and its questions, each batch headed `-- <step> asks:`; a question it withdraws prints `-- question withdrawn: the agent stopped waiting`, or `-- question withdrawn before it was shown: the agent stopped waiting`;
- as an agent run ends, `-- <n> tool calls failed` and `-- last message: …` when there is something to say, and, for an OpenCode model with no price, `-- <step>: no price for <model>: its cost shows as $0, and limits.budget_usd cannot stop it`, or for a local `ollama/…` model, which really costs nothing, `-- <step>: <model> runs locally at $0, so only limits.max_turns or a timeout stops it` (2026-11-15); as a shell run ends, `-- <step>: last output: <line>`;
- then `-- <step> attempt <n>: <pass | fail | no outcome | failed: <error>>, $<cost>`, or `…, cost unknown` when the provider reported no price; a run cut off by Ctrl+C or a spent budget gets no end line;
- `-- <step> needs a decision` at each gate; `-- sandbox: egress now allows <host>` (or `could not allow <host>: <why>`) after an *Allow host & retry*;
- at the end, `-- flow <done | failed | paused | stopped>: <n> runs, $<spent> spent, $<wasted> wasted` (`1 run` for one), with `$<spent> of $<ceiling> spent` when the flow has a ceiling, plus `, cost unknown for <k> runs` (`1 run`) when some runs reported no price. `<n>` counts launched runs only. A paused flow adds `-- waiting for a decision: <steps>` when a step waits at a gate, and `-- the budget is spent: $<spent> of $<ceiling>` when the ceiling paused it, or `-- the project's budget for <Month> is spent: $<spent> of $<cap>` when the project's cap did. A flow that ended done writes its memory notes first: `-- memory: saved <k> notes from this run` (with `(<n> left out: invisible characters, or what looks like a secret)`), or `-- memory: not saved: <why>`. An OpenSandbox run that ended done or failed then prints `-- changes: <run folder>/changes.patch (<n> files); review it, then: git -C <folder> apply <patch>` and removes the box, or `-- warning: sandbox <id>: cannot bring the changes back, so it is kept: <why>`; one paused or stopped prints `-- sandbox <id> kept for --resume`. A paused or stopped one ends with `-- continue with: pnpm lr-run-flow --resume <run folder>`, plus ` --budget-usd <more>` after a spent budget, and ` --over-project-budget` after an *ask me first* project's spent cap (both lines and both flags when both are spent).

## Rules this command settles

The open questions in the Execution and Flow Design notes that `lr-run-flow` answers. Numbers are those notes' open-question numbers; § numbers are the [[Multi-Agent Orchestration Analysis]]'s. Unmarked rules are the lr-run-flow plan's (`docs/superpowers/plans/2026-10-19-run-flow-orchestration.md`), and *(Alex, …)* marks Alex's. Rules marked *(Claude's call, 2026-10-23, open to Alex's review)* were taken by Claude when Alex asked for every finding of the [[Flow Orchestration Conformance Audit]] to be fixed, or when building his three answers of the same day.

| Question | Rule |
|---|---|
| §7.2 Where flows live | Decided later. The engine takes a plain flow; `lr-run-flow` reads YAML and pins its copy per run |
| §7.3 CLI or worker first | The CLI. The runs page and the flow designer in the app now read and drive its runs (*The runs page*); the worker and queue come later, on the same engine |
| §7.4 Provider per step | Yes: `adapter` per step, with `defaults` |
| §7.5 Parallel steps, one folder | One folder; `write_roots` narrows a step's edits, and `--max-runs 1` runs branches one at a time |
| §7.6 Routing beyond pass and fail | No |
| §7.7 How a step reports its outcome | The `set_outcome` tool; the provider's own result is read too |
| Where routes live | A top-level `edges:` list of `step_edges` rows; no `START` or `END` (Alex, 2026-10-19) |
| Flow Design #23, Execution #65: entries and producers | One entry step: the step no edge points to (Alex, 2026-10-19). When every step has an edge into it, the flow names its first step with `entry:`; the step only rework edges point to is no longer taken, since it can be the wrong one *(Claude's call, 2026-10-23, open to Alex's review)*. One producer per artifact type |
| Flow Design #24: type keys or file names | Type keys, each saved as `<type>.md` |
| Execution #4: is a rework target a join? | No. Only forward edges make a join |
| Execution #7: which outcome source wins | `set_outcome`, then the provider's result, then none |
| Execution #9: what "earlier" means | An `on_fail` edge to the step itself, or to an ancestor along `always`/`on_pass` edges, is rework |
| Execution #17: which runs are wasted | On rework, every run so far of the target and the steps after it, including the failing run. Also cut-off runs that had launched, failed runs, and a run replaced by Retry |
| Execution #18, Flow Design #20: downstream attempts | Reset; only the target's count carries |
| Execution #64: approve over the agent's `fail` | The person wins: Approve sets pass, Reject sets fail |
| Execution #71: a silent approval step | Gated once; the decision is the outcome |
| Execution #66: does `attempts` count the first run? | Yes. It escalates when `attempts + 1 > max_attempts` |
| Execution #14, #16: a spent loop | It escalates and never fails by itself. Retry doesn't reset the count, so the next failure escalates at once |
| Execution #58, #67: stuck detection | A failing shell run whose output matches that step's previous failure escalates, across rework rounds |
| Execution #19: stripping digits | The PRD's rule, except an absolute path shrinks to its file name. UUIDs, hex ids, durations with their unit, and day and month names are removed too, before digits *(Claude's call, 2026-10-23, open to Alex's review)* |
| Execution #21: where a note goes | Into the next run's preamble |
| Execution #49, #50: a blocked branch; cancel | A gate on one branch doesn't stop the others. There is no cancel: Ctrl+C stops the flow and `--resume` continues it, and *Fail the flow* stops every run. A flow is *paused* when it waits at a gate nobody can answer, has spent its budget, was paused from the runs page, or waits for a parked agent's answer (exit 3). **Stop this run** (2026-12-06) ends one run, and its step waits at a gate |
| Flow Design #19: a join behind a conditional route | It runs once nothing can still feed it; `--check` warns, also when the conditional route is further up |
| Flow Design #22: back-edges as ancestry | No; rework inputs are added by the engine |
| Flow Design #37: budget and turn caps | Optional on a step; in a flow with no ceiling, `--check` warns about an agent step with neither |
| A fail that fires no route | A gate offering Approve, Retry and Fail the flow (Alex, 2026-10-19) |
| Uncommitted changes at start | Refused unless `--allow-dirty`; `--resume` never checks (Alex, 2026-10-19) |
| Flow Design #1, #2, #4: what a flow file is | A reusable recipe: it holds no folder or task, and each run gives them with `--folder` and `--task` (Alex, 2026-10-23). `flow.json` pins a run's folder, so `--resume` needs neither |
| Flow Design #12: a budget for the whole flow | A ceiling for the whole flow, `0` for none (Alex, 2026-10-23). It is the required key `budget_usd`, which `--budget-usd` replaces for a run or a resume; each agent run may spend only what is left; and once the ceiling is spent, the flow stops its runs and pauses until `--resume --budget-usd` gives it room *(Claude's call, 2026-10-23, open to Alex's review)* |
| What a host killed with `kill -9` left running | Stopped (Alex, 2026-10-23): by the next `lr-run-flow` in the folder, which finds the dead host's lock, and by `--resume` in its own run folder. Each run log's `pid` line keeps the process's start time, and a process is signalled only while it still matches, since its pid may have been reused *(Claude's call, 2026-10-23, open to Alex's review)* |
| Exit 0 without a declared output | A gate, never a silent pass |
| Infra failures | A rate limit, an overload or a network error on an agent run is retried by itself, up to 3 times (2026-12-06, see *Automatic retries*); every other failure is a gate where Retry keeps the attempt |
| Several `on_fail` routes from one step | A rework route must be its step's only `on_fail` route; `--check` refuses the rest. A rework fires after the `always` routes fired with it *(Claude's call, 2026-10-23, open to Alex's review)* |
| Notes typed at a gate | Every gate asks for one, and it goes to the runs the decision starts (see *Gates and their choices*); a shell run gets it as `LAMPROOM_NOTE` *(Claude's call, 2026-10-23, open to Alex's review)* |
| An escalation at a fork, and a second failure into a target already at an escalation gate | The escalation stops and discards the work after its target, so nothing there can fail into the gate afterwards *(Claude's call, 2026-10-23, open to Alex's review)* |
| A join reset by a rework | It keeps the routes that steps outside the reset already fired, and waits again *(Claude's call, 2026-10-23, open to Alex's review)* |
| Reject and `always` routes | Reject is a fail, and `always` fires on any outcome, so a Reject takes `always` routes too. Use `on_pass` for a route a Reject must not take *(Claude's call, 2026-10-23, open to Alex's review)* |
| Execution #41: shell steps that cannot start | Exit 126 or 127, or a death by a signal, is a setup failure: a *run failed* gate, not a fail *(Claude's call, 2026-10-23, open to Alex's review)*. So are exit 137 (killed by SIGKILL) anywhere and exit 125 in a sandbox (2026-11-10) |
| Git commands that discard work | Denied to agent steps (`DISCARD_COMMANDS`), and every agent step on the host or in Docker starts with a git snapshot of the folder, which `git restore --source=<snapshot> -- <file>` brings back from; the tree only, no branch or tag, and a failed snapshot warns and launches *(Alex, 2026-12-09)*. The base-branch `git checkout` rule waits for the worker, which has a base branch *(Claude's call, 2026-10-23, open to Alex's review)* |
| Flow Design #25: which artifact types | An open set: any lowercase name, with no known-types check. A typo in `requires` already fails as *no step before it produces that* *(Claude's call, 2026-10-23, open to Alex's review)* |
| Where the step rules live | In the CLI loader, `flow-config.ts`. The flow designer's API calls the same loader (2026-10-24), so one set of rules judges a flow file at `--check`, at a run and in the designer. Moving them into core waits for the worker, and means adding a `kind` to `StepDef` *(Claude's call, 2026-10-23, open to Alex's review)* |
| Execution #6, Flow Design #39: manual steps | Built on 2026-12-06 (see *Manual steps*): a person answers Done or Not done with a note *(Claude's call, open to Alex's review)*. Until then the stand-in was a shell step running `true` with `gate: approval`, which still works |
| Canvas fields: positions, display names, an agent reference, sandbox fields | Not in the flow file: the schema stays strict, and a step's key is its name. The flow designer keeps no positions: it lays a flow out from its routes, the same way on every open (backlog D4), and a dragged step stays put only until a flow is opened again. An `agent:` key stays left out, and so does a per-step sandbox: the sandbox is the flow-level `sandbox:` key (2026-11-10) *(Claude's calls, 2026-10-23 and 2026-10-24, open to Alex's review)* |
| A version identity for what a run ran | `flow.json` is the record. Since 2026-12-06 it holds `recipe`, the version number the recipe had in `flow_versions` when the run started, with its hash, and the designer's **History** and the runs page read it *(Claude's call, open to Alex's review)* |
| Pinning skills and plugins | Not pinned: they are read at every launch, `--resume` included. Pinning comes with the capability library's pins *(Claude's call, 2026-10-23, open to Alex's review)* |
| Execution #13: queued versus running | A run is `queued: true` in `state.json` until the host reports its launch. One cut off before that is `not launched`, not wasted, and the summary does not count it *(Claude's call, 2026-10-23, open to Alex's review)* |
| A flow-level status | None stored. Paused (a step at a gate, nothing live) and stopped (a step running with no live run) can be read from `state.json`; a flow its budget paused is told apart by its runs' costs, which have reached `flow.json`'s `config.budgetUsd` *(Claude's call, 2026-10-23, open to Alex's review)* |
| Run records | `state.json` keeps the engine's fields; each run's log keeps the pid and when its process started, session id, model, adapter, times and usage *(Claude's call, 2026-10-23, open to Alex's review)* |
| Flow Design #15: model ids across adapters | Native per adapter: a Claude alias or id, OpenCode's `provider/model`. Logical ids wait for a models table *(Claude's call, 2026-10-23, open to Alex's review)* |
| Flow Design #33: dependencies the contract cannot see | Validation ignores them; only `requires` is checked *(Claude's call, 2026-10-23, open to Alex's review)* |
| Which agent steps get `set_outcome` | Those whose routes or approval gate read the verdict *(Claude's call, 2026-10-23, open to Alex's review)* |
| Does a question's wait count toward `timeout_minutes`? | No: the clock stops while a person is being asked *(Claude's call, 2026-10-23, open to Alex's review)* |
| Relative paths in a flow file | Following Alex's recipe call, a recipe's own paths (`prompt`, `plugins`, `skills`) resolve against the flow file's folder, so a recipe and its prompts move together; `--folder` and `--task` resolve against the folder `lr-run-flow` starts in; `write_roots` are paths inside the folder, relative to it. A canvas that writes flow files must write them that way *(Claude's call, 2026-10-23, open to Alex's review)* |

Execution #5, approval and questions on one step, cannot arise in `lr-run-flow`: questions are answered live, and one still open when a run ends is withdrawn before the step's approval gate opens. It stays open for the worker, which parks questions.

Left for later, as the lr-run-flow plan's *Left out* list has it: the worker (a machine-wide queue and cap came on 2026-12-06); dynamic fan-out; routing on labels; `declare_artifact`; a JSON outcome fallback; prompt `{{placeholders}}` (a placeholder left in the task or a prompt gets a warning); capability-gap warnings; a Mermaid overlay of a run's route; cancel; an `agent:` file key (use `system_prompt`); scanning hand-offs between steps for prompt injection; and counting untracked files as uncommitted changes. Parking, automatic infra retries and manual steps were built on 2026-12-06 (see [[Run Engine Gaps Handoff]]).

## Related

- [[Testing The Run Flow CLI]]
- [[Run Flow Review Loop]]
- [[Deferred Work#Run flow engine]]
- [[Deferred Work#Run engine gaps]]
- [[Run Engine Gaps Handoff]]
- [[Run Flow Monitor Readiness]]
- [[Run Config Reference]]
- [[Multi-Agent Orchestration Analysis]]
- [[Run Agent CLI Decisions]]
- [[Agent Providers Index]]
