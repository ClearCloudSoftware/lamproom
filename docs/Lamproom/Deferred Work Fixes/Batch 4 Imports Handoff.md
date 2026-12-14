---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Batch 4 Imports Handoff

Branch `fix/deferred-b4-imports` (from `dev` at `0791311`, 2026-12-14, after `feature/task-source-github-jira-writeback`
merged) works through batch 4 of the deferred work: imports, the task source and Jira. It closes open items of the
Task source list, the markdown parser's HTML-comment group, the Jira start that stopped watching a running import, and
the `lr-import` and Jira-comment findings of the command line review.

This note is the record of what changed, written for the user guide that will come later. Each fixed entry is gone
from [[Deferred Work]]; what is left of an entry is still there. The rulings made on Alex's behalf and the checks no one
has run are listed for review in [[Deferred Work#Batch 4 review]].

## What changed for you

### Intake And Import

- **Every Jira project is listed.** The Jira project picker, in the wizard's Tasks step and in Settings → Task source, lists all the site's projects, not only the first 100. Lamproom reads Jira's project list page by page, however many Jira sends a page, up to 10,000 projects (`jiraProjects`, `packages/adapters/src/ticket/jira/rest-meta.ts`).
- **A backlog file from this machine reopens as that file.** After importing a Markdown file from this machine, Settings → Task source says `Markdown file · <name> from this machine · imported once`, and its picker sits on *on this machine*. To import it again, choose the file again: the browser can't read it for you. Before, the page took its name for a path in the repo and said it wasn't there (`taskDraftOf`, `app/projects/wizard/tasks-model.ts`; `from_machine` in `task_sources`).
- **The Task source page lists the checkout's files, and says so.** Its list of Markdown files reads *markdown files in the checkout*, because the files are the ones git tracks in your checkout, which is what an import of a repo path reads. The wizard's list is still GitHub's, on the default branch (`app/projects/project-settings.tsx`, `app/api/projects/[id]/markdown-files/route.ts`).
- **A very large repo's file list says when it is cut short.** When GitHub cuts a large repo's file tree short, or a repo has more than 500 Markdown files, the list says *the first 500; type a path for another*. A path you type that isn't in the list is then checked by its preview, which says whether the file is there, instead of being refused (`ghMarkdownFiles`, `packages/cli/src/github.ts`).
- **The Tasks step waits for the repo's file list.** With a repo file picked, Continue (and Import on the settings page) waits while the list loads, saying *listing the repo's files…*. If the list can't be loaded it says *the repo's files could not be listed: pick a file on this machine*. Before, Continue let the pick through, and the clone's log later said the import didn't start (`tasksProblem`).
- **A backslash in a backlog path counts as a folder separator,** so `..\x.md` is refused in the browser too, as `../x.md` is (`MD_PATH`, `packages/cli/src/task-source-rules.ts`).
- **A backlog preview belongs to its repo.** Two repos with the same name under different owners no longer share a preview in the Tasks step.
- **A GitHub branch that doesn't exist answers 404.** `GET /api/github/files` answers 404 for a repo or branch GitHub doesn't know, where it answered 502.
- **A backlog import that gives up lets go of the repo.** When the importer agent runs past its 10 minutes, or stops to ask a question, its run is stopped and the parser reads the backlog. The import's note says so, for example `read by the parser: the importer agent asked a question; its run was stopped`. Before, the run kept the repo's folder, and after a clone the knowledge build and the analysis waiting for it were refused (`startBacklogImport`, `packages/cli/src/backlog-import.ts`).
- **A second Jira or GitHub import start watches the one already running.** When you start an import while one of the same source runs, Lamproom answers with the running one, as before, and now also watches it: if its process dies without finishing it, it is marked failed (`its process is gone`) within a second, not left running until the next start or a restart (`app/api/jira/intake.ts`, `app/api/github/intake.ts`).
- **A group with only an HTML comment is still a group.** In a Markdown backlog, a `##` heading whose only content before its first `###` is an HTML comment (`<!-- notes -->`) is a group: its `###` headings are the tasks. Other HTML there, such as a `<div>`, is still the `##` task's own text (`groupSpans`, `packages/adapters/src/ticket/markdown/normalize.ts`).
- **`lr-import jira-logout`** removes the saved Jira credential, an API token or an OAuth sign-in, as **Disconnect** on the app's Jira page does. The default query stays. It prints `-- Jira credentials removed`, or `-- no Jira credentials saved`.
- **`lr-import jira` refreshes an OAuth sign-in with the secret in `.env.local`.** When no client secret is saved on the app's Jira page and none is in the environment, `lr-import` reads `ATLASSIAN_CLIENT_SECRET`, and only that variable, from the repo's `.env.local`, as the app does. `lr-workspace` does the same, for the Jira comment a land or a pull request makes. The file is read only when a refresh needs the secret, and the secret is never put in the environment, so the runs, git and other programs these commands start don't get it (`secretFromEnvLocal`, `resolveClientSecret`, `packages/cli/src/jira-import.ts`).
- **A refused sign-in refresh never shows Atlassian's answer.** `lr-import jira`, and the app's Jira import and preview, say `the Jira sign-in could not be refreshed (status 401); connect Jira again`, as a land's Jira note does, instead of quoting what Atlassian sent, which can echo the client secret. The app's Jira count and project list also hide the client secret in their errors (`refreshFailure`, `packages/cli/src/jira-import.ts`).
- **Ctrl+C in `lr-import` never leaves an import running.** A Ctrl+C that comes while the import is being started marks it failed and exits 130, as one during the import does. Before, it could end the command between claiming the import and waiting for it, and the import read as running until the next start cleaned it up.

### Workspaces

- **A Jira comment that fails because of the sign-in says what went wrong.** When a land or a new pull request can't comment on, or move, a Jira issue because the sign-in couldn't be refreshed, the note now tells three cases apart: Atlassian refused the refresh (`the Jira sign-in could not be refreshed (status 403); connect Jira again`), the refreshed sign-in couldn't be saved (`the refreshed Jira sign-in could not be saved (EACCES); check that Lamproom may write jira.json in its data folder`), or Atlassian wasn't reached (`the Jira sign-in could not be refreshed: fetch failed`). Before, all three said *connect Jira again* (`updateJira`, `packages/cli/src/jira-comment.ts`).

### Behind the scenes

- A refreshed OAuth sign-in is saved only over the same site's credential: `saveRefreshed` compares the site id as well as the refresh token, so it can never land on another site's credentials (`packages/cli/src/jira-import.ts`).
- `findRunningImport` is gone: only tests used it. They use `findLiveImport` (`packages/cli/src/storage.ts`).
- Migration `0009_task-source-from-machine` adds `task_sources.from_machine` ([[Migrations]]).
- Task source 12 (the two Jira routes reading their settings before their `try`) was closed with no change: `readJira` catches every error and returns no settings, and `dataDir()` doesn't throw, so there is no error to redact.

## Calls made without asking

1. **The Jira project list stops at 10,000 projects**, counted as they arrive, whatever page size Jira answers with, so a site that never says it is on its last page can't keep Lamproom asking. If wrong: a site with more projects lists only the first 10,000.
2. **A file from this machine is recorded in a new column, `task_sources.from_machine`**, not in the label, which could hold the same text as a repo path. The page can't read the file again, so it reopens with *on this machine* picked and no file chosen; the line above it names the file. If wrong: a migration that a later batch's migration must number after.
3. **Task source 6: the Settings list is labelled as the checkout's, not changed to list the base branch's files**, because an import of a repo path reads the checkout's file (`textOf`). Listing the base branch would offer files the import can't find, or reads in another version. If wrong: one label and one route to change.
4. **A file list cut short lets Continue pass a typed path that isn't in it**; the preview then says whether the file is there. Only a path that is also missing from the repo reaches the clone, whose log says `-- import not started: … no such file`, as before. The same goes for the checkout's list over 500 files. If wrong: a typo in a very large repo is caught only after the clone.
5. **The Tasks step has no retry for a file list that failed.** It says to pick a file on this machine instead; going back a step and forward again asks again. If wrong: one button to add.
6. **A backslash path such as `docs\backlog.md` passes the browser's check**; the server says whether the file exists. If wrong: a Windows-style path is refused on macOS only when imported.
7. **The preview's cache key uses `owner/name` for a GitHub repo and the name alone for a local one.** Two local projects with the same name and base branch could share a preview for a minute. If wrong: a one-minute stale preview.
8. **Task source 12 was closed with no code change** (see *Behind the scenes*). If wrong: a later `readJira` that throws would reach those two routes unhandled.
9. **Any question the importer asks gives the import up at once**, not only a gate: the status is the same (`waiting`), and nobody watches an importer's questions. If wrong: an importer that would ask is never answered; the parser reads the backlog instead.
10. **The GitHub start got the same watch as Jira's**, though the entry named Jira only: it had the same gap, added by the GitHub Issues merge. If wrong: none; the GitHub start answers as before.
11. **Only HTML comments are skipped, not every HTML node**, when looking for a group's first child: other HTML is text a person wrote under the `##`, and dropping it would lose it. If wrong: a `##` with a `<details>` block before its `###`s stays one task.
12. **`.env.local` is the one at the repo root**, which the app reads when it runs from there, and `lr-workspace` reads it too. It is read only when a refresh asks for the secret, and kept out of the environment: the commands start runs, git and `gh`, which would inherit it. If wrong: an app started from another folder reads another `.env.local`.
13. **`jira-logout` is `clearJiraCredential`, as the page's Disconnect**, so it also removes an OAuth client secret saved on the Jira page; only the default query stays. If wrong: a reconnect with OAuth needs the secret saved again.
14. **The Ctrl+C trap is set just before the import is claimed, not when the command starts**, so a Ctrl+C during a slow Jira token refresh still ends the command at once. If wrong: none known.
15. **A refresh error is never quoted, except `fetch failed`**, which carries no answer from Atlassian. Any other (Atlassian's status, a save's error code aside) reads `the Jira sign-in could not be refreshed; connect Jira again`, since an answer that isn't JSON could be quoted in the error. One text for the terminal, the app's routes and the Jira notes (`refreshFailure`). If wrong: an unusual failure says less than it could.

## How it was checked

- **Tests written first and seen to fail:** the Jira project list's second page (`jira-rest-meta.test.ts`), the Tasks step's waits and the backslash path (`tasks-model.test.ts`), a cut-short or unknown GitHub tree (`github.test.ts`), a second Jira start watching the running import (`app/api/jira/intake.test.ts`), the HTML-comment group (`markdown-normalize.test.ts`) and the refreshed sign-in saved over another site (`jira.test.ts`).
- **Review fixes, tests first:** a refresh refused with a body that echoes the `.env.local` secret prints the fixed text and not the secret, the secret never reaches `process.env` (`import-cli.test.ts`), and the app intake's fixed refresh text (`app/api/jira/intake.test.ts`); all failed before the fix. The 10,000-project ceiling at 50 a page (`jira-rest-meta.test.ts`) was run only with its code.
- **Tests written first, but run only with their code:** a machine file reopening (`tasks-model.test.ts`, `task-choice.test.ts`), the importer's stop (`backlog-import.test.ts`), the refresh notes (`workspace-git.test.ts`), Ctrl+C while the import starts, `jira-logout` and the `.env.local` read (`import-cli.test.ts`). Each asserts what the old code didn't do.
- **Added without a code change:** the note a failed move and comment leave when a pull request opens (`workspace-git.test.ts`); *a ## with text keeps an unknown ### section* now also checks that the criteria stay out of the body; a group task's `### Acceptance criteria` is pinned.
- **Checks at the last code commit (`0836d35`):** `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` clean. `pnpm test:packages` 1,760 tests, 1,751 passed, 1 failed, the rest skipped: the failure is *an app that never answers fails after the wait*, known to flake under load, and `app-check.test.ts` passed 20 of 20 run alone. `pnpm test:app` 211 of 211. `pnpm build` passed with the same 14 tracing warnings as before ([[Deferred Work#Desktop app]]). Other batches' suites ran on the machine at the same time.
- **A stale test fixed on the way:** `workspace-cli.test.ts`'s land test still expected the note from before the write-back merge (`was not commented on`); the merge made it `was not moved to done or commented on`, so it failed on `dev` too.
- **No browser check.** The Tasks step's new lines were not seen in a browser: the wizard asks GitHub, and this batch called no real service.
- **Jira** was tested only against stand-ins: a fake transport, and `fetch` stubbed for Atlassian's token endpoint. No real Jira, GitHub or paid provider was called.

## Left for later

- [[Deferred Work#Task source]] item 21: a typed path in a list cut short passes Continue when the file is missing.
- [[Deferred Work#Markdown backlog import]]: a group heading with only an `{#id ...}` line still reads as a task.
