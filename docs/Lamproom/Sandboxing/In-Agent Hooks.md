---
tags: [lamproom, sandboxing, concept, hooks, guardrails]
module: Sandboxing
---

# In-Agent Hooks

The gate inside the agent is built (`core/src/guard.ts`, set up from `RunSpec.guards`); two of PRD §7's rules and the flow editor's warning are not.

## Rules not enforced

PRD §7 *In-agent gate (hooks)*: *"The per-run `settings.json` registers Claude Code `PreToolUse` hooks. They are the second mechanical gate"*. Two of the rules it lists are missing:

- *"any path matching a line of the task's `non_goals` that is written as a path or glob;"*
- among the destructive commands, *"`git checkout` of the base branch"*.

The drawio *PreToolUse hooks* card: *"deny writes outside /work and to non-goal paths"*. Feature map §10: *"no touching what the task lists as off-limits"*.

- **Non-goal paths.** A task's non-goals are stored (`tasks.non_goals`, read from the backlog), but no run turns them into `denyPaths`. Only a flow's or a task file's `guards.deny_paths` are denied.
- **Base-branch checkout.** The rule needs the branch name, and `core/src/guard.ts` leaves it to the runner. `lr-run-flow` adds only its `DISCARD_COMMANDS` (`flow-run.ts`), so a `git checkout` of the base branch is not denied.

*"A denial returns its reason to the agent, so it changes course instead of stalling. The prompt states the same rules; the hook enforces them."* (PRD §7)

## Providers without hooks

*"Hooks are a provider capability (`tool_hooks`): a provider without them relies on the sandbox alone, and the flow editor says so."* (PRD §7). Claude Code and OpenCode declare `tool_hooks` (`core/src/ports/agent-provider.ts`); Replay, a test double, does not. Nothing reads the flag: the flow designer says nothing for a provider without it. 
