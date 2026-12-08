# Cost Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/costs` page that shows spend per day (kept and wasted), the burn rate of the agents running now, and the
wasted step runs, for all runs or for one project.

**Architecture:**
1. `packages/cli/src/costs.ts` adds up the run folders. `spendOf` returns the days, the wasted runs and the unpriced
   count; `burnOf` returns the live agent runs' 10-minute pace; `costView` filters by project and joins the two.
2. The token pricing the run viewer uses moves to `packages/cli/src/live-cost.ts`, which has no Node imports, with a new
   `liveCostUsd`, so the server can price a running Claude step.
3. `GET /api/costs` returns `costView`. A client page at `/costs` shows it with TanStack Query and shadcn's chart and
   table, and the rail's **Cost** slot becomes a link.
4. The `/docs` note gets a Cost section, and the leftovers go to Deferred Work.

**Tech Stack:** Next.js 16 (app router), React 19, TanStack Query, shadcn/ui (`chart` brings Recharts, `table`),
lucide-react, zod, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-06-costs-page-design.md`. Read it first: it defines every number this plan
computes.

**Setup:** From the main checkout (`/Users/alex/projects/personal/flowboard/flowboard_v3`), cut the branch from `dev`:

```bash
git worktree add .claude/worktrees/costs-page -b feature/costs-page dev
cd .claude/worktrees/costs-page && pnpm install
```

If the spec and this plan aren't committed on `dev`, copy both into the worktree and commit them with Task 1. Run every
command from the worktree root.

## Global Constraints

- Before writing Next code, read the route-handler and client-component guides in `node_modules/next/dist/docs/01-app/`
  (AGENTS.md). If `next dev` rewrites `AGENTS.md`, commit it with your work.
- Build the UI from shadcn/ui in `components/ui/`. Add the missing components with
  `pnpm dlx shadcn@latest add chart table`; never hand-roll them. Data goes through TanStack Query. Icons come from
  `lucide-react` only. Call the product Lamproom in all text.
- House style: light only, zero radius, hairline `border-border`, no shadows. Numbers are mono and `tabular-nums`, and
  right-aligned in tables. Kept spend is `var(--done)`; wasted is `var(--fail)` / `text-fail`, as `.rv-sum .wasted` on
  the run page. Nothing else is coloured.
- Show money through `usd()` from `packages/cli/src/budget.ts` (below a cent, it shows three decimals).
- Every cost read from a run folder goes through `countedCost` (`flow-logs.ts`), because an agent on a Trusted project
  can write `state.json`.
- No new storage and no migration: the page reads the run folders.
- Client code imports values only from modules without Node imports (`budget.ts`, `live-cost.ts`). It imports
  `costs.ts` and `flow-logs.ts` with `import type` only.
- Values: `COST_WINDOWS = [7, 30, 90]` with 30 the default; `BURN_WINDOW_MS = 10 * 60_000`; the table shows 50 wasted
  runs; the page polls every 10 000 ms.
- Exact copy:
  - Metadata title `Cost · Lamproom`; topbar `here="cost"`; heading `Cost`; intro
    `What your runs spent, what is burning now, and what was thrown away.`; loading `Adding up the runs…`.
  - Select: `All runs`, then each project's slug. Window toggle: `7 days`, `30 days`, `90 days`.
  - Figures:
    - `Burn now`: `$X.XX/hr`. Under it, `N agent(s) running` or `Nothing running`, plus ` · M without a live price`
      when M > 0. Its title: `What the running agents spent in the last 10 minutes, per hour.`
    - `Today`.
    - `Last N days`.
    - `Wasted`. Under it, `P% of spend` when anything was spent.
  - Chart heading `Spend per day`; series `kept` and `wasted`.
  - Under the chart, only when N > 0: `N step run(s) reported no cost (stopped before their result) and count as $0.`
  - Table heading `Wasted runs`; columns `Started`, `Project`, `Run`, `Step`, `Why`, `Cost`.
  - Why: `failed: <error>`, `interrupted` or `redone`, with these titles:
    - failed: `An infra or setup failure ended it.`
    - interrupted: `Stopped, or cut off by a crash, before it ended.`
    - redone: `A rework, an escalation or a Retry at a verdict gate discarded it.`
  - After the 50th row: `N more not shown`. With no rows: `Nothing wasted in the last N days.`
  - Rail: `Cost`, with the `Coins` icon the slot has now, linking `/costs`.

## Review Focus

1. **A malformed or hostile `state.json`** (`runs` not an array, a negative or string cost, an entry without a step)
   must neither throw nor lower spend, here or in `listRuns`, which the page reads through. Task 1,
   `spendOf: odd records count nothing and never throw` and `listRuns: a state.json an agent mangled counts nothing and never throws`.
2. **A window across a DST change or a month end** must list each calendar day once. Task 1,
   `windowDays: one entry per local day across a DST change`.
3. **A run whose host died with `live: true`, a run waiting at a gate, and a step name that climbs out of its folder**
   must not burn, and the bad name must not be read. Task 2, `burnOf: …` (runs D, E and F).
4. **A stale link** (`?project=` of a removed project) gets a 404 with words, which the page shows instead of a blank
   page; `?days=12` gets a 400. Task 3's route test and Task 4's browser check.
5. **Hundreds of wasted runs, or a 300-character error, at phone width**: the table shows 50 rows and the "more" line,
   and the why cell wraps instead of widening the page. Task 4's browser check at 390 px.

---

### Task 1: Spend per day and wasted runs

**Files:**
- Create: `packages/cli/src/costs.ts`
- Modify: `packages/cli/src/budget.ts` (add `dayOf` beside `monthOf`)
- Modify: `packages/cli/src/projects.ts` (add `runOwner`, and use it in `projectSpendUsd` and `viewProjects`)
- Modify: `packages/cli/src/flow-logs.ts` (export `json`, unchanged; `listRuns` stops throwing on a malformed
  `state.json`)
- Test: `packages/cli/test/costs.test.ts` (new), `packages/cli/test/flow-logs.test.ts`

**Interfaces:**
- Consumes: `listRuns`, `countedCost`, `RunSummary` (`flow-logs.ts`); `startOf`, `ownerOf`, `Project` (`projects.ts`).
- Produces:
  ```ts
  // budget.ts
  export const dayOf: (ms: number) => string; // the local day, '2026-12-06'; '' for NaN, as monthOf
  // projects.ts: the one rule for which project a run belongs to
  export const runOwner: <P extends Pick<Project, 'repoPath'>>(projects: P[], folder: string) => P | undefined; // ownerOf(projects, realOr(folder))
  // flow-logs.ts
  export const json: (path: string) => unknown;
  // costs.ts
  export const COST_WINDOWS: readonly [7, 30, 90];
  export type CostWindow = (typeof COST_WINDOWS)[number];
  export type CostProject = Pick<Project, 'id' | 'slug' | 'repoPath'>;
  export interface CostDay { day: string; keptUsd: number; wastedUsd: number }
  export type WasteKind = 'failed' | 'interrupted' | 'redone';
  export interface WastedRun { run: string; flow: string; startedAt: number; project: string | null; step: string; attempt: number; costUsd: number; kind: WasteKind; error?: string }
  export interface Spend { days: CostDay[]; unpriced: number; wasted: WastedRun[] }
  export function windowDays(days: number, now: number): string[];
  export function spendOf(runsDir: string, runs: RunSummary[], projects: CostProject[], days: CostWindow, now: number): Spend;
  ```
- **Rules:**
  - `windowDays` returns `days` local day keys, oldest first, ending with `dayOf(now)`. Build each day from
    `new Date(y, m, d - k)`, never by subtracting 86 400 000 ms: a DST day has 23 or 25 hours.
  - `spendOf` puts a run on `dayOf(startOf(run.name))` and skips a run whose day isn't in the window. It reads each
    in-window run's `state.json` with `json` and checks each entry of `runs` with a zod schema: `step` a string,
    `attempt` a number, `wasted` a boolean (false when missing), `error` an optional string, and `costUsd` left
    unchecked. It skips an entry that fails, and treats a `runs` that isn't an array as empty.
  - Each entry costs `countedCost(costUsd)`, and `costUsd === null` adds one to `unpriced`. A wasted entry adds to its
    day's `wastedUsd`, and when it cost more than 0 it also becomes a `WastedRun`. Any other entry adds to its day's
    `keptUsd`.
  - A `WastedRun`'s `kind` comes from its `error`:
    - `'interrupted'` gives `interrupted`.
    - `'superseded'` (a run still going when a rework discarded it, `engine.ts` `clearBelow`) gives `redone`.
    - No `error` also gives `redone`.
    - Any other `error` gives `failed`.

    Only `failed` keeps `error`.
  - A `WastedRun`'s `project` is `runOwner(projects, run.folder)?.slug ?? null`, and its `startedAt` is
    `startOf(run.name)`. `wasted` is sorted costliest first.
  - `listRuns` sums `Array.isArray(state?.runs) ? state.runs : []`, and reads `r?.costUsd`, so an entry that isn't an
    object counts 0. Today `runs: 'x'` or a `null` entry throws there, which breaks `/api/runs`, the rail and the
    budget check as well as this page. Leave `readRun`'s same weakness alone; Task 5 records it.

- [ ] **Step 1: Write the failing tests** in `packages/cli/test/costs.test.ts`. At the top, before any `Date` is made,
  set `process.env.TZ = 'Europe/Berlin';` so the DST dates below are the same on every machine, and set
  `const now = new Date(2026, 11, 6, 12).getTime();`. Each test makes its own runs folder with `mkdtempSync`, named
  `runs` in the snippets below. Add a helper
  `mkRun(runs, name, { folder, status = 'done', runs?, raw?, host?, steps?, logs? })`. It writes:
  - `flow.json` as `{ version: 1, config: { name: name.slice(20), folder, steps: steps ?? {} } }`;
  - `state.json` as `{ status, steps: {}, runs }` when given `runs`, or the text `raw` as it is;
  - `host.json` as `{ pid: host }` when given `host`;
  - each `logs` entry (file name → lines) as JSONL.

  Write these tests. Costs are binary fractions, so sums compare exactly.

  ```ts
  test('windowDays: one entry per local day across a DST change', () => {
    const d = windowDays(30, new Date(2026, 3, 5, 0, 30).getTime()); // 00:30 on 5 Apr; Berlin skipped an hour on 29 Mar
    assert.equal(d.length, 30);
    assert.deepEqual([d[0], d[22], d[23], d[29]], ['2026-03-07', '2026-03-29', '2026-03-30', '2026-04-05']);
    assert.equal(new Set(d).size, 30);
  });

  test("spendOf: a run's whole cost counts on the day it started, kept and wasted apart, every day listed", () => {
    // '2026-12-06T09-00-00-delivery': plan 0.5 kept; review 0.25 wasted; check costUsd null
    // '2026-12-04T23-30-00-delivery': 1 kept
    // '2026-11-07T00-00-01-delivery': 2 kept (the window's first day)
    // '2026-11-06T23-59-59-delivery': 8 kept (the day before the window)
    const s = spendOf(runs, listRuns(runs), [], 30, now);
    assert.equal(s.days.length, 30);
    assert.deepEqual(s.days[0], { day: '2026-11-07', keptUsd: 2, wastedUsd: 0 });
    assert.deepEqual(s.days.slice(-3), [
      { day: '2026-12-04', keptUsd: 1, wastedUsd: 0 },
      { day: '2026-12-05', keptUsd: 0, wastedUsd: 0 },
      { day: '2026-12-06', keptUsd: 0.5, wastedUsd: 0.25 },
    ]);
    assert.equal(s.unpriced, 1);
    assert.equal(spendOf(runs, listRuns(runs), [], 7, now).days[0].day, '2026-11-30');
  });

  test('spendOf: wasted step runs costliest first, with why; one that cost nothing is not listed', () => {
    // project api = { id: 'p1', slug: 'api', repoPath: <a temp dir> }; one run '2026-12-05T10-00-00-delivery' whose
    // folder is join(api.repoPath, '.lamproom', 'worktrees', 't1'), with runs:
    //   { id: 1, step: 'implement', attempt: 1, costUsd: 0.5, wasted: true, error: 'exit code 1' }
    //   { id: 2, step: 'implement', attempt: 1, costUsd: 0.125, wasted: true, error: 'interrupted' }
    //   { id: 3, step: 'review', attempt: 1, costUsd: 0.75, wasted: true }
    //   { id: 4, step: 'check', attempt: 1, costUsd: 0, wasted: true, error: 'exit code 2' }
    //   { id: 5, step: 'review', attempt: 2, costUsd: 0.25, wasted: false }
    //   { id: 6, step: 'docs', attempt: 1, costUsd: 0.0625, wasted: true, error: 'superseded' }
    const s = spendOf(runs, listRuns(runs), [api], 30, now);
    assert.deepEqual(s.wasted.map((w) => [w.step, w.attempt, w.costUsd, w.kind, w.error]), [
      ['review', 1, 0.75, 'redone', undefined],
      ['implement', 1, 0.5, 'failed', 'exit code 1'],
      ['implement', 1, 0.125, 'interrupted', undefined],
      ['docs', 1, 0.0625, 'redone', undefined], // a rework stopped it while it ran
    ]);
    const w = s.wasted[0];
    assert.deepEqual([w.run, w.flow, w.project, w.startedAt], ['2026-12-05T10-00-00-delivery', 'delivery', 'api', new Date(2026, 11, 5, 10).getTime()]);
    assert.deepEqual(s.days.at(-2), { day: '2026-12-05', keptUsd: 0.25, wastedUsd: 1.4375 });
  });

  test('spendOf: odd records count nothing and never throw', () => {
    // '2026-12-06T08-00-00-a': raw '{' (not JSON)
    // '2026-12-06T08-00-01-b': runs 'x'
    // '2026-12-06T08-00-02-c': runs [null, 3, { step: 7 }, { id: 1, step: 'plan', attempt: 1, costUsd: -5, wasted: false },
    //                                { id: 2, step: 'plan', attempt: 1, costUsd: 'lots', wasted: true }]
    const s = spendOf(runs, listRuns(runs), [], 7, now);
    assert.deepEqual(s.days.at(-1), { day: '2026-12-06', keptUsd: 0, wastedUsd: 0 });
    assert.deepEqual([s.wasted, s.unpriced], [[], 0]);
  });
  ```

  Add to `flow-logs.test.ts`, with a fresh runs folder, so the fix is pinned where it lives:

  ```ts
  test('listRuns: a state.json an agent mangled counts nothing and never throws', () => {
    // '2026-12-06T08-00-01-b': runs 'x'
    // '2026-12-06T08-00-02-c': runs [null, 3, { costUsd: 0.5 }]
    assert.deepEqual(listRuns(runs).map((r) => [r.name.slice(20), r.spentUsd]), [['c', 0.5], ['b', 0]]);
  });
  ```

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `node --test packages/cli/test/costs.test.ts`
  Expected: FAIL, because `../src/costs.ts` doesn't exist.
- [ ] **Step 3: Implement** `dayOf`, `runOwner`, the `json` export, the `listRuns` fix, and `costs.ts`, as the
  Interfaces and Rules say. Then switch `projectSpendUsd` and `viewProjects` to `runOwner(projects, r.folder)`.
- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: `node --test packages/cli/test/costs.test.ts packages/cli/test/projects.test.ts packages/cli/test/flow-logs.test.ts packages/cli/test/budget.test.ts && pnpm -s typecheck:packages`
  Expected: all pass. The projects tests prove the budget's and the project page's rule didn't change.
- [ ] **Step 5: Commit.**
  `git commit -m "feat(costs): spend per day and wasted runs, read from the run folders"`

---

### Task 2: Burn rate

**Files:**
- Create: `packages/cli/src/live-cost.ts`
- Modify: `app/runs/log-lines.ts` (move `totalsOf`, `PRICES` and `estimateUsd` out, and re-export the two functions)
- Modify: `packages/cli/src/flow-logs.ts` (export `jsonl`, unchanged)
- Modify: `packages/cli/src/costs.ts` (add `BURN_WINDOW_MS`, `Burn` and `burnOf`)
- Test: `packages/cli/test/live-cost.test.ts` (new), `packages/cli/test/costs.test.ts`

**Interfaces:**
- Consumes: `json`, `jsonl`, `listRuns`, `RunSummary` (`flow-logs.ts`).
- Produces:
  ```ts
  // live-cost.ts: no Node imports; the run viewer and the server share it
  export function totalsOf(lines: Record<string, unknown>[]): { startedAt?: string; endedAt?: string; turns: number; input: number; output: number; cacheRead: number; cacheWrite: number; costUsd?: number }; // moved as it is
  export function estimateUsd(model: string | undefined, u: { input: number; output: number; cacheRead?: number; cacheWrite?: number }): number | undefined; // moved as it is
  /** A step run's cost from its log up to `until` (ms; all of it when absent): its last reported cost, else the estimate; 0 before any tokens; undefined when neither prices it. */
  export function liveCostUsd(lines: Record<string, unknown>[], model: string | undefined, until?: number): number | undefined;
  // flow-logs.ts
  export const jsonl: (path: string) => Record<string, any>[];
  // costs.ts
  export const BURN_WINDOW_MS: number; // 10 * 60_000
  export interface Burn { usdPerHour: number; running: number; unpriced: number }
  export function burnOf(runsDir: string, runs: RunSummary[], now: number): Burn;
  ```
- **Rules:**
  - `liveCostUsd` passes the lines whose `at` is at or before `until` to `totalsOf`. With no tokens
    (`input + output + cacheRead + cacheWrite === 0`) and no `costUsd`, it returns 0. Otherwise it returns
    `costUsd ?? estimateUsd(model, totals)`.
  - `burnOf` takes only runs whose status is `running` or `waiting`. It reads the run's `flow.json` with `json` and
    skips any step whose config isn't `kind: 'ai'`. From `state.json` it takes the entries with `live === true`, no
    `queued`, an integer `id`, and a `step` that matches `/^[a-z0-9][a-z0-9_-]*$/`, the log name pattern. Never build a
    path from any other step name.
  - For each such entry, `burnOf` reads `<NNN>-<step>.jsonl` (`String(id).padStart(3, '0')`) with `jsonl`. `model` is
    `config.steps[step].run.spec.model`. With `nowCost = liveCostUsd(lines, model)`:
    - When `nowCost` is undefined, the entry adds one to `unpriced`.
    - Otherwise it adds `max(0, nowCost − (liveCostUsd(lines, model, now − BURN_WINDOW_MS) ?? 0)) × 3_600_000 / BURN_WINDOW_MS`
      to `usdPerHour`.
    - Either way, it adds one to `running`.
  - `log-lines.ts` keeps its exports with `export { estimateUsd, totalsOf } from '../../packages/cli/src/live-cost.ts';`,
    and imports them as well if its own code uses them. `run-view.tsx` and `log-lines.test.ts` don't change.

- [ ] **Step 1: Write the failing tests.**
  - New `packages/cli/test/live-cost.test.ts`:
    ```ts
    const at = (s: number) => new Date(Date.UTC(2026, 11, 6, 12, 0, s)).toISOString();
    const use = (s: number, usage: object) => ({ kind: 'event', at: at(s), event: { type: 'usage', usage } });

    test('liveCostUsd: the reported cost, else a family estimate, 0 before any tokens, undefined when nothing prices it', () => {
      const lines = [{ kind: 'start', at: at(0) }, use(10, { input: 100_000, output: 0 }), use(20, { input: 200_000, output: 20_000 })];
      assert.equal(liveCostUsd(lines, 'sonnet')?.toFixed(2), '0.90');
      assert.equal(liveCostUsd(lines, 'sonnet', Date.parse(at(15)))?.toFixed(2), '0.30');
      assert.equal(liveCostUsd(lines, 'sonnet', Date.parse(at(5))), 0);
      assert.equal(liveCostUsd([...lines, use(30, { input: 1, output: 1, costUsd: 0.05 })], 'openrouter/x'), 0.05);
      assert.equal(liveCostUsd(lines, 'claude-mystery'), undefined);
      assert.equal(liveCostUsd([{ kind: 'start', at: at(0) }], 'claude-mystery'), 0);
    });
    ```
  - Add to `costs.test.ts`:
    ```ts
    test('burnOf: what the running agents spent in the last 10 minutes, per hour', () => {
      const t = (min: number) => new Date(now - min * 60_000).toISOString();
      const use = (min: number, usage: object) => ({ kind: 'event', at: t(min), event: { type: 'usage', usage } });
      const claude = (model: string) => ({ kind: 'ai', run: { adapter: 'claude-code', spec: { model } } });
      const live = (id: number, step: string) => ({ id, step, attempt: 1, live: true, costUsd: 0, wasted: false });
      // Every run below has status 'running'; each host is process.pid unless it says otherwise.
      // A '2026-12-06T11-30-00-a': steps { plan: claude('sonnet'), check: { kind: 'shell', command: 'true' } };
      //   runs [live(1, 'plan'), live(2, 'check')];
      //   001-plan.jsonl: { kind: 'start', at: t(20) }, use(12, { input: 100_000, output: 0 }), use(1, { input: 200_000, output: 20_000 })
      // B '2026-12-06T11-55-00-b': steps { build: { kind: 'ai', run: { adapter: 'opencode', spec: { model: 'openrouter/x' } } } };
      //   runs [live(1, 'build')]; 001-build.jsonl: { kind: 'start', at: t(3) }, use(2, { input: 10, output: 10, costUsd: 0.05 })
      // C '2026-12-06T11-56-00-c': steps { plan: claude('claude-mystery') }; runs [live(1, 'plan')];
      //   001-plan.jsonl: { kind: 'start', at: t(2) }, use(1, { input: 5, output: 5 })
      // D '2026-12-06T11-57-00-d': as A, but host 999999 (gone), so it is paused
      // E '2026-12-06T11-58-00-e': steps { plan: claude('opus') }; runs [{ ...live(1, 'plan'), live: false, costUsd: 2 }] (waiting at a gate)
      // F '2026-12-06T11-59-00-f': steps { '../../../../x': claude('sonnet') }; runs [live(1, '../../../../x')]
      const b = burnOf(runs, listRuns(runs), now);
      assert.equal(b.usdPerHour.toFixed(2), '3.90'); // (0.90 − 0.30) × 6 + 0.05 × 6
      assert.deepEqual([b.running, b.unpriced], [3, 1]); // A's plan, B and C; not the shell step, D, E or F
    });
    ```
- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `node --test packages/cli/test/live-cost.test.ts packages/cli/test/costs.test.ts`
  Expected: FAIL, because `live-cost.ts` doesn't exist and `costs.ts` has no `burnOf`.
- [ ] **Step 3: Implement** `live-cost.ts` (the move and `liveCostUsd`), the `jsonl` export, `burnOf`, and the
  re-export in `log-lines.ts`.
- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: `node --test packages/cli/test/live-cost.test.ts packages/cli/test/costs.test.ts && pnpm -s test:app && pnpm -s typecheck:packages`
  Expected: all pass. `app/runs/log-lines.test.ts` passes unchanged, through the re-export.
- [ ] **Step 5: Commit.**
  `git commit -m "feat(costs): the running agents' burn rate; token pricing moves to packages/cli"`

---

### Task 3: `GET /api/costs`

**Files:**
- Modify: `packages/cli/src/costs.ts` (add `CostView` and `costView`)
- Create: `app/api/costs/route.ts`
- Test: `packages/cli/test/costs.test.ts`, `app/api/costs/route.test.ts` (new)

**Interfaces:**
- Consumes: `spendOf`, `burnOf`, `COST_WINDOWS`, `CostProject` (Tasks 1 and 2); `listRuns`; `runOwner` and
  `readProjects` (`projects.ts`); `refused`, `dataDir` and `runsDir` (`app/api/flows/local.ts`).
- Produces:
  ```ts
  // costs.ts
  export type CostView = Spend & { burn: Burn; projects: string[] }; // projects: every project's slug, for the select
  export function costView(runsDir: string, projects: CostProject[], opts: { days: CostWindow; project?: string }, now?: number): CostView; // project is a slug; now defaults to Date.now()
  // GET /api/costs?days=7|30|90&project=<slug>
  //   200 CostView
  //   400 { error: 'days is 7, 30 or 90' }
  //   404 { error: 'no project <slug>' }
  //   403 off localhost (refused)
  ```
- **Rules:**
  - When given a project, `costView` keeps the `listRuns` runs where `runOwner(projects, run.folder)?.slug === project`.
    It returns `{ ...spendOf(...), burn: burnOf(...), projects: projects.map((p) => p.slug) }`.
  - The route calls `refused(request)` first. `days` defaults to 30. A given slug must belong to a project in
    `readProjects(dataDir())`.
  - Like `app/api/runs/route.ts`, the route has no `connection()`: reading `request.url` keeps it dynamic. Confirm this
    for this Next version in `node_modules/next/dist/docs/`. If the route would be prerendered, add `await connection()`
    after the refusal, and keep only the 403 case in the route test, as `app/api/doctor/route.test.ts` does.

- [ ] **Step 1: Write the failing tests.**
  - Add to `costs.test.ts`:
    ```ts
    test("costView: one project's view holds only the runs its innermost project owns; All runs holds every run", () => {
      const outer = { id: 'o', slug: 'outer', repoPath: join(tmpdir(), 'lr-no-such', 'outer') };
      const inner = { id: 'i', slug: 'inner', repoPath: join(outer.repoPath, 'vendor', 'lib') }; // neither folder exists
      // Three runs on 5 Dec, each with one kept step run: 4 in inner.repoPath, 1 in outer.repoPath, 2 in join(tmpdir(), 'lr-no-such', 'elsewhere')
      const dec5 = (v: CostView) => v.days.at(-2)!.keptUsd;
      assert.equal(dec5(costView(runs, [outer, inner], { days: 7 }, now)), 7);
      assert.equal(dec5(costView(runs, [outer, inner], { days: 7, project: 'outer' }, now)), 1);
      assert.equal(dec5(costView(runs, [outer, inner], { days: 7, project: 'inner' }, now)), 4);
      assert.deepEqual(costView(runs, [outer, inner], { days: 7 }, now).projects, ['outer', 'inner']);
    });
    ```
  - New `app/api/costs/route.test.ts`. If the route imports `next/server`, register the resolve hook first, as
    `app/api/doctor/route.test.ts` does.
    ```ts
    const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-costs-')));
    process.env.LAMPROOM_DATA_DIR = data;
    process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
    writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'Api', slug: 'api', repoPath: join(data, 'api'), defaultFlow: null, baseBranch: null, createdAt: '' }]));
    const { GET } = await import('./route.ts');
    const get = (q: string, host = 'localhost:3000') => GET(new Request(`http://${host}/api/costs${q}`, { headers: { host } }));

    test('GET /api/costs: the view for a window and a project; 400, 404 and 403 with words', async () => {
      const v = await (await get('?days=7&project=api')).json();
      assert.equal(v.days.length, 7);
      assert.deepEqual(v.burn, { usdPerHour: 0, running: 0, unpriced: 0 });
      assert.deepEqual(v.projects, ['api']);
      assert.equal((await (await get('')).json()).days.length, 30);
      const bad = await get('?days=12');
      assert.deepEqual([bad.status, await bad.json()], [400, { error: 'days is 7, 30 or 90' }]);
      const gone = await get('?project=nope');
      assert.deepEqual([gone.status, await gone.json()], [404, { error: 'no project nope' }]);
      assert.equal((await get('', 'evil.example')).status, 403);
    });
    ```
- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `node --test packages/cli/test/costs.test.ts app/api/costs/route.test.ts`
  Expected: FAIL, because `costView` and the route don't exist.
- [ ] **Step 3: Implement** `costView` and the route.
- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: `node --test packages/cli/test/costs.test.ts && pnpm -s test:app && pnpm -s typecheck:packages && pnpm -s typecheck:app`
  Expected: all pass.
- [ ] **Step 5: Commit.**
  `git commit -m "feat(costs): GET /api/costs"`

---

### Task 4: The Cost page and the rail

**Files:**
- Create, through shadcn: `components/ui/chart.tsx` and `components/ui/table.tsx`; `package.json` and `pnpm-lock.yaml`
  gain `recharts`
- Create: `app/costs/page.tsx`, `app/costs/costs.tsx`
- Modify: `app/sidebar.tsx` (the Cost `Soon` slot becomes an `Item`)

**Interfaces:**
- Consumes: `CostView`, `CostWindow` and `WastedRun` (types only, `costs.ts`); `call` (`app/flows/api.ts`); `usd`
  (`budget.ts`); `Topbar` (`app/projects/topbar.tsx`); `Loader` (`@/components/loader`); shadcn `Select`,
  `ToggleGroup`, `Table`, and `ChartContainer` with its tooltip and legend.
- Produces: the `/costs` route.
- **Rules:**
  - `costs.tsx` can't import `COST_WINDOWS` (`costs.ts` has Node imports). It keeps its own
    `const WINDOWS = [7, 30, 90] as const satisfies readonly CostWindow[]`.
  - `days` comes from `?days=` (one of `WINDOWS`, else 30), and `project` from `?project=` (else null, which is
    **All runs**). Changing either calls `router.replace('/costs?…')` and leaves defaults out of the URL.
  - The query is local to `costs.tsx`:
    ```ts
    queryOptions({ queryKey: ['costs', days, project], queryFn: () => call<CostView>(url), refetchInterval: 10_000, placeholderData: keepPreviousData })
    ```
    `url` is `/api/costs?days=<days>`, plus `&project=<slug>` encoded when a project is chosen. `keepPreviousData`
    keeps the page from blanking while a new window or project loads.

- [ ] **Step 1: Add the components.** Run `pnpm dlx shadcn@latest add chart table`, then read `git diff`:
  - Keep `components/ui/chart.tsx`, `components/ui/table.tsx`, and the `recharts` dependency, pinned to an exact
    version as most dependencies are.
  - If the command wrote `--chart-*` variables or a `.dark` block into `app/globals.css`, remove them. The page sets its
    colours in its `ChartConfig`, and the app is light only.
  - If pnpm warns about a `react-is` peer for React 19, follow shadcn's chart docs for React 19.
- [ ] **Step 2: Write `app/costs/page.tsx`.** It sets metadata `{ title: 'Cost · Lamproom' }` and renders
  `<Suspense><Costs /></Suspense>`, because the page reads search params, as `app/runs/page.tsx` does.
- [ ] **Step 3: Write `app/costs/costs.tsx`** (`'use client'`), with the exact copy from Global Constraints:
  - **Layout**, as the settings layout: `<Topbar here="cost">` holds the project `Select` and the window `ToggleGroup`.
    Below it, inside `mx-auto w-full max-w-6xl px-4 py-6`, come the heading and intro, the figures, the chart, and the
    wasted table.
  - **Figures**: one bordered strip of four cells split by hairlines (`grid-cols-2 sm:grid-cols-4`). Today is
    `days.at(-1)`'s kept plus wasted. The window's spend is the sum over `days`. Wasted is the sum of `wastedUsd`, and
    its share is `Math.round(wasted / spent * 100)`.
  - **Chart**: `ChartContainer` with
    `config = { keptUsd: { label: 'kept', color: 'var(--done)' }, wastedUsd: { label: 'wasted', color: 'var(--fail)' } }`,
    holding a `BarChart` of `days` with two `Bar`s on one `stackId`, kept below wasted, and `isAnimationActive={false}`,
    since the page refetches every 10 s. X ticks show the day key as `Dec 6`, from
    `new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' })`. The Y ticks and the tooltip
    show dollars through `usd`. Add `ChartLegend`, and give the chart an `aria-label`.
  - **The unpriced line** goes under the chart when `unpriced > 0`.
  - **Table** (shadcn `Table`): the first 50 of `wasted`.
    - Started: `new Date(startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })`.
    - Project: a link to `/p/<slug>`, or `—` when the run has no project.
    - Run: the flow name, linking `/runs?run=<run>`.
    - Step: `step · #attempt`.
    - Why: the text and its title, wrapping with `whitespace-normal [overflow-wrap:anywhere]`.
    - Cost: right-aligned, through `usd`.

    After the rows comes the "more" line, or the empty line when there are no rows.
  - **Loading and errors**: show `<Loader label="Adding up the runs…" />` while loading. An error shows its message in
    `text-fail`; `ApiError`'s message is the route's own words.
- [ ] **Step 4: Link the rail.** In `app/sidebar.tsx`, replace `<Soon icon={Coins} label="Cost" />` with
  `<Item href="/costs" icon={Coins} label="Cost" active={path.startsWith('/costs')} />`.
- [ ] **Step 5: Check the page in a browser.**
  1. Seed a scratch folder with a one-off script in your session's scratchpad (don't commit it):
     - about 40 run folders over the last 30 days, in two project folders and one folder outside any project;
     - wasted step runs of each kind, 60 in all, one of them with a 300-character error;
     - one step run whose `costUsd` is `null`;
     - one live Claude run with `usage` lines stamped in the last few minutes, whose `host.json` pid is a `sleep 900`
       you start;
     - `<scratch>/data/projects.json` with the two projects.
  2. Run `LAMPROOM_RUNS_DIR=<scratch>/runs LAMPROOM_DATA_DIR=<scratch>/data pnpm dev -p 3100`.
  3. Open `http://localhost:3100/costs` with the run skill or the Playwright browser, and check:
     - The rail's **Cost** is a link and is marked as current on the page.
     - The four figures, the bars (wasted in brick, on top of kept), the tooltip, and the legend look right.
     - Changing the window or the project changes the URL and the numbers without blanking the page. A project's
       figures match its project page; the "last 7 days" can differ by part of a day (spec, call 3).
     - The table shows 50 rows and `10 more not shown`. At 390 px wide, the long error wraps, and nothing but the table
       scrolls sideways.
     - `/costs?project=nope` shows `no project nope`.
     - Within 10 minutes of seeding, the burn figure is above 0 while the `sleep` runs. Within 10 s of killing it, the
       figure shows `Nothing running`.
     - The console shows no errors and no hydration warnings.
- [ ] **Step 6: Run the checks.**
  Run: `pnpm -s lint && pnpm -s typecheck:app && pnpm -s test:app`
  Expected: all pass.
- [ ] **Step 7: Commit** the page, the rail, `components/ui/chart.tsx`, `components/ui/table.tsx`, `package.json` and
  `pnpm-lock.yaml`:
  `git commit -m "feat(costs): the Cost page at /costs, linked from the rail"`

---

### Task 5: Docs and leftovers

**Files:**
- Modify: `docs/Lamproom/Running Agent Work.md`
- Modify: `docs/Lamproom/Cost And Control/Costs Page.md`, `Live Cost.md` and `Cost And Control Open Questions.md`
- Modify: `docs/Lamproom/Deferred Work.md`

- [ ] **Step 1: Add the Cost section.** In `Running Agent Work.md`, add a `## Cost` section after Sandboxing, in the
  note's section shape: key concepts, how it works, configure and use, limits and status, and related notes. Add it to
  the intro's sentence and numbered list, and add `cost-and-control` to `tags`. The section must cover:
  - **Key concepts:** spent, kept, wasted (link the Execution definition; Fail the flow isn't waste), burn rate,
    unpriced, and without a live price.
  - **How it works:**
    - The start-day rule, and why: it matches the budget's month and the project page's week.
    - The three waste kinds, and what each record looks like.
    - The burn formula and its 10 minutes. Claude is priced from tokens at list price by family (`haiku`, `sonnet`,
      `opus`) until its result arrives; OpenCode reports its own running cost.
    - The page reads the run folders, so a run outside the app's `runs/` folder isn't counted.
  - **Configure and use:** open **Cost** in the rail (the All projects scope); pick a window and a project; the URL
    keeps both; a wasted row opens its run.
  - **Limits and status:** built on (date) at `/costs`, from `GET /api/costs`. Not built: per step, per model × effort,
    cost per finished task, and a rate table. Known small gaps are in [[Deferred Work#Cost page]].
  - **Related notes:** [[Costs Page]], [[Wasted Spend]], [[Live Cost]], [[Spend Rollups]], and the spec's path.
- [ ] **Step 2: Add the as-built lines.** Add one *As built (date)* line to each of these notes:
  - `Costs Page.md`, under its title: what `/costs` shows, and which PRD §13 rollups it leaves out.
  - `Live Cost.md`, in its Burn rate section: the formula as built.
  - `Cost And Control Open Questions.md`, under question #3: answered by the proposal, with N = 10.
- [ ] **Step 3: Record the leftovers.** In `Deferred Work.md`, add a `## Cost page` section, and its line under
  Contents, with these items:
  - **A run's whole cost counts on the day it started.** A run that paused for days books its later spend on its first
    day, as the budget books it in its first month (Budget open question 1, D-4).
  - **Calendar days here, 168 hours on the project page.** The "last 7 days" on `/costs` and on the project page can
    differ by part of a day.
  - **Claude's live price is a list price by family.** A Claude model outside `haiku`, `sonnet` and `opus` shows as
    without a live price, and the burn rate leaves it out. The Pricing Service design is the fix.
  - **Each poll reads every run folder**, plus the whole log of each live agent run, every 10 s. This is fine at
    hundreds of runs and logs of a few MB (Budget deferred findings).
  - **OpenCode's $0 for a model it can't price counts as free**, in spend and in the burn rate. The run warns about it
    as it ends (`flow-exec.ts`). A rate table, or OpenRouter's own price list, would fix it.
  - **Found while planning: `readRun` throws on a `state.json` whose `runs` isn't an array**, so the run page fails on
    that folder. `listRuns` got the same fix in this branch; `readRun` (`flow-logs.ts`) needs one line.
  - Any other limit you accepted while building.
- [ ] **Step 4: Commit.**
  `git commit -m "docs(costs): the Cost section, as-built notes, and the page's leftovers"`

---

When every task passes, finish with superpowers:finishing-a-development-branch. Merging into `dev` and pushing are
Alex's call. Other sessions share the `dev` checkout, so list `origin/dev..dev` just before any push.
