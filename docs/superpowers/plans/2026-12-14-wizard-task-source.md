# Wizard Task Source Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The New Project Wizard gets a **Tasks** step (Type → Source → Repository → **Tasks** → Settings → Clone) that picks the project's one task source from the providers set up in app settings, runs the first import right after the clone, syncs Jira by hand or on a schedule, and asks the user to delete an imported Markdown backlog file through a note that lives on the project, not the wizard. The project's settings get a **Task source** page to switch source, import again, or sync Jira now.

**Architecture:** The wizard sends its choice (`TaskChoice`) with the clone. After the clone registers the project, the clone route's after-clone hook saves the source in SQLite (`task_sources`) and starts the first import, before the knowledge build and the analysis. A finished Markdown import from a named file raises a `project_notices` row, which the project page, the board, the Inbox and the wizard all show until the user dismisses it. A server-side scheduler started from `instrumentation-node.ts` runs due Jira syncs.

**Tech Stack:** Next.js 16 app (`app/`), pnpm workspace packages (`packages/cli`, `packages/adapters`), SQLite via Drizzle, zod, TanStack Query and Pacer, shadcn/ui, lucide-react, `node --test`.

**Spec:** `docs/mockups/new-project-task-source.html` (open it in a browser; switches `?jira=off`, `?task=markdown`, `?task=local`, `?task=done`, `?task=closed`), its entry in `docs/mockups/README.md`, and Alex's decisions below.

## Where to work

- **Worktree:** `/Users/alex/projects/personal/flowboard/flowboard_v3/.claude/worktrees/wizard-task-provider`
- **Branch:** `feature/wizard-task-provider` (cut from `dev` 14ccbb0; holds the mockup commits). Do not create another worktree or branch. Run every command from the worktree root. Do not merge into `dev` or push; Alex decides that.
- Before Task 1, run `pnpm install` in the worktree if `node_modules` is missing.

## Alex's decisions (2026-12-14)

- One task source per project at a time. Only providers set up in app settings can be picked; one that is not set up stays in the list, greyed out, so the user knows to set it up.
- **Jira** works from a JQL query and syncs automatically (every 15 min, every hour, once a day) or by hand.
- **Markdown backlog** is imported once and never synced. The file is in the repo (path, default `BACKLOG.md`, any file can be picked) or anywhere on this machine. Once it is imported, the user is told to delete the file themselves; Lamproom never touches it.
- **Define the task source later** is an option (tasks by hand until then).
- Switching source, importing again, or importing from another source happens in the project's settings → Task source (Task 10; no mockup, it reuses the wizard step). The project page's *Import from Jira* and *Import markdown* buttons go. Tasks already on the board are never archived or deleted by a switch.
- The wizard can be closed while the clone and the knowledge build run, so the delete-the-file note must not live only in the wizard.

## Global Constraints

- Call the product **Lamproom** in code, docs and UI text, never FlowBoard.
- New project data goes in SQLite through Drizzle (`packages/cli/src/schema.ts`), then `pnpm db:generate --name task-sources` writes the migration into `packages/cli/drizzle/`.
- UI from shadcn/ui components in `components/ui/` (add a missing one with `pnpm dlx shadcn@latest add <name>`); icons from `lucide-react` only; TanStack Query for server data, Pacer for debounce.
- The house design: light only, zero border-radius, hairlines not shadows; `--wait` (ochre) is the one colour for "wants you"; follow the existing wizard's classes (`app/projects/wizard/wizard.tsx`).
- Every new API route starts with `const no = refused(request); if (no) return no;` like its neighbours.
- No secrets in logs: Jira errors go through `redactJiraTokens` as in `app/api/import/jira/route.ts`.
- A backlog is at most `MAX_BACKLOG_BYTES` (256 KB, `packages/cli/src/backlog-import.ts`).
- Copy is quoted verbatim in the tasks below; use it as written (curly apostrophes included).
- Checks before each commit: `pnpm typecheck:packages`, `pnpm test:packages`, `pnpm test:app`, `pnpm lint`. Never run `pnpm test:live`.

## Review Focus

1. **The dialog closed mid-clone:** the first import and the delete-the-file note still happen, because both run server-side from the clone hook, not the client. Pinned by Task 5's `applyTaskChoice` tests (no client involved) and Task 2's notice-on-finish tests.
2. **Jira disconnected between picking it and cloning:** the import fails with a said line in the clone log (`-- import not started: …`); the clone and project still succeed, and the source row stays so a later sync can work. Pinned in Task 5.
3. **A scheduled sync that keeps failing** (expired token, bad JQL) must not retry every minute: `lastSyncAt` is set before the import starts. Pinned in Task 6.
4. **Path tricks in the repo file:** `../secrets.md`, `/etc/x.md`, `~/x.md` and a symlink out of the repo are refused (`mdPathProblem`, and `textOf` already checks the real path). Pinned in Tasks 3 and 7.
5. **A pasted or uploaded backlog with no file name** raises no notice; a failed import raises none either. Pinned in Task 2.

---

### Task 1: Store the task source and project notices

**Files:**
- Modify: `packages/cli/src/schema.ts` (two tables; update the header comment's table count)
- Create: `packages/cli/src/task-sources.ts`, `packages/cli/src/notices.ts`
- Modify: `packages/cli/src/storage.ts` (`forgetProjectRows` deletes both tables' rows too)
- Create: `packages/cli/drizzle/0007_task-sources.sql` (generated)
- Test: `packages/cli/test/task-sources.test.ts`, `packages/cli/test/notices.test.ts`

**Interfaces:**
- Produces (`schema.ts`):
  - `taskSourcesTable` `task_sources`: `projectId` text PK, `kind` enum `['markdown','jira']`, `label` text not null (what the project shows: a path, a file name, a Jira key), `jql` text null, `sync` enum `['auto','manual']` null, `everyMin` integer null, `lastSyncAt` text null, `setAt` text not null.
  - `projectNoticesTable` `project_notices`: `id` text PK, `projectId` text not null, `kind` enum `['delete-backlog']`, `file` text not null, `location` enum `['repo','machine']`, `tasks` integer not null, `at` text not null; index `notices_by_project` on `projectId`.
- Produces (`task-sources.ts`):
  - `type Every = 15 | 60 | 1440` and `const EVERY: Record<Every, string> = { 15: 'every 15 min', 60: 'every hour', 1440: 'once a day' }`
  - `type TaskSource = { kind: 'markdown'; label: string } | { kind: 'jira'; label: string; jql: string; sync: 'auto' | 'manual'; everyMin: Every }`
  - `setTaskSource(db: LamproomDb, projectId: string, s: TaskSource, now: Date): void` — replaces the project's row; `lastSyncAt` resets to null.
  - `readTaskSource(db: LamproomDb, projectId: string): (TaskSource & { lastSyncAt: string | null }) | undefined` — a Markdown row comes back as `{ kind, label, lastSyncAt }`, without the Jira fields.
  - `dueJiraSyncs(db: LamproomDb, now: Date): { projectId: string; jql: string }[]` — rows with `kind 'jira'`, `sync 'auto'`, and `lastSyncAt` null or at least `everyMin` minutes before `now`.
  - `markSynced(db: LamproomDb, projectId: string, at: Date): void`
  - `clearTaskSource(db: LamproomDb, projectId: string): void` — the project has no source (Define later).
- Produces (`notices.ts`):
  - `interface Notice { id: string; projectId: string; kind: 'delete-backlog'; file: string; location: 'repo' | 'machine'; tasks: number; at: string }`
  - `addNotice(db: LamproomDb, n: Omit<Notice, 'id' | 'at'>, now?: Date): Notice` (id: `randomUUID()`)
  - `listNotices(db: LamproomDb, projectId?: string): Notice[]` — oldest first; every project's when `projectId` is omitted.
  - `dismissNotice(db: LamproomDb, projectId: string, id: string): boolean` — false when no such notice in that project.

- [ ] **Step 1: Write the failing tests** (open a temp db with `openDb(join(mkdtemp…, 'lamproom.db'))` as `backlog-import.test.ts` does)

```ts
test('a project has one task source: setting another replaces it', () => {
  setTaskSource(db, 'p1', { kind: 'markdown', label: 'BACKLOG.md' }, new Date('2026-12-14T10:00:00Z'));
  setTaskSource(db, 'p1', { kind: 'jira', label: 'ING', jql: 'project = ING AND statusCategory != Done', sync: 'auto', everyMin: 15 }, new Date('2026-12-14T11:00:00Z'));
  assert.deepEqual(readTaskSource(db, 'p1'), { kind: 'jira', label: 'ING', jql: 'project = ING AND statusCategory != Done', sync: 'auto', everyMin: 15, lastSyncAt: null });
  assert.equal(readTaskSource(db, 'nope'), undefined);
});

test('dueJiraSyncs: automatic Jira sources whose interval has passed, never manual or markdown', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  setTaskSource(db, 'fresh', { kind: 'jira', label: 'A', jql: 'project = A', sync: 'auto', everyMin: 15 }, now); // never synced: due
  setTaskSource(db, 'recent', { kind: 'jira', label: 'B', jql: 'project = B', sync: 'auto', everyMin: 15 }, now);
  markSynced(db, 'recent', new Date('2026-12-14T11:50:00Z')); // 10 min ago: not due
  setTaskSource(db, 'old', { kind: 'jira', label: 'C', jql: 'project = C', sync: 'auto', everyMin: 15 }, now);
  markSynced(db, 'old', new Date('2026-12-14T11:44:00Z')); // 16 min ago: due
  setTaskSource(db, 'byhand', { kind: 'jira', label: 'D', jql: 'project = D', sync: 'manual', everyMin: 15 }, now);
  setTaskSource(db, 'md', { kind: 'markdown', label: 'BACKLOG.md' }, now);
  assert.deepEqual(dueJiraSyncs(db, now).map((r) => r.projectId).sort(), ['fresh', 'old']);
});

test('notices: added, listed per project oldest first, dismissed only in their own project', () => {
  const a = addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file: 'planning/q1-backlog.md', location: 'repo', tasks: 31 }, new Date('2026-12-14T10:00:00Z'));
  addNotice(db, { projectId: 'p2', kind: 'delete-backlog', file: 'ingest-q1-plan.md', location: 'machine', tasks: 22 }, new Date('2026-12-14T11:00:00Z'));
  assert.deepEqual(listNotices(db, 'p1').map((n) => n.file), ['planning/q1-backlog.md']);
  assert.equal(listNotices(db).length, 2);
  assert.equal(dismissNotice(db, 'p2', a.id), false);
  assert.equal(dismissNotice(db, 'p1', a.id), true);
  assert.equal(listNotices(db, 'p1').length, 0);
});

test('forgetProjectRows removes the project’s task source and notices', () => { /* set both for p1, forget p1, read back undefined and [] */ });
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test packages/cli/test/task-sources.test.ts packages/cli/test/notices.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Add the tables to `schema.ts`, then run `pnpm db:generate --name task-sources`**

Expected: `packages/cli/drizzle/0007_task-sources.sql` with both `CREATE TABLE`s and the index.

- [ ] **Step 4: Implement `task-sources.ts`, `notices.ts` and the `forgetProjectRows` change**

`dueJiraSyncs` may filter in JS after selecting `kind = 'jira' AND sync = 'auto'` (a handful of rows).

- [ ] **Step 5: Run the tests to see them pass**

Run: `node --test packages/cli/test/task-sources.test.ts packages/cli/test/notices.test.ts packages/cli/test/storage.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/cli/src/schema.ts packages/cli/src/task-sources.ts packages/cli/src/notices.ts packages/cli/src/storage.ts packages/cli/drizzle packages/cli/test/task-sources.test.ts packages/cli/test/notices.test.ts
git commit -m "feat(cli): store a project's task source and its notices in SQLite"
```

---

### Task 2: A finished backlog import from a file raises the delete-the-file notice

**Files:**
- Modify: `packages/cli/src/backlog-import.ts`
- Modify: `app/api/import/markdown/route.ts` (accept `fileName`)
- Test: `packages/cli/test/backlog-import.test.ts`

**Interfaces:**
- Consumes: `addNotice` (Task 1).
- Produces:
  - `ImportInput` becomes `{ content?: string; path?: string; fileName?: string }`; `fileName` names the file `content` came from (a file on this machine) and is refused with `path` (`bad('send fileName only with content')`).
  - In `save()`, after `finishImport(…'done'…)`: `path` given → `addNotice(db, { projectId, kind: 'delete-backlog', file: input.path, location: 'repo', tasks: created + updated })`; else `fileName` given → same with `file: fileName, location: 'machine'`; else no notice. A failed import raises none.
  - `previewBacklog(text: string): { tasks: number; titles: string[] }` — `parseMarkdown(text, 'markdown')`; `titles` are the first three task titles.

- [ ] **Step 1: Write the failing tests** (reuse `setup`, `started`, `lookDone`, `BACKLOG` in the file)

```ts
test('an import from a repo path raises a delete-the-file notice once it is done', async () => {
  const { db, dataDir, runsDir, project } = await setup();
  await writeFile(join(project.repoPath, 'BACKLOG.md'), BACKLOG);
  const r = await startBacklogImport(db, dataDir, runsDir, project, { path: 'BACKLOG.md' }, { start: async () => ({ ok: false, error: 'locked' }), pollMs: 1 });
  assert.ok(r.ok); await r.finished;
  const row = getImport(db, r.importId)!;
  assert.deepEqual(listNotices(db, 'p1').map(({ file, location, tasks }) => ({ file, location, tasks })), [{ file: 'BACKLOG.md', location: 'repo', tasks: row.created + row.updated }]);
});
test('content with a fileName raises a notice for a file on this machine', /* { content: BACKLOG, fileName: 'ingest-q1-plan.md' } → location 'machine' */);
test('pasted content with no file name raises no notice', /* { content: BACKLOG } → listNotices empty */);
test('a failed import raises no notice', /* parser fallback on prose with the agent not starting → failed → listNotices empty */);
test('fileName with a path is refused', /* { path: 'BACKLOG.md', fileName: 'x.md' } → ok false, status 400 */);
test('previewBacklog counts what the parser reads and gives the first three titles', () => {
  assert.deepEqual(previewBacklog('## Add OAuth login\n\n## Fix flaky test\n'), { tasks: 2, titles: ['Add OAuth login', 'Fix flaky test'] });
  assert.equal(previewBacklog('Some prose with no headings or lists.').tasks, 0);
});
```

- [ ] **Step 2: Run to see them fail** — `node --test packages/cli/test/backlog-import.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement** the `ImportInput` change, the notice in `save()`, `previewBacklog`; in the route, `Input` becomes `z.strictObject({ content: z.string().optional(), path: z.string().optional(), fileName: z.string().max(255).optional() })` and its 400 text `'send { content, fileName? } or { path }'`.
- [ ] **Step 4: Run to see them pass** — same command; Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(import): a backlog imported from a file asks the user to delete it"`

---

### Task 3: The repo's Markdown files and a backlog preview, before the clone

**Files:**
- Modify: `packages/cli/src/github.ts`
- Create: `app/api/github/files/route.ts`, `app/api/backlog/preview/route.ts`
- Test: `packages/cli/test/github.test.ts`

**Interfaces:**
- Consumes: `previewBacklog`, `MAX_BACKLOG_BYTES` (Task 2); `REPO` from `clone.ts` (export it).
- Produces:
  - `ghMarkdownFiles(repo: string, branch: string, gh = 'gh'): Promise<{ ok: true; files: { path: string; sizeKb: number }[] } | { ok: false; error: string }>` — `gh api repos/<repo>/git/trees/<branch>?recursive=1`; blobs whose path ends in `.md` or `.markdown` (any case); `BACKLOG.md` at the root first, then by path; at most 500.
  - `ghFileText(repo: string, branch: string, path: string, gh = 'gh'): Promise<{ ok: true; text: string } | { ok: false; error: string }>` — `gh api -H "Accept: application/vnd.github.raw" repos/<repo>/contents/<path>?ref=<branch>`; refuses a file over `MAX_BACKLOG_BYTES` with `` `${path} is larger than 256 KB` ``.
  - Both refuse a bad `repo` (`REPO`), a `branch` that is not `/^[A-Za-z0-9._\/-]+$/` or contains `..`, and (for `ghFileText`) a path failing `MD_PATH` from Task 7 — define `MD_PATH` here in `github.ts` and have Task 7 import it: `export const MD_PATH = /^(?!.*(^|\/)\.\.(\/|$))[^/~\s][^\s]*\.(md|markdown)$/i`.
  - `GET /api/github/files?repo=&branch=` → `{ files }` or 400/502 `{ error }`.
  - `POST /api/backlog/preview` body `{ content }` or `{ repo, branch, path }` → `{ tasks, titles }`; 400 on a bad body or a file over 256 KB, 404 when GitHub has no such file.

- [ ] **Step 1: Write the failing tests** with `fakeGh` (as the other tests in `github.test.ts` do)

```ts
test('ghMarkdownFiles lists the markdown blobs, BACKLOG.md first', async () => {
  const tree = JSON.stringify({ tree: [
    { path: 'README.md', type: 'blob', size: 2048 }, { path: 'docs', type: 'tree' }, { path: 'docs/roadmap.md', type: 'blob', size: 900 },
    { path: 'BACKLOG.md', type: 'blob', size: 300 }, { path: 'src/app.py', type: 'blob', size: 10 }, { path: 'notes/Plan.MARKDOWN', type: 'blob', size: 10 },
  ] });
  const gh = fakeGh({ 'api repos/clearcloud-labs/ingest-pipeline/git/trees/develop?recursive=1': `echo '${tree}'` });
  const r = await ghMarkdownFiles('clearcloud-labs/ingest-pipeline', 'develop', gh);
  assert.deepEqual(r.ok && r.files.map((f) => f.path), ['BACKLOG.md', 'README.md', 'docs/roadmap.md', 'notes/Plan.MARKDOWN']);
});
test('ghFileText refuses paths outside the repo and bad branches before calling gh', async () => {
  for (const path of ['../secrets.md', '/etc/x.md', '~/x.md', 'docs/../../x.md', 'notes.txt']) assert.equal((await ghFileText('a/b', 'main', path, 'false')).ok, false);
  assert.equal((await ghFileText('a/b', 'main..x', 'BACKLOG.md', 'false')).ok, false);
});
```

- [ ] **Step 2: Run to see them fail** — `node --test packages/cli/test/github.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement** both functions (reuse the file's `runAsync` and `why`) and the two routes (zod bodies; `await connection()` first like `app/api/github/repos/route.ts`).
- [ ] **Step 4: Run to see them pass** — same command; Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(github): list a repo's markdown files and preview a backlog before cloning"`

---

### Task 4: Jira projects, a query's issue count, and one way to start a Jira import

**Files:**
- Modify: `packages/adapters/src/ticket/jira/rest-transport.ts` (export `jiraBase(cloudId: string): string`, the base URL it already computes)
- Create: `packages/adapters/src/ticket/jira/rest-meta.ts` (export from `packages/adapters/src/index.ts`)
- Modify: `app/api/jira/_lib.ts` (export `restOptionsOf(cred: JiraCredential): RestTransportOptions`; `buildJiraTransport` uses it)
- Create: `app/api/jira/intake.ts`, `app/api/jira/projects/route.ts`, `app/api/jira/count/route.ts`
- Modify: `app/api/import/jira/route.ts` (calls `startJiraIntake`)
- Test: `packages/adapters/test/jira-rest-meta.test.ts`

**Interfaces:**
- Produces:
  - `jiraProjects(o: RestTransportOptions): Promise<{ key: string; name: string }[]>` — `GET {base}/rest/api/3/project/search?maxResults=100&orderBy=name`, mapping `values[]`; throws with the status on a non-2xx.
  - `jiraCount(o: RestTransportOptions, jql: string): Promise<{ ok: true; count: number } | { ok: false; error: string }>` — `POST {base}/rest/api/3/search/approximate-count` with `{ jql }`; a 400 gives `ok: false` with Jira's `errorMessages[0]` (or `'Jira can’t read this query'`).
  - `startJiraIntake(projectId: string, jql: string): Promise<{ ok: true; importId: string; reused: boolean } | { ok: false; status: 400 | 401 | 404; error: string }>` — the body of today's import route moved here unchanged (credential check, OAuth refresh, dedup via `runningImports`, `startIntake`, redaction). The route keeps only parsing `?project=&jql=` (falling back to `settings.defaultJql`) and calls it.
  - `GET /api/jira/projects` → `{ projects }`; 400 `{ error: 'Jira is not connected' }` with no credential.
  - `GET /api/jira/count?jql=` → `{ count }` or 400 `{ error }`.

- [ ] **Step 1: Write the failing tests** with a stub `fetchFn`

```ts
test('jiraProjects maps the project search, through the gateway for an OAuth cloud id', async () => {
  let url = '';
  const fetchFn = (async (u: string) => { url = u; return new Response(JSON.stringify({ values: [{ key: 'ING', name: 'Ingest pipeline' }, { key: 'OPS', name: 'Operations' }] })); }) as typeof fetch;
  const r = await jiraProjects({ cloudId: 'cdcc7ae5-01a2-43f7-a1fa-83290443d4bb', authorization: 'Bearer x', fetchFn });
  assert.deepEqual(r, [{ key: 'ING', name: 'Ingest pipeline' }, { key: 'OPS', name: 'Operations' }]);
  assert.match(url, /^https:\/\/api\.atlassian\.com\/ex\/jira\/cdcc7ae5-.*\/rest\/api\/3\/project\/search\?maxResults=100/);
});
test('jiraCount gives the count, or Jira’s own error for a query it cannot read', async () => {
  const ok = (async () => new Response(JSON.stringify({ count: 38 }))) as typeof fetch;
  assert.deepEqual(await jiraCount({ cloudId: 'acme.atlassian.net', authorization: 'Basic x', fetchFn: ok }, 'project = ING'), { ok: true, count: 38 });
  const bad = (async () => new Response(JSON.stringify({ errorMessages: ["Field 'statsCategory' does not exist."] }), { status: 400 })) as typeof fetch;
  assert.deepEqual(await jiraCount({ cloudId: 'acme.atlassian.net', authorization: 'Basic x', fetchFn: bad }, 'statsCategory = Done'), { ok: false, error: "Field 'statsCategory' does not exist." });
});
```

- [ ] **Step 2: Run to see them fail** — `node --test packages/adapters/test/jira-rest-meta.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement** `jiraBase`, `rest-meta.ts`, `restOptionsOf`, `startJiraIntake` (moved, not rewritten), the slimmed import route and the two routes (each refreshes the credential with `ensureFreshCredential` first, as preview does, and redacts errors).
- [ ] **Step 4: Run** `node --test packages/adapters/test/jira-rest-meta.test.ts packages/adapters/test/jira-provider.test.ts` and `pnpm test:app`; Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(jira): list projects, count a query, and start an import from one place"`

---

### Task 5: The clone carries the task choice and runs the first import

**Files:**
- Modify: `packages/cli/src/task-sources.ts` (the choice type, its schema, its log text)
- Modify: `packages/cli/src/clone.ts` (`CloneInput.tasks`, validation, one log line)
- Create: `app/api/projects/task-choice.ts` (shared by the clone route and Task 10's route)
- Modify: `app/api/projects/clone/route.ts`
- Test: `packages/cli/test/clone.test.ts`, `app/api/projects/task-choice.test.ts`

**Interfaces:**
- Consumes: `setTaskSource`, `markSynced`, `EVERY`, `Every` (Task 1); `startBacklogImport`, `ImportInput` (Task 2); `startJiraIntake` (Task 4).
- Produces (`task-sources.ts`):
  - `type TaskChoice = { kind: 'later' } | { kind: 'markdown'; path: string } | { kind: 'markdown'; fileName: string; content: string } | { kind: 'jira'; jiraProject: string; jql: string; sync: 'auto' | 'manual'; everyMin: Every; importNow: boolean }`
  - `TaskChoiceSchema` (zod; `path` must pass `MD_PATH` from `github.ts`, `content` at most 256 KB, `jql` non-blank, `everyMin` one of 15/60/1440).
  - `describeChoice(c: TaskChoice): string` — `later` → `'defined later; tasks by hand until then'`; repo file → `` `Markdown backlog · ${path} · imported once` ``; machine file → `` `Markdown file · ${fileName} from this machine · imported once` ``; Jira → `` `Jira · ${jiraProject} · ${jql} · ${sync === 'auto' ? `synced ${EVERY[everyMin]}` : 'synced by hand'}` ``.
- Produces (`clone.ts`): `CloneInput` gains `tasks: TaskChoice`; `startClone` refuses one failing `TaskChoiceSchema` with 400 `` `tasks: ${issue message}` ``; after the `registered at` line it adds `` `-- task source: ${describeChoice(input.tasks)}` ``.
- Produces (`task-choice.ts`):
  - `interface TaskChoiceDeps { db: LamproomDb; markdown: (p: Project, input: ImportInput) => Promise<BacklogImportStarted>; jira: (projectId: string, jql: string) => ReturnType<typeof startJiraIntake> }`
  - `applyTaskChoice(p: Project, c: TaskChoice, say: (line: string) => void, deps: TaskChoiceDeps, now?: Date): Promise<{ importId?: string }>` — never throws; `importId` when an import started:
    - `later`: `clearTaskSource`; nothing imported or said.
    - repo file: `setTaskSource({ kind: 'markdown', label: path })`, then `markdown(p, { path })`.
    - machine file: `setTaskSource({ kind: 'markdown', label: fileName })`, then `markdown(p, { content, fileName })`.
    - Jira: `setTaskSource({ kind: 'jira', label: jiraProject, jql, sync, everyMin })`; when `sync === 'auto' || importNow`, `markSynced(now)` then `jira(p.id, jql)`.
    - Says `` `-- import started: ${what} (import ${importId})` `` or `` `-- import not started: ${error}` `` (`what` = the path, the file name, or `` `Jira ${jiraProject}` ``). Only the start is awaited, not the import's end.
- The route's `Clone` zod object gains `tasks: TaskChoiceSchema`, and its hook becomes `(p, say) => applyTaskChoice(p, input.data.tasks, say, deps).then(() => buildThenAnalyse(dataDir(), runsDir(), p, say))`, with `deps = { db: openDb(join(dataDir(), 'lamproom.db')), markdown: (p, i) => startBacklogImport(deps.db, dataDir(), runsDir(), p, i), jira: startJiraIntake }`. The 400 text lists `tasks`.

- [ ] **Step 1: Write the failing tests**

`clone.test.ts`: the file's `input()` helper gets `tasks: { kind: 'later' }` as a default, so the existing tests keep passing; add one that a `{ kind: 'markdown', path: '../x.md' }` choice is refused with 400 and a message starting `tasks:`, and one that a good clone's lines include `-- task source: defined later; tasks by hand until then`.

`task-choice.test.ts` (stub deps that record their calls; a temp db):
```ts
test('a repo backlog: saved as the source, imported by path, and said', async () => {
  const lines: string[] = [];
  const r = await applyTaskChoice(project, { kind: 'markdown', path: 'planning/q1-backlog.md' }, (l) => lines.push(l), deps);
  assert.deepEqual(r, { importId: 'imp-1' });
  assert.deepEqual(calls.markdown, [{ path: 'planning/q1-backlog.md' }]);
  assert.deepEqual(readTaskSource(db, project.id), { kind: 'markdown', label: 'planning/q1-backlog.md', lastSyncAt: null });
  assert.deepEqual(lines, ['-- import started: planning/q1-backlog.md (import imp-1)']);
});
test('a file on this machine is imported from its content with its name', /* calls.markdown == [{ content, fileName: 'ingest-q1-plan.md' }], label 'ingest-q1-plan.md' */);
test('Jira on a schedule: saved, marked synced, imported', /* calls.jira == [['p1', 'project = ING AND statusCategory != Done']], lastSyncAt == now.toISOString() */);
test('Jira by hand without importNow: saved, not imported', /* calls.jira empty, lastSyncAt null */);
test('a Jira import that cannot start is said; the source stays', /* jira stub → { ok: false, status: 400, error: 'no Jira credentials configured' }; lines == ['-- import not started: no Jira credentials configured']; readTaskSource kind 'jira' */);
test('later: a saved source is cleared, nothing imported, nothing said', /* setTaskSource markdown first; applyTaskChoice later → readTaskSource undefined, no calls, no lines, r == {} */);
```

- [ ] **Step 2: Run to see them fail** — `node --test packages/cli/test/clone.test.ts app/api/projects/task-choice.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement** the type, schema, `describeChoice`, the `clone.ts` change, `task-choice.ts`, and the route change.
- [ ] **Step 4: Run to see them pass** — same command; Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(clone): save the task source and run its first import after the clone"`

---

### Task 6: Scheduled Jira syncs

**Files:**
- Create: `app/api/jira/sync.ts`
- Modify: `instrumentation-node.ts` (start it after `startEscalation`; add it to the header comment)
- Test: `app/api/jira/sync.test.ts`

**Interfaces:**
- Consumes: `dueJiraSyncs`, `markSynced` (Task 1); `startJiraIntake` (Task 4).
- Produces:
  - `jiraSyncPass(db: LamproomDb, now: Date, start: typeof startJiraIntake, log?: (line: string) => void): Promise<void>` — for each due row: `markSynced(now)` **first** (a failing source waits its interval instead of retrying every pass), then `start(projectId, jql)`; logs `` `-- jira sync: ${projectId}: import ${importId}` `` or `` `-- jira sync: ${projectId}: not started: ${error}` ``.
  - `startJiraSync(dataDir: string, everyMs = 60_000): NodeJS.Timeout` — once per process (`globalThis.__lrJiraSync`, like `startScheduler` in `knowledge-run.ts`), skips a pass while one is running, `unref()`s the timer.

- [ ] **Step 1: Write the failing tests**

```ts
test('a due source is marked synced, then imported', /* set auto jira row for p1; pass with a stub start → stub called with ('p1', jql); readTaskSource(p1).lastSyncAt == now */);
test('a source whose import cannot start is still marked, so it waits its interval', /* stub returns ok:false; lastSyncAt == now; a second pass at now + 1 min calls start no more */);
test('a source that is not due is left alone', /* markSynced 5 min ago with everyMin 15 → stub not called */);
```

- [ ] **Step 2: Run to see them fail** — `node --test app/api/jira/sync.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement** `sync.ts` and the `instrumentation-node.ts` line (inside the existing `step(...)` helper so a failure cannot stop the server starting).
- [ ] **Step 4: Run to see them pass** — same command; Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(jira): sync automatic task sources on their schedule"`

---

### Task 7: The Tasks step's rules, without React

**Files:**
- Create: `app/projects/wizard/tasks-model.ts`
- Test: `app/projects/wizard/tasks-model.test.ts`

**Interfaces:**
- Consumes: `TaskChoice`, `Every` (Task 5); `MD_PATH` (Task 3); `slugify` from `packages/cli/src/slug.ts`.
- Produces:
  - `interface TaskDraft { kind?: 'jira' | 'markdown' | 'later'; jira: { key: string; jql: string; sync: 'auto' | 'manual'; everyMin: Every; importNow: boolean }; md: { where: 'repo' | 'machine'; path: string; file?: { name: string; content: string; tasks: number; titles: string[] } } }`
  - `freshTaskDraft(): TaskDraft` — `kind` undefined; `jira { key: '', jql: '', sync: 'auto', everyMin: 15, importNow: true }`; `md { where: 'repo', path: 'BACKLOG.md' }`.
  - `defaultJql(key: string): string` → `` `project = ${key} AND statusCategory != Done` ``
  - `jiraGuess(projects: { key: string; name: string }[], repoName: string): { key: string; name: string } | undefined` — the project whose `slugify(name)` equals `slugify(repoName)`.
  - `mdPathProblem(path: string): string` — `''` or `'a path inside the repo ending in .md, like BACKLOG.md or docs/backlog.md'`.
  - `type JqlState = 'ok' | 'checking' | 'bad' | 'empty'` (`empty`: the query matches no issues; allowed).
  - `tasksProblem(d: TaskDraft, x: { jiraConnected: boolean; repoFiles?: string[]; jql: JqlState }): string` — `''` when Continue may go, else the footer hint, checked in this order: no kind → `'pick one'`; Jira not connected → `'Jira is not connected any more'`; Jira with no key → `'pick a Jira project'`; `jql` `'checking'` → `'asking Jira…'`; `'bad'` or blank → `'fix the query'`; repo file failing `mdPathProblem` or not in `repoFiles` (when `repoFiles` is known) → `'pick a file that is in the repo'`; machine with no file → `'choose a file'`.
  - `toChoice(d: TaskDraft): TaskChoice` (`later` when `kind` is `'later'`).
  - `railText(d: TaskDraft): string` — `` `Jira · ${key}` `` | the path | the file's name | `'later'`.

- [ ] **Step 1: Write the failing tests** — one per rule above, with these values:

```ts
assert.equal(jiraGuess([{ key: 'PRT', name: 'Partner portal' }, { key: 'ING', name: 'Ingest pipeline' }], 'ingest-pipeline')?.key, 'ING');
assert.equal(jiraGuess([{ key: 'OPS', name: 'Operations' }], 'ingest-pipeline'), undefined);
for (const p of ['BACKLOG.md', 'docs/roadmap.md', 'notes/Plan.MARKDOWN']) assert.equal(mdPathProblem(p), '');
for (const p of ['../x.md', '/etc/x.md', '~/x.md', 'docs/../../x.md', 'notes.txt', '']) assert.notEqual(mdPathProblem(p), '');
const repo = { ...freshTaskDraft(), kind: 'markdown' as const };
assert.equal(tasksProblem(repo, { jiraConnected: true, repoFiles: ['README.md'], jql: 'ok' }), 'pick a file that is in the repo');
assert.equal(tasksProblem({ ...repo, md: { where: 'machine', path: 'BACKLOG.md' } }, { jiraConnected: true, jql: 'ok' }), 'choose a file');
const jira = { ...freshTaskDraft(), kind: 'jira' as const, jira: { ...freshTaskDraft().jira, key: 'ING', jql: defaultJql('ING') } };
assert.equal(tasksProblem(jira, { jiraConnected: false, jql: 'ok' }), 'Jira is not connected any more');
assert.equal(tasksProblem(jira, { jiraConnected: true, jql: 'empty' }), '');
assert.deepEqual(toChoice(jira), { kind: 'jira', jiraProject: 'ING', jql: 'project = ING AND statusCategory != Done', sync: 'auto', everyMin: 15, importNow: true });
```

- [ ] **Step 2: Run to see them fail** — `node --test app/projects/wizard/tasks-model.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement `tasks-model.ts`.**
- [ ] **Step 4: Run to see them pass** — same command; Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(wizard): the Tasks step's rules"`

---

### Task 8: The Tasks step in the wizard

**Files:**
- Create: `app/projects/wizard/tasks-step.tsx`
- Modify: `app/projects/wizard/wizard.tsx`, `app/projects/wizard/finish.tsx`, `app/projects/api.ts`, `packages/cli/src/clone.ts` type export only if `api.ts` needs it

**Interfaces:**
- Consumes: Task 7's model; the routes from Tasks 3 and 4; `jiraStatusQuery` (exists in `api.ts`).
- Produces (`api.ts`): `jiraProjectsQuery` (`['jira', 'projects']`, enabled only when Jira is connected), `jiraCountQuery(jql)` (`['jira', 'count', jql]`, `retry: false`), `repoMarkdownFilesQuery(repo, branch)` (`['github', 'files', repo, branch]`, `staleTime: 60_000`), `previewBacklog(body: { content: string } | { repo: string; branch: string; path: string })`. `CloneInput` sent by `startClone` gains `tasks: TaskChoice`.
- Produces (`tasks-step.tsx`), written so Task 10 reuses it for a project that already exists:
  - `interface RepoFiles { name: string; branch: string | null; files?: { path: string; sizeKb: number }[]; preview: (path: string) => Promise<{ tasks: number; titles: string[] }> }` — the wizard fills it from `repoMarkdownFilesQuery` and `previewBacklog({ repo, branch, path })`.
  - `TasksStep({ draft, onChange, repo, mode }: { draft: TaskDraft; onChange: (d: TaskDraft) => void; repo: RepoFiles; mode: 'wizard' | 'settings' }): ReactNode` — `settings` drops the heading and intro (the page has its own) and the Markdown note's last sentence (`To import again, …`), and says `Imported once, now, and never synced.` instead of `Imported once, right after the clone, and never synced.`
  - `useTasksFacts(draft: TaskDraft, repo: RepoFiles): { jiraConnected: boolean; repoFiles?: string[]; jql: JqlState }` — `tasksProblem`'s inputs, for the wizard's footer and Task 10's button.

**What changes in `wizard.tsx`:**
- `STEPS = ['Type', 'Source', 'Repository', 'Tasks', 'Settings', 'Clone']`; add `const TASKS = 3, SETTINGS = 4, CLONE = 5` and replace every literal settings index (`step === 3`, `go(3, …)`, `i === 3`, `st.reached >= 3`, `step > 3`) with `SETTINGS`; `Frame`'s label becomes `` `step ${step + 1} of ${STEPS.length}` ``; `finish.tsx`'s `Frame step={4}` becomes `CLONE` and its `onGo(3, …)` becomes `onGo(SETTINGS, …)`.
- `WizardState` gains `tasks: TaskDraft` (`FRESH` uses `freshTaskDraft()`); picking a different repo resets `tasks` to `freshTaskDraft()` (keeping `reached ≤ 3`, as today).
- `canLeave` at `TASKS` is `tasksProblem(...) === ''`; the rail's `railSub` at `TASKS` is `railText(st.tasks)` once a kind is picked; the rail marks Tasks bad (the existing `bad` style) when `st.reached > TASKS` and `tasksProblem` is not `''`.
- The Tasks footer: Back, the hint (`tasksProblem`'s text, or `'switch or import again later in the project’s settings → Task source'` when it is `''`; in `text-wait` when it is the Jira one), Continue.
- When entering the Tasks step with Jira connected and no kind picked yet, nothing is preselected. When Jira is picked and `jira.key` is empty, preselect `jiraGuess(...)` and set `jql` to `defaultJql(key)`.

**The step's copy and layout (`tasks-step.tsx`), from the mockup:**
- Heading `Where do this project’s tasks come from?`; intro `Pick one to start with. Only the ones set up in app settings can be picked. Later, the project’s settings → Task source imports again or from another source; tasks already on the board stay until you delete them.`
- A list of rows, built like the Source step's rows (buttons with `aria-pressed`), in this order:
  - **Jira** — `A Jira project’s issues, as tasks on the board.`; right side `connected · {siteName or baseUrl host or email}` in `text-run`. Not connected: the row is greyed out and hatched (not pickable), its right side `not set up` in `text-wait` (or `disconnected` if it was the picked one), and under it: `Connect Jira in app settings → Connections → Task providers, with OAuth or an API token. It opens in a new tab; what you picked here stays.` (or, when picked: `Jira stopped accepting Lamproom’s connection. Reconnect it in app settings, or pick another source.`), a button `Open Jira settings` with lucide `ExternalLink` opening `/settings/connections/tasks/jira` in a new tab, and `Check again` (refetches `jiraStatusQuery`; while fetching, `Checking…`).
  - **Markdown backlog** — `A backlog file, in this repository or on this machine. Importing again updates the tasks instead of adding copies.`; right side `nothing to set up`.
  - **Define the task source later** — `Start with tasks you make by hand on the board; pick a source in the project’s settings when you are ready.`
  - A last line: the `coming soon` tag, then `GitHub Issues, Linear, Webhook`.
- Under the picked Jira row: label `Jira project`, a list of `jiraProjectsQuery`'s projects with the `jiraGuess` one first and tagged `matches the repo`; label `which issues · JQL`, an `Input` whose value is checked through `jiraCountQuery` after a 600 ms Pacer debounce (`useDebouncedValue` from `@tanstack/react-pacer`); under it `asking Jira…`, or `{count} issues match`, or in `text-wait` `matches no issues in {key}: the board starts empty`, or in `text-fail` the Jira error (fallback `Jira can’t read this query. Check the field names and the quotes.`). Label `sync`: a `ToggleGroup` `automatically` / `by hand`; with automatically, a second `ToggleGroup` `every 15 min` / `every hour` / `once a day` and the note `The first sync runs right after the clone. Each sync brings in new issues and updates changed ones; tasks are never deleted because an issue left the query.`; with by hand, a `Checkbox` `import them right after the clone; after that, sync from the project’s settings → Task source`. Last, `Jira statuses are matched to the board’s by name; the project’s Types page flags the ones Jira is missing.`
- Under the picked Markdown row: label `the file is`, a `ToggleGroup` `in {repo name}` / `on this machine`.
  - In the repo: label `backlog file, in {repo name}`, an `Input` (placeholder `BACKLOG.md`); under it the `mdPathProblem` text in `text-fail`, or when the path is not among the repo's files, in `text-fail`: `not on {branch}, so there is nothing to import: pick one of its files below, or a file on this machine`, or (from `previewBacklog` on the picked path) `{n} tasks · imported right after the clone` / `no headings or lists the parser reads · the importer agent reads it after the clone, a few cents on haiku`. Then label `markdown files on {branch} · {count}` and a scrolling list (max-height ~168px) of `repoMarkdownFilesQuery`'s files: folder part muted, file name, size; clicking sets the path.
  - On this machine: label `markdown file`, a button `Choose a file…` (`Choose another file…` once chosen) wired to a hidden `<input type="file" accept=".md,.markdown,text/markdown">`; read with `file.text()`; over 256 KB → `text-fail` `{name} is larger than 256 KB`; else `previewBacklog({ content })` and show `{name} · {kb} KB` and `{n} tasks: {first titles joined by ' · '}{' …' when more}` or `no headings or lists the parser reads · the importer agent reads it, a few cents on haiku`.
  - Both end with: `Imported once, right after the clone, and never synced. Once it is imported, delete the file yourself: from then on the board is the only list of tasks. To import again, or from another file, use the project’s settings → Task source.` (the repo variant starts with `Each ## heading or list item becomes a task; {#id .story parent=…} after it sets its key, type and parent. `)
- A repo with no default branch (`GhRepo.defaultBranch` null: an empty repo) has no file list; its Markdown option then shows the not-on-branch line with `the default branch`.
- `finish.tsx`: a review row `tasks` after `flows`, value `describeChoice(toChoice(st.tasks))`, edit → `onGo(TASKS)`, in `caution` style when `tasksProblem` is not `''`; Clone is disabled while it is not `''`; `startClone` sends `tasks: toChoice(st.tasks)`.

- [ ] **Step 1: Implement** `api.ts` additions, `tasks-step.tsx`, and the `wizard.tsx` / `finish.tsx` changes.
- [ ] **Step 2: Run** `pnpm typecheck:packages && pnpm test:app && pnpm lint`; Expected: PASS.
- [ ] **Step 3: Look at it** — `pnpm dev`, open `/`, *New project*, pick a repo, and compare the Tasks step with `docs/mockups/new-project-task-source.html` side by side: Jira connected and not (disconnect it under `/settings/connections/tasks/jira`), a repo file that exists and one that does not, a file from this machine, Define later. Fix what differs from the mockup's layout or copy.
- [ ] **Step 4: Commit** — `git commit -m "feat(wizard): a Tasks step picks the project's task source"`

---

### Task 9: Notices on the project, the board, the Inbox and the wizard

**Files:**
- Modify: `packages/cli/src/projects.ts` (`ProjectView.notices: Notice[]`; `viewProjects` gets a `noticesOf: (id: string) => Notice[] = () => []` parameter after `knowledgeOf`)
- Modify: `app/api/projects/route.ts` (pass `(id) => listNotices(db, id)`)
- Create: `app/api/projects/[id]/notices/[notice]/route.ts` (`DELETE` → `{ ok: true }`, 404 when `dismissNotice` is false)
- Create: `app/projects/notices.tsx`
- Modify: `app/projects/project.tsx`, `app/projects/tasks-board.tsx`, `app/inbox/inbox.tsx`, `app/sidebar.tsx`, `app/projects/wizard/finish.tsx`, `app/projects/api.ts` (`dismissNotice(projectId, id)`)
- Test: `app/api/projects/[id]/notices/[notice]/route.test.ts` (in the style of `app/api/projects/[id]/route.test.ts`)

**Interfaces:**
- Consumes: `Notice`, `listNotices`, `dismissNotice` (Task 1).
- Produces: `ProjectNotices({ project, where }: { project: ProjectView; where: 'project' | 'inbox' | 'wizard' }): ReactNode` — one `--wait` box per notice (left rule `border-wait`, `bg-[var(--wait-soft)]`, `text-wait`, like `.warn` in the wizard), with an outline `Button` `I’ve deleted it` that calls `dismissNotice` and invalidates `['projects']` and `['rail', 'projects']`.
- Copy, exactly: `{prefix}{tasks} tasks were imported from it to the board, and the file won’t follow them. {how} Otherwise someone edits the old list and nothing happens.{suffix}` where `how` is `` `Delete ${file} from ${repo folder name} and commit that; Lamproom doesn’t change your files.` `` (location `repo`; `file` in bold) or `` `Delete ${file} from this machine; Lamproom only read it.` `` (location `machine`); `prefix` is `` `${project.name}: ` `` (bold) only in the Inbox; `suffix` is ` This note stays on the project and in your Inbox until you dismiss it, so you can close this dialog.` only in the wizard.
- Where it shows: the project page above its sections (`project.tsx`), the board above the columns (`tasks-board.tsx`), a **Notices** section at the top of the Inbox listing every project's notices (from `projectsQuery`; hidden when there are none), and in the wizard's clone view (cloning and done) for `job.project` once it is registered (look the project up in `projectsQuery` by id; the query already refetches every 10 s). The sidebar's Inbox count adds the total number of notices from `railProjects`.

- [ ] **Step 1: Write the failing route test**

```ts
test('DELETE dismisses the project’s notice, and 404s for another project’s', async () => {
  const n = addNotice(db, { projectId: 'p1', kind: 'delete-backlog', file: 'BACKLOG.md', location: 'repo', tasks: 3 });
  assert.equal((await del('p2', n.id)).status, 404);
  assert.equal((await del('p1', n.id)).status, 200);
  assert.deepEqual(listNotices(db, 'p1'), []);
});
```

- [ ] **Step 2: Run to see it fail** — `node --test "app/api/projects/[id]/notices/[notice]/route.test.ts"`; Expected: FAIL.
- [ ] **Step 3: Implement** the view field, the routes, `notices.tsx` and the five places that show it.
- [ ] **Step 4: Run** the route test, then `pnpm typecheck:packages && pnpm test:packages && pnpm test:app && pnpm lint`; Expected: PASS.
- [ ] **Step 5: Look at it** — `pnpm dev`: create a project from a repo with a `BACKLOG.md`, pick it, close the wizard while it clones; check the note reaches the project page, the board, the Inbox and the rail's count, and that `I’ve deleted it` clears it everywhere.
- [ ] **Step 6: Commit** — `git commit -m "feat(projects): the delete-the-backlog note lives on the project and in the Inbox"`

---

### Task 10: The project's settings → Task source

**Files:**
- Create: `app/p/[slug]/settings/tasks/page.tsx` (a static segment, so it wins over `[section]`; metadata title `Task source · Project settings · Lamproom`)
- Modify: `app/projects/project-settings.tsx` (a `Task source` section after General, lucide `ListTodo`, href `${base}/tasks`; export `ProjectTaskSource`)
- Create: `app/api/projects/[id]/task-source/route.ts`, `app/api/projects/[id]/markdown-files/route.ts`
- Modify: `app/api/backlog/preview/route.ts` (accept `{ projectId, path }`), `packages/cli/src/projects.ts` + `app/api/projects/route.ts` (`ProjectView.taskSource`), `app/projects/api.ts`, `app/projects/project.tsx` (remove the two import buttons)
- Delete: `app/projects/import-jira.tsx`, `app/projects/import-markdown.tsx` once nothing imports them (keep `importQuery` in `api.ts`)
- Test: `app/api/projects/[id]/task-source/route.test.ts`

**Interfaces:**
- Consumes: `applyTaskChoice`, `TaskChoiceSchema`, `describeChoice` (Task 5); `readTaskSource`, `EVERY` (Task 1); `TasksStep`, `RepoFiles`, `useTasksFacts` (Task 8); `freshTaskDraft`, `toChoice`, `tasksProblem` (Task 7); `listImports` (`storage.ts`); `ProjectNotices` (Task 9).
- Produces:
  - `ProjectView.taskSource: (TaskSource & { lastSyncAt: string | null }) | null` and `ProjectView.lastImport: Pick<ImportRow, 'state' | 'created' | 'updated' | 'error' | 'startedAt'> | null` (the newest row of `listImports(db, id, { limit: 1 })`), both added the same way Task 9 adds `notices`.
  - `PUT /api/projects/[id]/task-source` body `{ tasks: TaskChoice }` → runs `applyTaskChoice` with the same deps as the clone route and answers `{ importId?: string; lines: string[] }`; 400 on a bad body, 404 for no such project.
  - `GET /api/projects/[id]/markdown-files` → `{ files: { path, sizeKb }[] }` from `git ls-files -z -- '*.md' '*.markdown'` in the project's repo (`BACKLOG.md` first), sizes from `statSync`.
  - `POST /api/backlog/preview` also takes `{ projectId, path }`, read through `backlog-import.ts`'s `textOf` (so the in-the-repo check holds; export it).
  - `taskDraftOf(s: ProjectView['taskSource']): TaskDraft` in `tasks-model.ts` — the saved source back into a draft (Jira: key, jql, sync, everyMin, `importNow: false`; Markdown: `where: 'repo'`, `path: label`; none: `kind: 'later'`), with a test in `tasks-model.test.ts`.

**The page:**
- `Head` title `Task source`, text `Where this project’s tasks come from. Tasks already on the board stay when you switch; delete the ones you don’t want.`
- `ProjectNotices` for the project (`where: 'project'`).
- A **now** line: `Jira · {label} · {jql} · {synced every 15 min | synced by hand} · last synced {relative time | never}`, or `Markdown backlog · {label} · imported once`, or `Not defined yet: tasks are made by hand`; under it, from `p.lastImport`: `last import {relative time}: {created} new, {updated} updated` or `last import failed: {error}`.
- `TasksStep` in `settings` mode, starting from `taskDraftOf(p.taskSource)`, with `RepoFiles` from the two project routes above.
- One button, disabled while `tasksProblem` is not `''` (show its text beside it): Markdown → `Import {path or file name}`; Jira automatic → `Save and sync now`; Jira by hand → `Save` (and, when the saved source is this same Jira project, a second button `Sync now`, which sends the choice with `importNow: true`); Define later → `Save`. On success it invalidates `['projects']`; with an `importId` it shows that import's progress from `importQuery`: `importing…`, then `{created} new, {updated} updated`, or `import failed: {error}` in `text-fail`.

- [ ] **Step 1: Write the failing tests** (route test in the style of `app/api/projects/[id]/route.test.ts`; set `LAMPROOM_DATA_DIR` to a temp folder; Define later needs no import, so no stubs are needed)

```ts
test('PUT a source: saved, and Define later clears it', async () => {
  assert.equal((await put('p1', { tasks: { kind: 'jira', jiraProject: 'ING', jql: 'project = ING', sync: 'manual', everyMin: 60, importNow: false } })).status, 200);
  assert.equal(readTaskSource(db, 'p1')?.kind, 'jira');
  assert.equal((await put('p1', { tasks: { kind: 'later' } })).status, 200);
  assert.equal(readTaskSource(db, 'p1'), undefined);
});
test('PUT refuses a bad choice and an unknown project', async () => {
  assert.equal((await put('p1', { tasks: { kind: 'markdown', path: '../x.md' } })).status, 400);
  assert.equal((await put('nope', { tasks: { kind: 'later' } })).status, 404);
});
test('taskDraftOf turns the saved source back into a draft', /* in tasks-model.test.ts: Jira row → kind 'jira', key 'ING', importNow false; null → kind 'later' */);
```

- [ ] **Step 2: Run to see them fail** — `node --test "app/api/projects/[id]/task-source/route.test.ts" app/projects/wizard/tasks-model.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement** the routes, `taskSource` on the view, `taskDraftOf`, the page, and remove the project page's two import buttons and their files.
- [ ] **Step 4: Run** the tests, then `pnpm typecheck:packages && pnpm test:packages && pnpm test:app && pnpm lint`; Expected: PASS.
- [ ] **Step 5: Look at it** — `pnpm dev`, open a project's Settings → Task source: switch Markdown → Jira (the Markdown tasks stay on the board), import a repo file (the delete note appears), `Sync now` on a manual Jira source, Define later.
- [ ] **Step 6: Commit** — `git commit -m "feat(projects): a Task source page in the project's settings"`

---

### Task 11: Docs and leftovers

**Files:**
- Modify: `docs/Lamproom/Deferred Work.md` (a new section **Task source**)
- Modify: `docs/mockups/README.md` (the `new-project-task-source.html` entry: `**proposal**` → `**chosen, built**` with the date and branch)
- Modify: `docs/Lamproom/Unbuilt Features.md` if it lists a task-source step in the wizard (tick or delete it)

- [ ] **Step 1: Add to Deferred Work → Task source** (one line each):
  - The wizard's repo file list shows sizes, not each file's task count (the mockup shows counts; that needs one GitHub call per file).
  - The Jira project list shows no open-issue count per project (the mockup does), and lists at most 100 projects.
  - A notice is only raised for Markdown imports from a named file; Jira imports raise none.
- [ ] **Step 2: Update the two docs above.**
- [ ] **Step 3: Run** `pnpm lint`; Expected: PASS.
- [ ] **Step 4: Commit** — `git commit -m "docs: the wizard's task source step is built; leftovers in Deferred Work"`
