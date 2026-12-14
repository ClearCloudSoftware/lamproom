---
tags: [lamproom, intake-and-import, concept, agent, adapter]
module: Intake And Import
---

# Backlog Importer Agent

An internal agent that reads a markdown file and returns tasks as JSON. In v3 it is the fallback for files the deterministic parser cannot read.

> *"The import endpoint also uses an internal **`backlog-importer`** agent — part of the import feature, not a seed, so it never appears in the library or the step picker. Its job: given a markdown file path, produce a JSON array of `{ import_key, title, body, acceptance_criteria?, non_goals? }` (the last two from "Acceptance criteria" / "Non-goals" sub-sections when present)."* — PRD §15

## Its role, source by source

| Source | Role |
|---|---|
| PRD §15 | *"The import endpoint also uses"* it. It also derives the key. |
| backlog 7.3 | *"Agent path exists for messy files only."* *"Agent output is normalised through the same function."* |
| backlog D6 | *"Deterministic parser supports headings **and** bullets; agent optional"* |
| `05` §14 | *"The `backlog-importer` agent is simply the "messy file" adapter."* |
| `01-ports.md` | *"the `backlog-importer` agent is the "messy file" adapter"* |
| drawio *Lamproom ideation* | *"D6 · Deterministic parser / Supports headings and bullets; agent-assisted parse optional."* |
| drawio *Harness architecture* | *"Backlog import / backlog-importer agent → {import_key, title, body, acceptance_criteria, non_goals} → upsert"* |

The *Harness architecture* card draws only the agent path. Which path is the default, and what makes a file *messy*, are [[Intake And Import Open Questions]] #3.

## How it is invoked

Backlog 7.3 (**FIX**): *"Agent invocation: haiku, `--tools ""`, extract the first `[`…`]`; fall back to the parser on any failure and **report which path ran**."*

- **Model**: haiku.
- **Tools**: none (`--tools ""`). Backlog 0.1 lists `--tools` among the CLI flags to verify (**FIX**).
- **Input**: PRD §15 says the agent is *"given a markdown file path"*. With no tools it cannot open a path, so the file's text would have to travel in the prompt. That is an inference; no source says how the file reaches the agent ([[Intake And Import Open Questions]] #27).
- **Output**: the first JSON array in its reply.
- **On failure**: the deterministic parser runs instead.
- **Report**: which path ran. `05` §14: the endpoint *"reports which path ran (deterministic vs agent)"*.
- **Through the CLI**: PRD §17 rules out *"anything that talks to the Anthropic API directly. Every model call goes through the `claude` CLI."* The importer is a headless `claude` call like any run, not a direct API call. As built (2026-10-18), runs reach that CLI through the Agent SDK, which spawns the installed `claude`, so PRD §17 still holds ([[Claude Code Adapter]]).

Backlog 7.3 (**BUG**): *"Isolate the importer from global hooks (see 0.1)."* Story 0.1 is the general problem: *"Decide how to isolate headless runs from `~/.claude` hooks/settings (e.g. `--settings` with an empty file, or `CLAUDE_CONFIG_DIR`)"*. Decision D5 recommends *"Empty `--settings` file per run"*. The backlog's *What went wrong*, item 6, gives the reason: *"global `~/.claude` hooks apply to headless runs"*. See [[Import Trust And Isolation]] and [[Agent Providers Open Questions]] #24.

> [!warning] The shipped code differs
> Runs through the Claude adapter use neither (2026-10-18). No settings file is written, and `settingSources: []` loads no user, project or local settings, so global `~/.claude` hooks do not reach the run. Whether the importer goes through the adapter is [[Intake And Import Open Questions]] #12; see [[Agent Providers Open Questions]] #24.

The backlog's header lists a *"2026‑09‑09 import debugging"* session and *"nine headless `backlog-importer` runs"* among the sessions it was derived from.

## Not a seed, not in the library

- Backlog Story 1.2: *"`backlog-importer` is internal to import (Story 7.3), not a seed."*
- Capability Library decision D30: *"`backlog-importer` is internal to markdown import and never appears in the library"*. [[Seeded Capabilities]]: *"never shown in the library or the step picker, so it cannot be removed out from under import"*.
- PRD §5 has `agents.is_builtin`, but no source says whether `backlog-importer` has an `agents` row at all.

## Its key is never trusted

Everything it returns goes through the same `import_key` function as the parser (backlog 7.3). See [[Import Key]].

## As built (2026-11-27)

The agent runs first on every markdown import, and the parser is its fallback (Alex's call, 2026-11-17), so Open Questions #3 is settled that way.

- **Where:** `startBacklogImport` in `packages/cli/src/backlog-import.ts`, called by `POST /api/import/markdown?project=<id>` with `{ content }` or `{ path }`. The new project wizard's Tasks step and the project's Settings → Task source page (`/p/<slug>/settings/tasks`) send a repo path, or a file from this machine as content, through `applyTaskChoice` (`app/api/projects/task-choice.ts`).
- **Run:** the internal flow `internal/backlog-importer/flow.yaml`, a run of the project like the repo analyst. The backlog's text is the run's task. The step may only write its `tasks` output. Its CLI, model and budget come from */settings → Internal steps*.
- **Output:** the first `[` to the last `]` of `tasks`, checked with zod. An `import_key` is kept only when the backlog contains it word for word; otherwise the key comes from the title, the same way the parser makes it (`keyMarkdownTasks`).
- **Fallback:** the parser reads the text when the run can't start (the folder lock, the monthly cap), fails, pauses, runs over 10 minutes, asks a question, or writes no readable list. A run that runs over 10 minutes or asks a question is stopped too, so it lets go of the repo's folder. The import's `note` column says which happened, and Settings → Task source shows it once the import it started is done.
- **Storage:** one `imports` row with source `markdown`, upserted into `tasks` like a Jira import, and polled at `GET /api/imports/<id>`.

> [!note] From a terminal
> `pnpm lr-import markdown <file> --project <project>` runs the importer agent from a terminal: it reads the file first and the parser if it can't. All the commands are in [[Running Agent Work#Command line]].

## Related

- [[Intake And Import Index]]
- [[TaskSource Port]]
- [[Markdown Task Source]]
- [[Import Job Lifecycle]]
- [[Import Trust And Isolation]]
- [[Seeded Capabilities]]
