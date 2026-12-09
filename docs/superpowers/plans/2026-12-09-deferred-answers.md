# Deferred Answers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Alex's 2026-12-09 answers to the 22 questions and the four feature groups he said yes to in `docs/Lamproom/Deferred Work.md`.

**Architecture:** Each answer is a small change at the place the research found it, with no new services. Run-engine changes stay in `packages/cli/src/flow-*.ts` and `packages/core`, app changes in `app/`, and desktop changes in `electron/`. The new terminal commands are thin wrappers over the functions the app's routes already call.

**Tech Stack:** Next.js 16 (App Router), TypeScript run directly by Node 24, pnpm 10 workspace, SQLite through Drizzle, shadcn/ui, lucide-react, TanStack Query, Electron (plain JS), `node:test`.

**Spec:** `docs/Lamproom/Deferred Work.md`: the section "Questions for Alex" (Alex's "My Pick" lines, commit 34296f3) and the entries each question links.

The research for each area has the `file:line` references and the reasoning. Read your task's section; where it differs from this plan, this plan wins:
- `/private/tmp/claude-501/s/812362762287/scratchpad/answers/research/R1-run-engine.md` (Q1, Q13–Q17)
- `R2-budget-runs-proxy.md` (Q3–Q5, proxy metering)
- `R3-projects-wizard.md` (Q6–Q9, Q21)
- `R4-app-plumbing.md` (Q2, Q12, Q18–Q20)
- `R5-cli-commands.md` (the new terminal commands)
- `R6-answer-broker.md` (answers only through Lamproom)
- `R7-sdlc.md` (the SDLC flow features)

All are in the same folder.

## Global Constraints

- The product is called Lamproom.
- Project data lives in SQLite through Drizzle:
  - change `packages/cli/src/schema.ts`, then run `pnpm db:generate --name <what>`, which writes `packages/cli/drizzle/NNNN_<what>.sql`;
  - never add a new JSON store.
- UI:
  - shadcn/ui components from `components/ui/`; add a missing one with `pnpm dlx shadcn@latest add <name>`;
  - icons from `lucide-react` only;
  - TanStack Query for server data.
- Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/`. This Next version differs from what you know.
- Lamproom runs on macOS and Windows.
  - Client code learns the OS from `AppView.machine.os` (`GET /api/settings`), never from `process.platform`.
  - Server code uses `process.platform`, passed in as a parameter wherever a test needs to pick the OS.
- Untrusted text printed in a terminal goes through `printableLine` (one line) or `printable` (several lines) from `packages/cli/src/ask/terminal.ts`. Untrusted means anything an agent, a plugin repo, a run folder or a memory note wrote.
- The app's port is `5267` (Task A1's `APP_PORT`), and its default address is `http://127.0.0.1:5267`.
- Before every commit, these must pass: `pnpm typecheck:packages`, `pnpm test:packages`, `pnpm test:app` and `pnpm lint`.
- Never run `pnpm test:live`: it spends money.
- `docs/Lamproom/Deferred Work.md` is the only list of leftovers. When a task builds an answer, it:
  - deletes that question from "Questions for Alex";
  - deletes the entry the question links, or rewrites it if part of it is left;
  - adds any new leftover under its area;
  - says what it closed in the commit message.
- Vault notes are Obsidian notes; link with `[[Note]]` or `[[Note#Heading]]`.
- Docs are for a person using Lamproom: plain words, present tense, short sentences. Alex will build user documentation from them.
- When a task changes what a person sees or does, it adds one line for the handoff note to `docs/superpowers/plans/2026-12-09-deferred-answers-changes.md`, under the task's id. Say what changed for the user, not how.
- Never commit `docs/Lamproom/Architecture Review 2026-11-17.md` or `docs/Lamproom/Software Factory Gap Analysis.md`.
- Every commit message ends with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Windows.**
   - Git: `core.hooksPath`, path lengths and line endings.
   - Platform checks in client code, which must come from `machine.os`.
   - Named pipes against Unix sockets.
   - A fixed port that Windows reserves.

   A reasonable person on Windows expects each change to behave as on macOS, or to say why not.
2. **Data from before this branch.**
   - Paused runs with no record of choices.
   - Runs that ended before artifacts were copied.
   - An existing Scratch project.
   - A saved `http://localhost:3000` address.
   - `projects.json` entries without the new fields.
   - Old `imports` rows with no owner.

   Every reader accepts the old shape. A resume never refuses because a new field is missing.
3. **Untrusted text in a terminal or on a page.** This covers plugin descriptions, memory notes, run and workspace names, patches and artifact text. A control character or a fake `→ pnpm …` line must not reach the terminal raw.
4. **Two processes at once.**
   - The app and a terminal command write the same `projects.json`, `settings.json` or `imports` row.
   - Two runs share one repo.
   - A knowledge build runs while a worktree run reads the maps.

   Nothing is lost silently. A refusal names the other process.
5. **Money.**
   - The analysis must never fall back to a paid model on its own.
   - Proxy metering must not count a call twice.
   - A month's budget counts each step in the month it ran.
   - A spent run stops with a status the agent CLIs don't retry.

---

## Part A: App plumbing

### Task A1: One uncommon port, 5267 (Q20)

**Files:**
- Modify:
  - `package.json` (`dev` and `start` scripts)
  - `electron/main.js` (default port, line 30)
  - `packages/cli/src/settings.ts` (`APP_PORT`, `APP_DEFAULTS.address`, the `ADDRESS` error text)
  - `instrumentation-node.ts` (the printed link, line 26)
  - `app/settings/slack.tsx` (the hint at line 108)
- Test:
  - `packages/cli/test/settings.test.ts`
  - `packages/cli/test/escalation.test.ts`
- Docs:
  - `README.md`
  - `docs/Development.md`
  - `docs/Lamproom/Task Intake Handoff.md`
  - `docs/Lamproom/Running Agent Work.md`
  - `docs/Lamproom/Flow Design/Flow Design Screen.md`
  - `docs/Lamproom/Projects/Slack Escalation Handoff.md`
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Produces: `export const APP_PORT = 5267` in `packages/cli/src/settings.ts`.

**Rulings:**
- One port for `pnpm dev`, `pnpm start` and the desktop app. Electron keeps its `LAMPROOM_PORT` override and its random-port fallback.
- The default address becomes `http://127.0.0.1:5267`, the address the server really listens on.
- Saved addresses are not migrated.

Background: R4 §Q20.

- [ ] **Step 1: Write the failing tests.** In `settings.test.ts`:
  - `readAppSettings(<empty data dir>).address === 'http://127.0.0.1:5267'`.
  - The address error reads `a web address, like http://127.0.0.1:5267`.
  - A drift test reads `package.json` and `electron/main.js` as text and asserts:
    - the `dev` and `start` scripts each contain `-p ${APP_PORT}`;
    - `main.js` contains `?? ${APP_PORT}`.

  In `escalation.test.ts`, the expected links start `http://127.0.0.1:5267/runs`.
- [ ] **Step 2: Run** `node --test packages/cli/test/settings.test.ts packages/cli/test/escalation.test.ts`. Expected: FAIL on the address and the drift test.
- [ ] **Step 3: Implement.**
  - Scripts: `next dev -H 127.0.0.1 -p 5267` and `next start -H 127.0.0.1 -p 5267`.
  - `electron/main.js`: `?? 5267`.
  - `settings.ts`: the constant, the default address built from it, and the error text.
  - `instrumentation-node.ts`: print `process.env.PORT ?? APP_PORT`.
  - `slack.tsx`: the hint shows `APP_DEFAULTS.address` instead of a literal.
- [ ] **Step 4: Run** the two test files, then the four checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - Replace 3000 and 3210 with 5267 in the listed notes. Leave the history notes about port 3111 alone.
  - `Task Intake Handoff.md`: the Jira callback to register in the Atlassian console is `http://127.0.0.1:5267/api/jira/auth/callback`, and Atlassian compares it whole.
  - Deferred Work:
    - delete Q20 and the "Slack escalation" item about the default address;
    - add to "Checks no one has run":
      - Jira sign-in on the new port after the console is updated;
      - that Windows reserves no range holding 5267 (`netsh interface ipv4 show excludedportrange protocol=tcp`).
  - Add the change line for A1.
- [ ] **Step 6: Commit.** `feat: Lamproom serves on port 5267, in the browser and the desktop app`

### Task A2: Lamproom's own git commands run no hooks (Q19)

**Files:**
- Modify:
  - `packages/adapters/src/workspace/host-git.ts` (the config array at line 81, and the header comment at lines 3–4 and 67)
  - `packages/cli/src/projects.ts` (the comments at lines 154 and 167 only)
- Test:
  - `packages/adapters/test/host-git.test.ts`
  - `packages/adapters/test/worktree.test.ts`
  - `packages/cli/test/workspace-git.test.ts`
  - `packages/cli/test/projects.test.ts` (rewrite lines 102–125)
- Docs:
  - `docs/Lamproom/Projects/Isolation Enforcement Handoff.md`
  - `docs/Lamproom/Projects/Repository Trust And Sandboxing.md`
  - `docs/Lamproom/Deferred Fixes Handoff.md` (lines 44 and 161: "a hook" becomes "signing, no user name")
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Produces: every `hostGit` call passes `-c core.hooksPath=<NO_HOOKS>`, where `NO_HOOKS` is:
  - `'/dev/null'` on macOS and Linux;
  - `join(tmpdir(), 'lamproom-no-hooks')` on win32. It's a folder that is never created. Add a `ponytail:` note that a same-user process could create it.

**Rulings:**
- Don't add the flag to `gh repo clone`: it would be written into the clone's config.
- Don't touch `library-git.ts`.

Background: R4 §Q19.

- [ ] **Step 1: Write the failing tests.**
  - `host-git.test.ts`, with a `pre-commit` hook that writes a marker file and exits 1, in `.git/hooks`: `hostGit(r, r, ['commit', '-q', '-m', 'x'])` has status 0 and no marker.
  - The same with the repo's own `core.hooksPath=.husky/_` and the hook in that folder, the way husky sets it up.
  - `worktree.test.ts`: a `post-checkout` hook that writes a marker; after `workspace.create(...)` there is no marker.
  - `workspace-git.test.ts`: a `post-merge` hook that writes a marker; `land(..., 'merge', ...)` succeeds and there is no marker.
  - `projects.test.ts`, the "git refuses" test: provoke the refusal with `commit.gpgsign=true` and `gpg.program=<a script that prints 3000 characters and exits 1>`, set in the repo's own `.git/config`. Keep the assertions on git's reason and the 2000-character cut.
  - Add: a failing `pre-commit` hook no longer stops a settings save (`'notCommitted' in saved` is false).
- [ ] **Step 2: Run** the four files. Expected: the hook cases FAIL.
- [ ] **Step 3: Implement** `NO_HOOKS` and the flag, and rewrite the header comments:
  - Hooks never run.
  - `core.hooksPath` points at an empty path, because a repo that keeps its hooks in its work tree (husky's `.husky/_`) keeps them where a box can write.
- [ ] **Step 4: Run** the four files and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - Append to the "Git is told which" bullet in the Isolation Enforcement Handoff, and to the git-dir bullet in Repository Trust And Sandboxing:

    > Lamproom's own git commands (landing, updating from base, adding a worktree, committing `.lamproom.yaml`) run no hooks (decided 2026-12-09).

  - Deferred Work: delete Q19 and the "Isolation enforcement" bullet "Lamproom's own commits run the repo's hooks". Add a revisit item under "Isolation enforcement", using R4 §Q19's "Docs" text:
    - what no longer runs;
    - the three ways to revisit: `<git dir>/hooks` only, Trusted projects only, or a per-project setting.
  - Add the change line.
- [ ] **Step 6: Commit.** `fix: Lamproom's own git commands run no repo hooks`

### Task A3: Quitting the desktop app with runs going asks first (Q12)

**Files:**
- Modify:
  - `packages/cli/src/flow-logs.ts` (export `LIVE`, add `liveRuns`)
  - `app/api/runs/route.ts` (`GET ?live=1`)
  - `electron/main.js`
  - `package.json` (`test:app` also runs `electron/*.test.js`)
- Create:
  - `electron/quit.js`
  - `electron/quit.test.js`
- Test:
  - `packages/cli/test/flow-logs.test.ts`
  - `electron/quit.test.js`
- Docs:
  - `docs/Development.md` (the Electron paragraph, line 49)
  - `docs/Lamproom/Running Agent Work.md` (the "Known deviation" bullet, line 360)
  - `docs/Lamproom/Execution/Execution Overview.md` (line 62 and the callout at 76–77)
  - `docs/Lamproom/Flow Design And Execution Gap Audit.md` (line 85)
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Produces `export const liveRuns = (runsDir: string): RunSummary[]` in `flow-logs.ts`: the runs whose status is in `LIVE`.
- Produces two functions in `electron/quit.js`, plain JS with no Electron import:
  - `export async function liveRuns(url, fetchFn = fetch)` calls `GET ${url}/api/runs?live=1` with `AbortSignal.timeout(3000)`. On any error or a non-200 answer it returns `[]`.
  - `export function describeRuns(runs)` returns `{ message, detail }`.

**Exact text:**
- `message`: `1 run is still going`, or `N runs are still going`.
- `detail`:
  - one line per run, at most 6: `<flow> in <basename of folder> (<status>)`. The status `waiting` reads `waiting for you`;
  - then `and N more` when runs were cut;
  - then a blank line and `Quitting stops the runs Lamproom started. Resume them later from the runs page; they continue where they stopped.`
- Dialog options: `type: 'warning'`, `buttons: ['Stop them and quit', 'Cancel']`, `defaultId: 1`, `cancelId: 1`, `noLink: true`.

**Rulings:**
- The dialog lists every live run.
- No "keep running" button: quitting stops runs by design (D-15).

Background: R4 §Q12.

- [ ] **Step 1: Write the failing tests.**
  - `quit.test.js`:
    - two runs give `2 runs are still going` and both lines, with `waiting for you`;
    - 8 runs list 6 and then `and 2 more`;
    - 1 run gives the singular message;
    - `liveRuns` with a fake fetch returns the list and asked for `/api/runs?live=1`;
    - when the fake throws or answers 500, it returns `[]`.
  - `flow-logs.test.ts`: `liveRuns` keeps `running` and `waiting` runs and drops `done`, `failed` and `paused`. A `host.json` holding this test process's pid makes a run live.
- [ ] **Step 2: Run** `node --test electron/quit.test.js packages/cli/test/flow-logs.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `liveRuns` and the route's `?live=1`.
  - `electron/quit.js`.
  - `main.js`:
    - state `quitOk` and `asking`;
    - a `before-quit` handler that calls `preventDefault()` unless `quitOk`, asks once (`asking` swallows a second Cmd+Q), then sets `quitOk` and calls `app.quit()`;
    - a `close` handler on the main window only, that prevents the close and calls `app.quit()`, so Cancel keeps the window;
    - `powerMonitor.on('shutdown', () => (quitOk = true))`.
  - `test:app`: `node --test "app/**/*.test.ts" "electron/*.test.js"`.
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - Replace the "Known deviation" bullet with R4 §Q12's "How runs start (decided 2026-12-09)" sentence.
  - Mirror it in Execution Overview and the Gap Audit row.
  - Development.md: the dialog, and that `pnpm dev` has none. Ctrl+C there stops the server, the runs it started keep going, and `pnpm lr-runs` lists them.
  - Deferred Work:
    - delete Q12 and the "Run flow rough edges" row about routes starting `lr-run-flow`;
    - add to "Checks no one has run": the quit dialog on macOS (Cmd+Q, the close button, Cancel) and on Windows.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(electron): quitting with runs going lists them and asks first`

---

## Part B: Projects and the wizard

### Task B1: Remove the Scratch project (Q9)

**Files:**
- Modify:
  - `packages/cli/src/projects.ts` (delete `seedOnce` and its `git` helper, lines 329–354, and the imports they leave unused)
  - `app/api/projects/route.ts` (drop the import, the call at line 17 and the doc comment)
  - `app/api/flows/key.ts` (the comment at line 6)
- Test: `packages/cli/test/projects.test.ts` (delete the seed test at lines 176–190 and `seedOnce` from the import)
- Docs:
  - `README.md` (line 77)
  - `docs/Lamproom/Running Agent Work.md` (step 2, near line 326)
  - `docs/Lamproom/Projects/Projects Index.md` (lines 20 and 70)
  - `docs/Lamproom/Projects/Seeded Project.md`
  - `docs/Lamproom/Projects/Projects Roadmap.md` (line 27)
  - `Projects Glossary.md`, `Workspaces/Workspaces Glossary.md`, `Intake And Import/Intake And Import Glossary.md`
  - `Isolation Enforcement Handoff.md` (lines 78 and 240)
  - `Repository Trust And Sandboxing.md` (line 82)
  - `docs/Lamproom/Deferred Work.md`

**Rulings:**
- A Scratch project already on a machine is left alone. It is an ordinary project: the person can remove it, and `<data>/scratch` stays on disk.
- Nothing is special-cased by slug.
- `Seeded Project.md` gets a callout at the top: `Removed on 2026-12-09: Lamproom no longer makes a Scratch project.` The links to it stay.

Background: R3 §Q9.

- [ ] **Step 1: Delete** the code and the seed test.
- [ ] **Step 2: Run** `node --test packages/cli/test/projects.test.ts`, then the full checks. Expected: PASS.
- [ ] **Step 3: Docs.**
  - README and Running Agent Work step 2: "add your repo with **New project**, or `pnpm lr-project add <repo folder>`".
  - Fix the vault lines listed above. Leave the PRD quotations alone.
  - Deferred Work: delete:
    - Q9;
    - the "Knowledge assets" bullet about Scratch (D-11);
    - the "Command line" bullet "An early `lr-project add` means Scratch is never seeded".
  - Add the change line.
- [ ] **Step 4: Commit.** `feat: Lamproom no longer makes a Scratch project`

### Task B2: New projects on Windows start Trusted (Q21)

**Files:**
- Modify:
  - `packages/cli/src/settings.ts` (`platformOverrides`)
  - `packages/cli/src/projects.ts` (`createProject` gets a trailing `os` parameter)
  - `app/projects/wizard/wizard.tsx` (the initial draft, line 72)
  - `app/projects/settings-model.ts` (`problems()`)
  - `app/projects/settings-pages.tsx` (a line on the Sandbox page, lines 132–135)
  - `packages/cli/src/doctor-needs.ts` (line 70)
- Test:
  - `packages/cli/test/settings.test.ts`
  - `packages/cli/test/projects.test.ts`
  - `app/projects/settings-model.test.ts`
- Docs:
  - `docs/Lamproom/Deferred Work.md` ("Sandboxes on Windows")
  - `docs/Lamproom/Projects/Repository Trust And Sandboxing.md`
  - `docs/Lamproom/Projects/Isolation Enforcement Handoff.md` (line 58)
  - `docs/Lamproom/Running Agent Work.md` (lines 65 and 74)

**Interfaces:**
- `export const platformOverrides = (os: string): Overrides => (os === 'win32' ? { trust: 'trusted' } : {})`. Its doc comment names the revisit.
- `createProject(dataDir, flowsDir, input, now = new Date(), os: string = process.platform)` stores `overrides: input.overrides ?? platformOverrides(os)`.

**Rulings:**
- The default is recorded on the project when it is created, not resolved by OS. Existing projects never change.
- An explicit `overrides` is kept as given, `{}` included.
- On Windows, `problems()` warns when the trust in effect is not `trusted`: `Windows cannot run sandboxes yet, so every run of this project is refused; Trusted runs on this machine.`
- The Sandbox page on Windows says: `New projects start Trusted here because Windows has no sandbox yet.`

Background: R3 §Q21.

- [ ] **Step 1: Write the failing tests.**
  - `platformOverrides('win32')` deep-equals `{ trust: 'trusted' }`, and `('darwin')` deep-equals `{}`.
  - `createProject` with no `overrides`: on `'win32'` it stores `{ trust: 'trusted' }`, on `'darwin'` `{}`.
  - On `'win32'`, `overrides: {}` stays `{}`, and `{ trust: 'normal' }` stays Normal.
  - `problems()` with `ctx.os = 'win32'` warns for Normal, and doesn't for Trusted.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The function and the parameter.
  - The wizard's initial draft: `draftFrom(resolveSettings(app.data.app, type.id, platformOverrides(app.data.machine.os)), {})`, with `ctx.base` unchanged.
  - The warning and the page line.
  - The doctor's new-project trust uses `platformOverrides(process.platform).trust ?? fresh.trust.value`.
- [ ] **Step 4: Run** the test files and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - Deferred Work "Sandboxes on Windows": rewrite the first "Not built" bullet as:

    > New projects are Trusted by default on Windows (2026-12-09, Alex). Revisit when a sandbox works there, perhaps a different one: remove `platformOverrides` (`settings.ts`) and its callers, and decide what to do about projects created with the override.

  - Delete Q21.
  - Add the Windows sentence to the two Projects notes and Running Agent Work.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat: new projects start Trusted on Windows, where there is no sandbox yet`

### Task B3: The wizard finishes when the clone is registered (Q8)

**Files:**
- Modify:
  - `packages/cli/src/clone.ts` (`startClone`, lines 159–166, and the doc comments on `Analyse` and `startClone`)
  - `app/projects/knowledge.tsx` (`building…` becomes `building… started <when(k.run)>`)
  - `app/projects/wizard/finish.tsx` (one line on the done card)
- Test: `packages/cli/test/clone.test.ts` (rework the test at line 210)
- Docs:
  - `docs/Lamproom/Projects/Knowledge Assets Handoff.md`
  - `docs/Lamproom/Projects/Creating A Project.md`
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- `startClone` ends the job with `{ phase: 'done', project }` before it calls `analyse`.
- `analyse` then runs detached: `void analyse(p, say).catch(...).then(r => job.lines.push(said(r)))`.

**Rulings:**
- The analysis still waits for the knowledge build; only the wizard stops waiting.
- No progress percentage.
- The done card says: `Knowledge is building in the background; the project page shows it.`

Background: R3 §Q8.

- [ ] **Step 1: Write the failing test** in `clone.test.ts`. An `analyse` stub that resolves after 100 ms:
  - the job is `done` before the stub resolves;
  - `job.lines` gets the `analysis started` line after it resolves;
  - a refusal from `analyse` never fails the clone;
  - `analyse` is called exactly once.
- [ ] **Step 2: Run** `node --test packages/cli/test/clone.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the reorder, the clock text and the done-card line.
- [ ] **Step 4: Run** the test and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - Knowledge Assets Handoff: "When a build starts", bullet 1, and decision 4.
  - The Creating A Project callout.
  - Deferred Work: delete Q8 and the "Knowledge assets" bullet "The wizard can wait minutes" (D-10).
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(wizard): finish once the clone is registered; knowledge builds in the background`

### Task B4: The repo analyst runs on an approved free model, and the wizard can skip it (Q6, server)

**Files:**
- Modify:
  - `packages/cli/src/settings.ts` (`freeAnalystModel`)
  - `packages/cli/src/internal-steps.ts` (`internalFlowText` gets an optional `model`)
  - `packages/cli/src/analysis-run.ts` (`startAnalysis`)
  - `packages/cli/src/knowledge-run.ts` (`buildThenAnalyse` gets the `skipAnalysis` dep)
  - `app/api/projects/clone/route.ts` (`analyse: z.boolean()`, stripped before `startClone`)
  - `app/projects/api.ts` (`startClone(input: CloneInput & { analyse: boolean })`)
- Test:
  - `packages/cli/test/settings.test.ts`
  - `packages/cli/test/internal-steps.test.ts`
  - `packages/cli/test/analysis.test.ts`
  - `packages/cli/test/knowledge.test.ts`

**Interfaces:**
- `export function freeAnalystModel(approved: ApprovedModel[]): ApprovedModel | null` returns `approved.find(m => m.local) ?? approved.find(m => m.free && !m.local) ?? null`. Add a `ponytail:` note: it takes the first in list order; sort by context window if the picks turn out poor.
- `internalFlowText(id, cfg, model?: string)`: when `model` is set, `defaults = { adapter: 'opencode', model }`, with no `class`.
- `startAnalysis` passes `freeAnalystModel(app.opencodeModels)?.id`, but only when `cfg.adapter === 'claude-code'`.
- `buildThenAnalyse(..., deps)` takes `deps.skipAnalysis?: boolean`. When set, the analysis isn't started, and the result reads `analysis skipped: unticked in the wizard`.

**Rulings:**
- The order is:
  1. draft mode, as today;
  2. an explicit `adapter: opencode` setting, kept;
  3. the first approved local (Ollama) model;
  4. the first approved free OpenRouter model;
  5. the setting as it is (Claude, up to its budget).
- Never fall back to Claude when a free run is refused.
- The backlog importer is unchanged.

Background: R3 §Q6.

- [ ] **Step 1: Write the failing tests**, from R3 §Q6 "Tests" (settings, internal-steps, analysis and knowledge):
  - `freeAnalystModel([])` is null;
  - with a paid entry only, it is null;
  - `[free OpenRouter, local]` gives the local one;
  - `[paid, free OpenRouter]` gives the free one;
  - `internalFlowText(..., 'ollama/qwen3:8b')` parses to `defaults` that deep-equal `{ adapter: 'opencode', model: 'ollama/qwen3:8b' }`;
  - `startAnalysis` writes `defaults.model` when a free model is approved, and keeps `class: standard` when none is, or when the adapter is opencode;
  - with `skipAnalysis`, the `analyse` stub is never called and the build still runs.
- [ ] **Step 2: Run** the four files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(analysis): run the repo analyst on an approved free or local model; the clone can skip it`

### Task B5: The wizard shows the analysis price, with a checkbox (Q6, UI)

**Files:**
- Modify:
  - `app/projects/settings-model.ts` (`analysisPrice`)
  - `app/projects/wizard/wizard.tsx` (`WizardState.analyse`, default `true`)
  - `app/projects/wizard/finish.tsx` (the row next to "check command")
  - `app/projects/analysis.tsx` (line 73)
  - `app/settings/internal.tsx` (a note under the repo analyst)
- Test: `app/projects/settings-model.test.ts`
- Docs:
  - `docs/Lamproom/Projects/Analysis Agent Handoff.md`
  - `docs/Lamproom/Projects/Creating A Project.md`
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Consumes `freeAnalystModel` from B4.
- Produces `export function analysisPrice(app: AppSettings, draft: boolean): { text: string; free: boolean; hint?: 'approve' }`.

**Exact text:**
- Draft mode: `free, runs on the free router (draft mode)`.
- A free model: `free, runs on <id>`, followed by:
  - for a local model: ` on this machine`;
  - for a free OpenRouter model: ` (the provider may keep the code)`.
- Otherwise: `up to $<budgetUsd> on Claude Code (<class>)`. When the adapter is `claude-code`, add `hint: 'approve'`.
- The hint row, a `Warn`, reads: `No free model is approved, so this analysis costs up to $<budgetUsd>. To run it free, approve an Ollama or free OpenRouter model first, then come back.` It links to `/settings/agents/models` and `/settings/llm-providers`, both with `target="_blank"`.
- The checkbox reads `analyse the repo after cloning`. Unticked, the row says `skipped: the project page has an Analyse button`.
- The `/settings/internal` note: `While a local or free OpenCode model is approved, the repo analyst runs on it instead of the class above. Set runs on to OpenCode to choose yourself.`

**Ruling:** use the native checkbox that `makeDefault` already uses in `finish.tsx` (`<input type="checkbox" className="accent-[var(--run)]">`). The other session's branch, `feature/remove-project-purge`, adds `components/ui/checkbox.tsx`, so adding it here would clash.

Background: R3 §Q6.

- [ ] **Step 1: Write the failing tests.** `analysisPrice` for draft mode, a local model, a free OpenRouter model, none approved (`hint: 'approve'`), and an OpenCode-configured setting (no hint).
- [ ] **Step 2: Run** `node --test app/projects/settings-model.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the helper and the UI, and send `analyse` with the clone.
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - Rewrite "How it works" bullet 1 and decision 2 in the Analysis Agent Handoff.
  - The Creating A Project callout: the checkbox and the order of free models.
  - Deferred Work: delete Q6 and the "Analysis agent" item about the cost of an automatic analysis (D-8).
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(wizard): the analysis shows its price and can be unticked`

### Task B6: Runs in a task worktree get the base repo's maps, read-only (Q7)

**Files:**
- Modify:
  - `packages/cli/src/flow-run.ts` (`knowledgeFor` near line 435, and `sandboxFor` with its call site near lines 951 and 1103)
  - `packages/cli/src/knowledge.ts` (`graphifyLine`)
- Test: `packages/cli/test/flow-run.test.ts` (the knowledge section near line 2388: `builtMaps`, `hasSerena`, `hasMap`, `fakeDocker`)
- Docs:
  - `docs/Lamproom/Projects/Knowledge Assets Handoff.md`
  - `docs/Lamproom/Sandboxing/Sandbox Mounts.md`
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- `knowledgeFor` accepts `config.folder === iso.repoPath` or `inside(join(iso.repoPath, '.lamproom', 'worktrees'), config.folder)`.
- `sandboxFor(..., maps?: string)` adds a read-only mount `{ source: maps, target: maps, readOnly: true }`.
- `graphifyLine(repoPath, commit, worktree?: string)`. With a worktree, it adds: `This is the main checkout's map, read only. Your task's edits are in <worktree> and are not in it. Edit files only under <worktree>.`

**Rulings:**
- On the host tier, a worktree run gets Serena and graphify.
- In a Docker box it gets only graphify's report, through the read-only mount, and no Serena. Serena would need the base checkout's files, untracked `.env` files included.
- OpenSandbox stays without maps.
- A rebuild that deletes the maps during a worktree run is accepted and noted in Deferred Work.

Background: R3 §Q7.

- [ ] **Step 1: Write the failing tests**, from R3 §Q7 "Tests":
  - a Trusted worktree run has Serena with `--project <base>` and the map, and the preamble names the worktree;
  - a run in a subfolder that is not a worktree has neither;
  - a Normal project with a fake Docker mounts `<proj>/.lamproom/knowledge` read-only, has the map and no Serena;
  - a failed build gives neither.
- [ ] **Step 2: Run** `node --test packages/cli/test/flow-run.test.ts`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - Knowledge Assets Handoff: "In runs" and decision 6.
  - Sandbox Mounts: the new read-only mount.
  - Deferred Work:
    - delete Q7 and the "Knowledge assets" bullet "Agents in a task worktree get neither map" (D-9);
    - add: "A rebuild of the base repo's maps can delete them while a worktree run reads them";
    - add: "Serena is not offered in a Docker box for a worktree run".
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(knowledge): task worktree runs read the base repo's maps`

---

## Part C: The run engine

### Task C1: Draft mode gives AI steps a 30-minute limit (Q13)

**Files:**
- Modify: `packages/cli/src/flow-config.ts` (a constant, and line 345)
- Test: `packages/cli/test/flow-config.test.ts` (next to "draft mode puts every ai step on OpenCode…", line 428)
- Docs:
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (line 156)
  - `docs/Lamproom/Running Agent Work.md` (line 722)
  - `docs/Lamproom/Flow Design/Step Guardrails.md` (line 34)
  - `docs/Lamproom/Flow Design/Step Definitions.md` (line 45)
  - `docs/Lamproom/Execution/Run Guardrails At Launch.md` (line 92)
  - `docs/Lamproom/Execution/Infra Retries.md` (line 76)
  - `docs/Lamproom/Cost And Control/Draft Mode.md` (line 11)
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- `export const DRAFT_TIMEOUT_MINUTES = 30`.
- `timeoutMinutes = st.timeout_minutes ?? (run?.draft ? DRAFT_TIMEOUT_MINUTES : undefined)`. A step's own value always wins.

Background: R1 §Q13.

- [ ] **Step 1: Write the failing tests.**
  - A draft run's AI step has `timeoutMinutes: 30`, and its shell step keeps 30.
  - With `timeout_minutes: 90`, the step has 90.
  - Without draft mode, the value is `undefined`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work: delete Q13 and "Draft mode" item 3.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(draft): an AI step in draft mode stops after 30 minutes unless the flow sets its own limit`

### Task C2: Save writes the flow even when no version can be recorded (Q16)

**Files:**
- Modify:
  - `packages/cli/src/flow-files.ts` (`FlowFile.warning`, `saveFlow` lines 133–147, `createFlow` lines 107–122)
  - `app/flows/designer.tsx` (the save and create `onSuccess`, the notice)
- Test: `packages/cli/test/flow-files.test.ts` (rewrite lines 226–233, and add a case)
- Docs:
  - `docs/Lamproom/Execution/Run Engine Gaps Handoff.md` (ruling 14 and fix 6)
  - `docs/Lamproom/Flow Design/Flow Design Screen.md` (line 130)
  - `docs/Lamproom/Flow Design/Editing And Saving A Flow.md` (line 69)
  - `docs/Lamproom/Flow Design/Flows And Flow Versions.md` (lines 51–53)
  - `docs/Development.md` (line 38)
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- `FlowFile` gains `warning?: string`.
- The text is: `saved, but no version was recorded: <why>; the next save puts this text in History`.

**Rulings:**
- Record the `designer` version only if the `disk` record worked.
- A recipe that uses a library skill still fails when the database can't open. Note it in Deferred Work.

Background: R1 §Q16.

- [ ] **Step 1: Write the failing tests.**
  - `createFlow` with a broken data folder returns `warning` matching `/no version was recorded/`, with `saved === null`, and the file exists.
  - `saveFlow` with a data "folder" that is a file returns ok with a warning, and the file holds the new text.
  - A later save with a working data folder lists the versions `[[2, 'designer'], [1, 'disk']]`.
- [ ] **Step 2: Run** `node --test packages/cli/test/flow-files.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The designer shows `f.warning` in its notice after a save or a create.
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work:
    - delete Q16, "Run engine open questions" item 2 and "Run engine gaps" item 22;
    - add the library-skill case.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(flows): a save the history can't record still writes the file, with a warning`

### Task C3: A run keeps a copy of its artifacts (Q14)

**Files:**
- Modify:
  - `packages/cli/src/flow-logs.ts` (`keepArtifacts`, a shared `artifactFiles(dir)` filter, and the fallback in `artifactsOf`, lines 250–270, with its 3 callers)
  - `packages/cli/src/flow-run.ts` (`drive`, after `status` is set near line 1516)
  - `app/projects/artifacts.tsx` (line 137)
  - `app/workspaces/land/land.tsx` (line 473)
- Test:
  - `packages/cli/test/flow-logs.test.ts` (near line 243)
  - `packages/cli/test/flow-run.test.ts`
- Docs:
  - `docs/Lamproom/Task Detail/Task Artifacts.md` (line 64)
  - `docs/Lamproom/Task Detail/Task Storage On Disk.md` (line 57)
  - `docs/Lamproom/Workspaces/Cleaning Up A Workspace.md` (line 49)
  - `docs/Lamproom/Workspaces/Workspaces Open Questions.md` (line 63)
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (lines 324–344)
  - `docs/Lamproom/Running Agent Work.md`
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- `export function keepArtifacts(artifactsDir: string, runDir: string): void` copies the files `artifactsOf` lists into `<runDir>/artifacts/`, overwriting: top-level regular `*.md` files, never a link.
- `artifactsOf(pin, runDir)` reads the live folder first, and `<runDir>/artifacts` when the live folder is missing.

**Rulings:**
- Copy at every end, pause included. The warning reads `-- warning: the artifacts were not kept in the run folder: <why>`.
- Add a `ponytail:` note: a crash makes no copy; the next end of a `--resume` makes it.
- No copy back on `--resume`.

UI text:
- `artifacts.tsx`: `…lost their artifacts: they ended before Lamproom kept a copy`.
- `land.tsx`: `the run keeps a copy of its artifacts in runs/`.

Background: R1 §Q14.

- [ ] **Step 1: Write the failing tests.**
  - With the pinned folder deleted and `<runDir>/artifacts/plan.md` present:
    - `readRun().artifacts[0].type === 'plan'`;
    - `readArtifact` returns its text;
    - `listArtifacts().gone === 0`.
  - With both folders missing, `gone === 1`.
  - After a run ends done, `<runDir>/artifacts/<type>.md` equals the live file.
  - After the paused run in "a Pause while a manual step waits…", the copy exists too.
  - A link in the artifacts folder is not copied.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work: delete Q14 and "Artifacts page" item 1.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(runs): a run keeps a copy of its artifacts, so cleaning a workspace no longer loses them`

### Task C4: Retry keeps a resumed run's answers (Q15)

**Files:**
- Modify:
  - `packages/core/src/flow/engine.ts` (line 268)
  - `packages/cli/src/flow-exec.ts` (`resumePrompt` gets a fifth parameter `note?: string`, and the fallback in `execAi`)
- Test:
  - `packages/core/test/engine.test.ts` (near line 414)
  - `packages/cli/test/flow-exec.test.ts` (near line 686)
  - `packages/cli/test/flow-run.test.ts` (after line 797; add a `'gone'` play to `scripted()` at line 59)
- Docs:
  - `docs/Lamproom/Execution/Run Engine Gaps Handoff.md` (ruling 12)
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (Park, line 318)
  - `docs/Lamproom/Agent Providers/Session Resume And Context Replay.md`
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- The `run_failed` Retry passes `{ resumes: s.runs.findLast(r => r.step === event.step)?.resumes }`.
- `resumePrompt(p, parked, answers, fork, note?)`: the fork branch's preamble ends with ``\n\nA person's note for this attempt: ${note}`` when a note is given.
- The fallback in `execAi`: when `spec.resume?.fork && !sessionId && !stopReason && error && !isTransient(error)`:
  - show `-- <step>: its earlier session is gone; it starts over with your answers`;
  - log a `replay` line;
  - launch once more with no `resume`, and the prompt `resumePrompt(fresh, parked, answers, false, run.note)`.

  Never change the first spec in place.

**Rulings:**
- Only the `run_failed` Retry changes.
- Fork first, with a fallback.

Background: R1 §Q15.

- [ ] **Step 1: Write the failing tests**, from R1 §Q15 "Tests": the engine `play`, the `resumePrompt` note, and the flow-run cases (a) and (b).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work: delete Q15, "Run engine open questions" item 1 and "Run engine gaps" item 13.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(runs): Retry carries on with your answers, and starts over with them when the session is gone`

### Task C5: A snapshot before every agent step, part 1: `snapshot()` (Q1)

**Files:**
- Modify:
  - `packages/adapters/src/workspace/host-git.ts` (options gain `env?: Record<string, string>`, merged after `GIT_DIR` and `GIT_WORK_TREE`)
  - `packages/cli/src/workspace-git.ts` (`snapshot`)
- Test: `packages/cli/test/workspace-git.test.ts`

**Interfaces:**
- `export function snapshot(repoPath: string, folder: string, index: string, exclude: string[]): { tree: string } | { error: string } | undefined`.
  - It returns `undefined` when `folder` is in no git repo.
  - It runs every git call through `hostGit`, with `env: { GIT_INDEX_FILE: index }`:
    1. When `index` doesn't exist yet, copy the real index into it. Find the real index with `rev-parse --git-path index`; if that is missing, start empty.
    2. `add -A -- . ':(exclude).lamproom' ...exclude`.
    3. `write-tree`, whose output is the tree.
  - There is no commit and no ref.

Background: R1 §Q1.

- [ ] **Step 1: Write the failing tests** (a)–(c) from R1 §Q1:
  - restore after a `git checkout -- <file>` and an `rm`;
  - the real index and `git stash list` unchanged;
  - ignored files and `.lamproom/` not in the tree;
  - a folder outside git gives `undefined`.

  Run the restore through `git restore --source=<tree> -- <file>`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(git): snapshot() records a folder's files as a git tree, leaving the index alone`

### Task C6: A snapshot before every agent step, part 2: the hook (Q1)

**Files:**
- Modify:
  - `packages/cli/src/flow-run.ts` (`launch` near line 1271, the end of `drive` near line 1516, and the comment at lines 63–64)
  - `packages/cli/src/flow-exec.ts` (`execAi` options gain `snapshot?: string`, written on the `start` line near line 529)
- Test: `packages/cli/test/flow-run.test.ts`
- Docs:
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (lines 335, 345 and 426)
  - `docs/Lamproom/Flow Design/Step Guardrails.md` (line 44)
  - `docs/Lamproom/Running Agent Work.md` (Execution: "Configure and use" and "Limits and status")
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Consumes `snapshot()` from C5.
- In `launch`, when `step.kind === 'ai' && !d.box`, call `snapshot(d.repoPath, config.folder, join(d.runDir, 'snapshot.index'), runsInside)`.
  - `runsInside` is the runs folder's path relative to the folder, when the runs folder lies inside it.
  - On `{ error }`, print `-- warning: <step>: no snapshot: <why>` and launch anyway.
  - On `{ tree }`:
    - the launch line ends `, snapshot <tree7>`;
    - the first snapshot of a run prints once: `-- snapshots: git restore --source=<snapshot> -- <file> brings a file back as it was before that step`.
- At the end of `drive`, `rmSync(join(d.runDir, 'snapshot.index'), { force: true })`.

**Rulings:**
- The tree sha only; git's own cleanup prunes it after about 2 weeks.
- Agent steps only.
- Warn on failure and don't refuse.
- Include untracked files (`-A`).

Background: R1 §Q1.

- [ ] **Step 1: Write the failing tests** (d) and (e) from R1 §Q1:
  - two AI steps both log `snapshot`;
  - the second tree holds the first step's file;
  - `snapshot.index` is gone at the end;
  - a run outside git logs none and prints no warning.

  Update the existing AI launch-line assertions in a git repo for the new suffix.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes, including the restore command and `git diff <snapshot> -- <file>`.
  - Deferred Work "Run flow safety and leftovers":
    - delete the `git checkout <path>` row (D-2) and Q1;
    - reword the untracked-files row: those files can now be brought back;
    - add an "OpenSandbox steps get no snapshot" row.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(runs): a git snapshot before every agent step, so a wiped file can be brought back`

### Task C7: Memory keeps answers and manual notes from Lamproom's own record (m5, Q17.1)

**Files:**
- Modify:
  - `packages/cli/src/memory.ts` (`Choice`, `choicesOf`, `runNotes(choices)`; delete `answered` and the step-log reading; rewrite the header)
  - `packages/cli/src/flow-exec.ts`:
    - `ExecContext.keep?(choices: Choice[]): void`;
    - `execAi` keeps the questions of each batch and calls `keep` on each answer;
    - `execManual` calls `keep([{ step, ask: 'note', text: note }])` when the note is not empty.
  - `packages/cli/src/flow-run.ts` (`drive`: the record, the cap at `RUN_MAX`, `askPark`'s answers, `save()` writes `choices`, `--resume` reads them, the commit passes them)
- Test:
  - `packages/cli/test/memory.test.ts`
  - `packages/cli/test/flow-exec.test.ts`
  - `packages/cli/test/flow-run.test.ts` (near the memory tests at line 2509, and `MANUAL` at line 304)
- Docs:
  - `docs/Lamproom/Projects/Project Memory Handoff.md` (lines 23, 26, 49 and 66)
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (line 354: `state.json` holds `choices`)
  - `Project Settings.md` (line 52), `Projects Index.md` (line 22), `Memory/Memory Index.md` (line 9)
  - `Step Kinds.md` (line 35)
  - `app/projects/settings-pages.tsx` (line 198) and `app/projects/memory.tsx` (line 61), if their text says only agent notes are kept
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- `export interface Choice { step: string; ask: string; text: string }`. A question's choice is `Q: <prompt> A: <answer>`, with the ask id. A manual note has `ask: 'note'` and the note's text.
- `export function choicesOf(step: string, questions: Question[], answers: Answers): Choice[]` holds today's `answered` rules: `QuestionsSchema`, choice kinds only, non-null answers.
- `runNotes` takes `choices: Choice[]`.
  - A `note` choice is split with `notesOf`.
  - Every note it keeps has `source.ask`, so the Memory card shows "your answer" with no UI change.
  - `looksSecret` and the filter for invisible characters still apply.
- `state.json` gains `choices: Choice[]`. `--resume` reads it through a zod array, and an invalid value counts as `[]`: it never refuses a resume.

**Rulings:**
- The record persists in `state.json`.
- Parked answers go into memory too.
- Gates and approvals don't.
- A run paused before this change resumes with no record, and never falls back to reading logs.

Background: R6 Item 2 and R1 §Q17 (17.1). This task replaces R1's `manualNotes`-from-logs design: notes come from `execManual`'s own answer.

- [ ] **Step 1: Write the failing tests.**
  - `memory.test.ts`:
    - rewrite the two tests R6 names around `choicesOf`;
    - "a question and answer written into a step log never become memory";
    - a manual note becomes a note with `ask: 'note'`.
  - `flow-exec.test.ts`:
    - `execAi` calls `keep` once per answered batch, and never for a withdrawn one;
    - `execManual` with a note calls `keep` with `ask: 'note'`.
  - `flow-run.test.ts`:
    - a choice answered through the page is saved, and a pair appended to the step log is not;
    - a choice answered before a Pause is saved when the resumed run ends done;
    - a parked question's choice is saved;
    - a done run with a manual step saves its note;
    - a run paused with a `state.json` that has no `choices` (as every run paused before this branch has) resumes, ends done, and saves no answer.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work:
    - delete "Forged answers (m5)" under "Project memory";
    - add `choices` to the `state.json is unsigned` bullet in "Run folder trust";
    - fix the first sentence of "Run engine gaps" item 18.
  - Add the change line.
- [ ] **Step 6: Commit.** `fix(memory): answers and manual notes come from Lamproom's own record, never from a step log`

### Task C8: A manual step marked Not done twice is flagged (Q17.2)

**Files:**
- Modify: `packages/cli/src/flow-exec.ts` (`execManual`'s result, near line 330)
- Test:
  - `packages/cli/test/flow-exec.test.ts` (near line 178)
  - `packages/cli/test/flow-run.test.ts` (near line 329)
- Docs:
  - `docs/Lamproom/Running Agent Work.md` (lines 264 and 286: the Fingerprint entry)
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (line 178)
  - `Step Kinds.md` (line 35)
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:** `...(a.done !== 'pass' && { fingerprint: fingerprint('not done') })`. The note text is not part of the fingerprint.

Background: R1 §Q17 (17.2).

- [ ] **Step 1: Write the failing tests.**
  - Two Not done answers with different notes end with equal fingerprints.
  - A Done answer has no fingerprint.
  - In `flow-run`, two fails give `gate.reason === 'sign-off failed the same way twice'`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The Fingerprint entries cover checks and manual steps, not AI steps. Correct the claim in Q17 that AI steps get one.
  - Deferred Work: delete Q17 and "Run engine gaps" item 18.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(runs): a manual step marked Not done twice is flagged like a check that fails the same way`

### Task C9: Trusted says plainly that its agents can answer for you (answers only through Lamproom, Q2 and Q18)

**Files:**
- Modify: `packages/cli/src/settings.ts` (`TRUST.trusted.text`, line 155)
- Docs:
  - `docs/Development.md` (line 40)
  - `docs/Lamproom/Running Agent Work.md` (lines 338, 572 and 649)
  - `docs/Lamproom/Projects/Isolation Enforcement Handoff.md` (the Approvals section, lines 176–196)
  - `docs/Lamproom/Projects/Repository Trust And Sandboxing.md` (lines 62–64)
  - `docs/Lamproom/Deferred Work.md`

Q2 and Q18 are docs only, and Alex accepted both:
- Q2c: a Trusted agent may change `package.json` or a `Makefile` without a separate ask. Trusted means trusted.
- Q18a: plugin write tools that a flow allows run without asking.

Use the exact sentences in R4 §Q2 and §Q18.

**Exact text:**
- `TRUST.trusted.text`: `No sandbox: agents run as you. They ask before each file edit and shell command; “Allow from now on” keeps the answer for this project. A command you allow can do anything you can, including answering Lamproom’s questions.` These are the typographic quotes and apostrophe the file already uses.
- "Command line" decisions 11 and 13 become R6 Item 3's texts.

**Rulings:**
- No broker and no answer endpoint: they would close one way in of six. Boxed runs already can't answer for you.
- Keep `lr-runs answer --answers`.
- No Trusted chip on inbox cards.
- A macOS `sandbox-exec` fence around Trusted agents is Alex's call; Task G1 writes it up as a question.

Background: R6 Items 1 and 3.

- [ ] **Step 1: Implement** the text. Run `pnpm test:app` and `pnpm typecheck:packages`, and fix any test that pins the old text.
- [ ] **Step 2: Docs.**
  - Development.md line 40: append `and so answer any question Lamproom asks`.
  - Running Agent Work:
    - line 649: a Trusted agent runs as you and can answer your questions, and only a sandbox stops it;
    - line 338: R6's sentence.
  - The Q2 and Q18 sentences, in the Isolation Enforcement Handoff, Repository Trust And Sandboxing, and Running Agent Work (lines 572 and 649).
  - Deferred Work:
    - delete Q2 and Q18, and the two "Isolation enforcement" bullets they link (lines 376–377);
    - restate decisions 11 and 13;
    - delete the Features bullet "Answers only through Lamproom itself";
    - add under "Isolation enforcement": "**A Trusted run's agent can answer for you.**" with the ways in from R6's table. Building an answer broker was weighed and dropped (2026-12-09): it closes one way of six. The fence is the one way out, and it waits on Alex (see "Questions for Alex").
  - Add the change line.
- [ ] **Step 3: Commit.** `docs: Trusted says its agents can answer for you; boxed runs can't`

---

## Part D: Spend and where runs live

Background: R2, all sections. Its "Open choices" are ruled as it recommends, with one exception: Task D6 tags a step run in the route's path instead of in the fake key.

### Task D1: Spend counts on the day it was spent (Q3, readers)

**Files:**
- Modify:
  - `packages/core/src/flow/engine.ts` (`RunRecord.costAt?: string`; the `run_ended` event gains `at?: string`; both cost branches set `costAt` when `at` is given)
  - `packages/cli/src/flow-run.ts` (`feed` stamps `at: now().toISOString()` on a `run_ended`)
  - `packages/cli/src/budget.ts` (`startOf` moves here, and `projects.ts` re-exports it; `costTime`)
  - `packages/cli/src/flow-logs.ts` (`RunSummary.spentByDay`)
  - `packages/cli/src/projects.ts` (`projectSpendUsd`, and the week figure in `viewProjects`, by day)
  - `packages/cli/src/costs.ts` (`spendOf` books each entry on its own day)
- Test:
  - `packages/core/test/engine.test.ts`
  - `packages/cli/test/flow-logs.test.ts`
  - `packages/cli/test/projects.test.ts`
  - `packages/cli/test/costs.test.ts`

**Interfaces:**
- `export function costTime(costAt: unknown, start: number): number` returns `Date.parse(costAt)` when it is a string that parses to a finite time, and otherwise `start`. It never throws.
- `RunSummary.spentByDay: Record<string, number>`, keyed by local day (`dayOf`), holding positive costs only. `spentUsd` stays the run's total.
- The field is called `costAt`, never `endedAt`: `readRun` already spreads a log's `endedAt` onto each record.

Background: R2 §Q3, "Data" and "Readers".

- [ ] **Step 1: Write the failing tests**, R2 §Q3 "Tests" for engine, flow-logs, projects and costs:
  - a run started 2026-10-31 whose records end on Oct 31 ($0.40) and Nov 2 ($0.60) counts $0.40 for `'2026-10'` and $0.60 for `'2026-11'`;
  - a record whose `costAt` is missing, `null`, a number or not a date lands on the start day, and nothing throws;
  - a run started before the `/costs` window, with one entry inside it, books that entry on that entry's day.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add `spentByDay` to every `RunSummary` literal the typecheck names.
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(costs): a step's spend counts on the day it was spent`

### Task D2: The budget checks count this month's spend, on start and on resume (Q3 and Q4)

**Files:**
- Modify: `packages/cli/src/flow-run.ts`:
  - a `spentIn(runs, month, start)` helper beside `sumCost`;
  - `projectCap` drops `thisMonth`, and its refusal always ends `, or wait for <Next>`;
  - `ProjectCap` drops `month`, and has `others(run, month)`;
  - `drive` reads the month from `now()` on every check;
  - resume uses the current month.
- Test: `packages/cli/test/flow-run.test.ts` (replace the test at line 2302)
- Docs:
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (lines 269 and 273)
  - `docs/Lamproom/Running Agent Work.md` (line 758)
  - `docs/Lamproom/Projects/Project Budget Handoff.md` (line 21, decision 1, ruling 8 restated, ruling 13 superseded, and decision 2 for Q4)
  - `docs/Lamproom/Projects/Project Settings.md` (line 47)
  - the code comments R2 §Q3 "Docs" lists
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:** `spentIn = (runs: RunRecord[], month: string, start: number) => number` sums the costs whose `costTime` falls in `month`. A run folder name with no time uses now.

**Rulings:**
- A run folder name with no time counts in the current month, as ruling 8 says today.
- After *Start anyway*, a run that crosses into a new month stays without a project cap until it next pauses (Q4).

Background: R2 §Q3 "Checks", and §Q4.

- [ ] **Step 1: Write the failing tests.**
  - A run paused by the cap in October, with `deps.now` set to 2026-11-02, resumes with exit 0 and prints `-- project budget: $0.00 of $1.00 spent in November 2026`.
  - With November's cap spent, the run is refused with `…for November 2026; raise its monthly cap in the project settings, or wait for December 2026`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS. The tests at lines 2229 and 2261 still pass: they pin Q4.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Project Budget Handoff decision 2: `Alex kept this on 2026-12-09: *anyway* lasts until the run next pauses; no new question at the next agent call. A run that crosses into a new month stays without a cap until then.`
  - Deferred Work: delete Q3 and Q4, "Budget open questions" items 1 and 2, and "Cost page" item 1.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(budget): a resumed run is checked against this month's spend`

### Task D3: `lr-run-flow` writes to the app's runs folder (Q5)

**Files:**
- Modify:
  - `packages/cli/src/run.ts` (`RunDeps.runsDir?: string`, and an `OWN_RUNS` constant beside `OWN_DATA`)
  - `packages/cli/src/flow-run.ts` (`runsDirOf = (deps) => deps.runsDir ?? <today's rule>`; `shown` is relative only when the run folder is inside cwd, else absolute; the warning line)
  - `packages/cli/src/flow-main.ts` (passes `runsDir: defaultRunsDir(cwd)`)
- Test: `packages/cli/test/flow-run.test.ts`
- Docs:
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (lines 324 and 351)
  - `docs/Lamproom/Running Agent Work.md` (lines 607 and 770; Windows: `set "LAMPROOM_RUNS_DIR=D:\runs"`)
  - `docs/Development.md` (line 21: `lr-run-flow` uses the app's data and runs folders too)
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Keep today's rule as the fallback when `deps.runsDir` is absent, so tests that set `cwd` to a temp folder never write into the repo's `runs/`.
- Keep the line format `-- run folder <path>`: `flow-start` parses it.

**Exact text:** when `LAMPROOM_RUNS_DIR` names a folder other than Lamproom's own `runs/`, print after the run-folder line: `-- warning: LAMPROOM_RUNS_DIR puts this run in <dir>: the app lists it and counts its spend only if it reads that folder too, and the project budget here counts only the runs in it`.

**Rulings:**
- No `--runs-dir` flag.
- A named folder's cap check reads only that folder.

Background: R2 §Q5.

- [ ] **Step 1: Write the failing tests**, R2 §Q5 "Tests":
  - with `deps.runsDir` set and cwd elsewhere, the folder is made under it and printed as an absolute path, in the `--resume` hint too;
  - a spent run in that folder makes a capped project's start refuse;
  - the warning is printed with `LAMPROOM_RUNS_DIR=elsewhere` and not without it.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work:
    - delete Q5 and "Budget open questions" item 3;
    - narrow "Skills library" item 4, and the "Command line" known limit, as R2 §Q5 says;
    - add `lr-run-flow` to "Command line" decision 9.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(cli): lr-run-flow puts its runs in the app's runs folder, where the app counts them`

### Task D4: A meter that reads a model call's usage (proxy metering, part 1)

**Files:**
- Create: `packages/adapters/src/exec/meter.ts`. It imports nothing, so the proxy container can load it.
- Test: a new `packages/adapters/test/meter.test.ts`

**Interfaces:**
- `export type Price = { in: number; out: number }`, in USD per million tokens.
- `export function priceOf(prices: { ids?: Record<string, Price>; families?: [string, number, number][] }, model: string): Price | undefined`. An id must match exactly. A family matches when the model id includes it.
- `export function usageOf(): { push(chunk: Buffer | string): void; result(): Usage | undefined }`, where `Usage = { model?: string; input: number; output: number; cacheRead: number; cacheWrite: number }`. It reads:
  - SSE `data:` lines: Anthropic's `message_start.message.usage` and `message_delta.usage`, keeping each field's maximum, because `output_tokens` is cumulative;
  - OpenAI's final chunk `usage.prompt_tokens` and `completion_tokens`;
  - or a JSON body's `usage`.

  A line split across chunks is joined before it is read.
- `export function usdOf(u: Usage, p: Price): number` is `((input + cacheRead * 0.1 + cacheWrite * 1.25) * p.in + output * p.out) / 1e6`, the formula `estimateUsd` uses.

Background: R2 §F2, "Proxy side".

- [ ] **Step 1: Write the failing tests.**
  - An Anthropic SSE stream split mid-line across chunks gives the right tokens and dollars.
  - An OpenAI-style final usage chunk is read.
  - A JSON body is read.
  - A response with no usage gives `undefined`.
  - `priceOf` matches an id exactly, and a family by substring.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(proxy): a meter that reads a model call's usage and prices it`

### Task D5: Priced routes count spend, and refuse unpriced models (proxy metering, part 2)

**Files:**
- Modify:
  - `packages/adapters/src/exec/egress-proxy.ts`:
    - `Route.prices?`;
    - the `spend` event;
    - `onRoute` on a priced route parses the body, refuses an unpriced model with 403 `model <m> has no price`, and sends the body on as `JSON.stringify` of the parsed fields;
    - on OpenRouter, `stream_options.include_usage` is set when it streams;
    - `accept-encoding: identity` goes upstream;
    - a 2xx response is tapped with a second `data` listener, and one `spend` event is emitted at `end` or `close`, with `cut: true` when the box left early.
  - `packages/adapters/src/exec/run-proxy.ts` (`RunProxyOptions.models` becomes `Record<string, Price>`; `claudePrices`; the routes are built with `prices`)
  - `packages/cli/src/live-cost.ts` (export `CLAUDE_PRICES: [family, in, out][]`; `estimateUsd` reads it)
  - `packages/cli/src/flow-run.ts` (`proxyFor` passes the prices, plus `openrouter/free` at 0)
- Test:
  - `packages/adapters/test/egress-proxy.test.ts` (the existing route tests at lines 313–414 get a price for `m`)
  - `packages/adapters/test/run-proxy.test.ts`

**Interfaces:** the event is `{ kind: 'spend'; run?: number; host; path; 'gen_ai.request.model'; 'gen_ai.usage.input_tokens'; 'gen_ai.usage.output_tokens'; cacheRead; cacheWrite; usd; cut?: true }`. `run` is filled in by D6. The price comes from the response's `model` when the table has it, else from the request's.

**Ruling:** sending the parsed body on closes the "Duplicate JSON keys" leftover. It loses integers above 2^53, such as a `seed`; note that in the handoff.

Background: R2 §F2, "Proxy side".

- [ ] **Step 1: Write the failing tests.**
  - A `spend` event carries a stream's tokens and its `usd`.
  - An unpriced model gets 403, and upstream is never called.
  - A streaming OpenRouter body reaches upstream with `include_usage` set.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(proxy): priced routes count each model call's spend and refuse models with no price`

### Task D6: Each step run's calls are tagged, and a spent run is refused (proxy metering, part 3)

**Files:**
- Modify:
  - `packages/adapters/src/exec/egress-proxy.ts` (a priced route reads the step run's tag from the path; `Proxy.spent()`; `answer()` takes optional headers)
  - `packages/adapters/src/exec/egress-proxy-main.ts` (the ops `spent` and `flush`)
  - `packages/adapters/src/exec/run-proxy.ts` (`RunProxy.routesFor(run)` and `envFor(run)`, `spent()` and `flush()`)
  - `packages/cli/src/flow-exec.ts` (`ExecContext.sandbox?` options gain `run?: number`)
  - `packages/cli/src/flow-run.ts` (`sandboxFor` hands a box the env and routes of its step run; `launch` passes `run: cmd.run`; OpenCode's config is built from `routesFor(run)`)
- Test:
  - `packages/adapters/test/egress-proxy.test.ts`
  - `packages/adapters/test/run-proxy.test.ts`

**Interfaces:**
- A step run's routes are `<route>/s/<run>-<tag>`, where `<tag>` is the first 8 hex characters of an HMAC-SHA256 of the run id. The key is a random value made per proxy that never leaves `run-proxy.ts`. This gives:
  - `ANTHROPIC_BASE_URL=<claude route>/s/<run>-<tag>`;
  - OpenCode's `baseURL` = `<openrouter route>/s/<run>-<tag>/api/v1`.
- The proxy strips the prefix before it matches the route.
- A call to a priced route without a valid prefix gets 403 `the call carries no tag of this run`.
- After `spent()`, every priced call gets 402, with `x-should-retry: false` and the body `lamproom: this run's budget is spent`, before its body is read.
- The `flush` op's reply comes after every event line written before it.

**Rulings:**
- Tag in the path, not in the fake key. Proxies with a path in `ANTHROPIC_BASE_URL` are a pattern people already use with Claude Code (OpenRouter's and LiteLLM's setups). A fake key with a changed tail has never been tried.
- Cost if wrong: Claude steps in Docker fail at their first call. One live Docker run finds out; it is listed in "Checks no one has run".
- Calls without a tag are refused, so every call is counted against a step run.

Background: R2 §F2. Its "tagged keys" become path tags.

- [ ] **Step 1: Write the failing tests.**
  - A call without a tag, or with a forged tag, gets 403.
  - A call through `routesFor(3)`'s prefix gets a `spend` event with `run: 3`.
  - After `spent()`, a call gets 402 with `x-should-retry: false`, and upstream is never called.
  - `spent()` and `flush()` write their ops.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(proxy): each step run's calls carry its tag, and a spent run's calls are refused`

### Task D7: A Docker run counts what the proxy saw, and stops when it's spent (proxy metering, part 4)

**Files:**
- Modify:
  - `packages/cli/src/flow-run.ts`:
    - `proxyFor`'s `onEvent` adds each `spend` event's `usd` to `meter: Map<number, number>`, then calls `onSpend?.()`;
    - `drive` sets `onSpend` to call `wake` by name, because `wake` is reassigned for each wait;
    - `spentNow = sumCost(state.runs) + Σ meter.get(id)` over the live step runs, used in `spentOut`, `projectLeft` and `mayStill`;
    - `feed` folds a metered `run_ended` as `costUsd: Math.max(event.costUsd ?? 0, meter.get(run) ?? 0)`;
    - `await d.proxy?.flush().catch(() => {})` before a `run_ended` is posted, and before `stopAll` feeds its ends;
    - on `overBudget`, `await d.proxy?.spent().catch(() => {})` before `stopAll()`.
  - `packages/cli/src/flow-exec.ts` (no unpriced-OpenCode warning for a step that ran behind the proxy)
- Test: `packages/cli/test/flow-run.test.ts` (extend `fakeProxy`, near line 1441, with `routesFor`, `envFor`, `spent` and `flush`, and send events through `opened[0].onEvent`)
- Docs:
  - `docs/Lamproom/Sandboxing/Docker Egress Proxy Handoff.md` (line 25, decision 4 at line 64, and line 87)
  - `docs/Lamproom/Sandboxing/Egress Allowlist.md` (line 20)
  - `docs/Lamproom/Sandboxing/Agentgateway Option.md` (row 10 at line 145, and line 120)
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (line 262)
  - `docs/Lamproom/Running Agent Work.md` (lines 715, 720 and 768)
  - `docs/Lamproom/Cost And Control/Spend Caps And Limits.md` (line 51), `Cost Accounting Rules.md` (line 26) and `Usage And Native Cost.md` (line 28)
  - `docs/Lamproom/Deferred Work.md`

**Rulings:**
- A step run's cost is `max(reported, metered)`, never the sum. The proxy sees a superset of the calls the CLI reports.
- The host decides the stop, and the proxy keeps no budget of its own.
- Not covered:
  - Trusted runs;
  - OpenSandbox;
  - Ollama, which is free;
  - a box with a real key of its own.

  Say so in the docs.

Background: R2 §F2, "Host side".

- [ ] **Step 1: Write the failing tests.**
  - A step that reports $0.10 with $0.30 metered records 0.30.
  - One that reports $0.30 with $0.10 metered records 0.30.
  - A `spend` event mid-step that crosses `--budget-usd` pauses the run with exit 3, and calls `spent()` before stopping.
  - The box made for step run 2 gets `envFor(2)`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work:
    - delete the Features bullet "Counting spend at the sandbox's proxy";
    - close "Metering at the proxy" and "Duplicate JSON keys" in "Docker egress proxy leftovers";
    - narrow "Cost page" item 5 to runs outside Docker;
    - narrow the "Runs going at once may each spend all that is left" row: a Docker run now stops at the first spend line past its ceiling;
    - add to "Checks no one has run": one Docker run each with Claude and with OpenCode, to confirm the path tags and the 402.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(budget): a Docker run counts what its proxy saw, and stops the moment it's spent`

---

## Part E: Terminal commands

Conventions for every task in this part (from "Command line" decisions 1–13 in Deferred Work):
- one root script per command, `"lr-<name>": "node packages/cli/src/<name>-main.ts"`;
- exit codes: 0 done, 1 refused (`lr-<name>: <why>` on stderr), 2 a bad argument, 130 Ctrl+C at a prompt;
- `--json` on reads prints what the code behind the app's page returns;
- writes print `-- ` lines, and hints print `→ pnpm …`;
- a project is named by its slug or its id;
- a destructive write needs `--yes`;
- a prompt with no terminal exits 2 at once and never waits on stdin;
- every row goes through `printableLine`.

Tests follow `packages/cli/test/project-cli.test.ts` and `runs-cli.test.ts`: call `<name>Cli(args, io, deps)` with temp folders, and assert `{ code, out, err }`.

Each new command adds its USAGE lines to the change-lines file. Task E12 writes the reference.

### Task E1: A shared command kit, with `--help`

**Files:**
- Create: `packages/cli/src/cli-kit.ts`
- Modify:
  - `packages/cli/src/project-cli.ts`
  - `packages/cli/src/runs-cli.ts` (and `lr-inbox`, in the same file)
- Test:
  - `packages/cli/test/project-cli.test.ts`
  - `packages/cli/test/runs-cli.test.ts`

**Interfaces:**
- `export type Io = { out: (l: string) => void; err: (l: string) => void }`, moved out of `runs-cli.ts`.
- `export function cliKit(name: string, usage: string, io: Io): { out; err; usage(why?: string): 2; refused(why: string): 1 }`.
- `export function parse(args: string[], options: Record<string, ParseArgsOptionsConfig>, usage: (why?: string) => number, help: () => number): { cmd: string; v: Record<string, unknown>; pos: string[] } | number`.
  - `--help` or `-h` anywhere prints USAGE on stdout and gives exit 0.
  - A parse error gives `usage(why)`, which is exit 2.

**Ruling:** no other refactors.

Background: R5 §0.

- [ ] **Step 1: Write the failing test.** `lr-project --help` and `lr-runs list -h` exit 0, with USAGE on stdout.
- [ ] **Step 2: Run.** Expected: FAIL. The existing tests pass.
- [ ] **Step 3: Implement**, and move both commands onto the kit.
- [ ] **Step 4: Run** both test files and the full checks. Expected: PASS, with every existing case unchanged.
- [ ] **Step 5: Commit.** `refactor(cli): a shared command kit; every lr- command answers --help`

### Task E2: `lr-runs dismiss`

**Files:**
- Modify: `packages/cli/src/runs-cli.ts` (`dismiss` in `OPTIONS` with `[1,1]` positionals, the USAGE line, the branch after `stop`/`pause`, and an inbox hint)
- Test: `packages/cli/test/runs-cli.test.ts`

**Exact text:**
- When the run isn't paused: `<name> is <status>, not paused; only a paused run can be dismissed`.
- On success: `-- dismissed <name>: its gates leave the inbox; continue it with: <resume>, and a gate it stops at again comes back`.
- The inbox's paused cards get a second hint line: `  → or pnpm lr-runs dismiss <run>`.

Background: R5 §F1e.

- [ ] **Step 1: Write the failing tests.**
  - A paused run: exit 0, a `dismissed` file, and no inbox card.
  - A running run: exit 1.
  - A missing run: exit 1.
  - A paused card shows the hint.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-runs dismiss takes a paused run's gates out of the inbox`

### Task E3: `lr-settings show | set`

**Files:**
- Create:
  - `packages/cli/src/settings-cli.ts` (`settingsCli(args, io, deps: { dataDir })`)
  - `packages/cli/src/settings-main.ts`
- Modify: `package.json` (`"lr-settings"`)
- Test: `packages/cli/test/settings-cli.test.ts`

**Interfaces:**
- `show [<key>] [--json]`. `--json` prints `{ app: readAppSettings(dataDir), problem: appSettingsProblem(dataDir) }`.
- `set '<json>'`:
  - parses with `JSON.parse`; something that isn't a JSON object gives exit 2 with `a JSON object, like {"maxRuns":8}`;
  - then calls `updateAppSettings`; a refusal is exit 1;
  - on success prints `-- <key>: <JSON.stringify(saved value)>` for each key given.

**USAGE:**

```
usage: pnpm lr-settings show [<key>] [--json]
       pnpm lr-settings set '<json>'
set takes the keys to change, like '{"maxRuns":8,"draft":false}'. A key that holds an object (budget, escalation, knowledge, agents, internal, opencodeModels, modelClasses) is replaced whole, so give all of its fields.
```

Background: R5 §F1c.

- [ ] **Step 1: Write the failing tests**, the R5 §F1c cases:
  - `maxRuns` is set;
  - an unknown key is refused;
  - a budget object without all its fields is refused, and the full one is set;
  - a key Lamproom doesn't know, already in the file, is kept, and a `-- problem:` line is printed;
  - `set 'nope'` gives exit 2.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-settings shows and changes the app settings`

### Task E4: `lr-library list | add | check | remove`

**Files:**
- Create:
  - `packages/cli/src/library-cli.ts` (`libraryCli(args, io, deps: { cwd, dataDir, flowsDir, runsDir, tty, prompts? })`)
  - `packages/cli/src/library-main.ts`
- Modify:
  - `packages/cli/src/ask/terminal.ts` (`Prompts` gains `confirm` from `@inquirer/prompts`)
  - `package.json` (`"lr-library"`)
- Test: `packages/cli/test/library-cli.test.ts`, using the setup from `library.test.ts` lines 20–45

**Interfaces and rulings:**
- `list` and `check`: as in R5 §F1b. `check` exits 1 when a remote couldn't be reached.
- `add <url> [--yes] [--allow-hooks]`:
  1. Print `-- fetching <url>`, then `previewPlugin`.
  2. Print the preview, every line through `printableLine`.
  3. Confirm with `prompts.confirm`. An explicit no prints `-- not installed` and exits 0; Ctrl+C exits 130.
  4. With no terminal and no `--yes`: exit 2, `no terminal to confirm in; add --yes`.
  5. A plugin that ships `hooks/`, confirmed with `--yes`, also needs `--allow-hooks`; without it, exit 2.
  6. Install with `installPreview`.
- `remove <name> --yes`. Without `--yes`, exit 1 with: `removing <name> deletes its files from <data>/skills; flows that use it fail until it is installed again. Add --yes to remove it`.
- Pass `deps.runsDir`, so `removePlugin`'s paused-run block sees the app's runs.

**USAGE:** as in R5 §F1b.

Background: R5 §F1b.

- [ ] **Step 1: Write the failing tests**, the R5 §F1b cases:
  - no terminal and no `--yes` gives exit 2, and nothing is installed;
  - a confirmed add installs, and a description holding `\x1b[2J` prints as `?[2J`;
  - hooks with `--yes` alone give exit 2;
  - remove without `--yes` gives exit 1;
  - remove is refused while a paused run mounts the plugin;
  - `check` names an unreachable remote and gives exit 1.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-library installs, checks and removes skills from a terminal`

### Task E5: `lr-workspace list | diff | update | land | clean`, replacing `lr-clean-workspace`

**Files:**
- Create: `packages/cli/src/workspace-cli.ts` (`workspaceCli(args, io, deps: { cwd, dataDir, runsDir })`)
- Modify:
  - `packages/cli/src/workspace-main.ts` (calls `workspaceCli`)
  - `packages/cli/src/workspace.ts` (`cleanWorkspace` moves into the new file)
  - `packages/cli/src/workspace-git.ts` (`export function landMessage(r: Review): string`, plus `removeWorkspace` refusals become exit 1)
  - `app/workspaces/land/land.tsx` (uses `landMessage`)
  - `app/workspaces/api.ts` (line 54: the hint becomes `pnpm lr-workspace clean --folder … <id>`)
  - `package.json` (add `"lr-workspace"`, delete `"lr-clean-workspace"`)
- Test:
  - `packages/cli/test/workspace-cli.test.ts`
  - move the assertions of `flow-run.test.ts` lines 561–584 here; the lock case now expects exit 1
- Docs:
  - `docs/Lamproom/Workspaces/Git Worktree Adapter.md` (line 43)
  - `docs/Lamproom/Running Agent Work.md` (line 351)
  - `docs/Development.md` (line 91)

**Interfaces and rulings:**
- Every subcommand takes `--folder <dir>` (default: where pnpm ran) or `--project <slug|id>`. Giving both is a usage error.
- `land` needs `--strategy merge|squash|ff`. `--message` defaults to `landMessage`, and `--dry-run` prints the checks.
- No `--yes` on `land` or `clean`.
- No alias for the old command.

**USAGE:** as in R5 §F1a.

Background: R5 §F1a.

- [ ] **Step 1: Write the failing tests**, the R5 §F1a cases:
  - `list`, as text and with `--json`;
  - the `land` refusal and success;
  - `land --dry-run` on a conflict;
  - `clean` with and without `--force`;
  - `diff`, including a patch that adds a line holding `\x1b[2J`: it prints escaped, through `printable`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.** The three notes: `lr-clean-workspace` becomes `lr-workspace clean`.
- [ ] **Step 6: Commit.** `feat(cli): lr-workspace lists, diffs, updates, lands and cleans task workspaces`

### Task E6: `lr-project set`, part 1: escalation, memory, knowledge, draft and budget

**Files:**
- Create: `packages/cli/src/project-set.ts` (`buildEdit(p, app, values) -> { edit; lines } | { error }`)
- Modify: `packages/cli/src/project-cli.ts` (`set` calls `buildEdit`; new flags; USAGE)
- Test: `packages/cli/test/project-cli.test.ts`

**Interfaces:** the flags R5 §F1f lists:
- `--memory on|off|inherit` and `--draft on|off|inherit`;
- `--escalation-channel` and `--escalation-nudge-min`, or `--escalation inherit`;
- `--knowledge-serena`, `--knowledge-graphify` and `--knowledge-rebuild`, or `--knowledge inherit`;
- `--budget-alert-at <1-100>` and `--budget-on-limit pause|ask`.

A field that isn't given keeps the value it resolves to now. One `updateProject` call per run of the command.

Background: R5 §F1f.

- [ ] **Step 1: Write the failing tests**, R5 §F1f's escalation, knowledge, memory and draft cases. A schema failure from `updateProject` is a refusal, exit 1.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-project set covers escalation, memory, knowledge, draft and budget alerts`

### Task E7: `lr-project set`, part 2: limits, network hosts and saved approvals

**Files:**
- Modify:
  - `packages/cli/src/project-set.ts`
  - `packages/cli/src/project-cli.ts`
- Test: `packages/cli/test/project-cli.test.ts`

**Interfaces:**
- `--memory-mb <n>|none` and `--cpus <n>|none`, read from `projectSettings(repoPath)`.
- `--allow-host` and `--drop-host`, both repeatable.
- `--allow-edits`, `--revoke-edits`, `--allow-shell <prefix>`, `--revoke-shell <prefix>` (the shell ones repeatable) and `--clear-approvals`. Each rule is checked with `ApprovalRuleSchema.safeParse` first, and the schema's own message is printed.

**Ruling:** print the two warnings the page gives (`settings-model.ts` lines 124–131) when `--trust` is given:
- Trusted: agents stop before each file edit and shell command.
- Untrusted on a machine that isn't Linux: every run is refused.

The OS comes through `deps`, and defaults to `os.platform()`.

Background: R5 §F1f.

- [ ] **Step 1: Write the failing tests**, R5 §F1f's limits, hosts, approvals and warning cases.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-project set covers sandbox limits, network hosts and saved approvals`

### Task E8: `lr-project memory` and `lr-project forget`

**Files:**
- Modify: `packages/cli/src/project-cli.ts` (`memory <project> [--json]`, `forget <project> <memory id>`, `forget <project> --all --yes`)
- Test: `packages/cli/test/project-cli.test.ts`

**Interfaces:**
- `forget` accepts a full id, or a unique prefix of at least 8 characters.
- `--all` without `--yes` refuses with: `forgetting <n> memories of <name> cannot be undone. Add --yes`.
- `memory`'s first line: `<n> memories of <name>; memory is on|off for this project (<from>)`.

Background: R5 §F1g.

- [ ] **Step 1: Write the failing tests**, the R5 §F1g cases, plus: a memory whose text holds `\x1b[2J` prints it escaped.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-project memory lists a project's memories, and forget removes them`

### Task E9: One import at a time per project, kept in the database

**Files:**
- Modify:
  - `packages/cli/src/schema.ts` (`importsTable.pid`, a nullable integer)
  - a migration from `pnpm db:generate --name import-owner`
  - `packages/cli/src/storage.ts` (`claimImport`; `failRunningImports` fails only rows whose owner is dead)
  - `packages/cli/src/backlog-import.ts` and `packages/cli/src/intake.ts`, or wherever `startIntake` lives (both claim instead of `recordImport`)
  - `app/api/import/jira/route.ts` and `app/api/jira/local.ts` (delete `runningImports` and `runningKey`)
  - `app/api/import/markdown/route.ts` (answers `{ importId, reused }`)
- Test: `packages/cli/test/storage.test.ts`, `packages/cli/test/backlog-import.test.ts`
- Docs:
  - `docs/Lamproom/Intake And Import/Import Job Lifecycle.md`
  - `docs/Lamproom/Intake And Import/Intake Storage.md`
  - `docs/Lamproom/Settings And Plumbing/Migrations.md`

**Interfaces:**
- `claimImport(db, projectId, sourceId, startedAt, pid = process.pid): { row: ImportRow; reused: boolean }`, in one immediate transaction:
  - a running row whose pid is alive is reused;
  - a running row whose pid is null or dead is marked failed (`its process is gone`), and a new row is inserted.
- Add a `ponytail:` note: a recycled pid can look alive; store the process start time if that bites.

Background: R5 §F1d ("The guard").

- [ ] **Step 1: Write the failing tests.**
  - `claimImport` reuses a row owned by `process.pid`.
  - It replaces a row owned by `999999` or null.
  - `failRunningImports` leaves `process.pid`'s row alone and fails the dead one.
  - A second markdown import of the same project while one runs returns `reused: true`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, including the migration.
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.** The three notes.
- [ ] **Step 6: Commit.** `fix(import): one import per project at a time, across the app and the terminal`

### Task E10: `lr-import markdown`

**Files:**
- Create:
  - `packages/cli/src/import-cli.ts` (`importCli(args, io, deps: { cwd, dataDir, runsDir, tty, prompts?, import?: ImportDeps })`)
  - `packages/cli/src/import-main.ts`
- Modify: `package.json` (`"lr-import"`)
- Test: `packages/cli/test/import-cli.test.ts`, using `backlog-import.test.ts`'s `setup()`, `started` and `lookDone`

**Interfaces:**
- `markdown <file> --project <p> [--json]` reads the file itself, so the file may be outside the repo.
- It calls `startBacklogImport(..., { content })`, then `await r.finished`.
- It prints:
  - `-- importing <file> into <project> (import <id>); the importer agent reads it first, the parser if it can't`;
  - `-- imported: <created> created, <updated> updated`;
  - `-- <note>`, when the row has one.
- On Ctrl+C:
  - mark the import failed: `interrupted from the terminal`;
  - exit 130;
  - leave the importer run going.

Background: R5 §F1d.

- [ ] **Step 1: Write the failing tests**, the R5 §F1d markdown cases.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-import markdown imports a backlog file from a terminal`

### Task E11: `lr-import jira-login` and `lr-import jira`

**Files:**
- Create: `packages/cli/src/jira-import.ts`. It takes the helpers out of `app/api/jira/_lib.ts`, each with a `dataDir` parameter: `buildJiraTransport`, `ensureFreshCredential`, `collectJiraTokens`, `makeRefreshOAuthFn`, `staticResolver`, `readJiraSettings`.
- Modify:
  - `app/api/jira/_lib.ts` (re-exports, or callers import from the package)
  - `packages/cli/src/jira.ts` (`saveApiToken(dataDir, input): Result<JiraStatus>`, with the route's zod rules moved in)
  - `app/api/jira/credentials/route.ts` (calls `saveApiToken`)
  - `packages/cli/src/import-cli.ts` (`jira-login` and `jira`)
  - `packages/cli/src/ask/terminal.ts` (`Prompts` gains `password`, from `@inquirer/prompts`, with `mask: true`)
- Test: `packages/cli/test/import-cli.test.ts`, `packages/cli/test/jira.test.ts`

**Interfaces:**
- `jira-login --base-url https://<site>.atlassian.net --email <email> [--jql <default jql>]`.
  - The token comes from `LAMPROOM_JIRA_TOKEN`, or a hidden `password` prompt when there is a terminal; otherwise exit 2.
  - It is never a flag, and never printed.
- `jira --project <p> [--jql <query>]` follows the route's order, using `claimImport` from E9.

Background: R5 §F1d.

- [ ] **Step 1: Write the failing tests.**
  - `jira-login` saves `jira.json` (mode 0600 on POSIX), and never prints the token.
  - `jira` with no credential gives exit 1, with `no Jira credentials saved; pnpm lr-import jira-login …, or connect Jira in the app`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks, including the app's Jira routes. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): lr-import jira saves a Jira token and imports issues from a terminal`

### Task E12: The command reference

**Files:**
- Modify:
  - `docs/Development.md` (rename the section "Projects and runs from a terminal" to "Lamproom from a terminal", with one fenced line per command)
  - `CLAUDE.md` (the Commands list names every `lr-*` command, on one line)
  - `docs/Lamproom/Running Agent Work.md` (a new top-level `## Command line` section: one short table per command, giving its usage, what it changes and its exit codes, taken from each USAGE)
  - a "from a terminal" pointer in each area note R5 names for E2–E11
  - `docs/Lamproom/Deferred Work.md`

Background: R5 §0 ("Where the command reference belongs") and each item's "Docs".

- [ ] **Step 1: Write** the reference. Check that every command in it matches its `--help` output, by running each `pnpm lr-<name> --help`.
- [ ] **Step 2: Deferred Work.**
  - Delete "Commands to add when needed" and the Features bullet "More terminal commands".
  - Decision 7 now covers every setting.
  - Add a follow-up: `lr-project remove --purge`, once `feature/remove-project-purge` lands.
- [ ] **Step 3: Run** `pnpm test:app`. The `/docs` page renders this note.
- [ ] **Step 4: Commit.** `docs: a reference for every lr- command`

---

## Part F: The SDLC flow

**Order.** Tasks run in this order:
- F1 first: the host commits each agent step's work;
- the board starts runs (F2–F4);
- pull requests and backlog ticks (F5–F8);
- stacked tasks (F9–F11);
- the app check (F12–F14).

Background: R7, all sections. Its "Open choices" are ruled as recommended there.

**Rulings:**
- A pull request opens as a draft, on a person's click, never by itself.
- Ticks go on the base after Land, and on the task branch before a pull request is pushed.
- Jira gets a comment only. Reconnecting with the write scope is the opt-in.
- Push uses the person's own git credentials.
- Start is offered for a task or bug in backlog, ready-for-agent and ready-for-human. A finished run moves the card to ready-for-human. A landed or PR'd task is done.
- A stacked task picks what it builds on at Start. It builds on a task with at least one commit that is idle and clean, and moves onto the base at its next Update.
- The app check:
  - runs in its own step, offline;
  - fails on any listed path that answers 400 or worse;
  - is skipped, and passes, when the project sets no `app:`;
  - waits a fixed 120 s for the app to start.

### Task F1: Lamproom commits an agent step's work in a task workspace

**Files:**
- Modify:
  - `packages/cli/src/workspace-git.ts` (`commitStep`)
  - `packages/cli/src/flow-run.ts` (after an `ai` step's run ends, in a run started with `--workspace`)
  - `flows/prompts/sdlc-implement.md` (step 7: `Don't commit: Lamproom commits your work when the step ends.`)
  - `flows/sdlc.yaml` (line 28: drop the `git add` and `git commit` allows)
- Test: `packages/cli/test/flow-run.test.ts`
- Docs:
  - `docs/Lamproom/Flow Design/SDLC Flow.md` (lines 30 and 50)
  - `docs/Lamproom/Workspaces/Git Inside A Workspace.md`
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (the `--workspace` row, line 62)

**Interfaces:**
- `export function commitStep(root: string, wsPath: string, message: string): { committed: boolean } | { error: string }`.
  - It runs `add -A -- . ':(exclude).lamproom'`, then `diff --cached --quiet`. It commits only when something is staged, with `commit -q -m "<step>: <task's first line>" -m "Lamproom-Run: <run>"`.
  - The exclude keeps run artifacts out even when the repo's `info/exclude` line is missing. Adding that line is best effort, in `excludeLamproom`.
  - It goes through `hostGit`, so hooks are off (A2).
  - It never runs in folder mode.
- When git refuses, the run prints `-- <step>: Lamproom could not commit: <git's words>` and goes on.
- OpenSandbox runs are left out (their work comes back as `changes.patch`). Note it in Deferred Work.

Background: R7 §P0.

- [ ] **Step 1: Write the failing tests.**
  - A `--workspace` run whose agent step writes a file leaves one commit on `lr/task-<id>`, with the trailer, and a clean worktree.
  - A folder-mode run commits nothing.
  - A step that changes nothing makes no commit.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.**
  - The listed notes. "git works inside the container" is wrong in a box: Lamproom commits on the host.
  - Deferred Work "SDLC flow": add "OpenSandbox runs' work is not committed per step".
  - Add the change line.
- [ ] **Step 6: Commit.** `fix(runs): Lamproom commits each agent step's work in a task workspace, in every tier`

### Task F2: A task remembers its workspace, run and pull request

**Files:**
- Modify:
  - `packages/cli/src/schema.ts` (`tasksTable`: nullable `workspace`, `run` and `pr` text columns)
  - a migration from `pnpm db:generate --name task-runs` (use the number it picks)
  - `packages/cli/src/storage.ts` (`linkTaskRun`, `settleTaskRuns` and `finishWorkspaceTask`; `upsertTask` keeps the three columns on a re-import)
  - `packages/cli/src/flow-logs.ts` (`runStatus`)
- Test: `packages/cli/test/storage.test.ts`, `packages/cli/test/flow-logs.test.ts`

**Interfaces:**
- `linkTaskRun(db, projectId, sourceId, key, { workspace, run })` sets `status = 'in progress'`.
- `settleTaskRuns(db, projectId, runStatus: (run: string) => RunStatus | 'dismissed' | undefined)`:
  - moves each `in progress` row whose run ended (done, failed, dismissed, or its folder gone) to `ready-for-human`;
  - guards with `WHERE status = 'in progress' AND run = ?`.
- `finishWorkspaceTask(db, projectId, workspace, pr?: string)` sets `done`, and `pr` when one is given.
- `export function runStatus(runsDir: string, name: string): RunStatus | 'dismissed' | undefined`.

Background: R7 §F4b.

- [ ] **Step 1: Write the failing tests.**
  - `linkTaskRun` sets the status to in progress.
  - `settleTaskRuns`:
    - moves a task whose run is done, failed, dismissed or gone to ready-for-human;
    - leaves running, waiting and paused runs alone;
    - skips a row someone moved in the meantime.
  - A re-import keeps all three columns.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, including the migration.
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(board): a task keeps its workspace, run and pull request`

### Task F3: Starting a linked run, and settling it

**Files:**
- Modify:
  - `packages/core/src/board.ts` (`canStart`; the `canMove` message at line 50 becomes `Only a run puts a card in progress: press Start.`)
  - `app/api/runs/route.ts` (the zod schema gains `link?: { project, source, key }`)
  - the tasks GET route and the move PATCH (they call `settleTaskRuns` first; rows gain `runStatus`)
  - `app/api/workspaces/[id]/route.ts` (`land` calls `finishWorkspaceTask`, finding the project with `findProject(dataDir, folder)`)
- Test:
  - `packages/core/test/board.test.ts`
  - a new `app/api/runs/route.test.ts`, following `docs/Development.md` "Testing a route"

**Interfaces:**
- `canStart(type, column)` is true for a `task` or `bug` in `backlog`, `ready-for-agent` or `ready-for-human`.
- With a `link`, the route:
  - before `startRun`, checks `canStart`, and checks with `owns` that the folder is the project's; otherwise it answers 409 and starts nothing;
  - after `startRun`, calls `linkTaskRun` with `r.name` and the workspace.

Read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` first.

Background: R7 §F4b.

- [ ] **Step 1: Write the failing tests.**
  - `canStart` is true for a task or bug in the three columns, and false for a story, an epic, in progress and done.
  - The new `canMove` message.
  - In the route test, a `link` to a story answers 409 and starts no run.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(board): a run started for a task moves its card, and the card follows the run`

### Task F4: Start from the task sheet

**Files:**
- Modify:
  - `app/projects/task-sheet.tsx` (a Start button with lucide `Play`, shown when `canStart`)
  - `app/runs/new-run.tsx` (new props `task?: string` and `link?: { project; source; key }`)
  - `app/projects/board-model.ts` (`taskText`, `workspaceIdOf`)
  - the card (shows the run's state, linked to `/runs/<run>`; once the run is done, to `/workspaces/land?folder=&id=`)
  - `app/projects/api.ts` (`TaskRow` gains `workspace`, `run`, `pr` and `runStatus`)
- Test: `app/projects/board-model.test.ts`
- Docs:
  - `docs/Lamproom/Execution/Starting A Task.md`
  - `docs/Lamproom/Intake And Import/Promoting A Task.md`
  - `docs/Lamproom/Board/Task Types And Statuses.md`
  - `docs/Lamproom/Board/Board Handoff.md`
  - `docs/Lamproom/Running Agent Work.md` (line 223)
  - `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Start opens the existing `NewRun`, prefilled with:
  - `flow = project.defaultFlow`;
  - `folder = project.repoPath`;
  - `workspace = row.workspace ?? workspaceIdOf(row)`;
  - `task = taskText(row)`;
  - `link`.
- `taskText(t)` writes the title, body, acceptance criteria and non-goals as markdown.
- `workspaceIdOf(t)` maps the import key to `[A-Za-z0-9_-]`, at most 40 characters, so it matches `TASK_ID`.

**Ruling:** cut promote and demote, and the `task_types` table. Write both into the docs as not built.

Background: R7 §F4b.

- [ ] **Step 1: Write the failing tests.**
  - `taskText` includes the acceptance criteria and the non-goals.
  - `workspaceIdOf('feat.login v2')` matches `TASK_ID`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS. Check the sheet and the card in the browser on `pnpm dev`.
- [ ] **Step 5: Docs.**
  - The listed notes.
  - Deferred Work: delete "SDLC flow" item 2.
  - Add the change line.
- [ ] **Step 6: Commit.** `feat(board): Start on a task opens New run for it, and the card shows its run`

### Task F5: Open a pull request from a task workspace (server)

**Files:**
- Modify:
  - `packages/adapters/src/workspace/host-git.ts` (factor `hostGitCommand`; add `hostGitAsync(repoRoot, cwd, args, { timeoutMs, env })` on `execFile`)
  - `packages/cli/src/github.ts` (`ghPrFind`, `ghPrCreate`, reusing `runAsync` and `why`)
  - `packages/cli/src/workspace-git.ts` (`openPullRequest`)
- Test:
  - `packages/cli/test/workspace-git.test.ts` (a bare repo as `origin`, plus `fakeGh`; skip on win32)
  - `packages/cli/test/github.test.ts`

**Interfaces:** `openPullRequest(input, id, { title, body, draft = true }, runsDir, dataDir, gh = 'gh'): Promise<{ ok: true; url: string; updated: boolean } | { ok: false; error: string }>`, in the steps R7 §F4a gives:
1. Run `ready` and `preflight`, without the line about a clean repo checkout.
2. Find the repo's slug from `source.repo`, or from a github.com origin. Otherwise refuse: `Open PR needs a GitHub origin`.
3. Push with `push --no-verify --force-with-lease origin refs/heads/lr/task-<id>:refs/heads/lr/task-<id>`, with `GIT_TERMINAL_PROMPT=0`, ssh `BatchMode=yes`, and 120 s.
4. Look for an open PR with `gh pr list --repo <slug> --head <branch> --state open --json url`. An open one is returned with `updated: true`.
5. Otherwise run `gh pr create --repo <slug> --base <base> --head <branch> --title … --body-file <tmp> [--draft]`, from a temporary cwd.

A failed https push without a credential helper names `gh auth setup-git`.

**Trust:** checked inside `openPullRequest`, from `resolveSettings(...).trust.value`, so every caller gets it.
- Trusted and Normal allow a pull request.
- Untrusted refuses: `pull requests aren't offered for Untrusted projects yet`.

Background: R7 §F4a.

- [ ] **Step 1: Write the failing tests**, R7 §F4a's `workspace-git` and `github` cases.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(workspaces): push a task branch and open a draft pull request with gh`

### Task F6: Pull request on the Land page

**Files:**
- Modify:
  - `app/api/workspaces/[id]/route.ts` (action `{ action: 'pr', folder, title, body, draft }`, which then calls `finishWorkspaceTask` with the URL)
  - `app/workspaces/api.ts` (`openPr`)
  - `app/workspaces/land/land.tsx`:
    - `LandStage` gets a fourth radio, "Pull request", that shows its two commands;
    - the first line of the message is the title;
    - the body is prefilled with the commit list, the run's `review` artifact and the `Lamproom-Task` trailer;
    - `CleanStage`: keep the workspace until the PR merges.
  - When the branch changes `.github/`, list those files, and ask for a tick before the push.
- Test: the route test for the `pr` action, refused for an Untrusted project.
- Docs:
  - `docs/Lamproom/Workspaces/Workspaces In The UI.md`
  - `docs/Lamproom/Workspaces/Workspaces Roadmap.md`
  - `docs/Lamproom/Workspaces/Git Inside A Workspace.md`
  - `docs/Lamproom/Flow Design/SDLC Flow.md` (line 30)
  - `docs/Lamproom/Running Agent Work.md` (line 351)

Background: R7 §F4a.

- [ ] **Step 1: Write the failing route test.**
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Check the page in the browser on `pnpm dev`, using a fake `gh` on PATH, or the refusal path.
- [ ] **Step 4: Run** the full checks. Expected: PASS.
- [ ] **Step 5: Docs.** The listed notes, and the change line.
- [ ] **Step 6: Commit.** `feat(workspaces): the Land page can open a pull request instead of landing`

### Task F7: Backlog boxes are ticked when a task lands or opens a PR

**Files:**
- Modify:
  - `packages/adapters/src/ticket/markdown/normalize.ts` (an internal `parseWithBoxes`, and `tickBox`; a ticked box imports with `extras.statusCategory: 'done'`)
  - `packages/cli/src/backlog-import.ts` (stores `extras.path` when given a path)
  - `packages/cli/src/projects.ts` (`commitProjectFile` becomes `commitRepoFile(repo, base, file, message)`)
  - the workspace route (after `land` succeeds, tick on the base and commit that one file)
  - `openPullRequest` (tick on the branch before the push, through `commitStep`)
- Test:
  - `packages/adapters/test/markdown-normalize.test.ts`
  - `packages/cli/test/workspace-git.test.ts`
- Docs:
  - `docs/Lamproom/Intake And Import/Backlog File Shapes.md` (line 65)
  - `docs/Lamproom/Board/Task Types And Statuses.md`

**Interfaces:** `export function tickBox(content: string, key: string, title: string): string | undefined`.
- It finds the task by key, then by title slug.
- It returns `undefined` when there is no box, the box is already ticked, or the title is ambiguous.
- It changes no other byte.
- When the tick is skipped, it leaves a note: `-- the backlog box for <key> was not ticked: <why>`.

Background: R7 §F4a, "Markdown write-back".

- [ ] **Step 1: Write the failing tests.**
  - `tickBox` ticks only that bullet's box.
  - It returns `undefined` for a box already ticked, a heading-shape task and an unknown key.
  - A land ticks `BACKLOG.md` on the base, in one commit.
  - A ticked box imports as done.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.** The two notes.
- [ ] **Step 6: Commit.** `feat(backlog): landing or opening a PR ticks the task's box in BACKLOG.md`

### Task F8: Jira gets a comment when a task lands or opens a PR

**Files:**
- Modify:
  - `packages/adapters/src/ticket/jira/rest-transport.ts` (`addCommentToJiraIssue`: `POST {base}/rest/api/3/issue/{key}/comment` with an ADF paragraph and a link mark)
  - `app/api/jira/_lib.ts` (one scope constant, adding `write:jira-work`, used by `auth/start/route.ts` and `callback/route.ts`)
  - the workspace route (after a PR or a land of a task with `extras.issueKey`, the comment reads `Lamproom opened <url>` or `landed in <base> at <sha>`)
- Test: a new `packages/adapters/test/jira-rest-transport.test.ts`
- Docs:
  - `docs/Lamproom/Task Intake Handoff.md`: reconnect Jira to allow comments, and the Atlassian app must allow `write:jira-work`
  - `docs/Lamproom/Deferred Work.md`: delete "SDLC flow" item 1, and add to "Checks no one has run" one real Jira comment and one real PR

**Interfaces:** consumes `buildJiraTransport` and `ensureFreshCredential` from `packages/cli/src/jira-import.ts` (Task E11) to make the transport.

**Ruling:** a failed comment is a `note`, and never undoes the PR or the land.

Background: R7 §F4a, "Jira write-back".

- [ ] **Step 1: Write the failing tests.**
  - A `fetchFn` stub sees `POST …/issue/ABC-1/comment` with an ADF body.
  - A 403 throws with `status` 403.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Docs.** The listed notes, and the change line.
- [ ] **Step 6: Commit.** `feat(jira): landing or opening a PR comments on the task's Jira issue`

### Task F9: A task can build on another task's branch

**Files:**
- Modify:
  - `packages/core/src/ports/workspace.ts` (`create(task, opts?: { from?: string })`)
  - `packages/adapters/src/workspace/worktree.ts` (line 67: with `from`, `worktree add --quiet --track -b lr/task-<id> <path> lr/task-<from>`, after checking that `from` matches `TASK_ID` and its branch exists)
  - `packages/cli/src/workspace.ts` (`openWorkspace(…, from?)`)
  - `packages/cli/src/flow-run.ts` (`--from <task id>`, allowed only with `--workspace`; the line reads `…, new, building on lr/task-<from>`)
  - `packages/cli/src/flow-start.ts` (`StartInput.from` becomes `--from`)
  - `app/api/runs/route.ts` (`from` in the zod schema)
- Test:
  - `packages/adapters/test/worktree.test.ts`
  - `packages/cli/test/flow-start.test.ts`

**Interfaces:** `from` is ignored when the workspace already exists.

Background: R7 §F4c.

- [ ] **Step 1: Write the failing tests.**
  - `create({ id: 'b' }, { from: 'a' })` starts at a's tip, with upstream `lr/task-a`.
  - A `from` whose branch is missing is refused.
  - A reused workspace ignores `from`.
  - `from` becomes `--from`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(workspaces): a task workspace can start from another task's branch`

### Task F10: Landing and updating know about the stack

**Files:**
- Modify: `packages/cli/src/workspace-git.ts`:
  - `WorkspaceRow.on?: string`, read with `for-each-ref --format=%(refname:short)%00%(upstream:short)`;
  - `landedIn(repo, branch)`;
  - the `preflight` refusals;
  - a stack-aware `updateFromBase`;
  - `branch --unset-upstream` after a land;
  - `openPullRequest` uses `--base lr/task-<on>` while `on`'s branch has an open PR.
- Test: `packages/cli/test/workspace-git.test.ts`

**Exact text:**
- `builds on lr/task-<A>, which hasn't landed; land it first`
- `lr/task-<A> landed; update this branch first`

Background: R7 §F4c, "workspace-git.ts".

- [ ] **Step 1: Write the failing tests.**
  - Landing b is refused while a hasn't landed.
  - After a squash-lands, b's Update moves only b's commit onto main and unsets the upstream. b then lands, and cleaning up deletes it.
  - A new commit on an unlanded a reaches b on Update.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(workspaces): a stacked task lands after the task it builds on, and Update follows the stack`

### Task F11: "Builds on" in New run, and a review that diffs against it

**Files:**
- Modify:
  - `app/runs/new-run.tsx` (a "Builds on" select in workspace mode, filled from `workspacesQuery`: unmerged workspaces with commits; running or dirty ones disabled, with the reason; the preview says `builds on …`)
  - `flows/prompts/sdlc-review.md` (step 3 diffs against `@{upstream}` when `git rev-parse @{upstream}` works, and against main otherwise)
- Docs:
  - `docs/Lamproom/Workspaces/Creating A Workspace.md`
  - `docs/Lamproom/Workspaces/Workspace Naming.md`
  - `docs/Lamproom/Workspaces/Workspaces In The UI.md`
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (lines 45 and 62: `--from`)
  - `docs/Lamproom/Flow Design/SDLC Flow.md` (drop "one at a time")
  - `docs/Lamproom/Running Agent Work.md` (line 223)
  - `docs/Lamproom/Deferred Work.md`: delete "SDLC flow" item 3. Item 6 is fixed for stacked tasks only; say so.

Background: R7 §F4c.

- [ ] **Step 1: Implement** the select and the prompt. Check New run in the browser on `pnpm dev`.
- [ ] **Step 2: Run** the full checks. Expected: PASS.
- [ ] **Step 3: Docs.** The listed notes, and the change line.
- [ ] **Step 4: Commit.** `feat(runs): New run can build a task on another task's unlanded work`

### Task F12: An app check that starts the project's app and fetches its pages

**Files:**
- Create: `packages/cli/src/app-check.ts`
- Modify: `packages/cli/src/project.ts` (`.lamproom.yaml` gains `app: { command: string; paths?: string[] }`, with `paths` defaulting to `["/"]`; `ProjectSettings.app`)
- Test: a new `packages/cli/test/app-check.test.ts`, whose app is a `node -e` server that serves `<title>ok</title>` on `$PORT`

**Interfaces:** `node app-check.ts '<json of app>'`:
1. Take a free port, and spawn `sh -c <command>` with `PORT` set, as a process group.
2. Poll `http://localhost:$PORT/` every second, for up to 120 s.
3. GET each path, following redirects, with 60 s per path.
4. Print a markdown table (path, status, ms, `<title>`), then the server's last 80 lines, under `OUTPUT_TAIL`.
5. End the group with `terminate`.
6. Exit 1 when the app never answers, stops first, or answers any path with 400 or worse.

Background: R7 §F4d.

- [ ] **Step 1: Write the failing tests.**
  - The check passes, and the report has the row `/ | 200 | … | ok`.
  - A path answering 500 exits 1, and names the path.
  - A command that exits at once fails with `stopped before it answered` and its output.
  - The port is free afterwards.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(checks): an app check starts the project's app and fetches its pages`

### Task F13: The `app: true` step kind

**Files:**
- Modify:
  - `packages/cli/src/flow-config.ts`:
    - a step key `app: true`, which can't be combined with shell, manual or agent keys;
    - `ShellStep.app`, whose command is `node <q(app-check.ts)> <q(JSON of app)>`;
    - with no `app:` in `.lamproom.yaml`, the command echoes `no app: in .lamproom.yaml; not run` and passes, with a load warning;
    - refused under `runtime: opensandbox`.
  - `packages/cli/src/flow-exec.ts` (`execShell(…, mounts: string[] = [])` passes them to `ctx.sandbox?.({ mounts })`)
  - `packages/cli/src/flow-run.ts` (line 1317: `step.app ? LAMPROOM_CODE : []`)
  - `app/flows/draft.ts` (kind `'app'` in `toValues` and `fromValues`), and the inspector's option
- Test:
  - `packages/cli/test/flow-config.test.ts` (near line 318)
  - `packages/cli/test/flow-exec.test.ts`
  - `app/flows/draft.test.ts`

Background: R7 §F4d.

- [ ] **Step 1: Write the failing tests**, R7 §F4d's flow-config, flow-exec and draft cases.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the full checks. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(flows): an app step runs the project's app check`

### Task F14: The SDLC flow runs the app before its review

**Files:**
- Modify:
  - `flows/sdlc.yaml`:
    - the step `run_app: { app: true, produces: [app_output] }`;
    - edges: check → run_app on pass, run_app → review on pass, run_app → implement on fail (a rework that hands `app_output` on);
    - the review's `requires` gains `app_output`.
  - `flows/prompts/sdlc-review.md`: step 2 reads the app report; a failed page or a server error is a finding.
  - `flows/prompts/sdlc-implement.md`: an `app_output` failure is fixed first.
- Test: `pnpm lr-run-flow flows/sdlc.yaml --check` exits 0, and an existing test that loads `flows/sdlc.yaml`, if there is one.
- Docs:
  - `docs/Lamproom/Agent Providers/Run Flow Reference.md` (#Project file, #Shell steps)
  - `docs/Lamproom/Flow Design/Step Kinds.md` and `Check Steps.md`
  - `docs/Lamproom/Projects/Project Check Command.md` and `Project Settings.md`
  - `docs/Lamproom/Flow Design/SDLC Flow.md`
  - `docs/Development.md` ("The flow designer")
  - `docs/Lamproom/Running Agent Work.md` (line 722)
  - `docs/Lamproom/Deferred Work.md`: delete "SDLC flow" item 5 and the Features bullet "SDLC flow, after your trial"

Background: R7 §F4d.

- [ ] **Step 1: Implement**, and run `--check` and `--mermaid` on the flow.
- [ ] **Step 2: Run** the full checks. Expected: PASS.
- [ ] **Step 3: Docs.** The listed notes, and the change line.
- [ ] **Step 4: Commit.** `feat(sdlc): the SDLC flow starts the app and checks its pages before the review`

---

## Part G: Wrap-up

### Task G1: What is left for Alex, and the handoff note

**Files:**
- Create: `docs/Lamproom/Deferred Answers Handoff.md`
- Modify:
  - `docs/Lamproom/Deferred Work.md`
  - `docs/Lamproom/Cost And Control/Draft Mode.md`
- Delete: `docs/superpowers/plans/2026-12-09-deferred-answers-changes.md`, once its lines are in the handoff note
- Read:
  - the SDD ledger, `.superpowers/sdd/2026-12-09-deferred-answers/progress.md`: every `Ruling:` line;
  - `docs/Lamproom/Deferred Fixes Handoff.md`, for the shape.

**The handoff note** has these sections:
- **What changed for you:** the change lines, grouped by area, in plain words. This is the seed of the user documentation Alex will write.
- **Calls made without asking:** every ruling from the plan and the ledger, each with why and what it costs if wrong.
- **How it was checked:** the test counts, the browser checks, and what was not run.
- **Left for later:** links to the Deferred Work entries.

**Deferred Work:**
- "Questions for Alex" keeps only what still waits on Alex, each explained in plain words like the questions before:
  - **Q10** is answered: draft mode stays until Alex says it ends. Record that in `Draft Mode.md` and in "Draft mode", and delete the question.
  - **Q11 becomes a discussion item:** third-party notices and the Claude Agent SDK's terms, to be talked through together with how Lamproom will make money.
  - **Q22 becomes a discussion item:** which kinds of apps the SDLC flow builds beyond Node (Python, Rust and others), and which commands each needs.
  - **A new question: a fence around Trusted agents on macOS.**
    - What it is: `sandbox-exec` around Trusted agents, so they can't write Lamproom's runs folder or read its key.
    - What it costs: it breaks tools that sandbox themselves, and Windows has nothing like it.
    - Why ask: it is the one way to stop a Trusted agent answering for you (R6 design D, size M).
  - Any question a ruling raised that only Alex can settle.
- Add a section "Deferred answers review", shaped like "Deferred fixes review":
  - **Rulings to review:** every ruling in the ledger and the plan, numbered.
  - **Checks no one has run:** collected from the tasks.
  - **Worth knowing:** what a later session should know, such as the `feature/remove-project-purge` follow-up (`lr-project remove --purge`).
- Check that every question Alex answered on 2026-12-09 is gone from "Questions for Alex", or rewritten as one of the items above.

- [ ] **Step 1: Write** the handoff note, and fold in the changes file.
- [ ] **Step 2: Rewrite** "Questions for Alex", and add the review section.
- [ ] **Step 3: Run** `pnpm test:app`, because `/docs` renders `Running Agent Work.md`, and check every `[[link]]` you added against an existing note or heading.
- [ ] **Step 4: Commit.** `docs: what changed with Alex's answers, the calls made, and what still waits on him`
