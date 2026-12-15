---
tags: [lamproom, settings-and-plumbing, decisions]
module: Settings And Plumbing
---

# Settings And Plumbing Open Questions

Places where the sources disagree or leave a gap. Each needs a decision before building. Anything another note labels a **proposal** is listed here. Questions already tracked in a sibling set are linked rather than repeated in full.

## Settings

### 7. Theme: which default, and is there a dark theme?
PRD §13 dark-first; old handoff dark with a light variant; backlog 9.1 light default; mockups light only; feature map §19 and backlog 8.3 a light/dark/system switch. Also (**inference, not in a source**): a theme stored in SQLite would need a server read to set the class *"before first paint"*, which backlog 8.3 asks for. Same as [[Human In The Loop Open Questions]] #34 and [[Monitor Open Questions]] #27. → [[Appearance And Theme]]

### 8. Sandbox defaults
- PRD §13 offers *"host / container / microVM"*; the port type and `08` add `gvisor`. Only host, Docker and gVisor are built.
- No source gives values for app-wide memory, CPU, pids or wall-clock limits.
- `step_defs.sandbox_profile` (backlog 1.1) is not in PRD §5.
- One global allowlist (PRD §11.1) or a per-step one (every mockup); the designer's `none` / `container` / `sealed container` levels.
→ [[Sandbox Profile Setting]]

### 9. Memory block
- Adapter ids: `none`/`local`/self-hosted Mem0/Mem0 cloud (PRD §13), `mem0`/`local`/`none` (`06` §15), `'mem0' | 'mem0-cloud' | 'local' | 'none'` (port).
- What a *"key ref"* refers to.
- `09`: *"default `none` until the first flow opts in"* implies a per-flow switch that no schema has.
- *"recall limit"* has no default.
- Default scopes, per-flow opt-in, and the block's shape are also tracked in [[Memory Open Questions]] #3, #4 and #21; whether Mem0 cloud is a v1 option in #2.
→ [[Memory Settings Block]]

### 10. Transform order
No source fixes the order of the `SpecTransform` chain. **Proposal:** draft mode, then sandbox resolution, then the permission gate last. → [[Settings Overrides And Spec Transforms]]

## Database and environment

### 22. Columns PRD §5 still lacks
`runs.model`, `runs.effort`, `runs.sandbox`, `runs.provider`, `agent_session_id` (still `claude_session_id`), `step_instances.reason`, `step_defs.sandbox_profile`. Backlog 1.1 calls three of them *"the three columns that proved necessary"*. → [[Domain Schema]]

### 28. Append-only journal vs mutable flags
`02` §1's idea (*"never mutate cost after the result lands"*) against `runs.wasted` set when a later rework supersedes a run. See [[Execution Open Questions]] #46. → [[Domain Schema]]

## Related

- [[Settings And Plumbing Index]]
- [[Settings And Plumbing Roadmap]]
