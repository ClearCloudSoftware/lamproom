---
tags: [lamproom, human-in-the-loop, behaviour, rules]
module: Human In The Loop
---

# Answering Rules

The rules that decide whether an answer counts, which answer wins, and what happens around it. Most are built: the inbox, the run page, Slack and `lr-runs answer` all write through `answerAsk` (`packages/cli/src/flow-logs.ts`), which writes the answer file exclusively, so the first answer wins wherever it came from; required and optional questions, a cursor that stays put, and answers kept until you send are in `/inbox` (`app/inbox/model.ts`). Two rules are not built.

## Every answer keeps its channel

`answered_via` records `'web' | 'slack'` (PRD §5). The guide: *"Every answer keeps its channel. The context panel counts how many came from chat, which is the honest measure of whether escalation is doing real work or just making noise."* And: *"If from chat is most of the total, you are not really using this screen — the escalation window is too short, or you are not here when agents ask."*

Today only an escalated question's channel is kept (`closed.by` in `<data>/escalations.json`, for a week), so nothing can count *from chat* against every answer. How the inbox would show it: [[Escalation In The UI]].

## Undo

> [!warning] Undecided
> - Feature map §11: *"❓ Keep a short 'undo' window after you answer, or make answers final."*
> - Backlog Story 4.4: *"**Decide:** keep the 10 s undo (costs 10 s per batch for the agent and delays resumes) or drop it and make Slack/web answers final. If kept: hold only in the web path, not inside the MCP tool."* Plus `POST /api/questions/:id/unanswer` and `chat.update` on undo.
> - Backlog decision D2, a default recommendation: *"Drop from the MCP path; keep web-side undo only while no agent is waiting."* The drawio card *D2 · Keep the 10 s undo window?* gives the same default.
> - The old handoff has an `undo` link on answered rows, matching *"the 10s collapse"*. `04` §10 repaints *"on web answer, channel answer, and undo"*, and `01-ports.md` says *"repaint on answer/undo"*. Backlog Story 6.2 has *"`chat.update` on web answer, Slack answer, and undo"* and tags it **PRD**, though the PRD has no undo.
> - The inbox mockup has no undo.
>
> See [[Human In The Loop Open Questions]] #16.

Today the run's host takes an answer file within 400 ms of it being written (`POLL_MS` in `packages/cli/src/ask/page.ts`), so an undo would have to hold the answer before it is written.

## Related

- [[Escalation In The UI]]
- [[Answers And Memory]]
- [[Human In The Loop Open Questions]]
