# Changes for the handoff note

Each task that changes what a person sees or does adds one line here, under its task id: what changed for the person, in plain words, not how it was built. Task G1 moves these lines into `docs/Lamproom/Deferred Answers Handoff.md` and then deletes this file.

## A1

Lamproom now opens at `http://127.0.0.1:5267` in the browser and in the desktop app, and the Slack link points there by default; add `http://127.0.0.1:5267/api/jira/auth/callback` to the Jira app in the Atlassian console to keep signing in. A saved address of `http://localhost:3000` (the old default) now reads as the new one.

## A2

Lamproom's own git commands (landing a task, updating a workspace from its base branch, adding a worktree, saving `.lamproom.yaml`) no longer run your repo's git hooks, so a hook that formats or checks a commit does not run on them; a hook that fails no longer stops them.
