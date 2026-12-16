---
tags: [lamproom, escalation-and-notifications, roadmap]
module: Escalation And Notifications
---

# Escalation And Notifications Roadmap

Slack escalation (PRD M6) is built: a question or gate left waiting past its project's *Escalation* minutes is posted to the project's Slack channel, can be answered there (its **Answer** button opens a modal; the answer comes back over Socket Mode), the first answer wins, and the message is repainted once it is answered anywhere or stops waiting (`packages/cli/src/escalation.ts`). What is left:

## v1 scope (PRD)

| Item | Tag | Source |
|---|---|---|
| Undo: keep or drop; if kept, `chat.update` on undo ([[Answering Rules]]) | **DEC** | backlog 4.4, 6.2, D2; `04` §10 |

## Designed beyond the PRD

| Design | Source |
|---|---|
| The **Notifier port**, with `inline_answer` / `link_only` capabilities | `01-ports.md`, `04` §10, `notifier.ts` |
| Channel-neutral `PostedRef` and `QuestionContext` | `notifier.ts` |
| A `ConsoleNotifier` | `07-ports-in-practice.md` |
| Countdown, `from chat` measure, answered-in-chat toast | inbox mockup and guide |

## Ideas

| Idea | Source |
|---|---|
| **Nudge the right person** — the assignee's own DM | feature map §13 💡 |
| **An escalation ladder** — backup or lead after a second wait | feature map §13 💡 |
| **More channels** — a feature in feature map §13 (*"chat, email, or other channels"*), not a 💡, but beyond the PRD's one Slack adapter; Discord, email, webhook, desktop (architecture README, drawio) | feature map §13, architecture README, drawio |
| A *"my inbox"* filter and a shared pool to claim from | feature map §12 💡 |
| A trends dashboard including *"how fast questions get answered"* | feature map parking lot |

See [[Personal Routing And Ladders]] and [[Notification Channels]].

## Out of scope

| Item | Source |
|---|---|
| Authentication, user accounts, roles | PRD §2, §17 |
| Multi-machine support | PRD §17 |
| Notifications for a run or a task starting, finishing or failing (only a waiting decision, and a project's budget alert and cap, are posted) | not in any source |
| Starting tasks from a Slack message | feature map parking lot; Intake, not this component ([[Future Task Sources]]) |

## Related

- [[Escalation And Notifications Index]]
- [[Escalation And Notifications Open Questions]]
- [[Human In The Loop Roadmap]]
