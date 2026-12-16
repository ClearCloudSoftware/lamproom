---
tags: [lamproom, human-in-the-loop, decisions]
module: Human In The Loop
---

# Human In The Loop Open Questions

Places where the sources disagree or leave a gap. Each needs a decision before building. Every **proposal** made in another note is listed here. Numbers are stable; new questions are appended. Where a sibling set logs the same question, it is named with *Same as*.

## Questions and answers

### 12. Fields the screen needs that the schema lacks

Number `def` (default) and `unit`, text `placeholder`, and the old handoff's range hint (*"integer · 1–64"*). None is a field of `Question` (`packages/core/src/hitl/question.ts`). **Proposal:** `default`, `unit`, `placeholder`, `min`/`max`. Each would also need a place in the MCP tool's input and the Slack renderer. Whatever the field is called, an untouched default must count as an answer (the guide: *"accepting it is the fast path"*).

### 16. Undo window

Feature map §11 ❓, backlog Story 4.4 (**DEC/NEW**) and backlog decision **D2** (*"Drop from the MCP path; keep web-side undo only while no agent is waiting"*). The old handoff has an `undo` link; the mockup has none. Open: whether to keep it, how long, whether it can undo an answer a resumed run already read, and how it interacts with memory commit ([[Answers And Memory]]). See [[Answering Rules]]. Same as [[Escalation And Notifications Open Questions]] #18 and [[Memory Open Questions]] #16.

## Escalation

### 22. Notifier interface variants

`01-ports.md`: `id: 'slack' | 'discord' | 'email' | 'webhook'`, `postQuestion(q)`, `updateResolved(ref: string, by)`. `notifier.ts`: `id: string`, `postQuestion(q, ctx)`, `updateResolved(ref: PostedRef, by)`. `07`: a `ConsoleNotifier` with `id = 'console'`. **Proposal:** the reference `.ts` is canonical, and an escalation's Slack fields (`slackChannel` and `ts` in `<data>/escalations.json`) generalise to a channel-neutral ref. Same as [[Escalation And Notifications Open Questions]] #7.

## Screen and keyboard

### 32. Where the context figures come from

*Next decision in about 4 minutes*, *median reply*, *from chat N of M*, *costing you $/hr* and *answered today* are not specified. Backlog 4.3 says *"next checkpoints (median ETA)"*; the old handoff has *"label/ETA pairs"*, and already shows such figures without saying how they are computed (`answered today: 34 · median response 41s · escalation threshold 5m`; `next checkpoint ~4m · questioning step usually asks 5–8 · 34 answered today`). **Proposal:** answer metrics from `answered_at − created_at` and `answered_via`; burn from live run cost; next decision from the median duration of the running steps that lead to a gate. 
### 34. Light or dark?

PRD §13 and the old brief: *"Dark-first"* (*"Light mode should work but dark is the one to design."*). The old handoff is dark with a light variant (1f). The mockup is light only, and backlog Story 9.1 makes light the default. `06` §15 makes it a setting, *"theme (light/dark/system)"*, and the feature map asks for *"light and dark"*. Same as [[Monitor Open Questions]] #27 and [[Settings And Plumbing Open Questions]] #7.

## Related

- [[Human In The Loop Index]]
- [[Human In The Loop Roadmap]]
- [[Escalation And Notifications Open Questions]]
- [[Monitor Open Questions]]
