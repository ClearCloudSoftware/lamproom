---
tags: [lamproom, execution, testing]
module: Execution
---

# Execution Testing

The test lanes and checks the sources plan that do not exist yet. Built: `node --test` suites per package (`pnpm test:packages`, `pnpm test:app`), whole flows at $0 against scripted providers and `ReplayProvider`, gated Docker and OpenSandbox lanes, and the live lane (`pnpm test:live`).

## Missing lanes

| Lane | What | Source |
|---|---|---|
| E2E | *"Playwright E2E against the real UI (v1 shipped without one)"*. No test drives a page in a browser | drawio *Test lane*; backlog 0.2 |
| Replay a past run | *"replay any run through `ReplayProvider` from its spec + captured events"* | `03` §6 |

## Engine scenarios

Backlog 5.3 (**GAP**) adds *"cancel mid‑fan‑out"* to the engine scenarios; it waits for Cancel ([[Stopping And Cancelling]]).

## Acceptance checks still open

From PRD §16 and backlog 10.1:

- [ ] Promoting a task creates a git worktree on its own branch (there is no promote; **Start** makes the workspace; [[Starting A Task]])
- [ ] Draft mode forces every step to haiku/low (today draft mode moves AI steps to OpenRouter's free router; [[Draft Mode And Spec Transforms]])
- [ ] With memory enabled, a preference answered in the inbox is recalled into the next task's run and not asked again (memory keeps the choices and manual notes a person gave, never typed answers, `cli/src/memory.ts`; [[Answers And Memory]])

## Related

- [[Execution Index]]
- [[Execution Roadmap]]
