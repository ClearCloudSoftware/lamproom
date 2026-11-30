# Draft mode on OpenRouter's free router: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a project's draft mode is on, every AI step of its `lr-run-flow` runs on OpenCode with `openrouter/openrouter/free`.

**Architecture:** `lr-run-flow` resolves the project's `draft` setting before it loads the flow and passes it in the run inputs. `loadFlow` then replaces each AI step's agent CLI, model, class and effort before `configFromObject`, so the existing approval check, free-model warning and sandbox needs all apply to the router unchanged. The launch line marks such steps `(draft mode)`.

**Tech Stack:** TypeScript run directly by Node 24, `node:test`, Zod settings, Next.js 16 pages (shadcn/ui).

**Spec:** `docs/superpowers/specs/2026-11-30-draft-mode-free-router-design.md`

## Global Constraints

- The model id is exactly `openrouter/openrouter/free`: OpenCode's `openrouter/` prefix plus OpenRouter's id `openrouter/free`.
- No change to the shape of `settings.json` and no migration. Draft mode is the existing `draft` setting, read through `resolveSettings(app, type, overrides).draft.value`.
- Draft mode replaces `adapter`, `model`, `class` and `effort` only. Prompts, guards, write roots, limits, gates, budgets and shell steps stay as they are.
- `lr-run-agent`, `lr-run-flow --check`, `--mermaid` and the flow designer ignore draft mode.
- The router must be approved like any OpenCode model. There is no auto-approve.
- Call the project Lamproom in code, docs and UI text. Icons come from `lucide-react` only (this plan adds none).
- Never run `pnpm test:live`.
- Each commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A Claude-only step key.** A plugin command as `skill:` must refuse a draft run with the existing *OpenCode loads only skills* line naming the step. It must never run the step without that skill. Test in Task 1.
2. **Resume.** A run started in draft mode resumes on the router even after draft mode is turned off. Test in Task 2.
3. **`--workspace`.** The second load, inside the task's worktree, must keep draft mode. Test in Task 2.
4. **Internal steps.** The repo analyst and the backlog importer in a draft project run on the router. They start through `startRun` → `lr-run-flow --folder <repo>` (`packages/cli/src/analysis-run.ts:44`), so no code changes. The reviewer confirms it by reading.
5. **App-wide draft and project overrides.** App `draft: true` with no project override turns draft mode on, and a project override `draft: false` turns it off. `resolveSettings` already covers this (`packages/cli/test/settings.test.ts`). The reviewer confirms that Task 2 reads draft only through `resolveSettings`.

---

### Task 0: Branch and worktree

- [ ] **Step 1:** Make the worktree off `dev`: `git worktree add .claude/worktrees/draft-mode-free -b feature/draft-mode-free dev`, then `pnpm install` inside it.
- [ ] **Step 2:** Copy the spec and this plan from the dev checkout, where they are uncommitted, to the same paths in the worktree. Then commit them:

```bash
git add docs/superpowers/specs/2026-11-30-draft-mode-free-router-design.md docs/superpowers/plans/2026-11-30-draft-mode-free-router.md
git commit -m "docs(draft): design and plan for draft mode on OpenRouter's free router"
```

Afterwards, delete the two uncommitted copies from the dev checkout.

### Task 1: `loadFlow` puts a draft run's AI steps on the router

**Files:**
- Modify: `packages/cli/src/settings.ts` (beside `FREE_WARNING`, ~line 84)
- Modify: `packages/cli/src/flow-config.ts:28` (`AiStep`), `:51` (`RunInputs`), `:257-275` (step resolution)
- Test: `packages/cli/test/flow-config.test.ts`

**Interfaces:**
- Produces: `export const DRAFT_MODEL = 'openrouter/openrouter/free'` in `settings.ts`.
- Produces: `RunInputs` gains `draft?: boolean`, and `AiStep` gains `draft?: true`.

- [ ] **Step 1: Write the failing tests.** Add them at the end of `flow-config.test.ts`. Import `DRAFT_MODEL`, `FREE_WARNING` and `MODELS_PAGE` from `../src/settings.ts`, and `agentNeeds` and `NEEDS` from `../src/flow-config.ts`. `RULES`, `classFlow` and `change` already exist in this file.

```ts
// --- draft mode: every ai step on OpenCode and OpenRouter's free router (specs/2026-11-30-draft-mode-free-router-design.md)

const DRAFT_IN = { ...RUN_IN, draft: true };

test('draft mode puts every ai step on OpenCode and the free router, whatever it names; a shell step stays', () => {
  // deep has no claude-code cell in RULES, and tests names a paid model: draft mode overrides both
  const yaml = change('defaults: { adapter: claude-code, model: sonnet,', 'defaults: { adapter: claude-code, class: deep, effort: max,');
  const r = loadFlow('flow.yaml', flowProject(yaml), DRAFT_IN, undefined, RULES);
  assert.ok(r.ok, JSON.stringify(r));
  const ai = Object.entries(r.config.steps).flatMap(([n, s]) => (s.kind === 'ai' ? [[n, s.run.adapter, s.run.spec.model, s.run.spec.effort, s.resolved, s.draft]] : []));
  assert.deepEqual(ai, ['plan', 'implement', 'tests', 'review'].map((n) => [n, 'opencode', DRAFT_MODEL, undefined, undefined, true]));
  assert.deepEqual(r.config.steps.check, { kind: 'shell', command: 'pnpm test', timeoutMinutes: 30 });
  assert.deepEqual(agentNeeds(r.config.steps), [NEEDS.openrouter]);
  assert.ok(!r.config.warnings.some((w) => w.includes('names a model directly')), r.config.warnings.join('\n'));
});

test('a draft run is refused when the free router is not approved, and warned of as a free model when it is', () => {
  const base = flowProject(classFlow(''));
  const data = join(base, 'data');
  assert.deepEqual(loadFlow('flow.yaml', base, DRAFT_IN, undefined, modelRules(data)), {
    ok: false,
    errors: [`flow.yaml: steps.x.model: ${DRAFT_MODEL} is not an approved model; approve it in ${MODELS_PAGE}`],
  });
  assert.ok(updateAppSettings(data, { opencodeModels: [{ id: DRAFT_MODEL, free: true, price: { in: 0, out: 0 }, approvedAt: '2026-11-30T00:00:00.000Z' }] }).ok);
  const r = loadFlow('flow.yaml', base, DRAFT_IN, undefined, modelRules(data));
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.config.warnings.includes(`steps.x.model: ${DRAFT_MODEL} is ${FREE_WARNING}`), r.config.warnings.join('\n'));
});

test("a plugin command, which only Claude Code runs, refuses a draft run instead of running without it", () => {
  const yaml = change('{ prompt: prompts/plan.md,', '{ prompt: prompts/plan.md, plugins: [tools], skill: /tools:plan,');
  const base = flowProject(yaml, { 'tools/.keep': '', 'tools/commands/plan.md': 'x' });
  assert.ok(loadFlow('flow.yaml', base, RUN_IN).ok);
  assert.deepEqual(loadFlow('flow.yaml', base, DRAFT_IN), { ok: false, errors: ['flow.yaml: steps.plan.skill: "plan" is a command of plugin "tools", and OpenCode loads only skills (SKILL.md)'] });
});
```

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `node --test packages/cli/test/flow-config.test.ts`
  - Expected: the three new tests FAIL. `DRAFT_MODEL` doesn't exist yet, so the file fails to import until Step 3.
- [ ] **Step 3: Implement.**
  - Add `DRAFT_MODEL` to `settings.ts` with this comment: `/** What every AI step runs on in draft mode: OpenCode on OpenRouter's free router (a testing aid; Deferred Work, Draft mode). */`.
  - In `flow-config.ts`, add `draft?: boolean` to `RunInputs` and `draft?: true` to `AiStep`.
  - In the resolution block (`:257`), make `run?.draft` the first branch, ahead of the class branch. It sets `launchKeys.adapter = 'opencode'` and `launchKeys.model = DRAFT_MODEL`, deletes `launchKeys.effort`, and leaves `resolved` undefined. This also skips the "names a model directly" warning.
  - Set `...(run?.draft && { draft: true as const })` on the `steps[name]` AI entry.
  - Mark the branch with `// ponytail: draft mode is a testing aid; one constant, no class (Deferred Work, Draft mode)`.
- [ ] **Step 4: Run the tests and see them pass.**
  - Run: `node --test packages/cli/test/flow-config.test.ts`, then `pnpm typecheck:packages`.
  - Expected: all tests PASS and there are no type errors.
- [ ] **Step 5: Commit.**

```bash
git add packages/cli/src/settings.ts packages/cli/src/flow-config.ts packages/cli/test/flow-config.test.ts
git commit -m "feat(draft): a draft run puts every AI step on OpenCode and OpenRouter's free router"
```

### Task 2: `lr-run-flow` reads the project's draft mode and shows it

**Files:**
- Modify: `packages/cli/src/flow-run.ts:135-137` (before the first `loadFlow`), `:170` (the workspace reload), `:1001` (the launch line)
- Test: `packages/cli/test/flow-run.test.ts`

**Interfaces:**
- Consumes: `DRAFT_MODEL`, `RunInputs.draft` and `AiStep.draft` from Task 1.

- [ ] **Step 1: Write the failing tests.** Add them at the end of `flow-run.test.ts` and import `DRAFT_MODEL` from `../src/settings.ts`. `setup`, `gitProj`, `when`, `RUN` and `RUN_DIR` already exist in this file.

```ts
// --- draft mode (specs/2026-11-30-draft-mode-free-router-design.md)

/** Sets the fixture's project's draft override, approves the router and saves a fresh OpenRouter list, so nothing is fetched. */
function draftProject(base: string, draft = true) {
  const data = join(base, 'data');
  const file = join(data, 'projects.json');
  const projects = JSON.parse(readFileSync(file, 'utf8')) as { overrides: Record<string, unknown> }[];
  writeFileSync(file, JSON.stringify(projects.map((p) => ({ ...p, overrides: { ...p.overrides, draft } }))));
  const router = { id: DRAFT_MODEL, free: true, price: { in: 0, out: 0 } };
  writeFileSync(join(data, 'openrouter-models.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), models: [{ ...router, name: 'Free Models Router', context: 200_000 }] }));
  assert.ok(updateAppSettings(data, { opencodeModels: [{ ...router, approvedAt: '2026-11-30T00:00:00.000Z' }] }).ok);
}
const DRAFTED = 'budget_usd: 0\ndefaults: { adapter: claude-code, class: standard, effort: high, limits: { max_turns: 5 } }\nsteps:\n  build: { prompt: prompts/build.md }\n';
const DRAFT_LINE = `-- build attempt 1 (opencode ${DRAFT_MODEL} (draft mode))`;

test('a project in draft mode runs every ai step on OpenCode and the free router', async () => {
  const s = setup(DRAFTED);
  draftProject(s.base);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(DRAFT_LINE), s.out.join('\n'));
  assert.deepEqual(s.script.specs.map((x) => [x.model, x.effort]), [[DRAFT_MODEL, undefined]]);
});

test("--workspace keeps draft mode in the task's worktree", async () => {
  const s = setup(DRAFTED);
  gitProj(s.base);
  draftProject(s.base);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(DRAFT_LINE), s.out.join('\n'));
});

test('a run started in draft mode resumes on the router after draft mode is turned off', { timeout: 10_000 }, async () => {
  const s = setup(DRAFTED, { build: ['hang', 'pass'] });
  draftProject(s.base);
  when(() => s.script.timeline.includes('start:build'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  draftProject(s.base, false);
  s.out.length = 0;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(DRAFT_LINE), s.out.join('\n'));
  assert.deepEqual(s.script.specs.map((x) => x.model), [DRAFT_MODEL, DRAFT_MODEL]);
});
```

- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `node --test packages/cli/test/flow-run.test.ts`
  - Expected: the three new tests FAIL on `DRAFT_LINE`: the step runs as `claude-code sonnet (standard in balanced)`.
- [ ] **Step 3: Implement.**
  - **Read draft before the first load.** Move `const dataDir = dataDirOf(deps)` above the first `loadFlow`. Compute:
    ```ts
    const draft = !v.check && !v.mermaid && v.folder !== undefined && draftFor(dataDir, resolve(deps.cwd, v.folder))
    ```
    Add `...(draft && { draft })` to the run inputs of both `loadFlow` calls (`:136` and `:170`).
  - **Add `draftFor(dataDir: string, folder: string): boolean`.** Make it module-private and put it beside `isolate`. It returns `findProject(dataDir, folder)`'s resolved `draft` through `resolveSettings(readAppSettings(dataDir), p.type, p.overrides).draft.value`, or false when the folder is in no project. The existing refusal for a folder outside any project still fires afterwards.
  - **Mark the launch line.** At `:1001`, write ` (draft mode)` when `step.draft` is set, ahead of the class-and-profile bracket.
- [ ] **Step 4: Run the tests and see them pass.**
  - Run: `node --test packages/cli/test/flow-run.test.ts`, then `pnpm test:packages` and `pnpm typecheck:packages`.
  - Expected: all PASS. The resume test needs no code of its own. `--resume` reads the pinned config as it was saved and checks only `PinSchema`'s keys (`flow-run.ts:713`), so the step's `draft` carries over.
- [ ] **Step 5: Commit.**

```bash
git add packages/cli/src/flow-run.ts packages/cli/test/flow-run.test.ts
git commit -m "feat(draft): lr-run-flow runs a draft project's AI steps on the free router and says so"
```

### Task 3: The Draft mode page and the docs say what it does

**Files:**
- Modify: `app/projects/settings-model.ts:21` (the page's intro)
- Modify: `app/projects/settings-pages.tsx:34` (remove `NOT_YET`, which only the draft page uses) and `:233` (the footnote)
- Modify: `docs/Lamproom/Cost And Control/Draft Mode.md`, `docs/Lamproom/Projects/Project Settings.md:52`, `docs/Lamproom/Deferred Work.md`

**Interfaces:**
- Consumes: `DRAFT_MODEL` from Task 1, plus the existing `FREE_WARNING` and `MODELS_PAGE` from `packages/cli/src/settings.ts`.

- [ ] **Step 1: Change the page text.**
  - Intro: `'Every AI step runs on OpenCode with OpenRouter’s free router, so trying flows out on this project costs nothing.'`
  - Footnote: `` `Approve ${DRAFT_MODEL} in ${MODELS_PAGE} first. It is ${FREE_WARNING}.` ``
  - Delete `NOT_YET`.
- [ ] **Step 2: Update the docs.**
  - **`Draft Mode.md`:** under the opening quote, add a `> [!info] Built 2026-11-30` callout. It says that draft mode, on a project or app-wide, runs every AI step on OpenCode with `openrouter/openrouter/free`, Claude Code steps included, whatever model, class or effort a step names. Shell steps are untouched. It is a testing aid while Lamproom is being built, not the haiku/low switch the rest of the note describes. It links the spec.
  - **`Project Settings.md:52`:** replace *"Stored; not acted on. Useful for keeping a scratch project cheap."* with *"Acted on since 2026-11-30: every AI step runs on OpenCode with OpenRouter's free router."*
  - **`Deferred Work.md`:** add `- [[#Draft mode]]` to Contents and a `## Draft mode` section at the end. It names the branch and the spec, then lists four items:
    1. **A testing aid.** Remove draft mode once the app is stable, or give back its PRD meaning, the cheapest models.
    2. **The router is a black box.** OpenRouter doesn't promise that `openrouter/free` picks only models that can use tools, and the run doesn't say which model answered.
    3. **Free limits end steps.** Past 20 requests a minute, or 50 a day on an account that has bought less than $10 of credit, OpenRouter answers 429 and the step fails. Nothing waits or retries.
    4. **Not everywhere.** `lr-run-agent`, `lr-run-flow --check` and the flow designer ignore draft mode.
- [ ] **Step 3: Verify.**
  - Run: `pnpm lint && pnpm test:app && pnpm typecheck:packages`
  - Expected: no errors, and every app test passes.
- [ ] **Step 4: Commit.**

```bash
git add app/projects/settings-model.ts app/projects/settings-pages.tsx "docs/Lamproom/Cost And Control/Draft Mode.md" docs/Lamproom/Projects/Project\ Settings.md "docs/Lamproom/Deferred Work.md"
git commit -m "docs(draft): the Draft mode page and notes say it runs on OpenRouter's free router"
```
