---
tags: [lamproom, human-in-the-loop, index]
module: Human In The Loop
---

# Human In The Loop Index

Human In The Loop is the Lamproom module for every point where a headless agent stops for a person. Most of it is built: the `ask_user` tools, gates, park and resume, `/inbox`, and Slack escalation. These notes hold what is not. The Notifier and channel side has its own set, [[Escalation And Notifications Index]].

## The screen

- [[Human In The Loop Screen]]: the inbox's context-panel figures (cost, next decision, answered today, recently answered), the status bar's escalation window, and the clear state's next-decision line
- [[Decisions Outside The Inbox]]: the monitor's *Needs you* band, the task-detail gate banner, and the board card's state dot

## Rules and internals

- [[Answering Rules]]: undo on an answer, and keeping every answer's channel
- [[Answers And Memory]]: answers into the `user` scope, typed answers and rejections remembered, the inbox-repeats meter
- [[Ask User MCP Server]]: the `declare_artifact` tool, and the `questions.json` fallback for a provider without MCP

## Direction

- [[Human In The Loop Roadmap]]: what is left of v1 and beyond it, ideas, out of scope
- [[Human In The Loop Open Questions]]: the questions still open (#12, #16, #22, #32, #34)

## Related

- [[Escalation And Notifications Index]]: the Notifier port, other channels, escalation marks in the UI
- [[Monitor Index]]: the *Needs you* band
- [[Task Detail Index]]: the gate banner and the questions within a task
- [[Memory Index]]: answers into the `user` scope
