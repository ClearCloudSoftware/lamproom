---
tags: [lamproom, flow-design, guardrails, safety]
module: Flow Design
---

# Step Guardrails

> *Guardrails* — A spending cap, a limit on back-and-forth turns, which tools it's allowed, and how many times it may retry before giving up. — feature map §2

The flow-designer guide: *"Each field is a guardrail — the things that decide what a step may spend, how hard it thinks, and how much rope it has when running unattended."*

## The fields

| Guardrail | Column (PRD §5) | Mockup | What it does | Get it wrong and (guide) |
|---|---|---|---|---|
| Budget | `max_budget_usd` | **Budget** ($, step 0.10) | *"The most this step may spend on one attempt. The canvas bar totals these into a ceiling per task."* | *"No ceiling means a looping agent has no financial brake — only the sandbox's time limit."* |
| Turns | `max_turns` | — | Limit on back-and-forth turns | — |
| Tools | `allowed_tools` (JSON; null = unrestricted) | — | Allowed tool list | — |
| Attempts | `max_attempts` (default 3) | **Retries** (0–5) | *"How many redos a rework loop gets before the task stops and waits for you: one more try with a note, or fail it."* (guide) | *"Set high on a step that fails deterministically and you pay for the same failure several times."* |
| Approval | `advance_mode` | **Approval** | See [[Approval Gates]] | *"No gate on the last step before a merge means nothing human ever sees the result."* |
| Sandbox | no column; `settings.sandbox_profile` is *"overridable per step"* (§11.1). Backlog 1.1 adds optional `step_defs.sandbox_profile`. As built, one flow-level `sandbox:` key, no per-step override ([[#The sandbox rule]]) | **Sandbox** | *"How locked down the run is: none, a container, or a sealed container with no network."* | *"**none** on an unattended step is an agent with your machine and your keys, reading untrusted content."* |
| Egress allowlist | no column; the allowlist is part of `settings.sandbox_profile`, *"overridable per step"* (§11.1) | — | Hosts the step's sandbox may reach. Four other mockups speak of a per-step allowlist (*"that step's allowlist"*, *"this step's egress allowlist"*) | — |
| Permission mode | `permission_mode` (default `bypassPermissions`) | — | The agent CLI's permission mode (as built: `RunSpec.permissionMode`; with none passed the adapters use `dontAsk`, while `lr-run-agent` and `lr-run-flow` default to `acceptEdits`, per [[Run Agent CLI Decisions]] R8. lr-run-flow sets `permissions.mode` per step or in `defaults`) | — |

`docs/pitch.md` says *"Every step has a budget and a turn cap"*; in PRD §5 both are nullable with no default ([[Flow Design Open Questions]] #37).

> [!check] Answered by lr-run-flow, 2026-10-23
> Optional (the lr-run-flow plan): `limits.max_turns` and `limits.budget_usd` may be set per step or in `defaults`. In a flow with no ceiling (`budget_usd: 0`), `--check` warns about an agent step with neither: `steps.<name>: no limits.max_turns or limits.budget_usd, and the flow has no budget; nothing stops a looping agent`. With a ceiling, each agent run may spend only what is left of it ([[#Ceiling per task]]). See [[Run Flow Reference#Rules this command settles]].

## Logical caps, physical backstops

`max_turns` and `max_budget_usd` are *logical* caps passed to the CLI (`--max-turns`, `--max-budget-usd`). As built, they are `RunSpec.limits`: Claude passes them as Agent SDK options, which become those flags; OpenCode turns `maxTurns` into `steps` on its agents, and its adapter aborts the session once the running cost reaches `maxBudgetUsd` ([[OpenCode Adapter]]). The sandbox adds *physical* ones: *"resource limits (`--memory`, `--cpus`, `--pids-limit`, wall-clock) that physically backstop the logical `max_turns`/`max_budget_usd` caps"* (PRD §11.1). Backlog Story 3.5: *"a limit/timeout hit marks the run failed with reason."*

As built in lr-run-flow (2026-11-10), the only physical backstops are a step's `timeout_minutes` (30 for a shell step, none for an agent, except 30 in a draft run) and, under `sandbox: { runtime: docker }`, `--pids-limit 512` on every container. Memory and CPUs are not a step's or a flow's: since 2026-11-10 they are the project's, in `.lamproom.yaml` in the repo, with a quarter of Docker's memory when it sets none ([[Run Flow Reference#Project file]]).

Whether a provider enforces them depends on capability flags: `budget_cap` — *"honours maxBudgetUsd; else it is advisory"*; `allowed_tools` — *"tool allow/deny is enforced, not advisory"* (`agent-provider.ts`). No `allowed_tools` → *"tool policy becomes advisory / prompt-level"* (`01-ports.md`).

As built in lr-run-flow (2026-10-23), nothing reads these flags (capability-gap warnings are on the lr-run-flow plan's Left out list), and `budget_cap` holds per model, not per provider. OpenCode compares the cost it reports, so a model with no listed price never trips `limits.budget_usd` and adds nothing to what the flow's `budget_usd` counts; lr-run-flow prints `-- <step>: no price for <model>: its cost shows as $0, and limits.budget_usd cannot stop it` after such a run, and `--check` does not warn. Give such a step `limits.max_turns` as well.

## Tools

- *"When `--allowedTools` is set, always append `mcp__vibe__*` so a restrictive list cannot lock out `ask_user`."* (PRD §7)
- Agents carry their own allowed tools (`agents.allowed_tools`), and skills declare theirs in `SKILL.md`. A step's effective tools are the agent's ∩ the skill's, narrowed by the step's `allowed_tools` when set; the flow editor warns at design time when that drops a tool the skill declares ([[Capability Library Decisions|D28]]). Network-capable tools need hosts on the egress allowlist — see [[Capability Tools And Egress]].
- As built in lr-run-flow (2026-10-23), an agent step's tool limits are `lr-run-agent`'s `permissions` and `guards`, plus `write_roots`, the only folders its file tools may edit; `write_roots: []` leaves it only its artifacts folder. Since a flow is a reusable recipe, they are paths inside the run's folder, relative to it, and an absolute path, `~` or `..` is refused: `steps.a.write_roots.0: must be a path inside the folder, relative to it`. The git commands that discard uncommitted edits are denied to it: `git checkout` with `--`, `.` or `-f`, `git switch` with `--discard-changes` or `-f`, `git restore` except a staged-only `--staged`, `git clean` except a dry run, and `git stash` except `list` and `show` (Claude's call, 2026-10-23, open to Alex's review; see [[Run Flow Reference#Rules this command settles]]). `git checkout <path>` without `--` still gets through, so each agent step on the host or in Docker starts with a git snapshot of the folder: `git restore --source=<snapshot> -- <file>` brings a file back, and `git diff <snapshot> -- <file>` shows what changed (the sha is in the launch line and the step's log; see [[Run Flow Reference#Rules this command settles]]). Guards cover file-editing tools; shell commands meet only `deny_commands` and the recursive-`rm` check.

> [!warning] The shipped code differs
> The injected server is named `lamproom`; its tools are `mcp__lamproom__ask_user` and `mcp__lamproom__ask_user_batch`. Each adapter pre-approves every injected server (`mcp__lamproom__*` on Claude, `lamproom_*` on OpenCode), with or without an allow list, and an explicit deny still wins (2026-10-22). See [[Run Spec]] and [[Ask User MCP Server]].

## The egress allowlist

Egress is default-deny with an allowlist (PRD §11.1). The capability library, inbox, monitor and task-detail mockups all treat it as **per step**: *"a step using it will still fail closed until you add the host it needs to that step's allowlist"* (capability-library mockup), and **Allow host & retry** *"adds the blocked host to that step's allowlist"* (inbox guide). The flow designer, the one screen that edits steps, has no allowlist field. Where the per-step list is stored, and whether editing it makes a flow version, is [[Flow Design Open Questions]] #14. See [[Egress Allowlist]] and [[Capability Tools And Egress]].

As built in lr-run-flow (2026-11-10), there is no per-step allowlist; egress is set once for the flow, in its `sandbox:` key:

- **`runtime: docker`** gets one egress proxy per run. Agent containers sit on the run's internal network, hold fakes of the two credentials and reach only their model APIs plus `sandbox.egress` (default `[]`); check containers run with `--network none` and none of them. **Allow host & retry** adds to the run's proxy list live ([[Docker Egress Proxy Handoff]]).
- **`runtime: opensandbox`** denies egress by default and allows only `sandbox.egress`, which defaults to the API hosts of the steps' adapters. **Allow host & retry** at a *run failed* or escalation gate adds a host to the live box and to the run's pinned `flow.json`, never to the recipe ([[Flow Design Open Questions]] #14).

See [[OpenSandbox Runtime]].

## The sandbox rule

> **`bypassPermissions` is only allowed when the step runs in a sandbox tier.** On the host tier, refuse it (or downgrade to an approval mode). — PRD §11.1

Backlog decision D7: *"Container + egress allowlist; `host` only for non-bypass or a trusted opt-out."* Feature map §10: *"Fully-autonomous mode (no approval on each action) is only allowed when the agent is inside a box; otherwise Lamproom refuses it."*

As built in lr-run-flow (2026-10-23), `bypassPermissions`, `auto` or an allow entry that permits any shell command is refused unless the step sets `permissions.allow_unrestricted_shell: true` (`steps.a.permissions.mode: bypassPermissions lets shell commands write outside folder; set permissions.allow_unrestricted_shell: true to allow it`), and with that opt-in it runs, on the host unless the flow has a sandbox ([[Run Agent CLI Decisions]] R3, the owner's decision). The opt-in's warning, `-- warning: steps.<step>: unrestricted shell: commands can write outside <folder>`, prints under `--check` and when a flow starts; a recipe checked without `--folder` reads `outside the folder`.

As built in lr-run-flow (2026-11-10), a flow picks its tier with the top-level `sandbox:` key, not per step (`steps.a.sandbox: unknown key`). Without the key the project's trust decides: a Trusted project's steps run on the host, a Normal project's in Docker, an Untrusted project's in Docker under gVisor ([[Repository Trust And Sandboxing#Built]]); the key can only make that stricter. `runtime: docker` runs each step run in its own throwaway container, and `runtime: opensandbox` runs the whole flow in one box. The rule above does not depend on the tier: `bypassPermissions` and `auto` need `permissions.allow_unrestricted_shell: true` with or without a sandbox, so no tier relaxes the refusal ([[Flow Design Open Questions]] #13). `--check` and every start print one warning per tier:

- Docker, for each `sandbox.env` name other than the two credentials: `-- warning: sandbox: <NAME> goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY`.
- OpenSandbox: `-- warning: sandbox: agents' edits stay in the sandbox; the run ends with changes.patch to review`.

The keys and their rules are in [[Flow Validation]] and [[OpenSandbox Runtime]].

The mockup inspector argues with one combination: no approval gate **and** sandbox `none` shows a chip, *unattended and unsandboxed* (not built: the designer has no such chip, 2026-11-10). The guide: *"The inspector flags it rather than blocking it — but in the real product that's the combination the sandbox rule refuses outright."*

> [!warning] Two different rules
> The PRD rule pairs **permission mode** with the sandbox tier. The mockup pairs **advance mode** (gate) with the sandbox. The mockup's chip would not flag a gated step on the host running `bypassPermissions`, which the PRD rule refuses (§11.1). See [[Flow Design Open Questions]] #13.

### Proposal: sandbox value mapping

| Mockup | PRD §13 | `08-sandboxing.md` tier |
|---|---|---|
| none | host | `host` |
| container | container | `container` |
| sealed container | microVM | `gvisor` / `microvm` |

*Sealed container* is defined as *"a sealed container with no network"*; the PRD's container already has default-deny egress, so this mapping is a guess. The other reading, a `container` with an empty allowlist, could not reach the model endpoint and so would only suit shell steps ([[Sandboxing Open Questions]] #7). The drawio's *Tiers* card adds a fourth vocabulary: *"host (no box, approval mode only) · container (default when autonomous) · gVisor runsc (untrusted repos, Linux hosts) · microVM / docker sandbox"*. All the vocabularies: [[Isolation Tiers]].

### Steps the host tier refuses

Two PRD §11.1 rules bite at run time on a step whose sandbox is `none` (host): *"On the host tier, a step that mounts a git-installed plugin does not run"* ([[Capability Library Decisions|D15]]), and *"Probe for Docker at startup; if absent, fall back to the host tier and disable `bypassPermissions`."* The mockup does not flag either. Whether the designer should is [[Flow Design Open Questions]] #38.

## Retries versus `max_attempts`

The mockup's **Retries** (default 2) and the PRD's `max_attempts` (default 3, total runs) likely describe the same budget counted differently. **Proposal:** Retries = `max_attempts − 1`. At the limit the guide and PRD §8 agree: *"Escalate, don't fail, when a loop is spent or stuck."* Decision D3: *"escalate to a gate, never auto-fail"*. Also, the counter is spent by the rework **target**, not the failing step. See [[Flow Design Open Questions]] #11 and [[Branching Joining And Loops]]. As built in lr-run-flow (2026-10-23), a spent loop escalates and never fails by itself, and `max_attempts` set on a step that no rework route leads back to is an error.

## Ceiling per task

The canvas bar reads `est. $X ceiling per task`: the sum of every step's budget (`$0.05` per step in draft mode). Loops and retries can exceed it — [[Flow Design Open Questions]] #12.

As built in lr-run-flow (2026-10-23), a flow states a ceiling instead of summing one, as Alex decided: the required top-level `budget_usd`, the most the whole flow may spend in dollars, `0` for none. `--budget-usd <n>` overrides it for one run or resume, and the start line names it (`-- flow <name>: 3 steps in <folder>, a budget of $5.00`, or `…, no budget ceiling`). Every run's recorded cost counts, retries, rework and resumes included, and each agent run may spend only what is left: the lower of its step's `limits.budget_usd` and the ceiling minus what is spent. Once a run ends with the ceiling spent and the flow has not ended, lr-run-flow stops the live runs and pauses with exit 3:

```
-- flow paused: 2 runs, $0.20 of $0.15 spent, $0.00 wasted
-- the budget is spent: $0.20 of $0.15
-- continue with: pnpm lr-run-flow --resume <run folder> --budget-usd <more>
```

`--resume` refuses until `--budget-usd` gives more than was spent (`<run folder>: cannot resume: the budget is spent, $0.20 of $0.15; give a larger one, or 0 for none, with --budget-usd`), and then reruns the runs that were cut off. Two gaps remain: runs launched together may each spend all that is left, and a run with no known price adds nothing (a Claude run stopped before its result, an OpenCode model with no price). The key's name, that it is required, the per-run cap and the pause are Claude's calls, 2026-10-23, open to Alex's review (see [[Run Flow Reference#Rules this command settles]]).

## Ideas

- *"Team guardrails vs personal defaults — the team can pin rules nobody can quietly lift (a review step must wait for approval, a budget cap holds)"* (feature map §16 ideas).

## Related

- [[Step Definitions]]
- [[Approval Gates]]
- [[Models And Effort]]
- [[Capability Tools And Egress]]
- [[Permission Gate]]
- [[Sandbox Configuration]]
