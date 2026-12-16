---
tags: [lamproom, execution, concept, prompt]
module: Execution
---

# Prompt Assembly

`renderPrompt` (`core/src/prompt.ts`) builds every agent run's prompt from the six parts and recalled memory, and a card's **Start** puts the task's title, description, acceptance criteria and non-goals into part 1 as text. Not built: the placeholders in part 5. A step's `prompt` file reaches the agent as written, and `--check` warns about any `{{…}}` in it (`cli/src/flow-config.ts`).

## Part 5 placeholders

| # | Part | PRD §7 wording |
|---|---|---|
| 5 | Template | *"The step's `prompt_template` with `{{task_title}}`, `{{task_body}}`, `{{acceptance_criteria}}`, `{{non_goals}}`, `{{artifact:<type>}}` and `{{worktree}}` substituted."* |

> [!warning] Which placeholders
> Backlog 3.2 lists placeholders `{{task_title}} {{task_body}} {{artifact:<type>}} {{worktree}}` only; PRD §7 and `03` §6 add `{{acceptance_criteria}}` and `{{non_goals}}`. See [[Execution Open Questions]] #44.

## Related

- [[Execution Index]]
