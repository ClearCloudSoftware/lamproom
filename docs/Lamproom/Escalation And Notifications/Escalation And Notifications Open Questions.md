---
tags: [lamproom, escalation-and-notifications, open-questions]
module: Escalation And Notifications
---

# Escalation And Notifications Open Questions

Every place the sources disagree or leave a gap. Proposals are marked; none is in a source. Several questions are shared with [[Human In The Loop Open Questions]] (HITL); the cross-references are given.

| Theme | Questions |
|---|---|
| The port and channels | #7, #9, #22 |
| UI and settings | #18 |

### 7. Which Notifier interface?

`01-ports.md`: `id` is a union of four names, `postQuestion(q)`, `updateResolved(ref: string, by)`. `notifier.ts`: `id: string`, `postQuestion(q, ctx)`, `updateResolved(ref: PostedRef, by)`. `07` uses `id = 'console'`. Same as HITL #22. **Proposal:** treat `notifier.ts` as canonical, since `07` compiles against it. See [[Notifier Port]].

### 9. One channel or several?

One `SLACK_CHANNEL_ID` in the PRD (built as one Slack channel per project, its *Escalation* setting); one injected `notifier` in `07`; a port built for many. Nothing says how a project's channel adapter is chosen, or whether a question can go to two. See [[Notification Channels]].

### 18. Undo and the chat message

Keep a 10 s undo or not (backlog 4.4, decision D2; feature map §11 ❓). If kept, `chat.update` on undo (backlog 4.4, 6.2), but nothing says whether the Slack buttons come back. Same as HITL #16. See [[Answering Rules]].

### 22. How does a Slack interaction reach the adapter?

Slack's answers come over Socket Mode today, with no route (`onInteraction` in `packages/cli/src/escalation.ts`); the question stands for a channel that calls back over HTTP, behind the port. The port has no inbound method (`01-ports.md`, `notifier.ts`). Signature verification *"stays in the adapter"* (`04` §10; `notifier.ts`: *"the adapter only renders and verifies signatures"*). But the route is thin and calls *"a function in `packages/core`"* (PRD §12), and `06` §15 says *"Every port is called from `src/lib/`, **never from a route**"*. No source says how the route hands the raw body and headers to the adapter's check without calling an adapter itself. **Proposal:** the route passes the raw body and headers to one core function, which asks the injected channel adapter to verify and parse, then calls the shared answer path. See [[Notifier Port]].

## Related

- [[Escalation And Notifications Index]]
- [[Human In The Loop Open Questions]]
