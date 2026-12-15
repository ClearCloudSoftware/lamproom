---
tags: [lamproom, human-in-the-loop, screen, inbox]
module: Human In The Loop
---

# Human In The Loop Screen

`/inbox` is built (`app/inbox/inbox.tsx`): one keyboard-first queue of every open question and gate, oldest first, one card open at a time, an `N waiting · N escalated` count, a *running now* side panel, and a status bar with the open count and the key legend. What the design has beyond that is below; why each was left out is in [[Deferred Work#Inbox]] (calls 8 and 9). Sources: `docs/mockups/inbox.html` and its field guide, and the old dark design handoff (`docs/old/design/README.md`, artboard 1d).

## The context panel — *while you're here*

Feature map §12: *"**A context panel** — What's running right now, what it's costing, and roughly when the next decision will land."* The guide: *"What's still running, what it's costing, and roughly when the next decision lands — so you know whether to stay."* Only *running now* is built.

| Block | Sample (mockup) |
|---|---|
| costing you | `$20.28 /hr` (the per-minute rates of running runs × 60); today `$19.46`; wasted `$2.55` |
| next decision | *"In about 4 minutes, when sandbox-egress reaches its review gate."* |
| answered today | questions `11`; median reply `3m 20s`; from chat `3 of 11`. After dana's chat answer, `12` and `4 of 12` (*from chat* is the slack rows plus a fixed 2); the guide shows *"answered today 12 · from chat 4 of 12"* |
| recently answered | `task`, a `web`/`slack` tag, and *question → answer · when*: e.g. *flow-versioning · Pin to the flow version, or the latest? → Pin to the version · 14m ago* |

The old handoff's right rail (320 px) had *Running now* with live cost and *step · `model · effort` · elapsed*, *Next checkpoints* (*"label/ETA pairs"*) and the shortcut legend. Its queue footer already showed figures: `answered today: 34 · median response 41s · escalation threshold 5m`. Backlog Story 4.3: *"Right rail: running steps with live cost estimate, next checkpoints (median ETA), shortcut legend."* How the figures are derived is not specified: [[Human In The Loop Open Questions]] #32.

## The status bar

The guide: *"The escalation window, and the reminder that answers sync both ways with chat."* The mockup reads `escalation after 10m · answers sync both ways with chat`. The built bar has neither: a project's window is its *Escalation* setting, so a queue can mix several.

## The clear state

The mockup: ✓ *"Nothing is waiting on you"*, *"Four agents are still working. The next decision should land in about four minutes — you'll be nudged in chat if you're not here."* The old handoff's (1d): *"Nothing waiting on you. Four steps are running."*, the running steps, and `next checkpoint ~4m · questioning step usually asks 5–8 · 34 answered today`. Backlog Story 9.3 still lists *"empty‑state "usually asks N""* as a **GAP**. The built one says how many steps are running and that the page updates the moment one asks.

> [!tip] The empty state is the point
> *"The empty state does not congratulate you; it tells you what is still running and when to expect the next interruption."* … *"That last sentence is the point of the whole screen: you can leave. Nothing needs watching, and chat will find you."* (inbox guide walkthrough). The old brief: *"Empty state matters. It's the state I'll see most often, and it should tell me what's running rather than showing a shrug illustration."*

## Answered elsewhere

The mockup closes the card and shows a toast with a `slack` tag that names who answered and where: *"dana answered pdf-import · plan in chat — it's closed here too"* (about 5 s). The built page says only *"<flow> · <step> is no longer waiting on you"* in its status bar. See [[Escalation In The UI]].

## Related

- [[Decisions Outside The Inbox]]
- [[Escalation In The UI]]
- [[Answering Rules]]
