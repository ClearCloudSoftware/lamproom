---
tags: [lamproom, task-detail, behaviour, questions]
module: Task Detail
---

# Questions Within A Task

Asking is built: an agent asks through the `ask_user` tools, `/inbox` and the run page take the answer, and an asking run parks after 20 minutes. Recording questions in a task's story is not built.

Task detail is not where questions get answered (that is the inbox), but it is where they are **recorded** as part of the task's story.

## On the screen

**Story row** (Plan, expanded) shows an ochre-bordered block:

> Rotate on every use, or only when the refresh token is near expiry?
> you answered **Every use** after 2m 14s — the run resumed where it stopped

The log carries the pause: `? asked you 2 questions — paused, billing stopped`, then `✓ resumed with your answers`.

**Aside, *you were asked***: *"1 question, answered in 2m 14s"*, plus *"1 approval still open"* in ochre while a gate is open.

**Cost tab**: *"Answering is free. Plan paused for $0.00 while it waited 2m 14s on your answer"*.

## Related

- [[Task Detail Index]]
- [[Task Cost And Wasted Spend]]
- [[Memory Carried Into A Task]]
