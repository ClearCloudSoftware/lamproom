---
tags: [lamproom, human-in-the-loop, internals, mcp]
module: Human In The Loop
---

# Ask User MCP Server

The agent-facing half of HITL: how a headless CLI session asks a question, declares an artifact, or sets an outcome.

`packages/ask-user/` is built: a stdio MCP server named `lamproom` with `ask_user`, `ask_user_batch` and, when the host passes it an outcome file, `set_outcome`. Each adapter injects it into the agent's session (no `mcp.json` file), and it forwards every question to the run's broker (`packages/cli/src/ask/broker.ts`) over a Unix socket, or over TCP with a token from inside a container. Two parts of the PRD's design are missing.

## `declare_artifact`

| Tool | Shape and behaviour (PRD §9) |
|---|---|
| `declare_artifact({ type, path })` | *"registers an artifact."* |

Today a step's outputs are found by name only: `<artifacts folder>/<type>.md` (`artifactPath` in `packages/cli/src/flow-exec.ts`).

## The fallback: questions as a file

Without the `mcp_tools` capability, *"HITL uses the artifact-file fallback (agent writes questions.json, exits)"* (`agent-provider.ts`). `04` §9: "the engine watches the `produces:questions` path; when the agent writes it and exits, that *is* the batch. … So HITL genericizes to **"MCP where available, file protocol universal."**"

Under Capability Library **D1** (v1 is Claude-only) every v1 run has MCP. The second provider actually built, OpenCode, takes an injected MCP server too, so the fallback was not needed; whether OpenCode is in v1 is [[Agent Providers Open Questions]] #38. It would matter for a provider that cannot: `01-ports.md` says that if Codex can't take an injected `ask_user`, *"the artifact-file HITL fallback is mandatory, not optional."*

## Related

- [[Step Guardrails]]
- [[Codex Adapter]]
