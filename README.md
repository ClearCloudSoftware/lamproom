<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/branding/lamproom/lamproom-tower-animated-on-dark.svg">
  <img src="docs/branding/lamproom/lamproom-tower-animated.svg" alt="Lamproom" width="128" height="128">
</picture>

# Lamproom

**A local-first control room for the AI coding agents you already run.**

[![Node.js](https://img.shields.io/badge/Node.js-24-141414?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Next.js](https://img.shields.io/badge/Next.js-16-141414?style=flat-square&logo=next.js)](https://nextjs.org)
[![Status](https://img.shields.io/badge/status-early-B8792F?style=flat-square)](#status)

[Features](#features) • [Getting started](#getting-started) • [How it works](#how-it-works) • [Sandboxing](#sandboxing) • [Docs](#docs)

</div>

Lamproom turns running coding agents from *babysitting a terminal* into *operating a board*. You write a **flow**, a
recipe of steps such as research, plan, build, and review. Lamproom runs each step as a headless agent session or a
shell check, routes on the result, loops failed work back for rework, and stops for you when a decision is yours. It
runs on your machine, over your repositories, for one developer.

## Features

- **Flows as recipes.** A flow is a YAML graph of agent steps and shell checks, wired by routes that fire `always`,
  `on_pass`, or `on_fail`. Steps fan out, join, and loop back for rework, up to a safe `max_attempts`.
- **A visual flow designer.** Draw and edit flows at `/flows` with live validation. Saving changes only the lines whose
  meaning changed, so hand-written comments survive.
- **You stay in charge.** Approval gates, questions from agents, spent rework loops, and failed runs all stop at a gate
  for you. Nothing fails a task except you.
- **Cost you can see.** A `budget_usd` ceiling on every flow, a monthly cap per project, and a *wasted spend* figure for
  runs that rework or failures threw away.
- **Provider-agnostic.** Every model call goes through an agent CLI behind one seam: Claude Code (your own `claude`
  login) and OpenCode (OpenRouter or local Ollama models) today.
- **Sandboxed by default.** A project's trust level sets the floor: Trusted runs on your machine with approvals, Normal
  runs each step in a Docker container, and Untrusted adds gVisor.
- **Projects and workspaces.** Clone a repo from GitHub, let an analyst agent study it, and run each task in its own git
  worktree on branch `lr/task-<id>`.
- **Desktop app.** The same app in an Electron window.

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org) 24 and [pnpm](https://pnpm.io) 10
- [git](https://git-scm.com) 2.38 or later, and the [GitHub CLI](https://cli.github.com) to clone projects
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code), signed in with `claude` (Lamproom uses your login, not
  an API key)
- [Docker](https://www.docker.com), for Normal and Untrusted projects

### Install and run

```bash
git clone git@github.com:ClearCloudSoftware/lamproom.git
cd lamproom
pnpm install
pnpm dev
```

Open [http://127.0.0.1:5267](http://127.0.0.1:5267). `pnpm dev` and `pnpm start` listen on 127.0.0.1 only; reaching Lamproom from another machine isn't supported. To use the desktop app instead, run `pnpm electron:dev`.

> [!NOTE]
> The flows API answers only on `localhost`, `127.0.0.1`, or `[::1]`. Lamproom is single-user and has no accounts.

### Run a flow from the terminal

Check a recipe, then run it on a folder with a task file:

```bash
pnpm lr-run-flow --check flows/review-loop.yaml
pnpm lr-run-flow --folder <repo> --task <task.md> flows/review-loop.yaml
```

The folder must be in a Lamproom project's repo, and a run outside every project is refused. Add your repo with
**New project**, or `pnpm lr-project add <repo folder>`. A project's monthly cap
stops a run once its runs have spent it; on an *ask me first* project, add `--over-project-budget` to run anyway.

A valid flow prints `-- flow ok: 2 steps, starting at implement`. Each run writes its state, logs, and a pinned copy of
the flow to `runs/<stamp>-<name>/`, and `pnpm lr-run-flow --resume <run folder>` picks it up again. You can also start
runs from the **New run** sheet at `/runs`.

## How it works

A **task** moves through a **flow**. Each step runs with a fresh context, so steps hand off through declared files: a
step that `produces: [plan]` writes it, and a later step that `requires: [plan]` reads it first.

```yaml
# flows/review-loop.yaml: a reviewer sends the work back until the review passes.
budget_usd: 6
entry: implement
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
  - { from: review, to: implement, condition: on_fail }
```

```mermaid
flowchart LR
  FD["Flow Design<br/>recipe YAML"] --> EX["Execution<br/>engine + lr-run-flow"]
  CL["Capability Library<br/>skills, agents"] --> EX
  EX -->|RunSpec| AP["Agent Providers<br/>Claude Code, OpenCode"]
  AP -->|RunResult| EX
  AP --> SB["Sandboxing<br/>host, docker, opensandbox"]
  EX -->|shell checks| SB
```

Three rules hold everywhere:

1. **Only a work outcome picks the next route.** A rate limit or a crash is never a `fail`.
2. **A missing outcome is never a pass.** A step that reports nothing waits at a gate.
3. **A spent or stuck rework loop escalates to you.** It never fails the task on its own.

## Sandboxing

Each project has a trust level, and a flow's `sandbox:` key can only keep it or make it stricter.

| Trust     | Where a step runs                                              |
| --------- | -------------------------------------------------------------- |
| Trusted   | On your machine, with approvals                                |
| Normal    | A throwaway Docker container per step (`lamproom:cli` image)   |
| Untrusted | The same under gVisor (`runsc`), with only the agents' keys     |

Build the images before the first Normal or Untrusted run; see [`docker/README.md`](docker/README.md).

A run's containers reach the outside only through the run's egress proxy, which lets through only the hosts on its
list and keeps the model credentials out of the box.

> [!IMPORTANT]
> gVisor isn't available on macOS, so Untrusted projects are refused there.

## Development

Run these from the repo root:

| Command                   | What it does                                  |
| ------------------------- | --------------------------------------------- |
| `pnpm dev`                | The web app on `next dev`                     |
| `pnpm electron:dev`       | The desktop app on `next dev`                 |
| `pnpm test:app`           | The app's unit tests                          |
| `pnpm test:packages`      | The packages' tests, with no live runs        |
| `pnpm typecheck:packages` | Typechecks the packages                       |
| `pnpm typecheck:app`      | Typechecks the app (runs `next typegen` first) |
| `pnpm lint`               | ESLint                                        |
| `pnpm build`              | The production build, which also typechecks the app |

> [!CAUTION]
> `pnpm test:live` runs real agents and costs money.

The code lives at the repo root: the flow engine, agent providers, and CLI commands in `packages/`,
and the Next.js app in `app/`.

## Status

Early and moving fast. Much of Lamproom is designed further than it's built: the component notes cover only what isn't
built yet, and [`Unbuilt Features`](docs/Lamproom/Unbuilt%20Features.md) lists it. The project was called FlowBoard until 2026-11-16; [`docs/Development.md`](docs/Development.md#renamed-from-flowboard)
lists how to move an existing setup.

## Docs

- **[Running agent work](docs/Lamproom/Running%20Agent%20Work.md)**: flows, execution, providers, capabilities, and
  sandboxing on one page. The app also renders it at `/docs`.
- **[Component notes](docs/Lamproom/)**: an Obsidian vault with a folder per component, holding the designs for what
  isn't built yet. [Deferred Work](docs/Lamproom/Deferred%20Work.md) lists the leftovers in what is.
- **[Development](docs/Development.md)**: the flow designer, the desktop app, checks, and moving an old checkout.
- **[Feature map](docs/feature-map.md)**: a plain-English tour of what Lamproom doesn't do yet, with room for ideas.
- **[Mockups](docs/mockups/)**: clickable screens built ahead of the code.

## License

Lamproom is licensed under the [Apache License 2.0](LICENSE).
