---
tags: [lamproom, execution, index]
module: Execution
---

# Execution Index

Execution is the part of Lamproom that **makes a task move**: it starts a task, runs its steps, reads each outcome and decides what happens next. The engine (`packages/core/src/flow/`) and its host `lr-run-flow` are built, with the runs page and the machine-wide run queue. These notes hold what is not built yet: promote and cancel for a task, the database tables for run state, draft mode's haiku/low override, prompt placeholders, and the board, Monitor and task-detail views of a task's execution.

## Behaviour

- [[Starting A Task]]: promote, pinning the flow on the task, sending a task back to the backlog
- [[Stopping And Cancelling]]: cancelling a task, next to the built Stop, Pause and Fail the flow
- [[Prompt Assembly]]: the placeholders in a step's prompt
- [[Draft Mode And Spec Transforms]]: the haiku/low override and the `RunSpec` transformer chain

## Where execution shows

- [[Execution Surfaces]]: what the board, the Monitor and task detail are to show of execution
- [[Execution Controls]]: the controls no screen has yet

## Under the hood

- [[Execution Data Model]]: the tables and columns PRD §5 designs for execution
- [[Execution Storage]]: run state in the database, and a replayable run record
- [[Execution API And Routes]]: the missing task-level routes and the replayed event stream
- [[Execution Testing]]: the missing test lanes and acceptance checks

## Content and direction

- [[Execution Roadmap]]: what is left, ideas, out of scope
- [[Execution Open Questions]]: where the sources disagree or leave a gap

## Related

- [[Flow Design Index]]: the recipe the engine follows
- [[Human In The Loop Index]]: questions and gates that pause execution
- [[Monitor Index]]: watching execution across tasks
- [[Task Detail Index]]: one task's execution history
- [[Capability Library Index]]: the skills and agents a run mounts
- [[Agent Providers Index]]: the provider port and adapters the runner launches through
- [[Sandboxing Index]]: the ExecHost, permission gate and egress wall around a run
- [[Workspaces Index]]: the worktree each task runs in
- [[Memory Index]]: recall before and commit after a run
- [[Intake And Import Index]]: where tasks come from
- [[Settings And Plumbing Index]]: draft mode, settings and the processes
- [[Projects Index]]: `repo_path` and `check_command`
