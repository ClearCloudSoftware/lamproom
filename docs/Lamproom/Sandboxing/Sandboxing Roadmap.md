---
tags: [lamproom, sandboxing, roadmap]
module: Sandboxing
---

# Sandboxing Roadmap

## v1 scope

PRD §17: *"**Sandboxing agent execution** in a container/microVM (§11.1) is in scope but optional — it isolates the agent on the same single machine; it is not multi-tenancy or remote execution."*

| In v1 | Source |
|---|---|
| microVM for untrusted repos: *"(or, for untrusted repos, a gVisor/microVM)"*. gVisor is built as the Untrusted tier (Linux only) | PRD §11.1, §13 (*"host / container / microVM"*), §17 |
| `tool_hooks` provider capability; without it *"the flow editor says so"*. Claude Code and OpenCode declare it; no flow editor reads it yet | PRD §7 |
| Logical caps mapped to physical limits | backlog 3.5 |
| `settings.sandbox_profile`, optional step override. The tier has an app-wide default (the trust on **Settings → Defaults**); image, allowlist and limits do not | PRD §11.1; backlog 1.1 |

## Designed beyond the PRD

| Item | Source |
|---|---|
| Codex runs through the same seam; its own OS sandbox is defense-in-depth | `08` |
| `api.openai.com (later)` on the allowlist | drawio |
| Snapshot `RunSpec` to `data/runs/<id>/spec.json`. Not built; `lr-run-agent` logs the launched `RunSpec` as the `start` line of its run log | `03` §6 idea; drawio |
| Mem0 on `lr-memory`, reachable from the host only | drawio; `09-memory.md` |

## Ideas

- **A `remote` tier** on a managed sandbox platform (E2B, Daytona, Modal) (`08` *Prior art*).
- **Run agents in the cloud** (feature map *Parking lot*: *"so a big job doesn't tie up your machine"*).
- **Injection scan**: *"LLM Guard over artifacts before the next step or memory trusts them"* (drawio, dashed); *"Check for hidden manipulation"* (feature map *Parking lot*).
- **Deterministic gates**: *"semgrep · gitleaks · trivy · eslint / ruff as extra shell steps"* (drawio, dashed). As shell steps they would inherit the sandbox (inferred from PRD §7).
- **Team guardrails**: *"the team can pin rules nobody can quietly lift"* (feature map §16 ideas, quoted in [[Step Guardrails]]).
- Feature map §10 *💡 Ideas* and *Across everything → Safety & trust* are empty slots.

## Out of scope

- Shipping or deploying Lamproom itself in a container (PRD §17).
- Multi-tenancy and remote execution (PRD §17); multi-machine support (PRD §17).
- Open-web research steps in v1: *"The `researcher` web-research template is out of v1 until open-web egress has an answer."* (backlog 1.2; Capability Library D31).
- agentgateway as the docker runtime's egress and credential proxy: Lamproom built its own. Look again if prompt guards for free models, or MCP servers that need per-tool rules or held credentials, become real.

## Related

- [[Sandboxing Open Questions]]
- [[Sandboxing Index]]
- [[Execution Roadmap]]
