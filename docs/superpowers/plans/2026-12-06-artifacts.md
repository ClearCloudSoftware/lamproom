# Artifacts Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project's **Artifacts** page lists every artifact its runs wrote and opens one rendered, or two side by
side. The run page opens artifacts rendered too.

**Architecture:**
1. `packages/cli/src/flow-logs.ts` reads artifacts out of the run folders, as it does for the run page. A new
   `listArtifacts` returns a project's artifacts (run, producing step, its kind, size, mtime) and counts the runs whose
   artifacts are gone. `GET /api/projects/<id>/artifacts` serves it.
2. `app/runs/artifact-render.ts` turns agent-written markdown into HTML that is safe to set as `innerHTML`: a private
   `marked` instance whose `html`, `link` and `image` renderers allow nothing but markdown's own markup.
   `app/runs/artifact-text.tsx` shows it, formatted or raw, in the docs page's prose style.
3. A client page at `/p/<slug>/artifacts` (TanStack Query, shadcn) holds the open pair in `?a=&b=`. The rail's
   **Artifacts** slot becomes a link, and the run page uses the same viewer.

**Tech Stack:** Next.js 16 (app router, Cache Components), React 19, TanStack Query, shadcn/ui (`ToggleGroup`),
lucide-react, `marked` 16 (already installed), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-06-artifacts-design.md`. Read it first: it fixes what counts as a project's
run, the order, and the rendering rules this plan tests.

**Setup:** done. The worktree is `.claude/worktrees/artifacts` on `feature/artifacts`, cut from `dev` at `a890d30`,
and its first commit holds the spec and this plan. `pnpm install --frozen-lockfile` has run there. Run every command
from the worktree root. Baseline on 2026-12-06: `pnpm test:packages` 1038 pass, 8 skipped, 0 fail; `pnpm test:app`
59 pass; `pnpm typecheck:packages` and `pnpm typecheck:app` clean. `pnpm lint` already fails on `dev`: 77 problems (58
errors, 19 warnings), none in code this plan adds. Two are in files it edits, `flow-logs.ts` (the `any`s in `waitingOf`
and `jsonl`) and `run-view.tsx` (`Date.now` in `Summary`). Leave them alone; "lint passes" below means those totals don't
grow and the files this plan creates have none. Every test in this plan passed against a throwaway implementation on
2026-12-06 (since deleted), so a failure means the code, not the test.

## Global Constraints

- Before writing route or page code, read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`
  (*With Cache Components*) and `05-server-and-client-components.md` (AGENTS.md). If `next dev` rewrites `AGENTS.md`,
  commit it with your work.
- UI from shadcn/ui in `components/ui/` (everything needed is there), data through TanStack Query, icons from
  `lucide-react` only. Call the product Lamproom in all text.
- House style: light only, zero radius, hairline `border-border`, no shadows except the rail's inset accent
  (`shadow-[inset_2px_0_0_var(--run)]`). Labels and numbers mono; prose sans.
- No new dependency and no new storage: artifacts are read from the run folders.
- Agent-written text reaches `innerHTML` only through `renderArtifact`. Never through `renderDoc` (`app/docs/render.ts`),
  which passes HTML through for trusted repo notes.
- Client code imports `packages/cli/src/flow-logs.ts` with `import type` only (it imports `node:fs`). Values come from
  `app/runs/api.ts` and `app/runs/artifact-render.ts`.
- CSS is imported by pages, never by components (the app's pattern: `app/runs/page.tsx` imports `flows.css`).
- Values: an artifact's key is `<run>/<type>` (neither part can hold `/`); the list polls every 10 000 ms; artifact
  text is cut at `ARTIFACT_MAX_BYTES` (4 MB), as today.
- Checks: `pnpm test:packages`, `pnpm typecheck:packages`, `pnpm test:app`, `pnpm typecheck:app`, `pnpm lint`. Never
  `pnpm test:live` (it spends money).
- Commit on `feature/artifacts` only. Don't push and don't merge into `dev`: Alex merges.
- Two parallel branches were also cut from `a890d30` on 2026-12-06, and both overlap with this one:
  - `feature/inbox` (plan committed, `.claude/worktrees/inbox`) reshapes the head of `readRun` in `flow-logs.ts`
    (`readBrief`, plus a private helper that reads the pin and state). It also edits `run-view.tsx` (its imports,
    lines 23-24, `Gate`, `usePush`) and `app/sidebar.tsx:181`.
  - `feature/costs-page` (plan only) edits `app/sidebar.tsx` and appends to `Deferred Work.md`.

  Before Task 1, run `git log --oneline dev -10`. If either branch has merged, `git rebase dev` first. With `readBrief`
  on `dev`, `pinOf` reuses its pin-reading helper (or becomes it) instead of adding a second copy of the name and pin
  checks. If neither has merged, whoever merges second keeps both sides.

## Review Focus

1. **Agent-written HTML in an artifact** (`<script>`, `<img onerror>`, `javascript:` or `data:` links, remote images)
   shows as text or a plain link, and nothing runs or loads. Task 3's renderer tests.
2. **A run whose workspace was cleaned up** is counted, not listed, and a deep link to one of its artifacts says it is
   gone instead of failing. Task 1's `gone` assertion, Task 5's copy.
3. **An artifact rewritten by a rework while it is open** shows the new text within one poll. Task 1's `modifiedAt`
   assertion; Tasks 4 and 5 key the text query on it.
4. **A run in a sibling folder that shares the repo's name prefix, or in a project nested inside the repo,** stays off
   this project's page. Task 2's route test.
5. **A shell step's log or a JSON artifact** opens raw, not mangled into headings and lists. Task 3's `startsRaw` test.

## Manual-check fixture

Tasks 4 and 5 check the screens by hand on the worktree's own data folder, which is fresh, gitignored, and seeded with a
**Scratch** project the first time a page lists projects. Never point a second server at the main checkout's `data/`:
it would start a second scheduler and Slack escalation on it.

1. `pnpm dev --port 3100`, then open `http://localhost:3100/` once. The Scratch project appears (`/p/scratch`).
2. From the worktree root, write two finished runs with artifacts (no agent runs, nothing spent):

```bash
node --input-type=module <<'EOF'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const repo = realpathSync('data/scratch');
const flow = { steps: [{ id: 'plan', requires: [], produces: ['plan'], approval: false, maxAttempts: 1 }, { id: 'check', requires: ['plan'], produces: ['check_output'], approval: false, maxAttempts: 1 }], edges: [] };
const steps = { plan: { kind: 'ai', verdict: false, run: { adapter: 'claude-code', spec: { model: 'opus' } } }, check: { kind: 'shell', command: 'node --test', timeoutMinutes: 5 } };
for (const [name, which] of [['2026-12-05T09-00-00-delivery', 'first'], ['2026-12-06T09-00-00-delivery', 'second']]) {
  const arts = join(repo, '.lamproom', name);
  mkdirSync(arts, { recursive: true });
  mkdirSync(join('runs', name), { recursive: true });
  writeFileSync(join('runs', name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: repo, budgetUsd: 0, warnings: [], flow, steps }, artifactsDir: arts, maxRuns: null }));
  writeFileSync(join('runs', name, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
  writeFileSync(join(arts, 'plan.md'), `# Plan, ${which}\n\n1. Add \`sum3\`\n2. Test it\n\n| file | change |\n|---|---|\n| sum.js | add sum3 |\n\nProbe: <img src=x onerror=alert(1)> [bad](javascript:alert(1)) [good](https://example.com) ![pic](https://example.com/p.png)\n`);
  writeFileSync(join(arts, 'check_output.md'), 'not ok 1 - sum adds\n# tests 1\n* not a list\n');
}
console.log('fixture runs written');
EOF
```

---

### Task 1: List a project's artifacts from the run folders

**Files:**
- Modify: `packages/cli/src/flow-logs.ts` (`ArtifactView` at :134, `readRun` :189-248, `readArtifact` :251-255)
- Test: `packages/cli/test/flow-logs.test.ts`

**Interfaces:**
- Consumes: `listRuns`, `isDir`, `readPlain`, `RunStatus`, `FlowConfig`, already in or imported by the file.
- Produces:
  - `export interface ArtifactView { type: string; file: string; bytes: number; by?: string; kind?: 'ai' | 'shell'; modifiedAt: number }`.
    `kind` is the producing step's kind; `modifiedAt` is the file's `mtimeMs`.
  - `export interface RunArtifact extends ArtifactView { run: string; flow: string; status: RunStatus }`
  - `export function listArtifacts(runsDir: string, owned: (folder: string) => boolean): { artifacts: RunArtifact[]; gone: number }`
  - `readRun(...).artifacts` now come in step order, with `kind` and `modifiedAt`. `readArtifact` keeps its signature.

- [ ] **Step 1: Write the failing test**

Add `utimesSync` to the `node:fs` import, `sep` to the `node:path` import, and `listArtifacts` to the `flow-logs.ts`
import, then:

```ts
test("a project's artifacts: newest run first, in step order within a run, with the step that makes each and its kind; a run whose folder is gone is counted", () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-arts-'));
  const runs = join(root, 'runs');
  const repo = join(root, 'repo');
  const flow = {
    steps: [
      { id: 'plan', requires: [], produces: ['plan'], approval: false, maxAttempts: 1 },
      { id: 'check', requires: ['plan'], produces: ['check_output'], approval: false, maxAttempts: 1 },
    ],
    edges: [],
  };
  const steps = { plan: { kind: 'ai', verdict: false, run: { adapter: 'claude-code', spec: { model: 'opus' } } }, check: { kind: 'shell', command: 'node --test', timeoutMinutes: 5 } };
  const run = (name: string, folder: string, files?: Record<string, string>) => {
    const artifactsDir = join(folder, '.lamproom', name);
    mkdirSync(join(runs, name), { recursive: true });
    writeFileSync(join(runs, name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder, budgetUsd: 0, warnings: [], flow, steps }, artifactsDir }));
    if (!files) return; // its folder was cleaned up
    mkdirSync(artifactsDir, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(artifactsDir, file), text);
  };
  run('2026-12-01T10-00-00-delivery', repo, { 'check_output.md': 'not ok 1', 'plan.md': '# Plan', 'aa_notes.md': 'no step makes it', 'notes.txt': 'not markdown' });
  run('2026-12-02T10-00-00-delivery', join(repo, '.lamproom', 'worktrees', 'task-1'), { 'plan.md': '# Plan 2' });
  run('2026-12-03T10-00-00-delivery', join(root, 'repo-2'), { 'plan.md': 'another repo' });
  run('2026-12-04T10-00-00-delivery', join(repo, '.lamproom', 'worktrees', 'task-2'));

  const owned = (folder: string) => folder === repo || folder.startsWith(repo + sep);
  const { artifacts, gone } = listArtifacts(runs, owned);
  assert.deepEqual(
    artifacts.map((a) => [a.run.slice(0, 10), a.type, a.by, a.kind, a.flow, a.bytes]),
    [
      ['2026-12-02', 'plan', 'plan', 'ai', 'delivery', 8],
      ['2026-12-01', 'plan', 'plan', 'ai', 'delivery', 6],
      ['2026-12-01', 'check_output', 'check', 'shell', 'delivery', 8],
      ['2026-12-01', 'aa_notes', undefined, undefined, 'delivery', 16],
    ],
  );
  assert.equal(gone, 1);

  // A rework rewrites plan.md: its version moves on, so an open pane fetches it again.
  utimesSync(join(repo, '.lamproom', '2026-12-01T10-00-00-delivery', 'plan.md'), new Date(), new Date(Date.now() + 60_000));
  assert.ok(listArtifacts(runs, owned).artifacts[1].modifiedAt > artifacts[1].modifiedAt);
  // The run page lists a run's artifacts in the same order.
  assert.deepEqual(readRun(runs, '2026-12-01T10-00-00-delivery')!.artifacts.map((a) => a.type), ['plan', 'check_output', 'aa_notes']);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test --test-name-pattern="a project's artifacts" packages/cli/test/flow-logs.test.ts`
Expected: FAIL, because `listArtifacts` is not exported.

- [ ] **Step 3: Implement**

In `flow-logs.ts`:
- `function pinOf(runsDir: string, name: string): { config: FlowConfig; artifactsDir: string } | undefined` holds
  `readRun`'s opening checks: the name passes `RUN` and doesn't start with `.`, `flow.json` is a file, and the pin has
  `config`. It is the path-traversal guard for every reader below, so keep all three checks.
- `function artifactsOf(pin): ArtifactView[] | undefined` is `readRun`'s artifacts block, moved. It returns undefined
  when `pin.artifactsDir` is not a directory. Take one `lstatSync(path, { throwIfNoEntry: false })` per entry: keep it
  only when `.isFile()` (a link is never listed), and use its `size` and `mtimeMs`. `by` is the first step whose
  `produces` includes the type, and `kind` is `pin.config.steps[by].kind`. Sort by `by`'s index in
  `pin.config.flow.steps` (no `by` after every step), then by `type`.
- `readRun` uses both: `artifacts: artifactsOf(pin) ?? []`.
- `readArtifact` uses `pinOf` and `artifactsOf` instead of `readRun`, so opening an artifact no longer reads the run's
  step logs. The result is the same.
- `listArtifacts` walks `listRuns(runsDir)` (newest first) and skips runs whose `folder` `owned` rejects. For each owned
  run it reads `pinOf` and `artifactsOf`: undefined adds one to `gone`, otherwise each artifact goes in with the run's
  `name`, `flow` and `status`.

- [ ] **Step 4: Run the package tests**

Run: `pnpm test:packages && pnpm typecheck:packages`
Expected: 0 failures, including the new test and the existing `an artifact that is a link is neither listed nor read`.
Types clean.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/flow-logs.ts packages/cli/test/flow-logs.test.ts
git commit -m "feat(artifacts): list a project's artifacts across its runs, in step order, with each one's kind and version"
```

---

### Task 2: `GET /api/projects/<id>/artifacts` and its queries

**Files:**
- Create: `app/api/projects/[id]/artifacts/route.ts`
- Test: `app/api/projects/[id]/artifacts/route.test.ts`
- Modify: `app/runs/api.ts` (`artifactQuery` at :25-26, the type import at :3)

**Interfaces:**
- Consumes: `listArtifacts`, `RunArtifact` (Task 1); `readProjects`, `ownerOf` (`packages/cli/src/projects.ts`);
  `refused`, `dataDir`, `runsDir` (`app/api/flows/local.ts`).
- Produces:
  - `GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response>`: 200 with
    `{ artifacts: RunArtifact[]; gone: number }`, or 404 with `{ error: 'no project <id>' }`.
  - In `app/runs/api.ts`: `export type { RunArtifact }`;
    `projectArtifactsQuery(projectId: string)`, with key `['artifacts', projectId]` and `refetchInterval: 10_000`;
    `artifactQuery(run: string, type: string, version = 0)`, with key `['artifact', run, type, version]`. Callers pass
    the artifact's `modifiedAt` as `version`.

- [ ] **Step 1: Write the failing test**

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-artifacts-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { GET } = await import('./route.ts');

const repo = join(data, 'repo');
writeFileSync(join(data, 'projects.json'), JSON.stringify([
  { id: 'p1', slug: 'repo', name: 'repo', repoPath: repo },
  { id: 'p2', slug: 'lib', name: 'lib', repoPath: join(repo, 'vendor', 'lib') },
]));
const run = (name: string, folder: string) => {
  const artifactsDir = join(folder, '.lamproom', name);
  mkdirSync(artifactsDir, { recursive: true });
  writeFileSync(join(artifactsDir, 'plan.md'), '# Plan');
  mkdirSync(join(data, 'runs', name), { recursive: true });
  writeFileSync(join(data, 'runs', name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir }));
};
run('2026-12-01T10-00-00-delivery', repo);
run('2026-12-02T10-00-00-delivery', join(data, 'repo-2')); // shares the repo's name prefix
run('2026-12-03T10-00-00-delivery', join(repo, 'vendor', 'lib')); // a project of its own, inside the repo

type Body = { artifacts: { run: string; type: string }[]; gone: number };
const get = (id: string) => GET(new Request(`http://localhost:3000/api/projects/${id}/artifacts`, { headers: { host: 'localhost:3000' } }), { params: Promise.resolve({ id }) });

test("a project's artifacts are its own runs' only: not a sibling folder sharing its prefix, not a project inside its repo", async () => {
  const res = await get('p1');
  assert.equal(res.status, 200);
  const body = (await res.json()) as Body;
  assert.deepEqual(body.artifacts.map((a) => [a.run, a.type]), [['2026-12-01T10-00-00-delivery', 'plan']]);
  assert.equal(body.gone, 0);
  const inner = (await (await get('p2')).json()) as Body;
  assert.deepEqual(inner.artifacts.map((a) => a.run), ['2026-12-03T10-00-00-delivery']);
});

test('an unknown project is a 404', async () => {
  assert.equal((await get('nope')).status, 404);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm test:app` (its `app/**/*.test.ts` glob reaches the `[id]` folder; a bare path to it reads `[id]` as a
character class).
Expected: FAIL, because `./route.ts` cannot be found.

- [ ] **Step 3: Implement the route and the queries**

The route has the shape of `app/api/runs/[run]/route.ts`: `refused(request)` first, then `await params`. Don't call
`connection()`. Reading `request.headers` in `refused` already keeps the route dynamic under Cache Components (the
route-handlers guide), and `connection()` throws under plain `node --test` (see `app/api/doctor/route.test.ts`).
Read `readProjects(dataDir())` once, find the project by `id`, and answer
`listArtifacts(runsDir(), (folder) => ownerOf(all, folder) === project)`. `ownerOf` picks the innermost project, which
is what keeps a nested project's runs off the outer one's page. Then make the `app/runs/api.ts` changes listed under
Produces.

- [ ] **Step 4: Run the app tests and types**

Run: `pnpm test:app && pnpm typecheck:app`
Expected: 0 failures (the two new tests included); types clean.

- [ ] **Step 5: Commit**

```bash
git add "app/api/projects/[id]/artifacts" app/runs/api.ts
git commit -m "feat(artifacts): GET /api/projects/<id>/artifacts, the runs' artifacts of one project"
```

---

### Task 3: Render agent-written markdown safely, in the docs page's prose style

**Files:**
- Create: `app/runs/artifact-render.ts`
- Test: `app/runs/artifact-render.test.ts`
- Create: `app/runs/artifact-text.tsx`
- Modify: `app/docs/render.ts:15` (export `esc`)
- Modify: `app/docs/docs.css` (`.fd .doc` at :38)

**Interfaces:**
- Produces:
  - `renderArtifact(md: string): string`: HTML that is safe to set as `innerHTML`.
  - `startsRaw(kind: 'ai' | 'shell' | undefined, text: string): boolean`: whether an artifact opens raw.
  - `ArtifactText({ text, raw, compact = false }: { text: string; raw: boolean; compact?: boolean })`: a client
    component. Raw is `<pre className="doc-raw">`. Formatted is
    `<div className={compact ? 'doc compact' : 'doc'} dangerouslySetInnerHTML=…>`. The host page imports
    `app/docs/docs.css`.

- [ ] **Step 1: Write the failing tests**

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderArtifact, startsRaw } from './artifact-render.ts';

const OUT = 'target="_blank" rel="noopener noreferrer"';

test('renderArtifact: raw HTML, block or inline, shows as text', () => {
  for (const md of ['<script>alert(1)</script>', 'hi <img src=x onerror=alert(1)> there', '<!-- note -->', '| a |\n|---|\n| <i>1</i> |', '[a <b>bold</b>](https://e.com)'])
    assert.doesNotMatch(renderArtifact(md), /<(script|img|i|b|!--)[\s>]/, md);
  assert.equal(renderArtifact('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('renderArtifact: only http(s) and mailto stay links, and they open outside the app; any other target keeps its text', () => {
  for (const md of ['[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](&#106;avascript:alert(1))', '[x](data:text/html,hi)', '[x](src/foo.ts)', '[x][r]\n\n[r]: javascript:alert(1)'])
    assert.equal(renderArtifact(md), '<p>x</p>\n', md);
  assert.equal(renderArtifact('[ok](https://e.com/a)'), `<p><a href="https://e.com/a" ${OUT}>ok</a></p>\n`);
  assert.match(renderArtifact('[q](https://e.com/a?b="c")'), /href="https:\/\/e\.com\/a\?b=&quot;c&quot;"/);
  assert.match(renderArtifact('see https://e.com/x'), new RegExp(`<a href="https://e\\.com/x" ${OUT}>`));
  assert.match(renderArtifact('[mail](mailto:a@b.c)'), /href="mailto:a@b\.c"/);
});

test('renderArtifact: an image is a link to it, never loaded', () => {
  assert.equal(renderArtifact('![chart](https://e.com/c.png)'), `<p><a href="https://e.com/c.png" ${OUT}>chart</a></p>\n`);
  assert.equal(renderArtifact('![local](c.png)'), '<p>local</p>\n');
});

test('renderArtifact: markdown still renders: headings, task lists, tables and escaped code', () => {
  const html = renderArtifact('# Plan\n\n- [x] one\n\n| a |\n|---|\n| 1 |\n\n```html\n<b>x</b>\n```');
  assert.match(html, /<h1>Plan<\/h1>/);
  assert.match(html, /<input checked="" disabled="" type="checkbox">/);
  assert.match(html, /<td>1<\/td>/);
  assert.match(html, /<code class="language-html">&lt;b&gt;x&lt;\/b&gt;/);
});

test("startsRaw: a shell step's output and JSON open as text; prose opens formatted", () => {
  assert.equal(startsRaw('shell', '# FAIL'), true);
  assert.equal(startsRaw('ai', '{"findings":[]}'), true);
  assert.equal(startsRaw('ai', ' [1, 2]\n'), true);
  assert.equal(startsRaw('ai', '# Plan'), false);
  assert.equal(startsRaw(undefined, '42'), false); // JSON, but not an object or array
  assert.equal(startsRaw('ai', '{ not json'), false);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test app/runs/artifact-render.test.ts`
Expected: FAIL, because `./artifact-render.ts` cannot be found.

- [ ] **Step 3: Implement `artifact-render.ts`**

Use a module-level `new Marked({ renderer: { html, link, image } })`, not the shared `marked` (`renderDoc` has its own).
`esc` comes from `app/docs/render.ts` (export it there).
- `html({ text })` returns `esc(text)`.
- `link({ href, tokens })` is a method, not an arrow, because the label is `this.parser.parseInline(tokens)`. When
  `href` matches `/^(?:https?|mailto):/i`, return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">label</a>`
  with no `title`; otherwise return the label alone.
- `image({ href, text })` follows the same rule, with `esc(text || href)` as the label, and never emits `<img>`.

`startsRaw` is true for `kind === 'shell'`, or for text whose trimmed form starts with `{` or `[` and passes
`JSON.parse`.

- [ ] **Step 4: Run the tests**

Run: `node --test app/runs/artifact-render.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: `ArtifactText` and the prose styles**

`app/runs/artifact-text.tsx` (`'use client'`): compute `useMemo(() => (raw ? '' : renderArtifact(text)), [raw, text])`
before branching, since hooks can't be conditional. Next to `dangerouslySetInnerHTML`, put a comment saying that the
text was written by an agent and `renderArtifact` lets only markdown's own markup through.

`app/docs/docs.css`:
- `.fd .doc {` becomes `.doc {`. Its two layout lines (`flex: 0 1 820px; min-width: 0;`) move to a new
  `.fd .doc-body > .doc` rule, so the docs page lays out as before.
- In `.doc`, add `white-space: normal; overflow-wrap: anywhere;`, because a host box such as the run page's `.rv-file`
  sets `pre-wrap`. Also add `> :first-child { margin-top: 0; padding-top: 0; border-top: 0; }`.
- Add `.doc.compact` for the run page's 300 px panel: font-size 12.5px and line-height 1.5; h1 15px; h2 13.5px with
  `margin: 14px 0 6px` and no top padding or border; h3 12.5px; block margins 8px; `pre` 11px with `padding: 6px 8px`.
- Add `.doc-raw`: `margin: 0`, `var(--mono)` at 12px and line-height 1.5, `white-space: pre-wrap`,
  `overflow-wrap: anywhere`, and `color: var(--ink)`.

- [ ] **Step 6: Check `/docs` hasn't changed**

Run: `pnpm test:app && pnpm typecheck:app && pnpm lint`, then `pnpm dev --port 3100` and open
`http://localhost:3100/docs`.
Expected: tests and types green, and lint passes as defined in *Setup*. The docs page looks as it did on `dev`: the same
column width, H2 rules, code blocks, tables and callouts.

- [ ] **Step 7: Commit**

```bash
git add app/runs/artifact-render.ts app/runs/artifact-render.test.ts app/runs/artifact-text.tsx app/docs/render.ts app/docs/docs.css
git commit -m "feat(artifacts): render agent-written markdown safely, in the docs page's prose style"
```

---

### Task 4: The run page opens artifacts formatted

**Files:**
- Modify: `app/runs/run-view.tsx` (`Side` :461-487, `Compare` :617-636)
- Modify: `app/runs/page.tsx` (add `import '../docs/docs.css';` after `flows.css`)

**Interfaces:**
- Consumes: `ArtifactText`, `startsRaw` (Task 3); `artifactQuery(run, type, version)` (Task 2); `ArtifactView.kind`
  and `.modifiedAt` (Task 1, through `RunDetail`).

- [ ] **Step 1: Side panel**

In `Side`, find the open artifact (`run.artifacts.find((a) => a.type === open)`) and pass its `modifiedAt` to
`artifactQuery`. Replace the `<pre className="rv-file">` at :486 with a `<div className="rv-file">` holding
`<ArtifactText text={…} raw={startsRaw(art?.kind, text)} compact />` once the text is in. Keep the error message and
the `<Loader inline />` as they are. `changes.patch` keeps its `Diff`.

- [ ] **Step 2: Compare plan vs built**

In `Compare`, do the same for the plan pane at :635: version from the plan's `modifiedAt`, not compact, and keep
`This run has no plan artifact.`. The *built* pane is unchanged.

- [ ] **Step 3: Check by hand**

Run the fixture (above), then open `http://localhost:3100/runs?run=2026-12-06T09-00-00-delivery`.
Expected:
- In the side panel, `plan` shows a heading, a numbered list and a table. On the probe line, the `<img …>` tag is
  visible text, `bad` is plain text, `good` and `pic` are links, and the network tab shows no request for `p.png`.
- `check_output` shows its three lines as written, with no heading or bullet.
- **Compare plan vs built** shows the plan formatted.
- Edit `plan.md` in the fixture with the panel open: the new text appears within the run page's 10 s fallback poll.
- `pnpm typecheck:app` is clean and lint passes (see *Setup*).

- [ ] **Step 4: Commit**

```bash
git add app/runs/run-view.tsx app/runs/page.tsx
git commit -m "feat(runs): the run page opens artifacts formatted"
```

---

### Task 5: The project's Artifacts page, the rail link, and the docs

**Files:**
- Create: `app/p/[slug]/artifacts/page.tsx`
- Create: `app/projects/artifacts.tsx`
- Modify: `app/projects/project.tsx:35,37` (export `DOT` and `when`)
- Modify: `app/sidebar.tsx:175`
- Modify: `docs/Lamproom/Task Detail/Task Artifacts.md`, `docs/Lamproom/Running Agent Work.md`,
  `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Consumes: `projectArtifactsQuery`, `artifactQuery`, `RunArtifact` (Task 2, from `app/runs/api.ts`); `ArtifactText`,
  `startsRaw` (Task 3); `projectsQuery` (`app/projects/api.ts`); `Topbar` (`app/projects/topbar.tsx`); `Loader`
  (`@/components/loader`); `ToggleGroup`, `ToggleGroupItem` (`@/components/ui/toggle-group`).
- Produces: `export function ArtifactsPage()`, plus `export const DOT` and `export const when` from `project.tsx`.

- [ ] **Step 1: The route**

`app/p/[slug]/artifacts/page.tsx` copies `app/p/[slug]/tasks/page.tsx`: `metadata.title` is `'Artifacts · Lamproom'`,
and it renders `<Suspense><ArtifactsPage /></Suspense>`. It also imports `'../../../docs/docs.css'`.

- [ ] **Step 2: The page**

`app/projects/artifacts.tsx` (`'use client'`). Find the project by slug as `TasksBoard` does, then
`useQuery({ ...projectArtifactsQuery(p?.id ?? ''), enabled: !!p })`. Read `a` and `b` with `useSearchParams` and
change them with `router.replace('/p/<slug>/artifacts?a=…&b=…')`.
- **Frame:** `flex h-dvh flex-col text-[13px]`, then `<Topbar slug={slug} here="artifacts" />`, then a body grid
  `grid min-h-0 flex-1 grid-cols-[320px_minmax(0,1fr)]`. With no project, show `project.tsx`'s *No project has the
  slug* message.
- **List** (left; `<nav aria-label="Artifacts">`, scrolls, `border-r border-border bg-card`). Group consecutive items by
  `run`; the server's order is final. A group header shows the `DOT` square for its status, **flow** · `when(run)`, and
  an `ArrowUpRight` link to `/runs?run=<run>` (aria-label `Open the run`). Each artifact is an `<li>` holding two
  sibling buttons, never one inside the other:
  - The row button (`FileText`, type, then muted `by ?? '?'` · size, where size is `< 1024` in B, else kB to one
    decimal) opens it alone (`?a=<key>`).
  - When something else is open, a `Columns2` icon button (aria-label and title `Compare <type> beside the open one`)
    sets `?a=<open>&b=<key>`.

  An open row has `aria-current="true"`, `bg-secondary` and the rail's inset accent.
- **Under the list:** `No artifacts yet. Each step writes its own as it finishes.` when the list is empty. When
  `gone > 0`: `<n> run(s) in this repo lost their artifacts: cleaning up a workspace deletes its runs' artifacts.`
  (`1 run … lost its artifacts` for one).
- **Reader** (right): with nothing open, the muted line `Pick an artifact to read it. Compare puts a second one beside
  it.` Otherwise one pane, or two in `grid-cols-2` split by a hairline. A pane's header shows **type** and then muted
  `by` · flow · `when(run)`, a `ToggleGroup` (`formatted` | `raw`, size sm), and an `X` button (aria-label `Close`).
  Closing `a` promotes `b`. The body (`min-h-0 flex-1 overflow-y-auto p-5`) holds `<ArtifactText>` with the text from
  `artifactQuery(item.run, item.type, item.modifiedAt)`. Its `raw` is the toggle's choice once you make one, else
  `startsRaw(item.kind, text)`, and the toggle always shows the mode in effect. Render the pane with `key={key}` so the
  choice resets per artifact. A key that isn't in the loaded list shows `This artifact is gone from the project's runs.` A failed fetch
  shows the error's message.

- [ ] **Step 3: The rail**

In `app/sidebar.tsx:175`, replace the `Soon` with
`<Item href={`/p/${enc(p.slug)}/artifacts`} icon={FileText} label="Artifacts" active={path === `/p/${enc(p.slug)}/artifacts`} />`.

- [ ] **Step 4: Check by hand**

With the fixture written, open `http://localhost:3100/p/scratch/artifacts`.
Expected:
- The rail's **Artifacts** is a link and is marked active.
- Two run groups, 2026-12-06 above 2026-12-05, each listing `plan` then `check_output`.
- Opening `plan` renders it, with the probe neutralised as on the run page. Its toggle shows the raw text.
- **Compare** on the other run's `plan` puts both side by side. Reload keeps both, and closing the left one leaves the
  right one.
- `check_output` opens raw.
- Delete `data/scratch/.lamproom/2026-12-05T09-00-00-delivery`: within 10 s its group goes, `1 run in this repo lost
  its artifacts…` appears, and a pane still open on it says it is gone.

- [ ] **Step 5: Docs and leftovers**

- `docs/Lamproom/Task Detail/Task Artifacts.md`: at the end of *Viewing*, add a callout, as other notes do:
  `> [!check] Built <date> on feature/artifacts`. Body: a project's **Artifacts** page (`/p/<slug>/artifacts`) lists
  every artifact its runs wrote and opens one rendered or two side by side; the run page renders them too.
  Agent-written markdown is untrusted: raw HTML shows as text, only `http(s)` and `mailto` links stay links, and images
  never load. A shell step's output and JSON open raw. Cleaning up a workspace deletes its runs' artifacts. Close with a
  pointer to the spec.
- `docs/Lamproom/Running Agent Work.md` (the `/docs` page), after the paragraph that starts *A flow is a dataflow
  graph*: add one sentence: a project's **Artifacts** page lists every artifact its runs wrote and opens them
  rendered, one or two side by side.
- `docs/Lamproom/Deferred Work.md`: add `- [[#Artifacts page]]` to *Contents* after `- [[#Draft mode]]`, and an
  `## Artifacts page` section before `## Real runs`, in the *Draft mode* section's form ("Built on `feature/artifacts`
  (<date>); the design is `docs/superpowers/specs/2026-12-06-artifacts-design.md`. Left open:"), numbered:
  1. **Artifacts go with their workspace.** Cleaning up a workspace deletes `.lamproom/<run>/` with it, and the page
     only counts such runs. Open question: keep a copy, read them from the branch, or leave it?
  2. **Compare has no diff.** Two runs' plans are read side by side, not diffed.
  3. **No type filter, and no link from the run page to this one.**
  4. **Mermaid blocks show as code.** The docs page draws them; artifacts don't.
  5. **Past 4 MB.** An artifact over `ARTIFACT_MAX_BYTES` shows its first 4 MB with no notice, as on the run page.
  6. **Nested projects on the project page.** Its run list and the rail's counts use `inProject`, a prefix test, so
     they include a nested project's runs; the Artifacts page uses `ownerOf` and doesn't.

- [ ] **Step 6: Run everything**

Run: `pnpm test:packages && pnpm typecheck:packages && pnpm test:app && pnpm typecheck:app && pnpm lint`
Expected: 0 failures (1039 package tests pass, 8 skipped; 66 app tests pass) and clean types. `pnpm lint` exits 1 as
on `dev`, still at 77 problems (58 errors, 19 warnings), with none in a file this plan created.

- [ ] **Step 7: Commit**

```bash
git add "app/p/[slug]/artifacts" app/projects/artifacts.tsx app/projects/project.tsx app/sidebar.tsx
git commit -m "feat(artifacts): the project's Artifacts page: every artifact its runs wrote, two side by side"
git add "docs/Lamproom/Task Detail/Task Artifacts.md" "docs/Lamproom/Running Agent Work.md" "docs/Lamproom/Deferred Work.md"
git commit -m "docs(artifacts): the Artifacts page as built, and what it leaves open"
```
