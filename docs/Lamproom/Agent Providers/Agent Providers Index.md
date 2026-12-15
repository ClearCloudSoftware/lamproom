---
tags: [lamproom, agent-providers, index]
module: Agent Providers
---

# Agent Providers Index

Agent Providers lets Lamproom drive different AI coding CLIs through one contract, the **AgentProvider** port. Claude Code and OpenCode are built, with Replay as a test double. These notes hold what is not built yet.

## Notes

- [[Codex Adapter]] — the planned Codex provider, and the spike against its three risk points: resume, cost and MCP.
- [[Adding A Provider]] — what a new provider has to bring, the promises it must keep with no shared conformance suite to check them, and the Claude-named vocabulary it must translate.
- [[Capability Negotiation]] — the design-time capability contract, the pack-provider check, and the run-time degradations, such as the artifact-file question fallback.
- [[Normalized Event Envelope]] — a schema version and OpenTelemetry names on every event, so a plain OTel exporter can send runs to Langfuse.
- [[Agent Providers Data Model]] — the `runs` and `run_events` columns the port would fill.
- [[Agent Providers Roadmap]] — what is designed and not built, ideas and out of scope.
- [[Agent Providers Open Questions]] — the questions still open, under their original numbers.

## Related

- [[Execution Index]]
- [[Capability Library Index]]
- [[Cost And Control Index]]
