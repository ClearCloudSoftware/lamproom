---
tags: [lamproom, workspaces, roadmap]
module: Workspaces
---

# Workspaces Roadmap

## Designed beyond the PRD

| Item | Where | Status |
|---|---|---|
| **Open workspace** button | task-detail mockup | no behaviour defined |

## Later

From the architecture and drawio, all drawn dashed or marked later:

- **devcontainer workspace** (`07`, drawio).
- **microVM** tier — *"opt-in for untrusted repos"* (`08`, backlog D8).
- **Remote workspace** — *"the later shared/remote tier"* (PRD §17), *"the honest path to a shared or remote tier later without a rewrite"* (pitch).
- **Host-side fetch** — dashed edge to GitHub on the drawio *Harness* page. The push is built (**Pull request** on the Land page); a fetch is not.

## Ideas

Feature map §14's *💡 Ideas* slot is empty (*"(add ideas)"*). Related ideas elsewhere:

- Parking lot: *"Run agents in the cloud, not just your laptop"* and *"A shared team tier … runs that happen on a shared server rather than one laptop."* Neither names workspaces; they would need the remote adapter. *(Connection drawn by these notes.)*
- Feature map appendix: a *"Merge and integrate"* step in the Software developer starter flow. - **A worktree per parallel branch**, merged at the join, so steps running at once stop sharing one worktree and its commits. Neither the Docker boxes nor the OpenSandbox box separate them today.

## Out of scope

- *"multi-machine support"* (PRD §17).
- Deploying Lamproom itself in a container: PRD §17, *"shipping or deploying Lamproom itself in a container is out of scope"* (emphasis dropped). The drawio *Out of scope (v1)* area's *Not building* card lists *"Auth, accounts, roles, deployment, Docker, multi-machine, plugin marketplace."* PRD §17 keeps sandboxing in a container *"in scope but optional"*.
- Automatic cleanup, by every source.

## Related

- [[Workspaces Index]]
- [[Workspaces Open Questions]]
- [[Execution Roadmap]]
