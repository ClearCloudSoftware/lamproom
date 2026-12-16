---
tags: [lamproom, workspaces, open-questions]
module: Workspaces
---

# Workspaces Open Questions

Every place the sources disagree or leave a gap. Numbered for reference. Where a sibling set already raises the same question, it is linked.

## Demote and reuse

### 9. Demote vs Send to backlog
Demote is `todo → backlog` (backlog 2.1). **Send to backlog** works from any state (task-detail guide). Neither has an endpoint in PRD §12. What Send to backlog does to live runs is not stated. → [[Task Actions]]

### 10. Does re-promote re-pin the flow?
`flow_id` is *"pinned on promotion"*. A second promote may pin a newer version against the old workspace. → [[Version Pinning]]

## Cleanup

### 17. What does Open workspace do?
A button in the mockup, with no behaviour anywhere. Opening a host folder from a browser needs server-side help *(inferred)*.

### 18. Deleting a task, or cancelling one from the backlog
Deleting cascades DB rows (PRD §5) but says nothing of the worktree; PRD §12 has no delete. A never-promoted backlog task has no workspace to keep, but a demoted one does (backlog 2.1 *"Demote (todo → backlog) keeps worktree"*), and no source says what cancel does to it. Deleting a project leaves worktrees on disk too.

## Related

- [[Workspaces Index]]
- [[Workspaces Roadmap]]
- [[Task Detail Open Questions]]
- [[Execution Open Questions]]
- [[Sandboxing Open Questions]]
- [[Projects Open Questions]]
- [[Intake And Import Open Questions]]
