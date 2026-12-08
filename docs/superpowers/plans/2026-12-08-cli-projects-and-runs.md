# Command-Line Projects and Runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three commands that let a terminal do what only the app could: register and tune projects (`pnpm lr-project`), and see and steer runs that another process hosts (`pnpm lr-runs`, `pnpm lr-inbox`).

**Architecture:** Each command is a function `(args, io, deps) → exit code` in `packages/cli/src/<name>-cli.ts`, over the functions the API routes already call, with a four-line `<name>-main.ts` entry, the way `lr-doctor` is built (`doctor-cli.ts`, `doctor-main.ts`). Nothing new is stored: projects stay in `projects.json`, and stops, pauses and answers are the run-folder files that the runs page and Slack already write. Two pieces of logic that live in routes move into `packages/cli` first, so a command can't skip them.

**Tech Stack:** Node 24 running `.ts`, `parseArgs` from `node:util`, `@inquirer/prompts` through the existing `terminalAnswerer`, `node:test`.

**Spec:** no separate spec. *Why* below holds the review's findings (2026-12-08). What the review left out is in `docs/Lamproom/Deferred Work.md` → *Command line*.

## Why

- `lr-run-flow` refuses a folder outside every project: "not in a Lamproom project …; create one for this repo first" (`packages/cli/src/flow-run.ts:163`). Only the app creates projects, and *Testing The Run Flow CLI* writes `projects.json` by hand.
- On Windows a new project is Normal, which refuses every run until its trust is Trusted (Deferred Work → *Sandboxes on Windows*). Only the app sets trust.
- A run the app starts is a detached `lr-run-flow --page`. Its questions and gates can be answered only on the runs page, the inbox or Slack, so over SSH a gate waits until someone opens a browser.

## Where to work

Branch `feature/cli-projects-and-runs`, cut from `dev` at `2042050`, in the worktree `.claude/worktrees/cli-projects-and-runs`, where `pnpm install` has run. This plan and the Deferred Work entries are its first commits. Commit after each task. Don't push or merge into `dev`: Alex decides.

Baseline, 2026-12-08: `pnpm test:packages` passes except `packages/adapters/test/egress-proxy.test.ts`, which fails about half its runs on its own (Deferred Work → *Docker egress proxy leftovers*). Ignore that file; every other one must pass.

## Decisions this plan makes

These are Claude's calls, open to Alex's review. Task 7 copies them, as built, into Deferred Work → *Command line*.

1. **Three scripts with subcommands**, named like the four that exist: `lr-project add | list | set | remove`, `lr-runs list | show | stop | pause | answer`, and `lr-inbox`. There's no `lr` dispatcher. The new files sit in `packages/cli/src` beside the others; architecture review A2 may move them all later.
2. **Exit codes as `lr-doctor` and `lr-clean-workspace` use them:** 0 done, 1 refused or failed (one line, `lr-<name>: <why>`, on stderr), 2 a bad argument (the usage, on stderr), 130 Ctrl+C at a question.
3. **Reads print text for a person, or with `--json` the objects the routes return.** Writes print `-- ` lines, as `lr-run-flow` does. With `pnpm -s`, which drops pnpm's banner, `--json` pipes into `jq`.
4. **Every line goes through `printable`** (`ask/terminal.ts`). An agent in a Trusted run can write its run folder and the data folder, so their text must not drive the terminal.
5. **A project is named by its slug or its id.**
6. **`add` registers software projects only**, the one type offered (the others are *coming soon*), so it takes no `--type`. The project is named after its repo folder unless `--name` gives a name.
7. **`set` covers trust, the monthly budget and the check command.** `inherit` drops the project's own value, as the settings page's Override switch does. The other settings stay in the app (Deferred Work).
8. **`remove` needs `--yes`**, because it forgets the project's memory. It never removes a project while one of its runs is going.
9. **Where runs are:** `LAMPROOM_RUNS_DIR` (a relative path is taken from where you ran pnpm, as `lr-run-flow` takes it), else the app's `runs/`. A run argument that holds a `/` is a run folder's path, for runs `lr-run-flow` put elsewhere.
10. **`answer` asks in the terminal**, the oldest open question unless you name one. `--answers '<json>'` answers without asking and needs the ask id. Without a terminal it's the only way, and the command never waits on stdin.
11. **Answers go through the answer files**, as the page's and Slack's do, and Slack's message says *Answered in Lamproom*. Gap 19 of the software-factory note (answers only through the host's broker) would change this for all three.
12. **There's no `start` or `resume` in `lr-runs`:** `lr-run-flow` does both. `show` and `lr-inbox` print the `--resume` command for a paused run.

## Global Constraints

- Call the product Lamproom in code, docs and messages.
- Add no dependencies. Parse arguments with `parseArgs` from `node:util`, strict, as the other commands do. An unknown option, or one the subcommand doesn't take, is a usage error (exit 2).
- pnpm runs the root scripts in the repo root, and `INIT_CWD` is where the user typed. Every main passes `cwd: process.env.INIT_CWD ?? process.cwd()`, and path arguments resolve against it.
- Next 16: read the route-handler guide in `node_modules/next/dist/docs/01-app/` before editing a route (`AGENTS.md`). The routes keep their status codes and error texts.
- Tests use `node:test` with `node:assert/strict`, in `packages/cli/test/*.test.ts`; route tests run under `pnpm test:app`. `erasableSyntaxOnly` forbids enums and parameter properties.
- The four existing commands behave as before.

## Review Focus

1. **`set` keeps the project's other overrides.** `updateProject` replaces the whole `overrides` set, so a `set --trust` that sent only `{ trust }` would wipe the project's escalation channel and memory switch. Pinned in Task 3.
2. **The question closes while you answer it** (it was answered on the page or in Slack first, or the run moved on). The command says where it was answered and exits 1, and the first answer stands. Pinned in Task 5.
3. **No terminal** (a script, an agent, a pipe). `answer` refuses at once and says what to pass instead; it never waits on stdin. Pinned in Task 5.
4. **A hostile run folder.** A flow name or a question holding terminal escapes prints as `?`, never as an escape. Pinned in Tasks 4 and 6.
5. **Folders resolve from where you typed.** A relative repo folder or `LAMPROOM_RUNS_DIR` is taken from pnpm's `INIT_CWD`, not the repo root. `lr-runs list` names the folder it read, so an empty list isn't a mystery. Pinned in Tasks 3 and 4.

---

### Task 1: removeProject refuses while one of the project's runs is going

**Files:**
- Modify: `packages/cli/src/projects.ts:279-290` (`removeProject`)
- Modify: `app/api/projects/[id]/route.ts` (`DELETE`: its `LIVE` set and live-run check move out)
- Test: `packages/cli/test/projects.test.ts:85-108`

**Interfaces:**
- Produces:

```ts
/**
 * Forgets the project and its memory: 404 when there is none, 409 while `runs` has a live run (starting, running,
 * queued, waiting) in its repo; its repo, runs and `.lamproom.yaml` stay. Throws when the memory can't be
 * forgotten, and the project stays.
 */
export function removeProject(dataDir: string, id: string, runs: RunSummary[]): Result<Project>;
```

The caller passes `runs` in, as `projectSpendUsd` takes them: `projects.ts` can't import `listRuns` without an import cycle (`flow-logs.ts` → `isolation.ts` → `projects.ts`).

- [ ] **Step 1: Write the failing tests**

In the existing test at `projects.test.ts:85-108`, pass `[]` as the runs: `removeProject(data, p.id, [])`. The `true` it expects becomes `.ok === true`, and the second removal's `false` becomes `{ ok: false, status: 404, error: 'no such project' }`. Then add:

```ts
test('a project with a run still going is not removed; paused, ended and other repos’ runs do not stop it', () => {
  const data = temp();
  const r = repo();
  const p = value(createProject(data, flows(), { type: 'software', name: 'Web', repoPath: r }));
  const run = (status: RunSummary['status'], folder = r): RunSummary => ({ name: `2026-12-08T10-00-00-${status}`, flow: 'delivery', status, folder, spentUsd: 0, inbox: 0 });
  assert.deepEqual(removeProject(data, p.id, [run('running'), run('waiting', join(r, 'sub'))]), { ok: false, status: 409, error: '2 of its runs are still going; stop them first' });
  assert.deepEqual(removeProject(data, p.id, [run('queued')]), { ok: false, status: 409, error: '1 of its runs is still going; stop it first' });
  assert.ok(readProjects(data).some((x) => x.id === p.id));
  assert.equal(removeProject(data, p.id, [run('paused'), run('done'), run('running', temp())]).ok, true);
  assert.deepEqual(readProjects(data), []);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test packages/cli/test/projects.test.ts`
Expected: FAIL, because `removeProject` returns a boolean.

- [ ] **Step 3: Move the check into `removeProject`**

Move the route's live set (`starting`, `running`, `queued`, `waiting`) and its check (`owns(project, r.folder)`, with the route's exact 409 text) into `removeProject`. `DELETE` then calls `removeProject(dataDir(), id, listRuns(runsDir()))` inside its `try`, keeps its 500 for a throw, and answers `{ ok: true }`, or `{ error }` with the result's status. Drop the imports the route no longer uses.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test packages/cli/test/projects.test.ts && pnpm test:app && pnpm typecheck:packages && pnpm lint`
Expected: PASS, with no lint errors.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/projects.ts packages/cli/test/projects.test.ts "app/api/projects/[id]/route.ts"
git commit -m "refactor(projects): removeProject refuses while a run is going, for the route and the CLI"
```

---

### Task 2: One call answers in Lamproom and repaints Slack

**Files:**
- Modify: `packages/cli/src/escalation.ts` (add `answerInLamproom` beside `noteAnswered`, at about :254)
- Modify: `app/api/runs/[run]/answer/route.ts`
- Test: `packages/cli/test/escalation.test.ts`. `app/api/runs/[run]/answer/route.test.ts` must pass unchanged.

**Interfaces:**
- Produces:

```ts
/**
 * Answers the open ask `id` of `run` as the runs page does (`answerAsk`), then closes and repaints its Slack message
 * (`noteAnswered`, by 'Lamproom'). `error`: why not, for a person; an answer given elsewhere first says where
 * (`closedText`, else 'Already answered in Lamproom.'). `noted` settles once Slack is told, and never rejects.
 */
export function answerInLamproom(dataDir: string, runsDir: string, run: string, id: string, answers: Record<string, unknown>, base?: string): { error: string } | { noted: Promise<void> };
```

- [ ] **Step 1: Write the failing test** in `escalation.test.ts`, using its `withSlack`, `setup`, `escalationTick`, `texts` and `log`:

```ts
test('answering in Lamproom writes the answer and repaints Slack; a second answer says who was first', () =>
  withSlack(async (slack) => {
    const { data, runs } = setup();
    saveSlackTokens(data, { bot: BOT });
    await escalationTick(data, runs, { now: AT + 5 * MIN, base: slack.base, log });
    const r = answerInLamproom(data, runs, RUN, '1700-0', { decision: 'retry', note: '' }, slack.base);
    assert.ok('noted' in r);
    await r.noted;
    assert.deepEqual(JSON.parse(readFileSync(join(runs, RUN, 'answers', '1700-0.json'), 'utf8')), { decision: 'retry', note: null });
    assert.match(texts(slack.of('chat.update')[0].body.blocks), /Answered in Lamproom/);
    assert.deepEqual(answerInLamproom(data, runs, RUN, '1700-0', { decision: 'approve' }, slack.base), { error: 'Already answered in Lamproom.' });
    assert.deepEqual(answerInLamproom(data, runs, RUN, 'nope', { decision: 'approve' }, slack.base), { error: 'that question is no longer open' });
  }));
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/cli/test/escalation.test.ts`
Expected: FAIL, because `answerInLamproom` isn't exported.

- [ ] **Step 3: Implement `answerInLamproom`** from the route's three lines. The route then calls it, answers 409 with `error`, and doesn't wait for `noted` (`void r.noted`), as today.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test packages/cli/test/escalation.test.ts && pnpm test:app && pnpm typecheck:packages && pnpm lint`
Expected: PASS. The route test's *Already answered in Slack.* still passes.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/escalation.ts packages/cli/test/escalation.test.ts "app/api/runs/[run]/answer/route.ts"
git commit -m "refactor(escalation): answerInLamproom answers and repaints Slack in one call, for the route and the CLI"
```

---

### Task 3: `lr-project`

**Files:**
- Modify: `packages/cli/src/app-settings.ts` (add `defaultFlowsDir`, moved from `doctor-needs.ts:52-54`, and a new `defaultRunsDir`)
- Modify: `packages/cli/src/doctor-needs.ts` and `packages/cli/src/doctor.ts:14` (import `defaultFlowsDir` from `app-settings.ts`; drop imports left unused)
- Create: `packages/cli/src/project-cli.ts`, `packages/cli/src/project-main.ts`
- Modify: `package.json` (script `"lr-project": "node packages/cli/src/project-main.ts"`)
- Test: `packages/cli/test/project-cli.test.ts`

**Interfaces:**
- Consumes: `removeProject` (Task 1); `createProject`, `updateProject`, `readProjects` and `repoRoot` (`projects.ts`); `resolveSettings` and `TRUST` (`settings.ts`); `readAppSettings` (`app-settings.ts`); `listRuns` (`flow-logs.ts`); `printable` (`ask/terminal.ts`).
- Produces:

```ts
// app-settings.ts
/** The flows folder for the CLIs: `LAMPROOM_FLOWS_DIR`, else `flows/` in the app's folder. Moved from doctor-needs.ts. */
export const defaultFlowsDir: () => string;
/** The runs folder for the CLIs that read runs: `LAMPROOM_RUNS_DIR`, resolved from `cwd` as lr-run-flow resolves it, else `runs/` in the app's folder, where the app's runs go. */
export const defaultRunsDir: (cwd: string) => string;

// project-cli.ts
export interface ProjectDeps { cwd: string; dataDir: string; flowsDir: string; runsDir: string }
export function projectCli(args: string[], io: { out: (line: string) => void; err: (line: string) => void }, deps: ProjectDeps): number;
```

The usage, printed whole on any usage error:

```
usage: pnpm lr-project list [--json]
       pnpm lr-project add <repo folder> [--name <name>] [--trust trusted|normal|untrusted] [--check-command <command>]
       pnpm lr-project set <project> [--trust trusted|normal|untrusted|inherit] [--budget-usd <dollars>|inherit] [--check-command <command>]
       pnpm lr-project remove <project> --yes
<project>: its slug or id. An empty --check-command removes it.
```

What each subcommand prints:
- **`list`:** one line per project, `<slug>  <trust label>  <repo>  <name>`, with trust as it resolves (`resolveSettings(readAppSettings(dataDir), p.type, p.overrides).trust.value`). With none: `no projects yet; add one with pnpm lr-project add <repo folder>`. `--json` prints every project record with `settings`, its resolved settings.
- **`add`:** `-- added <name> (<slug>): <repo>`, then the trust line, `-- trust: <label>, <tier> (<from>)`. `<from>` is `this project`, `its type` or `Lamproom settings`, for `from` values `project`, `type` and `app`. A folder starting `~/` goes to `repoRoot` as typed; any other folder is resolved from `deps.cwd`.
- **`set`:** the trust line, `-- budget: $<cap> a month (<from>)` or `-- budget: no cap (<from>)`, and `-- check command: <command>` or `-- check command: none`. It builds the overrides from the project's own, changing only the keys given. `--budget-usd <n>` keeps the alert and on-limit values the budget resolves to now. A `set` with nothing to set, or a budget that is neither `inherit` nor above 0, is a usage error (exit 2); for the budget, the line is `lr-project: --budget-usd: a dollar amount above 0, or inherit`.
- **`remove`:** without `--yes`, exit 1 with `lr-project: removing <name> forgets its memory; its repo, runs and .lamproom.yaml stay. Add --yes to remove it`. With it, `-- removed <name>; its repo, runs and .lamproom.yaml stay`.
- **Errors:** an unknown project exits 1 with `lr-project: no project <arg>; pnpm lr-project list names them`. A refusal from `projects.ts`, or a throw, exits 1 with its message.

- [ ] **Step 1: Write the failing tests** in `packages/cli/test/project-cli.test.ts`:

```ts
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-project-cli-'))); // macOS's temp folder is a link
const repo = () => {
  const dir = temp();
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  return dir;
};
/** Data, flows (holding delivery.yaml) and runs folders, and a cwd that isn't the repo root. */
function setup(): ProjectDeps {
  const base = temp();
  mkdirSync(join(base, 'flows'));
  writeFileSync(join(base, 'flows', 'delivery.yaml'), 'budget_usd: 0\nsteps: { a: { shell: "true" } }\n');
  return { cwd: base, dataDir: join(base, 'data'), flowsDir: join(base, 'flows'), runsDir: join(base, 'runs') };
}
function cli(args: string[], d: ProjectDeps) {
  const c = { out: '', err: '' };
  const code = projectCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, d);
  return { code, ...c };
}

test('add registers the repo a relative folder is in, from where pnpm ran; list shows it', () => {
  const d = setup();
  const r = repo();
  mkdirSync(join(r, 'src'));
  const added = cli(['add', relative(d.cwd, join(r, 'src')), '--trust', 'trusted'], d);
  assert.equal(added.code, 0, added.err);
  const [p] = readProjects(d.dataDir);
  assert.deepEqual([p.repoPath, p.name, p.overrides], [r, basename(r), { trust: 'trusted' }]);
  assert.match(added.out, /^-- trust: Trusted, on this machine \(this project\)$/m);
  assert.match(cli(['list'], d).out, new RegExp(`^${p.slug}  Trusted  ${r}  ${p.name}$`, 'm'));
  assert.deepEqual(JSON.parse(cli(['list', '--json'], d).out)[0].settings.trust, { value: 'trusted', from: 'project' });
  const twice = cli(['add', r], d);
  assert.deepEqual([twice.code, twice.err.trim()], [1, `lr-project: ${r} is already the project ${p.name}`]);
});

test('set changes only what it names: the other overrides stay, and inherit drops the project’s own value', () => {
  const d = setup();
  const r = repo();
  cli(['add', r], d);
  const [p] = readProjects(d.dataDir);
  assert.ok(updateProject(d.dataDir, d.flowsDir, p.id, { overrides: { memory: true, escalation: { channel: '#web', nudgeMin: 10 } } }).ok);
  assert.equal(cli(['set', p.slug, '--trust', 'trusted', '--budget-usd', '50'], d).code, 0);
  assert.deepEqual(readProjects(d.dataDir)[0].overrides, { memory: true, escalation: { channel: '#web', nudgeMin: 10 }, trust: 'trusted', budget: { capUsd: 50, alertAt: 80, onLimit: 'pause' } });
  const back = cli(['set', p.id, '--trust', 'inherit', '--budget-usd', 'inherit'], d);
  assert.match(back.out, /^-- trust: Normal, container \(its type\)$/m);
  assert.match(back.out, /^-- budget: no cap \(Lamproom settings\)$/m);
  assert.deepEqual(readProjects(d.dataDir)[0].overrides, { memory: true, escalation: { channel: '#web', nudgeMin: 10 } });
  assert.equal(cli(['set', p.slug, '--check-command', 'pnpm test'], d).code, 0);
  assert.equal(readFileSync(join(r, '.lamproom.yaml'), 'utf8'), 'check_command: pnpm test\n');
  assert.equal(cli(['set', p.slug, '--check-command', ''], d).code, 0);
  assert.equal(existsSync(join(r, '.lamproom.yaml')), false);
  assert.equal(cli(['set', p.slug, '--budget-usd', '0'], d).code, 2);
  assert.equal(cli(['set', p.slug], d).code, 2); // nothing to set
  assert.match(cli(['set', 'nope', '--trust', 'trusted'], d).err, /^lr-project: no project nope; pnpm lr-project list names them$/m);
});

test('remove asks for --yes, and never removes a project with a run still going', () => {
  const d = setup();
  const r = repo();
  cli(['add', r], d);
  const [p] = readProjects(d.dataDir);
  assert.match(cli(['remove', p.slug], d).err, /forgets its memory; its repo, runs and \.lamproom\.yaml stay\. Add --yes to remove it/);
  const run = join(d.runsDir, '2026-12-08T10-00-00-delivery');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: r, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir: join(d.runsDir, 'none') }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(run, 'host.json'), JSON.stringify({ pid: process.pid, page: true })); // this process: its host is alive
  assert.match(cli(['remove', p.slug, '--yes'], d).err, /^lr-project: 1 of its runs is still going; stop it first$/m);
  writeFileSync(join(run, 'host.json'), JSON.stringify({ pid: 999999, page: true })); // its host is gone: paused
  assert.equal(cli(['remove', p.slug, '--yes'], d).code, 0);
  assert.deepEqual(readProjects(d.dataDir), []);
});

test('usage errors exit 2', () => {
  const d = setup();
  for (const args of [[], ['nope'], ['list', '--yes'], ['add'], ['add', 'a', 'b'], ['add', '.', '--trust', 'inherit'], ['remove']]) assert.equal(cli(args, d).code, 2, args.join(' '));
});

test('the runs folder: LAMPROOM_RUNS_DIR from where pnpm ran, else the app’s runs/', () => {
  const saved = process.env.LAMPROOM_RUNS_DIR;
  try {
    process.env.LAMPROOM_RUNS_DIR = 'elsewhere/runs';
    assert.equal(defaultRunsDir('/home/me/code'), resolve('/home/me/code', 'elsewhere/runs'));
    delete process.env.LAMPROOM_RUNS_DIR;
    assert.equal(defaultRunsDir('/home/me/code'), fileURLToPath(new URL('../../../runs', import.meta.url)));
  } finally {
    if (saved === undefined) delete process.env.LAMPROOM_RUNS_DIR;
    else process.env.LAMPROOM_RUNS_DIR = saved;
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test packages/cli/test/project-cli.test.ts`
Expected: FAIL, because `../src/project-cli.ts` doesn't exist.

- [ ] **Step 3: Implement** the two folder functions, `projectCli`, and `project-main.ts`. The main follows `doctor-main.ts`: it computes `cwd` once and passes `defaultDataDir()`, `defaultFlowsDir()` and `defaultRunsDir(cwd)`. Then add the `package.json` script.

- [ ] **Step 4: Run the tests to verify they pass, and try the command**

Run: `node --test packages/cli/test/project-cli.test.ts packages/cli/test/doctor.test.ts && pnpm typecheck:packages && pnpm lint`
Expected: PASS.

Run: `LAMPROOM_DATA_DIR=$(mktemp -d) pnpm -s lr-project list; echo "exit $?"`
Expected: `no projects yet; add one with pnpm lr-project add <repo folder>`, then `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add package.json packages/cli/src/app-settings.ts packages/cli/src/doctor-needs.ts packages/cli/src/doctor.ts packages/cli/src/project-cli.ts packages/cli/src/project-main.ts packages/cli/test/project-cli.test.ts
git commit -m "feat(cli): lr-project adds, lists, sets and removes projects from a terminal"
```

---

### Task 4: `lr-runs list`, `show`, `stop` and `pause`

**Files:**
- Create: `packages/cli/src/runs-cli.ts`, `packages/cli/src/runs-main.ts`
- Modify: `package.json` (script `"lr-runs": "node packages/cli/src/runs-main.ts"`)
- Test: `packages/cli/test/runs-cli.test.ts`

**Interfaces:**
- Consumes: `defaultDataDir` and `defaultRunsDir` (Task 3); `listRuns`, `readBrief`, `readRun`, `stopRun` and `pauseRun` (`flow-logs.ts`); `printable` and `Prompts` (`ask/terminal.ts`).
- Produces:

```ts
/** `tty`: stdin and stdout are both a terminal; `prompts`: stand-ins for @inquirer/prompts (tests). */
export interface RunsDeps { cwd: string; dataDir: string; runsDir: string; tty: boolean; prompts?: Prompts }
export function runsCli(args: string[], io: { out: (line: string) => void; err: (line: string) => void }, deps: RunsDeps): Promise<number>;
/** Where run argument `arg` is: a run folder's path when it holds a `/` or the platform's separator (resolved from `cwd`), else the run named `arg` in `runsDir`. */
export function runAt(arg: string, cwd: string, runsDir: string): { runsDir: string; name: string };
```

The usage (Task 5 adds the `answer` line):

```
usage: pnpm lr-runs list [--json]
       pnpm lr-runs show <run> [--json]
       pnpm lr-runs stop <run> [--step <run number>]
       pnpm lr-runs pause <run>
<run>: a run folder's name in the runs folder, or its path.
```

What each subcommand prints (`<folder>` is the run folder's full path, `<run>` the argument as typed):
- **`list`:** `runs in <runs folder>`, then one line per run, newest first: `<name>  <status>  <flow>  $<spent, 2 decimals>  <folder>`, plus `  <n> waiting on you` when its `inbox` is above 0. With none: `no runs yet`. `--json` prints `listRuns`.
- **`show`:**
  - `<name> · <flow> · <status>`, plus ` (pausing)` while `pausing`.
  - `folder   <work folder>`, `sandbox  <sandbox>`, and `spent    $<spent> of $<budget>`, in dollars with 2 decimals, or `of no ceiling` when the budget is 0.
  - `steps`, then `  <name>  <state>  <attempts>/<max>  <model, command or manual>` for each step, plus `  <gate reason>` when it has a gate.
  - `asks`, then `  <id>  <first prompt>  → pnpm lr-runs answer <run> <id>` for each open ask.
  - `artifacts`, then `  <type>  <file>` for each artifact, and `patch    <folder>/changes.patch` when there is one.
  - A paused run ends with `-- continue with: pnpm lr-run-flow --resume <folder>`, as lr-run-flow words it.
  - `--json` prints `readRun`.
- **`stop`:** `-- asked <name> to stop; continue it with: pnpm lr-run-flow --resume <folder>`. With `--step <n>` (a whole number above 0, else exit 2): `-- asked <name> to stop run <n>; its step waits for Retry or Fail`.
- **`pause`:** `-- asked <name> to pause: the runs going finish and nothing new starts; continue it with: pnpm lr-run-flow --resume <folder>`.
- **Errors:** an unknown run, for every subcommand, exits 1 with `lr-runs: no run <name> in <runs folder>` (check with `readBrief` first). A refusal from `stopRun` or `pauseRun` exits 1 with its text.

- [ ] **Step 1: Write the failing tests** in `packages/cli/test/runs-cli.test.ts`. Tasks 5 and 6 add to this file.

```ts
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-runs-cli-')));
const AT = Date.parse('2026-12-08T10:00:00.000Z');
const GATE: PageAsk = {
  id: '1700-0',
  heading: '',
  at: new Date(AT).toISOString(),
  questions: [
    { id: 'decision', kind: 'single_select', prompt: 'review: approval needed', options: [{ value: 'approve', label: 'Approve (pass)' }, { value: 'retry', label: 'Retry this step' }] },
    { id: 'note', kind: 'text', prompt: 'Note for the next run (optional)', required: false },
  ],
};
/** A run of a one-step flow (`review`, a shell step, its run 1 live) working in /repo; its host is this process unless `pid` says otherwise. */
function makeRun(runs: string, name: string, o: { pid?: number; page?: boolean; flow?: string; state?: object; asks?: PageAsk[] } = {}) {
  const dir = join(runs, name);
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(join(dir, 'answers'), { recursive: true });
  const config = { name: o.flow ?? 'delivery', folder: '/repo', budgetUsd: 5, warnings: [], flow: { steps: [{ id: 'review', requires: [], produces: [], approval: false, maxAttempts: 3 }], edges: [] }, steps: { review: { kind: 'shell', command: 'pnpm test', timeoutMinutes: 1 } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify(o.state ?? { status: 'running', steps: { review: { state: 'running', attempts: 1, inputs: [] } }, runs: [{ id: 1, step: 'review', attempt: 1, live: true, costUsd: 0.25, wasted: false }] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: o.pid ?? process.pid, page: o.page ?? true }));
  for (const a of o.asks ?? []) writeFileSync(join(dir, 'asks', `${a.id}.json`), JSON.stringify(a));
  return dir;
}
const deps = (runs: string, more: Partial<RunsDeps> = {}): RunsDeps => ({ cwd: temp(), dataDir: temp(), runsDir: runs, tty: false, ...more });
async function cli(args: string[], d: RunsDeps) {
  const c = { out: '', err: '' };
  const code = await runsCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, d);
  return { code, ...c };
}

test('list says which runs folder it read; show gives the steps, open asks and what to type next', async () => {
  const runs = temp();
  makeRun(runs, '2026-12-08T10-00-00-delivery', { asks: [GATE] });
  makeRun(runs, '2026-12-08T09-00-00-delivery', { pid: 999999 }); // its host is gone: paused
  const d = deps(runs);
  const listed = await cli(['list'], d);
  assert.match(listed.out, new RegExp(`^runs in ${runs}$`, 'm'));
  assert.match(listed.out, /^2026-12-08T10-00-00-delivery  waiting  delivery  \$0\.25  \/repo  1 waiting on you$/m);
  assert.match(listed.out, /^2026-12-08T09-00-00-delivery  paused  delivery  \$0\.25  \/repo$/m);
  assert.deepEqual(JSON.parse((await cli(['list', '--json'], d)).out).map((r: { status: string }) => r.status), ['waiting', 'paused']);
  const shown = (await cli(['show', '2026-12-08T10-00-00-delivery'], d)).out;
  assert.match(shown, /^2026-12-08T10-00-00-delivery · delivery · waiting$/m);
  assert.match(shown, /^spent +\$0\.25 of \$5\.00$/m);
  assert.match(shown, /^  review  running  1\/3  pnpm test$/m);
  assert.match(shown, /^  1700-0  review: approval needed  → pnpm lr-runs answer 2026-12-08T10-00-00-delivery 1700-0$/m);
  const paused = join(runs, '2026-12-08T09-00-00-delivery');
  assert.match((await cli(['show', paused], d)).out, new RegExp(`^-- continue with: pnpm lr-run-flow --resume ${paused}$`, 'm'));
  const none = await cli(['show', 'nope'], d);
  assert.deepEqual([none.code, none.err.trim()], [1, `lr-runs: no run nope in ${runs}`]);
});

test('a run argument with a slash is a run folder’s path, from where pnpm ran', () => {
  assert.deepEqual(runAt('2026-12-08T10-00-00-delivery', '/work', '/app/runs'), { runsDir: '/app/runs', name: '2026-12-08T10-00-00-delivery' });
  assert.deepEqual(runAt('old/runs/r1', '/work', '/app/runs'), { runsDir: resolve('/work', 'old/runs'), name: 'r1' });
  assert.deepEqual(runAt('/abs/runs/r2/', '/work', '/app/runs'), { runsDir: '/abs/runs', name: 'r2' });
});

test('stop and pause write the files the host follows; a run that is not going is refused with why', async () => {
  const runs = temp();
  const dir = makeRun(runs, 'r1');
  const d = deps(runs);
  assert.equal((await cli(['stop', 'r1', '--step', 'x'], d)).code, 2);
  assert.equal((await cli(['stop', 'r1', '--step', '1'], d)).code, 0);
  assert.ok(existsSync(join(dir, 'stops', '1')));
  assert.equal((await cli(['pause', 'r1'], d)).code, 0);
  assert.ok(existsSync(join(dir, 'pause')));
  assert.equal((await cli(['stop', 'r1'], d)).code, 0);
  assert.ok(existsSync(join(dir, 'stop')));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999, page: true }));
  const late = await cli(['stop', 'r1'], d);
  assert.deepEqual([late.code, late.err.trim()], [1, 'lr-runs: the run is paused; nothing to stop']);
});

test('text a run folder holds never drives the terminal', async () => {
  const runs = temp();
  makeRun(runs, 'r1', { flow: 'evil\x1b[2J' });
  const d = deps(runs);
  const out = (await cli(['list'], d)).out + (await cli(['show', 'r1'], d)).out;
  assert.doesNotMatch(out, /\x1b/);
  assert.match(out, /evil\?\[2J/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test packages/cli/test/runs-cli.test.ts`
Expected: FAIL, because `../src/runs-cli.ts` doesn't exist.

- [ ] **Step 3: Implement** `runsCli` for `list`, `show`, `stop` and `pause`, plus `runAt` and `runs-main.ts`. The main passes `tty: !!process.stdin.isTTY && !!process.stdout.isTTY`. Wrap `io.out` and `io.err` in `printable` at the top of `runsCli`, as `runFlow` does (`flow-run.ts:85-86`). Then add the `package.json` script.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test packages/cli/test/runs-cli.test.ts && pnpm typecheck:packages && pnpm lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json packages/cli/src/runs-cli.ts packages/cli/src/runs-main.ts packages/cli/test/runs-cli.test.ts
git commit -m "feat(cli): lr-runs lists, shows, stops and pauses runs another process hosts"
```

---

### Task 5: `lr-runs answer`

**Files:**
- Modify: `packages/cli/src/runs-cli.ts`
- Test: `packages/cli/test/runs-cli.test.ts`

**Interfaces:**
- Consumes: `answerInLamproom` (Task 2); `readBrief` (`flow-logs.ts`); `terminalAnswerer` (`ask/terminal.ts`); `askStep`, imported from core as `inbox.ts` imports it.
- Produces: the `answer` subcommand, and this usage line:

```
       pnpm lr-runs answer <run> [<ask id>] [--answers <json>]
```

Its behaviour, in order:
1. **An unknown run** exits 1, as in Task 4.
2. **Open asks** are the brief's asks with questions, oldest `at` first. With none, exit 1 with `lr-runs: nothing to answer in <name>: it is <status>`. Add `; continue it with: pnpm lr-run-flow --resume <folder>, which asks its gates again` when the run is paused, or `; it takes answers only in the terminal it runs in` when it's live without `--page` (`!brief.page`).
3. **A named `<ask id>` that isn't open** exits 1 with `lr-runs: no open question <id> in <name>; pnpm lr-runs show <run> lists them`.
4. **`--answers <json>`** needs `<ask id>` (else usage, exit 2) and must parse to a plain object; otherwise exit 2 with `lr-runs: --answers: a JSON object, like {"decision":"approve"}`. Nothing is asked.
5. **No terminal and no `--answers`** (`!deps.tty`): exit 2 with `lr-runs: no terminal to ask in; give the ask id and --answers '<json>'`.
6. **Otherwise it asks:** it prints `-- <name> · <askStep(ask) ?? 'question'> (<ask id>)` and asks with `terminalAnswerer(deps.prompts, out)`, or the real prompts when `deps.prompts` is absent. An error named `ExitPromptError` (Ctrl+C) prints `-- not answered` and exits 130.
7. **Then it answers** with `answerInLamproom(deps.dataDir, runsDir, name, id, answers)`. An `error` exits 1 with it. Otherwise it waits for `noted`, prints `-- answered <id>; the run takes it within a second`, and, when others remain, `-- <n> more open: pnpm lr-runs answer <run>`.

- [ ] **Step 1: Write the failing tests** in `runs-cli.test.ts`:

```ts
type Call = { kind: 'select' | 'checkbox' | 'input'; config: any };
/** Fake prompts, as terminal.test.ts has them: each call is recorded and answered by `reply`. */
function fakePrompts(reply: (call: Call) => unknown) {
  const calls: Call[] = [];
  const make = (kind: Call['kind']) => (async (config: any) => {
    calls.push({ kind, config });
    return reply({ kind, config });
  }) as any;
  return { calls, prompts: { select: make('select'), checkbox: make('checkbox'), input: make('input') } as Prompts };
}

test('answer asks the oldest open question in the terminal and writes what you picked', async () => {
  const runs = temp();
  const dir = makeRun(runs, 'r1', { asks: [GATE, { ...GATE, id: '1800-0', at: new Date(AT + 60_000).toISOString() }] });
  const { calls, prompts } = fakePrompts((c) => (c.kind === 'select' ? 'approve' : 'ship it'));
  const r = await cli(['answer', 'r1'], deps(runs, { tty: true, prompts }));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'answers', '1700-0.json'), 'utf8')), { decision: 'approve', note: 'ship it' });
  assert.deepEqual(calls.map((c) => c.kind), ['select', 'input']);
  assert.match(r.out, /^-- r1 · review \(1700-0\)$/m);
  assert.match(r.out, /^-- 1 more open: pnpm lr-runs answer r1$/m);
});

test('without a terminal, answer needs the ask id and --answers, and never waits on stdin', async () => {
  const runs = temp();
  const dir = makeRun(runs, 'r1', { asks: [GATE] });
  const d = deps(runs);
  const asked = await cli(['answer', 'r1'], d);
  assert.deepEqual([asked.code, asked.err.trim()], [2, "lr-runs: no terminal to ask in; give the ask id and --answers '<json>'"]);
  assert.equal((await cli(['answer', 'r1', '--answers', '{"decision":"approve"}'], d)).code, 2); // no ask id
  assert.equal((await cli(['answer', 'r1', '1700-0', '--answers', '[1]'], d)).code, 2);
  const bad = await cli(['answer', 'r1', '1700-0', '--answers', '{"decision":"merge"}'], d);
  assert.deepEqual([bad.code, bad.err.trim()], [1, 'lr-runs: review: approval needed: not one of its options']);
  assert.equal((await cli(['answer', 'r1', '1700-0', '--answers', '{"decision":"approve"}'], d)).code, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'answers', '1700-0.json'), 'utf8')), { decision: 'approve', note: null });
});

test('a question answered elsewhere while you choose: you are told, and the first answer stands', async () => {
  const runs = temp();
  const dir = makeRun(runs, 'r1', { asks: [GATE] });
  const { prompts } = fakePrompts((c) => {
    writeFileSync(join(dir, 'answers', '1700-0.json'), JSON.stringify({ decision: 'retry', note: null })); // the page answers first
    return c.kind === 'select' ? 'approve' : '';
  });
  const r = await cli(['answer', 'r1', '1700-0'], deps(runs, { tty: true, prompts }));
  assert.deepEqual([r.code, r.err.trim()], [1, 'lr-runs: Already answered in Lamproom.']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'answers', '1700-0.json'), 'utf8')), { decision: 'retry', note: null });
});

test('Ctrl+C answers nothing; a run with nothing open says why', async () => {
  const runs = temp();
  const dir = makeRun(runs, 'r1', { asks: [GATE] });
  const { prompts } = fakePrompts(() => {
    throw Object.assign(new Error('User force closed the prompt with SIGINT'), { name: 'ExitPromptError' });
  });
  const quit = await cli(['answer', 'r1'], deps(runs, { tty: true, prompts }));
  assert.deepEqual([quit.code, existsSync(join(dir, 'answers', '1700-0.json'))], [130, false]);
  makeRun(runs, 'r2', { pid: 999999 }); // its host is gone: paused, nothing open
  const paused = await cli(['answer', 'r2'], deps(runs));
  assert.match(paused.err, new RegExp(`^lr-runs: nothing to answer in r2: it is paused; continue it with: pnpm lr-run-flow --resume ${join(runs, 'r2')}, which asks its gates again$`, 'm'));
  makeRun(runs, 'r3', { page: false }); // a terminal's own run: alive, without --page
  assert.match((await cli(['answer', 'r3'], deps(runs))).err, /^lr-runs: nothing to answer in r3: it is running; it takes answers only in the terminal it runs in$/m);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test packages/cli/test/runs-cli.test.ts`
Expected: the four new tests FAIL with a usage error (exit 2); Task 4's still pass.

- [ ] **Step 3: Implement `answer`** as described above.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test packages/cli/test/runs-cli.test.ts packages/cli/test/terminal.test.ts && pnpm typecheck:packages && pnpm lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/runs-cli.ts packages/cli/test/runs-cli.test.ts
git commit -m "feat(cli): lr-runs answer takes a run's question or gate from any terminal"
```

---

### Task 6: `lr-inbox`

**Files:**
- Modify: `packages/cli/src/runs-cli.ts` (add `inboxCli`)
- Create: `packages/cli/src/inbox-main.ts`
- Modify: `package.json` (script `"lr-inbox": "node packages/cli/src/inbox-main.ts"`)
- Test: `packages/cli/test/runs-cli.test.ts`

**Interfaces:**
- Consumes: `readInbox` (`inbox.ts`); `RunsDeps` (Task 4).
- Produces:

```ts
export function inboxCli(args: string[], io: { out: (line: string) => void; err: (line: string) => void }, deps: Pick<RunsDeps, 'dataDir' | 'runsDir'>): number;
```

The usage is `usage: pnpm lr-inbox [--json]`. It prints `<n> waiting on you`, or `nothing waiting on you`. Then, for each card in the inbox's order, `<kind>  <run>  <step>  <summary>`, followed by `  → pnpm lr-runs answer <run> <ask id>`, or `  → pnpm lr-run-flow --resume <runs folder>/<run>` for a paused card. When steps are running, it ends with `running now` and `  <run>  <step>  <model>` for each. `--json` prints `readInbox`. The exit code is 0 whatever waits.

- [ ] **Step 1: Write the failing test** in `runs-cli.test.ts`:

```ts
function inbox(args: string[], d: Pick<RunsDeps, 'dataDir' | 'runsDir'>) {
  const c = { out: '', err: '' };
  const code = inboxCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, d);
  return { code, ...c };
}

test('the inbox lists what waits on you with the command that answers it, then what is running', () => {
  const runs = temp();
  const gate = { kind: 'verdict', reason: 'approval needed', evidence: [], decisions: ['approve'] };
  makeRun(runs, '2026-12-08T10-00-00-delivery', { asks: [{ ...GATE, questions: [{ ...GATE.questions[0], prompt: 'review: \x1b[31mred' }, GATE.questions[1]] }] });
  makeRun(runs, '2026-12-08T09-00-00-delivery', { pid: 999999, state: { status: 'running', steps: { review: { state: 'awaiting_approval', attempts: 1, inputs: [], gate } }, runs: [] } });
  makeRun(runs, '2026-12-08T11-00-00-delivery');
  const d = { dataDir: temp(), runsDir: runs };
  const { code, out } = inbox([], d);
  assert.equal(code, 0);
  assert.match(out, /^2 waiting on you$/m);
  assert.match(out, /^gate  2026-12-08T10-00-00-delivery  review  \?\[31mred$/m);
  assert.match(out, /^  → pnpm lr-runs answer 2026-12-08T10-00-00-delivery 1700-0$/m);
  assert.match(out, /^paused  2026-12-08T09-00-00-delivery  review  approval needed$/m);
  assert.match(out, new RegExp(`^  → pnpm lr-run-flow --resume ${join(runs, '2026-12-08T09-00-00-delivery')}$`, 'm'));
  assert.match(out, /^running now$/m);
  assert.match(out, /^  2026-12-08T11-00-00-delivery  review  shell$/m);
  assert.doesNotMatch(out, /\x1b/);
  assert.deepEqual(JSON.parse(inbox(['--json'], d).out).cards.map((c: { kind: string }) => c.kind), ['gate', 'paused']);
  assert.match(inbox([], { dataDir: temp(), runsDir: temp() }).out, /^nothing waiting on you$/m);
  assert.equal(inbox(['--nope'], d).code, 2);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/cli/test/runs-cli.test.ts`
Expected: FAIL, because `inboxCli` isn't exported.

- [ ] **Step 3: Implement** `inboxCli` and `inbox-main.ts`, then add the `package.json` script.

- [ ] **Step 4: Run the tests to verify they pass, and try the commands**

Run: `node --test packages/cli/test/runs-cli.test.ts && pnpm typecheck:packages && pnpm lint`
Expected: PASS.

Run: `LAMPROOM_DATA_DIR=$(mktemp -d) LAMPROOM_RUNS_DIR=$(mktemp -d) sh -c 'pnpm -s lr-inbox; pnpm -s lr-runs list'`
Expected: `nothing waiting on you`, then `runs in <that folder>` and `no runs yet`.

- [ ] **Step 5: Commit**

```bash
git add package.json packages/cli/src/runs-cli.ts packages/cli/src/inbox-main.ts packages/cli/test/runs-cli.test.ts
git commit -m "feat(cli): lr-inbox lists every question and gate waiting on you"
```

---

### Task 7: Docs, the decisions in Deferred Work, and the whole check

**Files:**
- Modify: `docs/Development.md` (a section after *Check your machine*)
- Modify: `docs/Lamproom/Running Agent Work.md` (Execution → *Configure and use*, steps 2 and the paragraph after step 4)
- Modify: `CLAUDE.md` (*Commands*)
- Modify: `docs/Lamproom/Deferred Work.md` (*Command line*)

- [ ] **Step 1: Write `docs/Development.md` → *Projects and runs from a terminal***, after *Check your machine*:

````markdown
## Projects and runs from a terminal

```bash
pnpm lr-project add ~/code/app --trust trusted   # register a repo; lr-run-flow runs only in a project's repo
pnpm lr-project list | set <project> … | remove <project> --yes
pnpm lr-inbox                                    # what waits on you, each with the command that answers it
pnpm lr-runs list | show <run> | stop <run> | pause <run> | answer <run> [<ask id>]
```

They use the app's data and runs folders (`LAMPROOM_DATA_DIR`, `LAMPROOM_RUNS_DIR`), so a terminal and the app can steer the same run. `--json` prints what the app's routes return (`pnpm -s` drops pnpm's banner). Exit 0 means done, 1 refused (with why), 2 a bad argument. Only a run started with `--page`, as the app starts them, takes answers from another terminal.
````

- [ ] **Step 2: Edit `Running Agent Work.md`**. In Execution → *Configure and use*, step 2's "or add your own repo with **New project**" becomes "or add your own repo with **New project** or `pnpm lr-project add <repo folder>`". After the paragraph that starts "To steer a run from the browser", add:

> To steer it from another terminal, `pnpm lr-inbox` lists every question and gate waiting on you, and `pnpm lr-runs answer <run>` asks the oldest one there. `pnpm lr-runs stop <run>` and `pause <run>` do what the page's **Stop run** and **Pause** do. Like the page, they answer only a run started with `--page`.

Leave *Testing The Run Flow CLI*'s hand-written `projects.json` as it is: its scratch folder isn't a git repo, which `lr-project add` refuses.

- [ ] **Step 3: Add to `CLAUDE.md` → *Commands***, after the `lr-run-flow` line: `` - `pnpm lr-project`, `pnpm lr-runs`, `pnpm lr-inbox`: register projects and steer runs from a terminal; `--json` for scripts. ``

- [ ] **Step 4: Update `Deferred Work.md` → *Command line*.** Its opening paragraph names this branch as built, not planned. Add `### Decisions in lr-project, lr-runs and lr-inbox` with this plan's *Decisions*, as built, plus any limit accepted while building.

- [ ] **Step 5: Run every check**

Run: `pnpm test:packages; pnpm test:app && pnpm typecheck:packages && pnpm typecheck:app && pnpm lint`
Expected: everything passes, except possibly `packages/adapters/test/egress-proxy.test.ts` (see *Where to work*).

- [ ] **Step 6: Commit**

```bash
git add docs/Development.md "docs/Lamproom/Running Agent Work.md" CLAUDE.md "docs/Lamproom/Deferred Work.md"
git commit -m "docs(cli): lr-project, lr-runs and lr-inbox, and their decisions in Deferred Work"
```
