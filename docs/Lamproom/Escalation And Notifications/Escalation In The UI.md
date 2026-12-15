---
tags: [lamproom, escalation-and-notifications, ui]
module: Escalation And Notifications
---

# Escalation In The UI

There is no mockup for escalation itself, and no mockup of the chat message. This note collects every place another screen shows escalation. It stands in for a Screen and Controls note.

`/inbox` already marks a card *escalated* once Slack has its message, and its topbar counts `N waiting · N escalated` (`app/inbox/inbox.tsx`). Which side answered is recorded only for an escalated question (`closed.by` in `<data>/escalations.json`), and the inbox shows none of it. The rest below is not built.

> [!note] No controls
> The monitor guide: *"**Escalated** — automatic — Not a button. After a set wait the question is also posted to your chat tool with the same buttons; whoever answers first wins, and the other side updates itself."* Money: *"Nothing."* The only setting is the threshold, a project's *Escalation* minutes. The old design handoff adds an `undo` link on a card answered from Slack ([[Answering Rules]]).

## Inbox (`inbox.html`, `inbox-guide.html`)

| Where | What it shows | Rule in the mockup |
|---|---|---|
| Card meta, last 3 minutes | `escalates in 2m 14s` (*"still only here"*) in the guide's legend; the mockup shows `escalates in 18s · waited 9m 42s` on `provider-codex` at load | `soon = !escd && w > ESCALATE - 3 * MIN` |
| Status bar | `escalation after 10m · answers sync both ways with chat` | guide: *"The escalation window, and the reminder that answers sync both ways with chat."* |
| Toast | `slack` tag + *"dana answered **pdf-import · plan** in chat — it's closed here too"*, gone after 5.2 s | fired 9 s after load; `pdf-import` waits on dana, so its card is not in the default *Waiting on me* view |
| Context panel, *answered today* | `questions 11`, `median reply 3m 20s`, `from chat 3 of 11` at load | from chat = slack answers in the list + 2 |
| Context panel, *recently answered* | each answer with a `web` or `slack` tag | — |
| Empty state | *"Nothing is waiting on you … you'll be nudged in chat if you're not here."* | — |

The `slack` tag uses the run colour (`.via.slack{border-color:var(--run);color:var(--run)…}`); the countdown chip is grey (`.esc.soon{color:var(--ink-3);border-color:var(--line-2)}`). Both rules are in `inbox.html`.

*"Every answer keeps its channel. The context panel counts how many came from chat, which is the honest measure of whether escalation is doing real work or just making noise."* (inbox guide)

## Monitor (`monitor.html`, `monitor-guide.html`)

The needs-you band puts an `ESCALATED` tag before `waited …` when an item has waited more than 10 minutes (`monitor.html:731`), for gates and failures too. See [[Needs You Band]].

## Task detail (`task-detail-guide.html`)

The *waiting on you* number: *"How long the current gate or question has been open, ticking."* Watch for: *"Anything past your escalation window should already have reached you in chat."*

## Related

- [[Human In The Loop Screen]]
- [[Answering Rules]]
- [[Monitor Screen]]
