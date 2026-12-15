---
tags: [lamproom, escalation-and-notifications, index]
module: Escalation And Notifications
---

# Escalation And Notifications Index

Escalation And Notifications is how Lamproom reaches you when a decision has waited too long. Slack escalation is built, as one module (`packages/cli/src/escalation.ts`): a waiting question or gate goes to the project's channel, is answered there or in Lamproom, the first answer wins, and the message is repainted. These notes hold what is not built: the **Notifier port** behind it, so Discord, email or a webhook cost an adapter, not a rewrite, and what the screens would show about escalation. The inbox side is in [[Human In The Loop Index]].

## The port and channels

- [[Notifier Port]]: the interface, what it covers and what it leaves out
- [[Notification Channels]]: Discord, email, webhook, desktop, console; `inline_answer` vs `link_only`

## Where it shows

- [[Escalation In The UI]]: the countdown, the status bar's window, the toast and tags naming the channel, the *from chat* counter; the monitor's and task detail's marks

## Direction

- [[Personal Routing And Ladders]]: ideas: DM the right person, bump to a backup
- [[Escalation And Notifications Roadmap]]: undo, the port, ideas, out of scope
- [[Escalation And Notifications Open Questions]]: the questions still open (#7, #9, #18, #22)

## Related

- [[Human In The Loop Index]]: questions, the inbox, answering rules
- [[Monitor Index]]: the needs-you band and its escalated tag
- [[Task Detail Index]]: *waiting on you*
