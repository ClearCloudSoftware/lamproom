---
tags: [lamproom, settings-and-plumbing, plumbing, configuration]
module: Settings And Plumbing
---

# Environment And Configuration

Configuration that lives outside the `settings` table: environment variables, `.env.local`, and fixed files. The split the sources imply (no source states it) is **secrets and install paths in the environment, user preferences in `settings`**.

## Environment variables

| Variable | Purpose | Source |
|---|---|---|
| `VIBE_ROOT` | not defined; the name suggests the install root | backlog 1.1 |
| `VIBE_DB_PATH` | the SQLite file; set so *"worker and MCP (spawned with a foreign cwd) open the same file"* (the shipped MCP shim opens no database); a throwaway path for tests | backlog 0.2, 1.1; `02` §1 |
| `VIBE_MAX_RUNS` | concurrency cap for the worker | backlog 3.1; `03` §7; drawio |
| `VIBE_ASK_TIMEOUT_MS` | overrides the 20-minute ask timeout, for tests | backlog 4.1 (**PRD/FIX**) |
| `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`, `SLACK_CHANNEL_ID` | Slack; *"lives in `.env.local`. If the token is absent, log the escalation and carry on — Slack is optional."* The signing secret assumes inbound HTTP; the drawio uses Socket Mode ([[Escalation And Notifications Open Questions]] #6) | PRD §10 |
| `ANTHROPIC_BASE_URL` | points the CLI at the egress proxy; the container holds *"a dummy key"*. On the host tier (as built 2026-10-18) there is no proxy: the Claude adapter passes this variable through, strips `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`, and the CLI runs on the owner's subscription login ([[Providers And Sandboxing]]). A docker run sets it in each agent box to the run's proxy, `http://lr-proxy-<id>.internal:8081`, and the box holds a fake token ([[Docker Egress Proxy Handoff]]) | PRD §0, §11.1 |
| `RUN_ID`, socket path | passed to the MCP shim per run (as built, only the socket path, as `LAMPROOM_ASK_SOCKET`) | PRD §9 |
| `TASK_ID`, `STEP_INSTANCE_ID`, `RUN_ID` | the first build's MCP env (the shipped shim reads none of them) | backlog 4.1 |
| `LAMPROOM_ASK_SOCKET` | the broker's Unix socket, the only variable the shipped ask-user shim reads; `lr-run-agent` sets it per run ([[Ask User MCP Server]]) | `ask-user/src/main.ts` (2026-10-18) |

`SandboxProfile.env` is *"run-scoped; never a real credential (the proxy injects it), never baked into the image"* (`01-ports.md`). The reference file disagrees: *"Run-scoped env (model/CLI auth). Never bake secrets into the image."* (`exec-host.ts`). See [[Sandboxing Open Questions]] #26. As built, `SandboxProfile.env` is a list of variable names, never values (since 2026-12-06): a Docker box passes each by name (`-e NAME`) from this machine's environment.

> [!warning] Where the real model credential lives
> PRD §11.1: *"The proxy swaps in the real credential, and only on requests to the model endpoint."* No source says where the proxy reads it from (an env var, `.env.local`, the OS keychain). The memory block's *"key ref"* has the same gap. See [[Settings And Plumbing Open Questions]] #24.

## Files and paths

| Path | What | Source |
|---|---|---|
| `.env.local` | Slack config | PRD §10 |
| `drizzle.config.ts` | drizzle-kit config | PRD §3 |
| `data/lamproom.db` | the database | PRD §3 |
| `data/runs/<id>/args.json` | snapshot of the final CLI args. Not built: the plan left it to the runner. As built, `lr-run-agent` logs the launched `RunSpec` as the `start` line of `runs/<stamp>-<adapter>.jsonl` ([[Agent Providers Storage]]) | PRD §7, backlog 3.2 |
| `data/runs/<id>/spec.json` + raw stream | run record, *"replayable at $0"* | drawio |
| `data/sock/<run_id>.sock` | broker socket per run (as built: `ask.sock` in the run's temp folder `/tmp/lr-*`) | PRD §9 |
| `seed/flows/default.json`, `skills/` | seed content | PRD §3, §15 |
| `<repo>/.lamproom/skills/` | installed plugins, added to that repo's `.git/info/exclude` | backlog 0.3 |
| `.vibe-worktrees/`, `.vibe/task-<id>/` | worktrees and artifacts | PRD §6, §11 |

`.gitignore` (repo root, from backlog 0.3): `data/*.db*`, `data/runs/`, `.vibe-worktrees/`.

## CLI isolation

Headless runs must not pick up the user's own Claude config:

- *"Decide how to isolate headless runs from `~/.claude` hooks/settings (e.g. `--settings` with an empty file, or `CLAUDE_CONFIG_DIR`)."* — **DEC** (backlog 0.1); D5: *"Empty `--settings` file per run"*; drawio *Lamproom ideation*: *"Empty --settings file per headless run"*.
- *"`--strict-mcp-config` is important: it stops my personal MCP config leaking into runs"* (PRD §7).

> [!warning] An empty `--settings` file, or the hooks file?
> PRD §7 passes `--settings <generated per-run settings.json with PreToolUse hooks>`, so the file cannot be empty. Whether that file alone keeps `~/.claude` hooks out is not stated. See [[Settings And Plumbing Open Questions]] #29.

> [!warning] The shipped code differs
> No settings file is written, empty or not (2026-10-18). The Claude adapter passes Agent SDK options with `settingSources: []`, so no user, project or local settings load (nor the folder's `CLAUDE.md`), and `strictMcpConfig: true`; the guards are an in-memory `PreToolUse` hook callback. OpenCode runs get one per-run config in `OPENCODE_CONFIG_CONTENT` and a fresh `XDG_CONFIG_HOME`. See [[Agent Providers Open Questions]] #24 and [[Claude Code Adapter]].

The per-run `settings.json` here is Claude Code's settings file (the PRD's design; none is written as built), not Lamproom's `settings` table. See [[Settings And Plumbing Glossary]].

## Naming

In the sources, env vars, artifact folders, the worktree folder and the MCP namespace (`mcp__vibe__*`) all still use **vibe**, the first build's name. As built (2026-10-18), the MCP server is named `lamproom` (`mcp__lamproom__ask_user`, `mcp__lamproom__ask_user_batch`) and the shim's one variable is `LAMPROOM_ASK_SOCKET` ([[Ask User MCP Server]]). The drawio's worktree path is `<repo>/.lamproom/worktrees/task-<id>` on branch `lr/task-<id>`. See [[Settings And Plumbing Open Questions]] #19, [[Execution Open Questions]] #3 and [[Workspaces Open Questions]] #6.

## Related

- [[Settings Defaults]]
- [[Database And Connection]]
- [[Settings And Plumbing Storage]]
- [[Process Topology]]
