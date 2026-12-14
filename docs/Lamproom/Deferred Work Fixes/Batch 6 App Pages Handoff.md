---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Batch 6 App Pages Handoff

Branch `fix/deferred-b6-pages` (from `dev` at `0791311`, 2026-12-14) works through batch 6 of the Deferred Work
batches: the app's pages and the desktop app. Each fixed entry is gone from [[Deferred Work]]; what is left of an entry
is still there. The calls made without asking and the checks no one has run are listed for review in
[[Deferred Work#Batch 6 review]].

## What changed for you

### Flow Design

- The designer keeps a docker sandbox's **Egress** through an edit of any other field, and shows it. **Env** shows for docker only, **Credentials** for opensandbox only.
- **Image** says *required: the image every step runs in* as soon as a sandbox is picked, not only once you type.
- A `sandbox:` that isn't a mapping is kept as written, with a note, until you pick a runtime.
- Clearing a model you typed brings back the class that typing it emptied, on a step and on the flow's defaults.
- **Restore** with an unsaved edit asks once, and says the edit is dropped.
- A flow whose prompt file can't be read shows as a problem of its own; before, the whole library came up empty.

### Execution

- A manual step's wait counts as **waiting on you** on the run page, not as agent time.
- The tabs on a run's log wrap at 1280 px instead of hiding behind a scroll.
- **New run**'s command quotes a folder, workspace or start point with spaces in it.

### Projects

- The board's run line has an icon per run status, and a refused **Start** refreshes the board's tasks.
- Board columns shrink to 176 px, so six fit at 1280 px; a long task key wraps on its card.
- Escape closes an in-progress card's sheet the first time: focus opens on the sheet, not on a button with a tooltip.
- The project page, the sidebar and the board count a nested project's runs under the nested project only.
- The wizard's **Analyse** says why it waits, or that the projects list can't be read.

### Workspaces

- The Land page no longer logs a 404 for a run with no review.
- The pull request box keeps what you typed when you pick another way and come back, and neither it nor **Push** can be used while the run's review loads. The `.github/` tick is a proper checkbox.
- A default description over GitHub's 60,000 characters is cut, keeping the `Lamproom-Task` line.
- *What clean up does* goes away once the workspace is cleaned up.
- The sidebar shows the workspace's own project on a workspace page, not the last project you opened.

### Capability Library

- The **Install** dialog starts fresh when opened again during its closing animation. An install that finishes after you pressed Cancel or Esc no longer closes a dialog opened since. After an install the dialog closes once the list has the new plugin, so *Select a plugin.* no longer flashes. The page has a layout class of its own instead of the runs screen's.

### Settings And Plumbing

- The app-wide budget, memory, knowledge and draft pages have intros that don't speak of *this project*.
- Every page request gives up after 5 minutes and names the request; before, a server that never answered left a page waiting for ever.

### Desktop app

- Quitting while the app can't read its server's list of runs asks first, and says the list couldn't be read.
- The window treats `http://localhost:80` style addresses as its own, keeps a redirect out of the app in your browser, refuses `<webview>`, and allows clipboard writes only for its own pages.

### Behind the scenes

- `request` (`app/flows/api.ts`) is the one fetch with a deadline; `call`, the Jira page, the settings status and workspace actions use it.
- `GET /api/runs` adds each run's owning project (`runOwner`, innermost project), looked up once per folder in a request; a projects list it can't read leaves the runs listed with no owner instead of a 500. `inProject` is deleted.
- `GET /api/runs/:run/artifact?optional=1` answers `null` for a missing artifact.
- `BODY_MAX` lives in `packages/cli/src/land-message.ts`; the route and the page import it.
- `timesOf` (`app/runs/api.ts`) splits a run's time into agent and waiting.

## Calls made without asking

1. **5 minutes for every page request.** Long enough for a clone or import step; polling pages start the next request anyway. Only the page stops waiting: a land, pull request, update or clean-up the server was asked for may still finish, so a request other than a GET that runs out says *It may still be doing it: check before you try again*, not that it failed. If wrong: a request that may rightly take longer reports a timeout.
2. **The pull request box is read-only while the review loads.** If wrong: a second or two of a box that refuses keys.
3. **One lucide icon per run status on the board's run line.** If wrong: icons to swap.
4. **176 px board columns** (from 226 px). If wrong: narrower cards than wanted.
5. **The app-wide intros' wording.** If wrong: wording.
6. **The designer writes `egress` for docker.** The loader takes it; dropping it was a bug. If wrong: none; the old behaviour lost data.
7. **A non-mapping `sandbox:` is kept as written, with a note**, a YAML list included (`isMapping`, `app/flows/draft.ts`). If wrong: the designer could instead replace it.
8. **The quit dialog asks when the list is unread.** If wrong: one more dialog on a slow quit.
9. **Clipboard writes allowed for the app's own origin only**, both when a page asks (`setPermissionRequestHandler`, by the asking frame's `requestingUrl`) and when it checks; every other permission is refused.
10. **`optional=1` on the artifact route** instead of a separate route.
11. **Restore asks once.**
12. **`inProject` deleted**, ownership from the server.
13. **The run line still says *run done: land it* with no workspace**; recorded in [[Deferred Work#App pages]], not changed.
14. **Item 18 (a re-asked parked question keeps its card) left for after Batch 1**, which was changing the park path. Checked again after Batch 1 on `fix/deferred-b6-item18`: reusing the first ask's id would also change Slack. The escalation check closes the message while the agent saves its place, and would then never post the second ask. So nothing changed, and it is question 27 in [[Deferred Work#Questions for Alex]].

## How it was checked

- `pnpm typecheck:packages`, `pnpm typecheck:app`, `pnpm lint`, `pnpm test:app` and `pnpm test:packages` pass; `pnpm build` passes. New tests: the request deadline, an unreadable prompt file, a manual step's wait, long pull request descriptions, docker egress and a non-mapping sandbox in the draft, the run line's new statuses, the app-wide intros, and the quit dialog for a server that never answers.
- A browser pass on 2026-12-14 against a scratch data folder: see [[Deferred Work#Batch 6 review]] for what was seen and what wasn't.

## Left for later

- A re-asked parked question's card place and typed text ([[Deferred Work#Inbox]]).
- Restored text going through the draft ([[Deferred Work#Run engine gaps]] item 24).
- The run line's words for a done run with no workspace ([[Deferred Work#App pages]] item 19).
