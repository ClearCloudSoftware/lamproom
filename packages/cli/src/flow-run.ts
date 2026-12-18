/**
 * `pnpm lr-run-flow <flow.yaml>`: check a flow, draw it, or run it. The engine
 * decides what happens next; this host carries out its commands in one
 * process and one folder, and saves the state after every transition.
 */
import { appendFileSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { z } from 'zod';
import { connectBox, CREDENTIALS, dockerExecHost, excludeLamproom, hostGit, KIT_DIR, killTree, openBox, openRunProxy, plantedGits, pruneProxyNetworks, repoGitDirs } from '@lamproom/adapters';
import type { Box, BoxProxy, Price, ProxyEvent, RunProxy } from '@lamproom/adapters';
import { advance, entries, GIT, INFRA_RETRIES, isEgressHost, newFlowState, STOPPED_BY_YOU } from '@lamproom/core';
import type { Answers, Decision, FlowCommand, FlowEvent, FlowState, Gate, Question, RunCommand, RunEnd } from '@lamproom/core';
import type { Answerer } from './ask/broker.ts';
import { appPidOf, clearStops, either, pageAnswerer, watchStop } from './ask/page.ts';
import { noTerminal, printable, printableLine, terminalAnswerer } from './ask/terminal.ts';
import { shown as arg } from './page-shared.ts';
import { isDir, isFile, toAbs } from './config.ts';
import { agentNeeds, inside, loadFlow, NEEDS, toMermaid } from './flow-config.ts';
import type { FlowConfig, Sandbox } from './flow-config.ts';
import { appStepCommand, artifactPath, execAi, execManual, execShell, LAMPROOM_CODE, processStart, shellEnv } from './flow-exec.ts';
import type { ExecContext, StepEnd, StepRun } from './flow-exec.ts';
import { baseProjectFile, dockerDefaultMemoryMb, dockerHasGvisor, dockerNotReady, PROJECT_FILE, projectSettings } from './project.ts';
import { ensureHome, homeOf, projectBox } from './project-image.ts';
import { appSettingsFallback, appSettingsForRun, readAppSettings } from './app-settings.ts';
import { proposalOf } from './analysis-run.ts';
import { boxImage, findProject, IsolationSchema, isolationFor, SandboxSchema } from './isolation.ts';
import type { Isolation } from './isolation.ts';
import { approver } from './approvals.ts';
import { budgetState, claudeNote, costTime, monthName, monthOf, nextMonthName, usd } from './budget.ts';
import { keepArtifacts, listRuns } from './flow-logs.ts';
import { addMemories, choicesOf, readMemories, recall, RUN_MAX, runNotes } from './memory.ts';
import type { Choice } from './memory.ts';
import { openDb } from './db.ts';
import { savePlanWindows } from './plan-usage-store.ts';
import { recordVersion } from './flow-versions.ts';
import type { FlowVersion } from './flow-versions.ts';
import { guardQueue, openRunQueue, type RunQueue } from './run-queue.ts';
import { owns, projectSpendUsd, readProjects, startOf } from './projects.ts';
import type { Project } from './projects.ts';
import { CLAUDE_PRICES } from './live-cost.ts';
import { DRAFT_MODEL, isLocal, resolveSettings, TRUST } from './settings.ts';
import { ollamaAddress } from './ollama.ts';
import type { Budget, Knowledge, Trust } from './settings.ts';
import { alive, linkRefusal, readLock } from './lock.ts';
import { previewOf, stopPreview, wouldNotStop } from './preview.ts';
import { openWorkspace } from './workspace.ts';
import { claimStart, START_FILE } from './flow-start.ts';
import { commitStep, snapshot } from './workspace-git.ts';
import { GRAPH_REPORT, graphifyLine, KNOWLEDGE_DIR, SERENA_PROJECT, serenaTool } from './knowledge.ts';
import { knowledgeView, lamproomTracked, writeSerenaConfig } from './knowledge-run.ts';
import { dataDirOf, defaultProvider, OWN_RUNS, stamp } from './run.ts';
import type { RunDeps } from './run.ts';
import { pinIntact, publish, replaceFile, writePin } from './pin.ts';
import { opencodeConfigFor, prepareRun } from './models.ts';
import { applySavedKey } from './openrouter.ts';
import { asksHelp } from './cli-kit.ts';

const USAGE = [
  'usage: pnpm lr-run-flow --folder <dir> --task <file> [--workspace <task id> [--from <task id>]] [--budget-usd <n>] [--max-runs <n>] [--allow-dirty] [--page] [--over-project-budget] <flow.yaml>',
  '       pnpm lr-run-flow --check | --mermaid [--folder <dir> --task <file>] <flow.yaml>',
  '       pnpm lr-run-flow --resume <run folder> [--budget-usd <n>] [--max-runs <n>] [--page] [--over-project-budget]',
];
/** How long a run waits before its 1st, 2nd and 3rd automatic retry of a rate limit, an overload or a network error. */
export const INFRA_BACKOFF_MS = [30_000, 120_000, 480_000];
/** setTimeout's longest delay; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** How often a run waiting for a slot on this machine looks again: another host's end cannot wake it. */
const QUEUE_POLL_MS = 1000;
/**
 * Git commands that throw away uncommitted edits, which in a flow are the earlier steps' work: agent steps may
 * not run them. Staged-only restores, dry-run cleans and `git stash list`/`show` pass.
 */
// ponytail: like DEFAULT_DENY_COMMANDS, matched anywhere in the command, so a commit message quoting one is blocked
// too; and `git checkout <path>` without `--` looks like a branch switch and gets through. The floor is the snapshot
// taken before every agent step (`launch`): `git restore --source=<snapshot> -- <file>` brings a wiped file back.
/** The line the first agent step with a snapshot prints, once a run. */
export const SNAPSHOT_HINT = "-- snapshots: git restore --source=<snapshot> -- <file> brings a file back as it was before that step; each agent step's line ends with its snapshot";
const END = String.raw`(?=[\s;&|)"'\x60]|$)`;
export const DISCARD_COMMANDS = [
  String.raw`${GIT}checkout\b[^;&|\n]*\s(?:--|\.|-f|--force)${END}`,
  String.raw`${GIT}switch\b[^;&|\n]*\s(?:--discard-changes|-f|--force)${END}`,
  String.raw`${GIT}restore\b(?!(?=[^;&|\n]*\s(?:--staged|-S)${END})(?![^;&|\n]*\s(?:--worktree|-W)${END}))`,
  String.raw`${GIT}clean\b(?![^;&|\n]*\s(?:-n|--dry-run)${END})`,
  String.raw`${GIT}stash\b(?!\s+(?:list|show)\b)`,
];

const DECISION_LABELS: Record<Decision, string> = {
  approve: 'Approve (pass)',
  reject: 'Reject (fail)',
  retry: 'Retry this step',
  fail: 'Fail the flow',
};

export async function runFlow(args: string[], given: RunDeps): Promise<number> {
  // Agents, checks and the proxy choose some of the text shown: every line from here on, resume's and drive's too.
  const print = (line: string) => (given.print ?? console.log)(printable(line));
  const printErr = (line: string) => (given.printErr ?? console.error)(printable(line));
  const deps: RunDeps = { ...given, print, printErr };
  const now = deps.now ?? (() => new Date());
  // The page's start file (`launch`, flow-start.ts) is this start's alone: taken out of the environment at once, so no
  // step, and no lr-run-flow a step starts, inherits it and reads its claim as the page giving up.
  const startFile = process.env[START_FILE];
  delete process.env[START_FILE];
  const usage = () => {
    USAGE.forEach((l) => printErr(l));
    return 2;
  };

  if (asksHelp(args)) {
    USAGE.forEach(print); // --help or -h before a --, as in the other lr- commands
    return 0;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        check: { type: 'boolean' },
        mermaid: { type: 'boolean' },
        resume: { type: 'string' },
        folder: { type: 'string' },
        task: { type: 'string' },
        'budget-usd': { type: 'string' },
        'max-runs': { type: 'string' },
        'allow-dirty': { type: 'boolean' },
        workspace: { type: 'string' },
        from: { type: 'string' },
        page: { type: 'boolean' },
        'over-project-budget': { type: 'boolean' },
      },
    });
  } catch {
    return usage(); // an unknown option, or an option missing its value
  }
  const { values: v, positionals } = parsed;
  const modes = [v.check, v.mermaid, v.resume !== undefined].filter(Boolean).length;
  if (modes > 1 || ((v['allow-dirty'] || v.workspace !== undefined) && modes > 0) || ((v.page || v['over-project-budget']) && (v.check || v.mermaid))) return usage();
  if (v.from !== undefined && v.workspace === undefined) return usage(); // a start point is for a task workspace
  if (v.resume !== undefined ? positionals.length > 0 : positionals.length !== 1) return usage();
  // A flow is a recipe: a run says where to work and what to do; a check may say both, or neither; a resume has them.
  const inputs = [v.folder, v.task].filter((x) => x !== undefined).length;
  if (v.resume !== undefined ? inputs > 0 : modes ? inputs === 1 : inputs < 2) return usage();
  let maxRuns: number | undefined;
  if (v['max-runs'] !== undefined) {
    if (!/^[1-9]\d*$/.test(v['max-runs'])) {
      printErr('--max-runs: must be a whole number above 0');
      return 2;
    }
    maxRuns = Number(v['max-runs']);
  }
  let budget: number | undefined;
  if (v['budget-usd'] !== undefined) {
    if (!/^\d+(\.\d+)?$/.test(v['budget-usd'])) {
      printErr('--budget-usd: must be a number of dollars, 0 or more; 0 means no ceiling');
      return 2;
    }
    budget = Number(v['budget-usd']);
  }

  // A resumed run's steps keep the models they were checked with at the start, though a docker run's proxy lets
  // through only today's approved ones; it still needs the key.
  if (v.resume !== undefined) {
    if (deps.dataDir !== undefined) applySavedKey(deps.dataDir);
    return resume(v.resume, { maxRuns, budget, page: v.page, over: !!v['over-project-budget'] }, deps);
  }
  const yaml = positionals[0];
  const dataDir = dataDirOf(deps);
  if (!v.check && !v.mermaid) {
    const bad = settingsRefused(dataDir, print);
    if (bad) {
      printErr(`${yaml}: ${bad}, then start again`);
      return 2;
    }
  }
  // Setup can be slow and says nothing of its own: a run prints a line before each step of it that can take long (the
  // catalogue fetch here, the Docker checks in isolate, `git worktree add` below), so the runs page sees a start still
  // busy. A check or a diagram prints what it always has, so `--mermaid`'s output stays the diagram alone.
  const fetching = v.check || v.mermaid ? undefined : () => print('-- fetching the OpenRouter model list');
  const models = deps.dataDir !== undefined ? await prepareRun(deps.dataDir, printErr, fetching) : undefined;
  // A start the runs page gave up on (`launch`, flow-start.ts) ends between its setup steps, never inside one: on Windows
  // what lr-run-flow started ends with it, so a stop would cut a `git worktree add` off mid-checkout.
  const givenUp = (before: string) => {
    if (!startFile || !existsSync(startFile)) return false;
    printErr(`${yaml}: the runs page gave up on this start; stopped before ${before}`);
    return true;
  };
  // Draft mode is the project's to say, before the steps are resolved; a check or a diagram runs nothing.
  const draft = !v.check && !v.mermaid && v.folder !== undefined && draftFor(dataDir, toAbs(v.folder, deps.cwd));
  // A run reads its recipe once: the text it is checked on, and the text its version is recorded for.
  const recipe = !v.check && !v.mermaid ? recipeText(yaml, deps.cwd) : undefined;
  // The check and app commands the project's analysis proposed apply where .lamproom.yaml sets none.
  const ofProject = v.folder !== undefined ? findProject(dataDir, toAbs(v.folder, deps.cwd)) : undefined;
  const proposed = ofProject ? proposalOf(runsDirOf(deps), ofProject) : undefined;
  let loaded = loadFlow(yaml, deps.cwd, v.folder !== undefined && v.task !== undefined ? { folder: v.folder, task: v.task, budgetUsd: budget, ...(draft && { draft }), ...(proposed && { proposed }) } : undefined, recipe, models);
  // Where a run works is its project's to say, before a workspace changes the repo; a check or a diagram runs nothing.
  let isolated: Isolated | undefined;
  let capped: Capped | undefined;
  if (loaded.ok && !v.check && !v.mermaid) {
    if (givenUp("checking the project's isolation")) return 2;
    const { folder, sandbox, steps } = loaded.config;
    const project = findProject(dataDir, folder);
    const r = project ? isolate(project, sandbox, steps, dataDir, deps) : { refused: [`${folder}: not in a Lamproom project (none in ${join(dataDir, 'projects.json')}); create one for this repo first`] };
    if ('refused' in r) {
      r.refused.forEach((l) => printErr(l));
      return 2;
    }
    const mute = noOneAsks(r.isolation, steps, !!v.page, deps);
    if (mute) {
      printErr(`${yaml}: ${mute}`);
      return 2;
    }
    isolated = r;
    const month = monthOf(now().getTime());
    const c = projectCap(project!, dataDir, runsDirOf(deps), month, !!v['over-project-budget'], steps);
    if ('refused' in c) {
      printErr(c.refused);
      return c.ask ? 4 : 2;
    }
    capped = c;
  }
  // A workspace is made only for a flow that loads, then the flow is loaded again to work in it.
  let projectFile: string | null | undefined;
  if (loaded.ok && v.workspace !== undefined) {
    const ws = await openWorkspace(loaded.config.folder, v.workspace, dataDir, (path) => print(`-- making the workspace ${path}`), v.from);
    if ('error' in ws) {
      printErr(`${yaml}: --workspace: ${ws.error}`);
      return 2;
    }
    print(`-- workspace ${ws.path} on branch ${ws.branch}${ws.reused ? `, picked up again${v.from === undefined ? '' : ' (--from ignored: the workspace exists)'}` : `, new${v.from === undefined ? '' : `, building on lr/task-${v.from}`}`}`);
    // The check and the limits as the base branch has them: the task's agents may have edited the worktree's copy.
    const base = baseProjectFile(isolated!.repoPath, findProject(dataDir, loaded.config.folder)!.baseBranch, relative(ws.path, ws.folder));
    if ('error' in base) {
      printErr(`${yaml}: --workspace: ${base.error}`);
      return 2;
    }
    projectFile = base.file;
    loaded = loadFlow(yaml, deps.cwd, { folder: ws.folder, task: v.task!, budgetUsd: budget, ...(draft && { draft }), projectFile, ...(proposed && { proposed }) }, recipe, models);
  }
  if (!loaded.ok) {
    loaded.errors.forEach((l) => printErr(l));
    return 2;
  }
  const config = loaded.config;
  if (v.mermaid) {
    toMermaid(config.flow, config.steps).split('\n').forEach((l) => print(l));
    return 0;
  }
  const internal = inside(join(dataDir, 'internal'), config.yamlPath);
  config.warnings.forEach((w) => print(`-- warning: ${w}`));
  if (v.check) {
    print(`-- flow ok: ${plural(config.flow.steps.length, 'step')}, starting at ${entries(config.flow)[0]}`);
    return 0;
  }
  // The project's sandbox in place of the YAML's, so the limits below apply to it.
  config.sandbox = isolated!.sandbox;
  config.isolation = isolated!.isolation;
  let limitsLine: string | undefined;
  let imageLine: string | undefined;
  if (config.sandbox) {
    const project = projectSettings(config.folder, projectFile);
    if (!project.ok) {
      project.errors.forEach((l) => printErr(l));
      return 2;
    }
    const { limits } = project.settings;
    const fromFile = Object.keys(limits).length > 0;
    const docker = config.sandbox.runtime === 'docker';
    const guessed = docker && limits.memoryMb === undefined;
    if (guessed) {
      const mb = (deps.dockerMemoryMb ?? dockerDefaultMemoryMb)();
      if (mb !== undefined) limits.memoryMb = mb;
    }
    config.sandbox.limits = limits;
    const parts = [
      limits.memoryMb !== undefined ? `${limits.memoryMb} MB of memory${guessed ? " (a quarter of Docker's)" : ''}` : docker ? 'no memory limit (Docker did not say its size)' : "OpenSandbox's default memory",
      limits.cpus !== undefined ? plural(limits.cpus, 'CPU') : docker ? 'any CPUs' : "OpenSandbox's default CPUs",
    ];
    limitsLine = `-- sandbox limits: ${parts.join(', ')}${fromFile ? ` (from ${PROJECT_FILE})` : ''}`;
    // The project's image, from .lamproom.yaml or its latest analysis, unless the flow names its own; every box of the
    // project, whichever image, gets its home. Both are pinned with the run, so a resume keeps them.
    if (config.sandbox.runtime === 'docker') {
      const owner = readProjects(dataDir).find((p) => p.id === config.isolation!.projectId)!;
      const box = await projectBox(dataDir, runsDirOf(deps), owner, project.settings, !!config.sandbox.gvisor, { print, flowImage: !!config.isolation!.flowSandbox, ...(deps.probe && { probe: deps.probe }) });
      if ('refused' in box) {
        printErr(box.refused);
        return 2;
      }
      if (box.image) {
        config.sandbox.image = box.image;
        config.sandbox.kit = box.kit;
        imageLine = box.line;
      }
      config.sandbox.home = box.home; // made once the folder's lock is held
    }
  }

  // The lock first: a second host is told another lr-run-flow is here, not that the first one's edits are uncommitted.
  const lamproomDir = join(config.folder, '.lamproom');
  const lockPath = join(lamproomDir, 'lock');
  const taken = takeLock(lockPath);
  if ('refused' in taken) {
    printErr(`${yaml}: --folder: ${taken.refused}`);
    return 2;
  }
  let proxy: RunProxy | undefined;
  let meter: Meter | undefined;
  try {
    await cleanUpAfter(taken.stale, deps.cwd, print);
    const live = await stopPreviewHere(dataDir, isolated!.isolation.projectId, isolated!.repoPath, config.folder, print, deps.stopPreview);
    if (live) {
      printErr(`${yaml}: --folder: ${live}`);
      return 2;
    }
    // After the lock and the last host's leftovers: a start refused before this gives a box no turn at the home.
    const homeWhy = config.sandbox?.runtime === 'docker' && config.sandbox.home ? ensureHome(config.sandbox.home) : undefined;
    if (homeWhy) {
      printErr(homeWhy);
      return 2;
    }
    // A .git a box could have written, --allow-dirty or not: Lamproom's own git calls in the folder would run its config.
    const { repoPath } = isolated!;
    const dirs = repoGitDirs(repoPath, config.folder);
    if ('error' in dirs && !dirs.noRepo) {
      printErr(`${yaml}: --folder: ${dirs.error}`);
      return 2;
    }
    // Agents and checks can run `git checkout .` or `git clean`; only a clean tree can be got back.
    if (!v['allow-dirty']) {
      // ponytail: untracked files don't count: the flow's own new files (flow.yaml, runs/) usually are.
      const git = hostGit(repoPath, config.folder, ['status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude).lamproom']);
      if ('refused' in git || git.error || git.status !== 0) print(`-- warning: ${config.folder} is not in a git repository; nothing can undo the flow's edits`);
      else {
        const changed = git.stdout.split('\n').filter(Boolean).length;
        if (changed) {
          printErr(`${yaml}: --folder: uncommitted changes in ${changed} file(s); commit or stash them first, or pass --allow-dirty`);
          return 2;
        }
      }
    }
    excludeLamproom(repoPath);
    // The start is this run's from here: nothing waits between the file and the run folder's line, which the page then waits for.
    if (startFile && claimStart(startFile) === 'theirs') {
      printErr(`${yaml}: the runs page gave up on this start; stopped before making the run folder`);
      return 2;
    }

    // The run folder is claimed by making it: a name another host made first, even this second, is passed over.
    // LAMPROOM_RUNS_DIR is where the runs page looks, so a run it starts lands where it lists them.
    const runsDir = runsDirOf(deps);
    const stem = `${stamp(now())}-${config.name.replace(/[^\w.-]/g, '_')}`;
    let name = stem;
    try {
      mkdirSync(runsDir, { recursive: true });
      for (let n = 2; ; n++) {
        if (!existsSync(join(lamproomDir, name)) && claim(join(runsDir, name))) break;
        name = `${stem}-${n}`;
      }
    } catch (e) {
      printErr(`${yaml}: runs: cannot create the run folder: ${(e as Error).message}`);
      return 2;
    }
    const runDir = join(runsDir, name);
    // Relative to where it was started when it is in there, else absolute: `--resume <shown>` then works from anywhere, and the page takes its basename.
    const shown = inside(deps.cwd, runDir) ? relative(deps.cwd, runDir) : runDir;
    // A run folder inside `folder` is off limits to the agents' file tools; it is guarded before it is pinned.
    const realRun = realpathSync(runDir);
    const inFolder = inside(config.folder, realRun) ? relative(config.folder, realRun) : undefined;
    // The guard matches deny paths as globs: a path with a character a glob reads as a pattern cannot be kept out.
    if (inFolder !== undefined && !/^[\w./ -]+$/.test(inFolder)) {
      printErr(`${yaml}: runs: the run folder ${inFolder} is inside --folder, and its path has characters the guard cannot match exactly; start lr-run-flow from another folder`);
      rmSync(runDir, { recursive: true, force: true });
      return 2;
    }
    // A docker box gets the runs folder hidden under an empty one (`sandboxFor`): one that is --folder, or holds it, would
    // hide the box's whole workspace, and its edits would be lost without a word.
    if (config.sandbox?.runtime === 'docker' && inside(dirname(realRun), config.folder)) {
      printErr(`${yaml}: runs: the runs folder ${dirname(realRun)} is --folder or holds it, and a Docker box never sees the runs folder, so it would work in an empty folder; start lr-run-flow from another folder, or set LAMPROOM_RUNS_DIR elsewhere`);
      rmSync(runDir, { recursive: true, force: true });
      return 2;
    }
    // The whole runs folder, other runs' too: their state.json is what a project's monthly cap adds up. A runs folder
    // that is --folder itself would deny every file, so then only this run's.
    const runsIn = inFolder === undefined ? undefined : dirname(inFolder) === '.' ? inFolder : dirname(inFolder);
    const denyRun = runsIn === undefined ? undefined : `${runsIn}/**`;
    publish(lockPath, JSON.stringify({ pid: process.pid, runDir }), true);
    const artifactsDir = join(lamproomDir, name);
    try {
      mkdirSync(artifactsDir, { recursive: true });
    } catch (e) {
      printErr(`${yaml}: runs: cannot create the artifacts folder: ${(e as Error).message}`);
      return 2;
    }
    const maps = knowledgeFor(isolated!, config, dataDir);
    // Every agent step is told the project's base branch, so a review compares with it rather than guessing main.
    const base = findProject(dataDir, config.folder)?.baseBranch;
    const lines = [maps.line, base && `The project's base branch is ${printableLine(base)}: a task's branch starts from it and lands in it.`].filter(Boolean);
    for (const s of Object.values(config.steps)) {
      if (s.kind !== 'ai') continue;
      const guards = s.run.spec.guards!;
      s.run.spec.guards = { ...guards, denyPaths: [...(guards.denyPaths ?? []), ...(denyRun ? [denyRun] : [])], denyCommands: [...(guards.denyCommands ?? []), ...DISCARD_COMMANDS] };
      if (maps.serena) s.run.spec.tools = [...(s.run.spec.tools ?? []), maps.serena];
      if (lines.length) s.run.spec.prompt = { ...s.run.spec.prompt, preamble: [s.run.spec.prompt.preamble, ...lines].join('\n\n') };
    }
    // Lamproom's own flows (the repo analyst, knowledge builds) change with each build: not versions of anything a person edits.
    const version = recipe === undefined || internal ? undefined : recordRecipe(dataDir, config.yamlPath, recipe, print);
    const pinned = JSON.stringify({ version: 1, config, artifactsDir, maxRuns: maxRuns ?? null, ...(version && { recipe: { version: version.version, hash: version.hash } }) }, null, 2) + '\n';
    try {
      writePin(dataDir, runDir, pinned);
    } catch (e) {
      printErr(`${yaml}: ${(e as Error).message}`);
      rmSync(runDir, { recursive: true, force: true });
      rmSync(artifactsDir, { recursive: true, force: true });
      return 2;
    }

    // The host is named before the folder line: startRun returns at that line, and a run with a host and no state yet reads as starting.
    // `appPid`: the desktop app whose quit stops this run (left out, as undefined, for a run started anywhere else).
    const hostFile = join(runDir, 'host.json');
    publish(hostFile, JSON.stringify({ pid: process.pid, page: !!v.page, appPid: appPidOf() }) + '\n', true);
    const ceiling = config.budgetUsd ? `a budget of ${usd(config.budgetUsd)}` : 'no budget ceiling';
    print(`-- flow ${config.name}: ${plural(config.flow.steps.length, 'step')} in ${config.folder}, ${ceiling}`);
    print(`-- run folder ${shown}`);
    // The folder the variable names, which is this run's unless a caller passed its own (a test). Real paths, the
    // system's own: a link to Lamproom's runs/, or a drive letter in another case, is the same folder.
    const named = process.env.LAMPROOM_RUNS_DIR && resolve(deps.cwd, process.env.LAMPROOM_RUNS_DIR);
    const real = (p: string) => (existsSync(p) ? realpathSync.native(p) : p);
    if (named && real(named) !== real(OWN_RUNS)) print(`-- warning: LAMPROOM_RUNS_DIR puts this run in ${named}: the app lists it and counts its spend only if it reads that folder too, and the project budget here counts only the runs in it`);
    print(isolated!.line);
    capped!.lines.forEach((l) => print(l));
    if (limitsLine) print(limitsLine);
    if (imageLine) print(imageLine);
    const removed = shellEnv(process.env).removed;
    if (removed.length && Object.values(config.steps).some((s) => s.kind === 'shell')) print(`-- shell steps run without: ${removed.join(', ')}`);

    let box: Box | undefined;
    if (config.sandbox?.runtime === 'opensandbox') {
      const sb = config.sandbox;
      try {
        box = await (deps.openBox ?? openBox)({ image: sb.image, repo: repoPath, folder: config.folder, egress: sb.egress, credentials: sb.credentials, timeoutSeconds: BOX_SECONDS, ...(sb.limits && { limits: sb.limits }) });
      } catch (e) {
        printErr(`${yaml}: sandbox: cannot open an OpenSandbox box: ${(e as Error).message}`);
        rmSync(hostFile, { force: true }); // ponytail: only this process has written it so far, so no pid check
        return 2;
      }
      writeFileSync(join(runDir, 'sandbox.json'), JSON.stringify({ id: box.id, token: box.token }) + '\n', { mode: 0o600 }); // the relay token
      print(`-- sandbox ${box.id}: ${config.folder} at its last commit; egress ${sb.egress.join(', ') || 'none'}`);
      for (const name of box.missing) print(`-- warning: sandbox: ${name} is not set; steps that need it will fail`);
    }
    try {
      const opened = await proxyFor(config, runDir, dataDir, print, deps);
      proxy = opened?.proxy;
      meter = opened?.meter;
      opened?.lines.forEach((l) => print(l));
    } catch (e) {
      printErr(`${yaml}: sandbox: cannot start the egress proxy: ${(e as Error).message}`);
      rmSync(hostFile, { force: true }); // ponytail: only this process has written it so far, so no pid check
      return 2;
    }
    return await drive({ config, runDir, artifactsDir, shown, pinned, lockPath, state: newFlowState(), first: { type: 'start' }, maxRuns: maxRuns ?? Infinity, page: !!v.page, dataDir, repoPath, ...(maps.mount && { mapsDir: maps.mount }), ...(capped!.cap && { project: capped!.cap }), ...(box && { box }), ...(proxy && { proxy }), ...(meter && { meter }) }, deps);
  } finally {
    releaseLock(lockPath);
    await proxy?.close();
  }
}

/**
 * runtime: docker with an agent step: the run's egress proxy (run-proxy.ts), opened once the networks dead runs left
 * are pruned, and the lines that say so; none for another sandbox or a flow of checks only, whose boxes stay offline.
 * Its events go to the run's `egress.jsonl`; a refusal is also shown.
 */
async function proxyFor(config: FlowConfig, runDir: string, dataDir: string, print: (line: string) => void, deps: RunDeps): Promise<{ proxy: RunProxy; lines: string[]; meter: Meter } | undefined> {
  const sb = config.sandbox;
  const agents = Object.values(config.steps).flatMap((s) => (s.kind === 'ai' ? [s] : []));
  if (sb?.runtime !== 'docker' || !agents.length) return undefined;
  const meter: Meter = { usd: new Map(), folded: new Map() };
  const onEvent = (e: ProxyEvent) => {
    // Called from the proxy's line handler, where a throw would end lr-run-flow: a full disk or a closed terminal must not.
    // ponytail: printed, not shown, so a refusal can land inside an open prompt; route it through drive's show if that bites
    try {
      appendFileSync(join(runDir, 'egress.jsonl'), JSON.stringify(e) + '\n');
      // the host, path and reason can hold what a box sent (a model name, say): one clean line
      if (e.kind === 'denied') print(printableLine(`-- sandbox: refused ${e.host}${e.method ? ` ${e.method} ${e.path}` : ''}: ${e.reason}`));
      // What a step run's calls cost, as the proxy priced them. A line for a run whose cost is already folded is late: the loop adds it.
      if (e.kind === 'spend' && Number.isFinite(e.usd) && e.usd > 0) {
        if (meter.folded.has(e.run)) meter.onLate?.(e.run, e.usd);
        else {
          meter.usd.set(e.run, (meter.usd.get(e.run) ?? 0) + e.usd);
          meter.onSpend?.();
        }
      }
    } catch {
      // nothing to do: the run goes on without this line
    }
  };
  const openrouter = 'openrouter/';
  // Each OpenRouter model the route allows, at the price its source listed when it was approved; draft mode's free router costs nothing.
  const models: Record<string, Price> = {};
  for (const m of [...readAppSettings(dataDir).opencodeModels, ...(agents.some((s) => s.draft) ? [{ id: DRAFT_MODEL, price: { in: 0, out: 0 } }] : [])])
    if (m.id.startsWith(openrouter)) models[m.id.slice(openrouter.length)] ??= { in: m.price.in, out: m.price.out };
  const ollama = ollamaAddress(process.env);
  await (deps.pruneProxyNetworks ?? pruneProxyNetworks)();
  const proxy = await (deps.openRunProxy ?? openRunProxy)({
    image: boxImage(),
    packagesDir: LAMPROOM_CODE[0],
    egress: sb.egress,
    credentials: sb.env.filter((k) => Object.hasOwn(CREDENTIALS, k)),
    models,
    claudePrices: CLAUDE_PRICES,
    // An Ollama elsewhere is refused when the step sets up; nothing to forward to then.
    forwards: agents.some((s) => isLocal(s.run.spec.model)) && !('error' in ollama) ? [ollama.port] : [],
    onEvent,
    // A proxy that dies mid-run fails the steps after it; this says why.
    onExit: (stderr) => {
      try {
        print(`-- sandbox: the egress proxy stopped: ${stderr.replace(/\s+/g, ' ') || 'no message'}; resume the run to start a new one`);
      } catch {
        // as onEvent: a closed terminal must not end lr-run-flow
      }
    },
    // A proxy that is up but silent must not hold a step's end or a stop: each call stops waiting after a while, and this says so.
    // A flush given up on folds the step's cost without the spend lines still on the way: those come late, and the loop adds
    // them to the run's recorded cost while the run goes on (`onLate`). One that comes after the host is done is in egress.jsonl only.
    onSilent: (op) => {
      try {
        print(`-- sandbox: the egress proxy did not answer ${op} in time; Lamproom stopped waiting for it${op === 'flush' ? ", so a step's cost may be short: egress.jsonl holds every call the proxy priced" : ''}`);
      } catch {
        // as onEvent
      }
    },
  });
  return {
    proxy,
    lines: [
      `-- sandbox: proxy ${proxy.hostName}; egress ${sb.egress.join(', ') || 'model APIs only'}`,
      ...proxy.missing.map((name) => `-- warning: sandbox: ${name} is not set; steps that need it will fail`),
    ],
    meter,
  };
}

/**
 * What a docker run's proxy has priced, by step run, and who to tell when a call is added (the loop, to check the budget).
 * `folded`: runs whose end is folded, with what their CLI reported and what the proxy had priced then; a spend line for one
 * of them goes to `onLate`.
 */
interface Meter {
  usd: Map<number, number>;
  folded: Map<number, { reported: number; metered: number }>;
  onSpend?: () => void;
  onLate?: (run: number, usd: number) => void;
}

/**
 * The project's built maps for its agents: Serena as an MCP server and a line pointing at graphify's report. For a run in
 * the repo's own folder, or in a task worktree of it (the base repo's maps, read only: they miss the task's edits), on
 * this machine or in a Docker box; a subfolder has no index of its own, and an OpenSandbox box holds the last commit,
 * which never has `.lamproom/`. A worktree's Docker box gets only graphify's report, through `mount`, the maps folder to
 * mount read-only: Serena there would need the base checkout's files, untracked `.env` files too.
 * Only what Lamproom's last build made counts: none when that build failed, or when git tracks anything under
 * `.lamproom/` (the repo shipped it). Serena not in a box from an image other than Lamproom's own, and not when a `project.local.yml` would override Lamproom's project file,
 * which could hand agents its shell and editing tools, pre-approved as every injected server is.
 */
function knowledgeFor(iso: Isolated, config: FlowConfig, dataDir: string): { serena?: ReturnType<typeof serenaTool>; line?: string; mount?: string } {
  const { kn, commit } = iso.knowledge;
  const tier = iso.isolation.tier;
  const worktree = inWorktree(iso.repoPath, config.folder);
  if ((config.folder !== iso.repoPath && !worktree) || tier === 'opensandbox' || !iso.knowledge.built) return {};
  // the maps folder as the build made it: a link planted there by a run is never followed, in a worktree run or the repo's own
  if (!realDir(join(iso.repoPath, KNOWLEDGE_DIR))) return {};
  if (lamproomTracked(iso.repoPath)) return {};
  const where = tier === 'host' ? 'host' : 'box';
  const yml = join(iso.repoPath, SERENA_PROJECT);
  // lr-serena exists only in Lamproom's own image; a box from another image gets the report alone
  const serenaOk = (where === 'host' || (!worktree && iso.sandbox?.image === boxImage())) && isFile(yml) && /^read_only: true$/m.test(readFileSync(yml, 'utf8')) && !existsSync(join(iso.repoPath, KNOWLEDGE_DIR, 'serena', 'project.local.yml'));
  const report = kn.graphify && isFile(join(iso.repoPath, GRAPH_REPORT));
  const serena = kn.serena && serenaOk;
  // A worktree run's agents are told once, whichever map they get, that it is the main checkout's: Serena reads its live files, which may be on another branch
  const line = report
    ? graphifyLine(iso.repoPath, commit, worktree ? config.folder : undefined) + (worktree && serena ? ' Serena reads the main checkout too.' : '')
    : worktree && serena ? `Serena reads the main checkout, read only. Your task's edits are in ${config.folder} and are not in it. Edit files only under ${config.folder}.` : undefined;
  return {
    ...(serena && { serena: serenaTool(where, iso.repoPath, where === 'host' ? writeSerenaConfig(dataDir) : '', process.env) }),
    ...(line && { line }),
    ...(report && worktree && where === 'box' && { mount: join(iso.repoPath, KNOWLEDGE_DIR) }),
  };
}

/** True for a real folder: not a link, and no link in the way of its path. */
const realDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory() && realpathSync.native(p) === p;
  } catch {
    return false;
  }
};

/** True for a folder below `<repo>/.lamproom/worktrees`, where a task's worktree is; not that folder itself, nor one reached through a link. */
function inWorktree(repoPath: string, folder: string): boolean {
  const all = join(repoPath, '.lamproom', 'worktrees');
  // `folder` is a real path: a link in the way of `all` makes it differ from `all`, and the folder is then not trusted
  return folder !== all && inside(all, folder) && isDir(all) && realpathSync.native(all) === all;
}

/** A run takes the workspace `folder` is in: its preview, if it has a live one, stops first. Why the run must refuse, when it would not stop. */
async function stopPreviewHere(dataDir: string, projectId: string, repoPath: string, folder: string, print: (line: string) => void, stop = stopPreview): Promise<string | undefined> {
  const wt = worktreeOf(repoPath, folder);
  const id = wt && basename(wt).replace(/^task-/, '');
  const live = id ? previewOf(dataDir, projectId, id) : undefined;
  if (!id || !live || live.state === 'failed') return undefined; // a failed one runs nothing
  const r = await stop(dataDir, projectId, id);
  if (r.running) return wouldNotStop(id);
  if (!r.stopped) return undefined; // it ended by itself meanwhile
  const left = r.leftFiles ? `; it left ${r.leftFiles} ${r.leftFiles === 1 ? 'file' : 'files'} Git sees, which this run's first commit will take` : '';
  print(`-- stopped the preview of task ${id}: a run uses the workspace${left}`);
  return undefined;
}

/** The task worktree `folder` is in (or is), `<repo>/.lamproom/worktrees/task-<id>`; none for any other folder. */
function worktreeOf(repoPath: string, folder: string): string | undefined {
  if (!inWorktree(repoPath, folder)) return undefined;
  const all = join(repoPath, '.lamproom', 'worktrees');
  return join(all, relative(all, folder).split(sep)[0]);
}

/**
 * A step commit's subject: the step, and the task's first line, which is untrusted (a backlog file, Jira): control characters
 * (a NUL would make the spawn throw) become `?`, leading `#`s of a markdown heading go, and it is cut at 100 characters.
 * A task with nothing left to say gets `task <id>`, `wsDir` being `task-<id>`.
 */
function commitSubject(step: string, task: string, wsDir: string): string {
  const first = printableLine(task.split(/\r?\n/).find((l) => l.trim()) ?? '').replace(/^[#\s]+/, '');
  const line = [...first].slice(0, 100).join('').trim();
  return `${step}: ${line || `task ${wsDir.replace(/^task-/, '')}`}`;
}

const NO_ONE = 'this project is Trusted, so agents ask before edits and shell commands, and no one can answer here; run it in a terminal or from the runs page';
const NO_ONE_MANUAL = 'this flow has a manual step, and no one can answer here; run it in a terminal or from the runs page';
/** Why the run is refused when its agents would ask before edits and shell commands, or it has a manual step, and neither a terminal nor the page can answer. */
const noOneAsks = (iso: Isolation, steps: FlowConfig['steps'], page: boolean, deps: RunDeps): string | undefined => {
  if (page || (deps.canAsk ?? (!!deps.answer || !!process.stdin.isTTY))) return undefined;
  const kinds = Object.values(steps).map((s) => s.kind);
  return kinds.includes('manual') ? NO_ONE_MANUAL : iso.approvals && kinds.includes('ai') ? NO_ONE : undefined;
};

/** Where run folders go: the CLI's `deps.runsDir` (the app's runs folder, or LAMPROOM_RUNS_DIR); without it, as in tests, LAMPROOM_RUNS_DIR, else runs/ where lr-run-flow starts. */
const runsDirOf = (deps: RunDeps) => deps.runsDir ?? (process.env.LAMPROOM_RUNS_DIR ? resolve(deps.cwd, process.env.LAMPROOM_RUNS_DIR) : join(deps.cwd, 'runs'));


/**
 * The project's monthly cap as a run goes. `budget()`: its budget setting as it is now, so a cap changed on the project
 * page applies at the next check; `others(run, month)`: what its runs other than `run` have spent in `month` so far, with `claudeOnly` just the Claude part (list price).
 * No month is kept: `drive` asks for the month of `now()` at each check, so a run that crosses into a new month is
 * checked against that month's spend.
 */
interface ProjectCap { name: string; budget: () => Budget; others: (run: string, month: string, claudeOnly?: boolean) => number }
/** What a run's start or resume prints about its project's cap, and the cap `drive` keeps it to; none when uncapped. */
interface Capped { lines: string[]; cap?: ProjectCap }

/**
 * The monthly cap of `project` for `month` (`budget.ts`), the month of the clock now, or why it may not start: its runs
 * have spent the cap in it. `over`: `--over-project-budget`, which lets an *ask me first* project's run go past it. `steps`: the
 * run's steps; when none can spend (no AI step, or every one in draft mode) the cap is skipped, here and mid-run. `self`:
 * a resumed run, whose own spend in `month` counts and which is left out of the others: a step run counts in the month
 * it was spent, so what the run spent in an earlier month does not count against this one.
 */
function projectCap(project: Project, dataDir: string, runsDir: string, month: string, over: boolean, steps: FlowConfig['steps'], self?: { name: string; runs: FlowState['runs']; start: number }): Capped | { refused: string; ask?: true } {
  // A settings file broken mid-run leaves the last good cap in force: a projects.json that does not parse, or a
  // settings.json that reads as the defaults, would otherwise crash the run or drop the cap.
  let projects = readProjects(dataDir);
  const known = () => {
    try {
      projects = readProjects(dataDir);
    } catch {}
    return projects;
  };
  let last: Budget | undefined;
  const budget = () => {
    if (last && appSettingsFallback(dataDir, 'budget')) return last;
    const p = known().find((x) => x.id === project.id) ?? project;
    return (last = resolveSettings(readAppSettings(dataDir), p.type, p.overrides).budget.value);
  };
  const b = budget();
  if (!b.capUsd) return { lines: [] };
  // No cap object means `drive` never checks one either, so other runs' spend cannot pause this run mid-way.
  if (Object.values(steps).every((x) => x.kind !== 'ai' || x.draft)) return { lines: ['-- project budget: this run spends nothing; the cap is not checked'] };
  const capUsd = b.capUsd;
  // ponytail: every run's state.json is read at each check; cache by mtime if run folders reach the thousands
  const others = (run: string | undefined, m: string, claudeOnly = false) => projectSpendUsd(listRuns(runsDir), known(), project.id, m, run, claudeOnly);
  const s = budgetState(b, others(self?.name, month) + (self ? spentIn(self.runs, month, self.start) : 0));
  // Claude runs on the subscription, but its list price still counts toward the cap (option A): said, not left out.
  const claude = others(self?.name, month, true) + (self ? spentIn(self.runs.filter(claudeRun(steps)), month, self.start) : 0);
  const of = `its ${usd(capUsd)} for ${monthName(month)}`;
  if (s.over) {
    if (b.onLimit === 'ask' && over) return { lines: [`-- project budget: over ${of}; running anyway (--over-project-budget)`] };
    const why = `project ${project.name} has spent ${usd(s.spentUsd)}${claudeNote(claude)} of ${of}; raise its monthly cap in the project settings, or wait for ${nextMonthName(month)}`;
    return b.onLimit === 'ask' ? { refused: `${why}; to run it anyway, add --over-project-budget`, ask: true } : { refused: why };
  }
  const lines = [`-- project budget: ${usd(s.spentUsd)}${claudeNote(claude)} of ${usd(capUsd)} spent in ${monthName(month)}`];
  if (s.alert) lines.push(`-- warning: project ${project.name} has spent ${s.pct}% of ${of}`);
  return { lines, cap: { name: project.name, budget, others } };
}

/**
 * A run's isolation, decided as it starts: the sandbox it gets and the line saying so; `repoPath`: its project's repo;
 * `knowledge`: its knowledge setting, the commit its maps were last built from, and whether that build made them.
 */
interface Isolated { sandbox?: Sandbox; isolation: Isolation; line: string; repoPath: string; knowledge: { kn: Knowledge; commit?: string | null; built: boolean } }

/** The recipe at `yaml`, read once for a run; undefined when it cannot be read, as loadFlow then says. */
function recipeText(yaml: string, cwd: string): string | undefined {
  try {
    return readFileSync(toAbs(yaml, cwd), 'utf8');
  } catch {
    return undefined;
  }
}

/** The recipe's version for its text, recording a file edited by hand since its last save; a database that fails costs the run its `recipe`, not the run. */
function recordRecipe(dataDir: string, path: string, text: string, print: (line: string) => void): FlowVersion | undefined {
  try {
    return recordVersion(dataDir, path, text, 'disk');
  } catch (e) {
    print(`-- warning: the recipe's version was not recorded: ${(e as Error).message}`);
    return undefined;
  }
}

/** Whether the project `folder` is in has draft mode on (app → type → project); false for a folder in no project. */
function draftFor(dataDir: string, folder: string): boolean {
  const p = findProject(dataDir, folder);
  return !!p && resolveSettings(readAppSettings(dataDir), p.type, p.overrides).draft.value;
}

/**
 * The isolation `project` gives a run of a flow whose own sandbox is `flowSandbox` (`isolation.ts`); or why it may not
 * run, a line each: a tier this machine cannot give, or a box that cannot start or log in.
 */
function isolate(project: Project, flowSandbox: Sandbox | undefined, steps: FlowConfig['steps'], dataDir: string, deps: RunDeps): Isolated | { refused: string[] } {
  const resolved = resolveSettings(readAppSettings(dataDir), project.type, project.overrides);
  const trust = resolved.trust.value;
  const probe = deps.docker ?? { gvisor: () => dockerHasGvisor(), notReady: (image: string) => dockerNotReady(image) };
  // Docker can take its time to answer: one line before whichever check comes first.
  let said = false;
  const checking = () => {
    if (!said) deps.print?.('-- checking Docker');
    said = true;
  };
  const docker = { gvisor: () => (checking(), probe.gvisor()), notReady: (image: string) => (checking(), probe.notReady(image)) };
  const needs = agentNeeds(steps).flatMap((n) => n.credential ?? []);
  const r = isolationFor(trust, flowSandbox, needs, trust === 'untrusted' && docker.gvisor(), project.networkHosts ?? []);
  if ('refused' in r) return { refused: [r.refused] };
  if (r.sandbox?.runtime === 'docker') {
    const why = docker.notReady(r.sandbox.image);
    if (why) return { refused: [why] };
    // The egress proxy an agent's box goes through runs in Lamproom's own image, whichever image the boxes use.
    const proxy = r.sandbox.image !== boxImage() && Object.values(steps).some((s) => s.kind === 'ai') && docker.notReady(boxImage());
    if (proxy) return { refused: [`the egress proxy: ${proxy}`] };
    // A container cannot read the claude login (the macOS keychain, or %USERPROFILE%\.claude\.credentials.json on Windows): it needs a token.
    const how = (k: string) => (k === NEEDS.claude.credential ? `Run \`claude setup-token\` and set ${k}` : k === NEEDS.openrouter.credential ? `Save the key in Settings → LLM Provider → OpenRouter, or set ${k}` : `Set ${k}`);
    const unset = needs.filter((k) => !process.env[k]).map((k) => `${k} is not set: a container cannot use this machine's login. ${how(k)} where Lamproom runs`);
    if (unset.length) return { refused: unset };
  }
  const asks = r.approvals ? '; agents ask before edits and shell commands' : '';
  // A copy: the run's sandbox may be this very object, and gets the project's limits.
  const isolation: Isolation = { projectId: project.id, trust, tier: r.tier, approvals: r.approvals, ...(flowSandbox && { flowSandbox: structuredClone(flowSandbox) }) };
  return { sandbox: r.sandbox, isolation, line: `-- isolation: ${TRUST[trust].label} (${r.tier}), from project ${project.name}${asks}`, repoPath: project.repoPath, knowledge: { kn: resolved.knowledge.value, commit: project.knowledgeBuild?.commit, built: ['built', 'stale'].includes(knowledgeView(runsDirOf(deps), project, resolved.knowledge.value).status) } };
}

/** Makes `dir`; false when it already exists. */
function claim(dir: string): boolean {
  try {
    mkdirSync(dir);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}

/** `1 step`, `2 steps`. */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `$0.12`, or `cost unknown` when the provider reported none. */
const cost = (n: number | null) => (n === null ? 'cost unknown' : usd(n));

/**
 * Takes the folder's lock for this process, or says why not. A lock left by a process that is gone is moved
 * aside, then checked: a lock another host took meanwhile, moved by mistake, is put back. `stale` is the lock
 * replaced, whose run may have left processes running.
 */
// ponytail: a third host taking the lock between a mistaken move and its return still gets in.
function takeLock(path: string): { refused: string } | { stale?: { pid: unknown; runDir: unknown } } {
  const link = linkRefusal(dirname(path));
  if (link) return { refused: link };
  try {
    mkdirSync(dirname(path)); // .lamproom only: a folder that has gone is not made again
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return { refused: `cannot take the lock: ${(e as Error).message}` };
  }
  let stale: { pid: unknown; runDir: unknown } | undefined;
  for (;;) {
    try {
      publish(path, JSON.stringify({ pid: process.pid }), false);
      return { stale };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return { refused: `cannot take the lock: ${(e as Error).message}` };
    }
    const held = readLock(path);
    if (held === undefined) continue; // released meanwhile
    if (held === null) return { refused: `cannot read ${path}; if no lr-run-flow is working here, delete it` };
    if (typeof held.pid === 'number' && alive(held.pid)) {
      return { refused: `another lr-run-flow (pid ${held.pid}) is working here${typeof held.runDir === 'string' ? ` on ${held.runDir}` : ''}; if it is not, delete ${path}` };
    }
    const aside = `${path}.${process.pid}.stale`;
    try {
      renameSync(path, aside);
    } catch {
      continue; // another host moved it first
    }
    if (readLock(aside)?.pid !== held.pid) {
      try {
        linkSync(aside, path); // not the stale lock: put it back
      } catch {
        // taken again meanwhile; that host holds the folder now
      }
      rmSync(aside, { force: true });
      continue;
    }
    rmSync(aside, { force: true });
    stale = { pid: held.pid, runDir: held.runDir };
  }
}

/**
 * Stops what a lr-run-flow that died left running in `runDir`: the process of each run whose log has a `pid` line
 * and no `result`. A pid is signalled only while its process is the one the log recorded, by its start time:
 * the pid may be another process's by now. A group (a check's, or an agent's on this machine) is signalled even when
 * its shell or CLI has gone, but not on Windows: there no start time is known, and a tree kill of a reused pid would
 * end someone else's process. `stopped` counts runs: a whole process group is one.
 */
export async function stopLeftovers(runDir: string, platform: NodeJS.Platform = process.platform): Promise<{ stopped: number; unsure: string[] }> {
  const targets: { pid: number; group: boolean }[] = [];
  const unsure: string[] = [];
  let logs: string[] = [];
  try {
    logs = readdirSync(runDir).filter((f) => /^\d{3}-.+\.jsonl$/.test(f));
  } catch {
    return { stopped: 0, unsure }; // the run folder has gone with its logs
  }
  for (const f of logs) {
    const lines = (readText(join(runDir, f)) ?? '').split('\n').flatMap((l) => {
      try {
        return [JSON.parse(l) as { kind?: unknown; pid?: unknown; group?: unknown; started?: unknown }];
      } catch {
        return [];
      }
    });
    const line = lines.find((l) => l.kind === 'pid' && typeof l.pid === 'number' && l.pid > 0);
    if (!line || lines.some((l) => l.kind === 'result')) continue;
    const pid = line.pid as number;
    const group = line.group === true;
    const started = processStart(pid);
    if (started === undefined) {
      if (group && platform !== 'win32') targets.push({ pid, group }); // the shell has gone; what it left in its group has not, perhaps
    } else if (started === line.started) targets.push({ pid, group });
    else unsure.push(`pid ${pid} (${join(runDir, f)})`);
  }
  const signal = (sig: NodeJS.Signals | 0) => targets.filter((t) => killTree(t.pid, sig, t.group, platform)); // false: gone
  const hit = signal('SIGTERM');
  for (let i = 0; i < 20 && signal(0).length; i++) await new Promise((r) => setTimeout(r, 100)); // 2 s to go quietly
  signal('SIGKILL');
  return { stopped: hit.length, unsure };
}

/** Says what a replaced stale lock's lr-run-flow left behind, and stops what is still running. */
async function cleanUpAfter(stale: { pid: unknown; runDir: unknown } | undefined, cwd: string, print: (line: string) => void): Promise<void> {
  if (!stale) return;
  // Locks written before run folders were absolute hold one relative to that host's own folder.
  const runDir = typeof stale.runDir === 'string' ? resolve(cwd, stale.runDir) : undefined;
  const known = runDir !== undefined && existsSync(runDir);
  const { stopped, unsure } = known ? await stopLeftovers(runDir) : { stopped: 0, unsure: [] };
  const what = !known
    ? '; check that none of its agents or checks are still running'
    : stopped
      ? `; stopped ${plural(stopped, 'run')} it left running`
      : '';
  print(`-- warning: a lr-run-flow (pid ${String(stale.pid)}) ended without cleaning up${what}`);
  for (const u of unsure) print(`-- warning: ${u} is running but may not be the process its run started; check it yourself`);
}

/** Removes the lock while it is this host's: a check may have deleted it, and another host taken the folder since. */
function releaseLock(path: string): void {
  if (readLock(path)?.pid === process.pid) rmSync(path, { force: true });
}

/**
 * The one terminal that gates and agents share: prompts take turns, first come first served, and lines shown
 * while one is open wait until it closes.
 */
function terminal(answer: Answerer, print: (line: string) => void) {
  let turn: Promise<unknown> = Promise.resolve();
  let open = false;
  const held: string[] = [];
  return {
    show(line: string) {
      if (open) held.push(line);
      else print(line);
    },
    /** Asks `questions` once the terminal is free, printing `heading` first. */
    ask(questions: Question[], signal: AbortSignal, heading?: string): Promise<Answers> {
      const mine = turn.then(async () => {
        signal.throwIfAborted();
        open = true;
        if (heading) print(heading);
        try {
          return await answer(questions, signal);
        } finally {
          open = false;
          held.splice(0).forEach((l) => print(l));
        }
      });
      turn = mine.catch(() => {});
      return mine;
    },
  };
}

/** The file's text, or undefined when it cannot be read. */
function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** The parsed JSON text, or undefined when there is none or it is not JSON. */
function parseJson(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * A `settings.json` that does not parse refuses a run, start or resume: on the defaults it would quietly lose the
 * app's trust, cap, draft mode and models. A key the schema refuses runs on its default alone, said so.
 */
function settingsRefused(dataDir: string, print: (line: string) => void): string | undefined {
  const { refused, invalid } = appSettingsForRun(dataDir);
  if (invalid) print(`-- settings.json: ${invalid}; this run uses Lamproom's default for each`);
  return refused && `${refused}; fix or delete it`;
}

/**
 * `--resume <dir>`: continues a stopped, paused or crashed flow from its pinned flow.json and its state.json,
 * with the `--max-runs` and budget it started with unless others are given.
 */
async function resume(typed: string, given: { maxRuns?: number; budget?: number; page?: boolean; over?: boolean }, deps: RunDeps): Promise<number> {
  const print = deps.print ?? console.log;
  const printErr = deps.printErr ?? console.error;
  const refuse = (why: string) => {
    printErr(`${typed}: cannot resume: ${why}`);
    return 2;
  };
  const runDir = resolve(deps.cwd, typed);
  const dataDir = dataDirOf(deps);
  // A file there but unusable is said so: only an absent one is missing.
  const stateText = readText(join(runDir, 'state.json'));
  if (stateText === undefined) return refuse('no state.json');
  const parsed = parseJson(stateText);
  if (parsed === undefined) return refuse('state.json is not JSON; start the flow again');
  if (!StateSchema.safeParse(parsed).success) return refuse("state.json is not a flow's state; start the flow again");
  const state = parsed as FlowState;
  const text = readText(join(runDir, 'flow.json'));
  if (text === undefined) return refuse('no flow.json');
  // Before any field is read: a flow.json this run did not write (edited, or a run paused before they were signed) is not trusted at all.
  let intact: boolean;
  try {
    intact = pinIntact(dataDir, runDir, text);
  } catch (e) {
    return refuse((e as Error).message); // an unusable run-key or data folder
  }
  if (!intact) return refuse('flow.json is not the one this run wrote (edited, or from before runs were signed); start the flow again');
  const pinned = parseJson(text) as { version?: unknown; config: FlowConfig; artifactsDir: string; maxRuns?: number | null } | undefined;
  if (!pinned) return refuse('flow.json is not JSON');
  if (pinned.version !== 1) return refuse('made by a different version of lr-run-flow');
  if (state.status !== 'running') return refuse(`the flow already ended (${state.status})`);
  // A run folder inside --folder is the agents' to write: the isolation pinned is read as untrusted input.
  const EDITED = "its project's isolation changed since it started, or its flow.json was edited; start the flow again";
  const pin = PinSchema.safeParse(pinned.config);
  if (!pin.success) return refuse(EDITED);
  // As parsed, with its defaults: a docker box pinned before docker took an egress list gets none, the model APIs only.
  Object.assign(pinned.config, pin.data);
  // A folder moved or deleted since is not made again: the flow would carry on in an empty one.
  if (!isDir(pinned.config.folder)) return refuse(`folder not found: ${pinned.config.folder}`);
  // The pin is checked against its project as it is now: a run folder inside --folder is the agents' to write, and a
  // pin they edited must not take the run below its project's tier. A run pinned before isolation was has no project
  // id: it is its folder's project's, and its sandbox was the flow's own.
  const bad = settingsRefused(dataDir, print);
  if (bad) return refuse(`${bad}, then resume again`);
  const was = pinned.config.isolation;
  const project = was ? readProjects(dataDir).find((p) => p.id === was.projectId) : findProject(dataDir, pinned.config.folder);
  if (!project) return refuse('its project is gone');
  if (!owns(project, realpathSync.native(pinned.config.folder))) return refuse(`its folder is no longer in its project ${project.name}`);
  // The innermost owner, as a start takes it: an edited pin must not move a nested project's run onto an outer one.
  const home = findProject(dataDir, pinned.config.folder);
  if (home?.id !== project.id) return refuse(`the pin names project ${project.id}, but the folder belongs to ${home?.name ?? 'no project'}; start the flow again`);
  const now = isolate(project, was ? was.flowSandbox : pinned.config.sandbox, pinned.config.steps, dataDir, deps);
  if ('refused' in now) {
    now.refused.forEach((l) => printErr(`${typed}: cannot resume: ${l}`));
    return 2;
  }
  // Limits are the project's, set as the run started, and so are its home and its image with the kit (the analysis may
  // name another since: the run keeps its own); hosts a person let through since are added to egress.
  const kept = pinned.config.sandbox?.runtime === 'docker' && pinned.config.sandbox.kit !== undefined;
  const bare = (sb: Sandbox | undefined) => sb && { ...sb, limits: undefined, egress: undefined, home: undefined, ...(kept && { image: undefined, kit: undefined }) };
  const same = isDeepStrictEqual(bare(now.sandbox), bare(pinned.config.sandbox)) && (!was || (was.tier === now.isolation.tier && was.approvals === now.isolation.approvals));
  if (!same) return refuse(EDITED);
  const mute = noOneAsks(now.isolation, pinned.config.steps, !!given.page, deps);
  if (mute) return refuse(mute);
  const config = { ...pinned.config, isolation: now.isolation, budgetUsd: given.budget ?? pinned.config.budgetUsd ?? 0 };
  // The home is its project's (made again once the lock is held): a pin naming another folder would have this host make
  // and open one up wherever it says.
  const boxHome = config.sandbox?.runtime === 'docker' ? config.sandbox.home : undefined;
  if (boxHome !== undefined && boxHome !== homeOf(dataDir, project.id)) return refuse(`the run's home ${boxHome} is not this project's (${homeOf(dataDir, project.id)}); start a new run`);
  const held = parseJson(readText(join(runDir, 'sandbox.json'))) as { id?: unknown; token?: unknown } | undefined;
  const recorded = typeof held?.id === 'string' && typeof held.token === 'string' ? { id: held.id, token: held.token } : undefined;
  // Only docker boxes each step itself; any other sandbox without its box would run the steps on this machine.
  if (config.sandbox && config.sandbox.runtime !== 'docker' && !recorded) return refuse('its OpenSandbox box is not recorded in sandbox.json; start the flow again');
  const spent = sumCost(state.runs);
  if (config.budgetUsd && spent >= config.budgetUsd) {
    return refuse(`the budget is spent, ${usd(spent)}${claudeNote(sumCost(state.runs.filter(claudeRun(pinned.config.steps))))} of ${usd(config.budgetUsd)}; give a larger one, or 0 for none, with --budget-usd`);
  }
  // A step run's cost counts in the month it was spent, and the cap that applies is this month's: what the run spent in
  // an earlier month does not count. A run folder named without its time counts in this month.
  const at = (deps.now ?? (() => new Date()))().getTime();
  const self = { name: basename(runDir), runs: state.runs, start: startOf(basename(runDir)) || at };
  const capped = projectCap(project, dataDir, dirname(runDir), monthOf(at), !!given.over, pinned.config.steps, self);
  if ('refused' in capped) {
    if (!capped.ask) return refuse(capped.refused);
    printErr(`${typed}: cannot resume: ${capped.refused}`);
    return 4; // not refuse(): the page may lift this one
  }
  // The YAML is not read again, and uncommitted changes are not checked: the tree holds the flow's own edits now.
  const lockPath = join(config.folder, '.lamproom', 'lock');
  const taken = takeLock(lockPath);
  if ('refused' in taken) return refuse(taken.refused);
  let proxy: RunProxy | undefined;
  let meter: Meter | undefined;
  try {
    publish(lockPath, JSON.stringify({ pid: process.pid, runDir }), true);
    await cleanUpAfter(taken.stale, deps.cwd, print);
    const live = await stopPreviewHere(dataDir, project.id, project.repoPath, config.folder, print, deps.stopPreview);
    if (live) return refuse(live);
    // Its own runs too, should the lock of the host that died with them have been deleted by hand.
    const { stopped, unsure } = await stopLeftovers(runDir);
    if (stopped) print(`-- stopped ${plural(stopped, 'run')} the last lr-run-flow left running`);
    for (const u of unsure) print(`-- warning: ${u} is running but may not be the process its run started; check it yourself`);
    // Made again should it have gone (Docker would make it root-owned).
    const homeWhy = boxHome !== undefined ? ensureHome(boxHome) : undefined;
    if (homeWhy) return refuse(homeWhy);
    // Before it says so: the runs page takes that line as success.
    let box: Box | undefined;
    if (recorded) {
      try {
        box = await (deps.connectBox ?? connectBox)(recorded.id, { folder: config.folder, token: recorded.token });
      } catch (e) {
        // Never a fresh box: the flow's edits so far live only in the one that is gone.
        return refuse(`${(e as Error).message}: its edits cannot be resumed; start the flow again`);
      }
    }
    // A fresh proxy, on the pinned egress: with the hosts a person let through since.
    let proxyLines: string[] = [];
    try {
      const opened = await proxyFor(config, runDir, dataDir, print, deps);
      proxy = opened?.proxy;
      meter = opened?.meter;
      proxyLines = opened?.lines ?? [];
    } catch (e) {
      return refuse(`sandbox: cannot start the egress proxy: ${(e as Error).message}`);
    }
    // A dead host's questions have no one waiting; the steps they came from run again and ask afresh.
    for (const d of ['asks', 'answers']) rmSync(join(runDir, d), { recursive: true, force: true });
    clearStops(runDir); // and its stop and pause files, before this host is named and the page can write new ones
    print(`-- resuming ${typed}`);
    capped.lines.forEach((l) => print(l));
    proxyLines.forEach((l) => print(l));
    const runs = given.maxRuns ?? pinned.maxRuns ?? Infinity;
    // A new budget goes into the pin, for the next resume; signed again either way, so a pin from before the run's name
    // was signed has it from now on.
    const pin = given.budget === undefined ? text! : JSON.stringify({ ...pinned, config }, null, 2) + '\n';
    writePin(dataDir, runDir, pin);
    // The maps a worktree's box reads are the base repo's, as they are now: the pin holds the agents' line, not the mount.
    const mapsDir = config.sandbox?.runtime === 'docker' ? knowledgeFor(now, config, dataDir).mount : undefined;
    return await drive({ config, runDir, artifactsDir: pinned.artifactsDir, shown: typed, pinned: pin, lockPath, state, first: { type: 'resume' }, choices: ChoicesSchema.parse((parsed as { choices?: unknown }).choices), maxRuns: runs, page: !!given.page, dataDir, repoPath: project.repoPath, ...(mapsDir && { mapsDir }), ...(capped.cap && { project: capped.cap }), ...(box && { box }), ...(proxy && { proxy }), ...(meter && { meter }) }, deps);
  } finally {
    releaseLock(lockPath);
    await proxy?.close();
  }
}

/** What `--resume` reads from a pinned config before trusting it; the rest of the config is not checked. */
const PinSchema = z.object({ folder: z.string(), sandbox: SandboxSchema.optional(), isolation: IsolationSchema.optional() });

/** What `--resume` reads from a state before trusting it: the flow's status, its steps and its runs; other keys are allowed. */
const StateSchema = z.object({
  status: z.enum(['running', 'done', 'failed']),
  steps: z.record(z.string(), z.unknown()),
  runs: z.array(z.object({ id: z.number(), step: z.string(), live: z.boolean(), costUsd: z.number().min(0).nullable() })),
});

/** The choices a paused run kept (see `drive`). Missing or not this shape (a run paused before they were kept; a file edited) is none: it never refuses a resume. */
const ChoicesSchema = z.array(z.object({ step: z.string(), ask: z.string(), text: z.string() })).catch([]);

const claudeRun = (steps: FlowConfig['steps']) => (r: { step: string }) => {
  const st = steps[r.step];
  return st?.kind === 'ai' && st.run.adapter === 'claude-code';
};
/** What the runs cost, as far as their providers reported it. */
const sumCost = (runs: FlowState['runs']) => runs.reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
/** What the runs spent in `month` (`'2026-11'`): each counts where its `costAt` says, else on `start`, its run's start. */
const spentIn = (runs: FlowState['runs'], month: string, start: number) => runs.reduce((n, r) => (monthOf(costTime(r.costAt, start)) === month ? n + (r.costUsd ?? 0) : n), 0);

/**
 * The artifacts to copy into an OpenSandbox box before a process starts: every file here except the outputs of
 * agents still running (their copy in the box is newer) and the verdicts, which only ever travel back.
 */
export function pushable(artifactsDir: string, producing: Set<string>): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory() && e.name !== '.outcomes') walk(p);
      else if (e.isFile() && !producing.has(p)) out.push(p);
    }
  };
  if (existsSync(artifactsDir)) walk(artifactsDir);
  return out;
}

/** How long an OpenSandbox box lives unattended: a paused flow keeps its box for --resume this long. */
const BOX_SECONDS = 86_400;

/**
 * Each step's box: the folder (its cwd) and the artifacts read-write, `mounts` read-only; only agents go online.
 * The git dir of the project's repo at `repoPath` (its worktrees' too) is mounted read-only over the folder:
 * Lamproom's own git calls on this machine use only it (`hostGit`), and would run a `core.fsmonitor` a box
 * wrote there. Flows commit on the host (workspace-git.ts), never in a box. `maps`: a task worktree's agents also read the
 * base repo's maps folder, read-only (the worktree is a folder of its own, outside it); a check's offline box gets none.
 * Lamproom's data folder (`dataDir`) and the runs folder (`runsDir`) are hidden from every box, wherever the cwd or a mount
 * brings them in (a project on Lamproom's own repo holds both): the data folder holds the API key and `secrets.json`, the
 * runs folder every run's logs, questions and answers, and a paused run's `flow.json`. A box needs nothing from either.
 * With the run's `proxy`, an agent box joins its network, reaches only `sb.egress` and the model APIs through it, and
 * gets the credentials' fakes in place of their names; a check box stays offline either way. A box made for a step run
 * (`run`) gets that run's tagged `envFor` and `routesFor`.
 */
export const sandboxFor = (sb: Extract<Sandbox, { runtime: 'docker' }>, artifactsDir: string, repoPath: string, dataDir: string, runsDir: string, proxy?: BoxProxy & Pick<RunProxy, 'envFor' | 'routesFor'>, makeHost = dockerExecHost, maps?: string): NonNullable<ExecContext['sandbox']> => {
  const dirs = repoGitDirs(repoPath, repoPath);
  const git = 'error' in dirs ? undefined : dirs.gitDir;
  const hide = [...new Set([dataDir, runsDir].flatMap((p) => [p, existsSync(p) ? realpathSync.native(p) : p]))]; // native: on-disk case, as mounts are
  return ({ online, tmpDir, mounts = [], run }) => makeHost(
    {
      tier: sb.gvisor ? 'gvisor' : 'container',
      image: sb.image,
      egressAllow: online && proxy ? sb.egress : [],
      ...(sb.limits && { limits: sb.limits }),
      ...(sb.kit && { kit: sb.kit }),
      ...(sb.home && { home: sb.home }),
      mounts: [{ source: artifactsDir, target: artifactsDir }, ...[...mounts, ...(git ? [git] : []), ...(maps && online && realDir(maps) ? [maps] : [])].map((m) => ({ source: m, target: m, readOnly: true }))],
      hide,
      // sandbox.env is for the agents; a check gets none of it, only what lr-run-flow sets (LAMPROOM_*)
      env: online ? sb.env.filter((k) => !proxy || !Object.hasOwn(CREDENTIALS, k)) : [], // names: the exec host reads the values, so the step log holds none
    },
    // The box of step run `run` gets that run's env and routes: its model calls carry its tag, which the proxy counts them under.
    { ...(tmpDir && { tmpDir }), ...(online && proxy && { proxy: run === undefined ? proxy : { ...proxy, env: proxy.envFor(run), routes: proxy.routesFor(run) } }) },
  );
};

interface Drive {
  config: FlowConfig;
  runDir: string;
  artifactsDir: string;
  /** The run folder as the --resume hint shows it. */
  shown: string;
  /** flow.json's text, to write again should a check delete it. */
  pinned: string;
  lockPath: string;
  state: FlowState;
  first: FlowEvent;
  maxRuns: number;
  /** runtime: opensandbox: the box the whole run works in. */
  box?: Box;
  /** runtime: docker with an agent step: the run's egress proxy, its agent boxes' only way out. */
  proxy?: RunProxy;
  /** With the proxy: what it has priced of each step run so far. */
  meter?: Meter;
  /** `--page`: the runs page may also answer and decide (ask/page.ts); its Stop works on any run. */
  page: boolean;
  /** Lamproom's data folder, where the run's project and its saved approvals are. */
  dataDir: string;
  /** The top folder of the run's project's repo. */
  repoPath: string;
  /** A task worktree's Docker box: the base repo's maps folder, mounted read-only. */
  mapsDir?: string;
  /** Its project's monthly cap; none when the project has none, or the run goes past it (`--over-project-budget`). */
  project?: ProjectCap;
  /** The choices and manual notes the run kept before it was paused, from its state.json; none for a run paused before they were kept. */
  choices?: Choice[];
}

/** Feeds the engine from `first` until the flow ends or waits on a person, and resolves with the exit code. */
async function drive(d: Drive, deps: RunDeps): Promise<number> {
  const print = deps.print ?? console.log;
  const now = deps.now ?? (() => new Date());
  const { config } = d;
  let state = d.state;
  const live = new Map<number, { cmd: RunCommand; run: StepRun }>();
  /** OpenSandbox: artifact files agents still running are writing in the box. */
  const producing = new Set<string>();
  /** Every run not yet ended, stopping ones included, for a second Ctrl+C to kill. */
  const running = new Set<StepRun>();
  // The flow's budget: each agent run may spend what is left, and once it is spent the flow stops and waits.
  const budget = config.budgetUsd ?? 0; // a flow.json from before budgets has none
  let overBudget = false;
  // The project's cap too: what is left of it, with other runs' spend read again each time.
  const projectCapUsd = () => d.project?.budget().capUsd ?? null;
  // Each check reads the month from the clock then, never one kept from the start: a run that crosses into a new month is
  // checked against that month's spend, not the old one's.
  const month = () => monthOf(now().getTime());
  const runStart = startOf(basename(d.runDir)) || now().getTime();
  // A run in a task worktree has its agent steps' work committed there by the host; a run in the person's own folder, never. OpenSandbox's work comes back as a patch.
  const wsRoot = d.box ? undefined : worktreeOf(d.repoPath, config.folder);
  /**
   * What the proxy has priced of the runs going now: they are spending it now, so it counts in this month and in the flow's.
   * Their folded cost replaces it once they end. A run the engine has superseded is no longer live in the state, but its box
   * is still spending until the host sees it end: it counts while the host holds it. A late line of a folded run never does.
   */
  const meteredNow = () => {
    let n = 0;
    for (const [id, usd] of d.meter?.usd ?? []) if (live.has(id) || state.runs.find((r) => r.id === id)?.live) n += usd;
    return n;
  };
  const spentNow = () => sumCost(state.runs) + meteredNow();
  /**
   * What step run `run` costs, `reported` by its CLI: behind the proxy, what the proxy priced or what the CLI reported,
   * whichever is more. The proxy sees every call the CLI reports, so the two are never added.
   */
  const booked = (run: number, reported: number | null) => {
    const metered = d.meter?.usd.get(run);
    return metered === undefined ? reported : Math.max(reported ?? 0, metered);
  };
  /** The part of `projectSpent` that is Claude at list price: counted against the cap, not billed. */
  const projectClaude = (m: string) => d.project!.others(basename(d.runDir), m, true) + spentIn(state.runs.filter(claudeRun(config.steps)), m, runStart);
  /** What the project has spent in month `m`: its other runs, this run's recorded costs, and what the proxy has priced of its live ones. */
  const projectSpent = (m: string) => d.project!.others(basename(d.runDir), m) + spentIn(state.runs, m, runStart) + meteredNow();
  // One check is one month: `m` is read once and used for the others' spend and this run's own.
  const projectLeft = (m?: string) => {
    const cap = projectCapUsd();
    return cap ? cap - projectSpent(m ?? month()) : Infinity;
  };
  let overFlow = false;
  let overProject = false;
  /** The month the project's cap was found spent in, for the end line: the clock may have moved on by then. */
  let spentMonth = '';
  const spentOut = () => {
    if (ended) return false;
    overFlow = budget > 0 && spentNow() >= budget;
    const m = d.project ? month() : ''; // no cap: the clock is not read
    overProject = projectLeft(m) <= 0;
    if (overProject) spentMonth = m;
    return overFlow || overProject;
  };
  /** Runs waiting to launch; `due` is when, in ms since the epoch (0: now), later for an automatic retry's wait. */
  const queued: { cmd: RunCommand; due: number }[] = [];
  const place = (c: RunCommand) => ({ runDir: d.runDir, run: c.run });
  /** Some due run waits for a slot, and so the loop looks again every `queuePollMs`; `told`: the runs that said so. */
  let slotWait = false;
  const told = new Set<string>(); // by run, and by step attempt for the automatic retries
  /** Manual runs a Pause ended: interrupted, not failed, so --resume asks them again. */
  const pausedManual = new Set<number>();
  /** Runs a page Stop ended (`stops/<id>`): a Pause in the same poll leaves them stopped. */
  const stoppedByYou = new Set<number>();
  /** Parked runs whose question was answered as they parked (`StepEnd.answers`): picked up again, never asked. */
  const lateAnswered = new Set<number>();
  /** What host.json says: a due run waits for a slot and none of this flow's runs is going. */
  let hostQueued = false;
  const inbox: FlowEvent[] = [];
  let ended: 'done' | 'failed' | undefined;
  let stopping = false;
  /** A page Pause: the runs going finish, nothing new starts, and the flow ends paused once none is live. */
  let pausing = false;
  let crashed: { error: unknown } | undefined;
  let wake = () => {};
  // A priced call wakes the loop to check the budget; `wake` is reassigned for each wait, so it is called by name.
  if (d.meter) d.meter.onSpend = () => wake();
  // A spend line after the run's cost was folded (its flush was given up on) adds what it changes: the booked cost is the
  // larger of the CLI's report and the proxy's total, so a line that leaves the report ahead adds nothing.
  if (d.meter) {
    const m = d.meter;
    m.onLate = (run, usd) => {
      const f = m.folded.get(run)!;
      const before = Math.max(f.reported, f.metered);
      f.metered += usd;
      const more = Math.max(f.reported, f.metered) - before;
      if (more > 0) post({ type: 'cost', run, usd: more });
    };
  }
  const post = (event: FlowEvent) => {
    inbox.push(event);
    wake();
  };
  /** An error in a callback reaches the loop, which handles it like its own. */
  const crash = (error: unknown) => {
    crashed ??= { error };
    wake();
  };

  // The answerer prints its own lines ("question 1 of 2") while its prompt is open, so it gets the bare print.
  const answer = deps.answer ?? (process.stdin.isTTY ? terminalAnswerer(undefined, print) : undefined);
  const term = answer && terminal(answer, print);
  const page = d.page ? pageAnswerer(d.runDir) : undefined;
  /** Whoever can answer: the terminal, the page, or both, the first answer winning. */
  const asker = term && page ? either(term.ask, page) : (term?.ask ?? page);
  const show = term ? (line: string) => term.show(line) : print;
  const temps = new Set<string>();
  /**
   * The run's project id while its memory is on, read again each time so a change applies to a run already going;
   * none for Lamproom's own runs (the repo analyst, knowledge builds), whose flows live in the data folder.
   */
  const internal = inside(join(d.dataDir, 'internal'), config.yamlPath);
  const memoryOf = (): { id: string; trust: Trust } | undefined => {
    const iso = config.isolation;
    if (internal || !iso) return undefined;
    let p: Project | undefined;
    try {
      p = readProjects(d.dataDir).find((x) => x.id === iso.projectId);
    } catch {
      return undefined; // a projects.json broken mid-run: the store's own error is the only one worth printing
    }
    // The trust the run was isolated at, not the project's now: a note keeps how contained its writer was.
    return p && resolveSettings(readAppSettings(d.dataDir), p.type, p.overrides).memory.value ? { id: iso.projectId, trust: iso.trust } : undefined;
  };
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0];
  const withoutAnswers = ({ answers: _, ...end }: StepEnd): RunEnd => end;
  /** This machine's line for run slots, shared by every lr-run-flow (Settings → General → Runs at once). */
  let slots: RunQueue;
  try {
    slots = guardQueue(openRunQueue(d.dataDir), (why) => show(`-- warning: run queue: ${why}; this run carries on without waiting its turn`));
  } catch (e) {
    // ponytail: a database that cannot be opened must not stop a run (memory does the same); the cap is not kept then
    show(`-- run queue: not opened: ${why(e)}; this run starts without waiting its turn`);
    slots = { enqueue() {}, claim: () => true, release() {}, releaseAll() {} };
  }
  /** Memory is never on a run's critical path: a store that cannot be read leaves the attempt without it. */
  const recallFor = (step: string, query: string): string | undefined => {
    try {
      const m = memoryOf();
      if (!m) return undefined;
      const r = recall(readMemories(d.dataDir, m.id), query, m.trust);
      show(`-- memory: recalled ${plural(r?.count ?? 0, 'note')} for ${step}`);
      return r?.text;
    } catch (e) {
      show(`-- memory: not read: ${why(e)}; ${step} runs without it`);
      return undefined;
    }
  };
  /**
   * What a person chose in this run and wrote at its manual steps: Lamproom's own record, saved in state.json, and the
   * only source of the run's answers in memory (never a step log). The first RUN_MAX; a later one is left out, as the
   * notes of a run are.
   */
  const choices: Choice[] = (d.choices ?? []).slice(0, RUN_MAX);
  const keep = (more: Choice[]) => {
    for (const c of more) if (choices.length < RUN_MAX) choices.push(c);
  };
  const ctx: ExecContext = {
    keep,
    recall: recallFor,
    remembers: () => memoryOf() !== undefined,
    artifactsDir: d.artifactsDir,
    logDir: d.runDir,
    show,
    now,
    makeProvider: deps.makeProvider ?? defaultProvider,
    answer: noTerminal,
    onInterrupt: () => interrupt(), // Ctrl+C at an agent's question
    temps,
    opencodeConfig: opencodeConfigFor(d.dataDir),
    savePlan: (agent, windows) => savePlanWindows(openDb(join(d.dataDir, 'lamproom.db')), agent, windows, 'run'),
    ...(config.sandbox?.runtime === 'docker' && { sandbox: sandboxFor(config.sandbox, d.artifactsDir, d.repoPath, d.dataDir, dirname(d.runDir), d.proxy, deps.dockerExecHost, d.mapsDir) }),
    ...(config.sandbox?.runtime === 'docker' && config.sandbox.kit && { node: `${KIT_DIR}/bin/node` }),
    ...(d.box && {
      sandbox: ({ tmpDir, mounts }) => d.box!.exec({ ...(tmpDir && { tmpDir }), ...(mounts && { mounts }), push: () => pushable(d.artifactsDir, producing) }),
      pull: (files) => d.box!.pullFiles(files),
    }),
  };

  /** Lets the box (or the docker run's proxy) reach `host` and pins it to the run's egress, so a resumed run allows it too. */
  const allowHost = async (host: string) => {
    if (!isEgressHost(host)) return show(`-- ${host}: not a host name or *.domain; nothing allowed`);
    const sb = d.config.sandbox;
    const target = sb?.runtime === 'opensandbox' ? d.box : sb?.runtime === 'docker' ? d.proxy : undefined;
    if (!sb || !target || sb.egress.includes(host)) return;
    try {
      await target.allow([host]);
    } catch (e) {
      return show(`-- sandbox: could not allow ${host}: ${(e as Error).message}`);
    }
    sb.egress.push(host);
    const pin = JSON.parse(d.pinned) as { config: FlowConfig };
    pin.config.sandbox = sb;
    d.pinned = JSON.stringify(pin, null, 2) + '\n';
    writePin(d.dataDir, d.runDir, d.pinned);
    show(`-- sandbox: egress now allows ${host}`);
  };

  /** Gate prompts open or waiting their turn, by step. */
  const asks = new Map<string, AbortController>();
  /** Parked runs' questions open or waiting their turn, by run id. */
  const parkAsks = new Map<number, AbortController>();
  /** The run `step` waits on for answers: its latest, parked without any yet, while the step runs. */
  const parkedRun = (step: string) => {
    const r = state.runs.findLast((x) => x.step === step);
    return state.status === 'running' && state.steps[step]?.state === 'running' && r?.parked && !r.answers ? r : undefined;
  };
  const askPark = (c: Extract<FlowCommand, { type: 'park' }>, ask: NonNullable<typeof asker>) => {
    parkAsks.get(c.run)?.abort();
    const abort = new AbortController();
    parkAsks.set(c.run, abort);
    ask(c.questions, abort.signal, `-- ${c.step} asks:`)
      .then((answers) => {
        keep(choicesOf(c.step, c.questions, answers)); // before the post, whose save writes it
        post({ type: 'answered', run: c.run, answers });
      })
      .catch((e) => {
        if (abort.signal.aborted) return;
        if ((e as Error).name === 'ExitPromptError') interrupt();
        else crash(e);
      })
      .catch(crash) // as askGate's
      .finally(() => {
        if (parkAsks.get(c.run) === abort) parkAsks.delete(c.run);
        wake();
      });
  };
  /** Takes down every open question: --resume asks them again. */
  const abortAsks = () => {
    for (const abort of [...asks.values(), ...parkAsks.values()]) abort.abort();
  };
  const askGate = (step: string, gate: Gate, ask: NonNullable<typeof asker>) => {
    asks.get(step)?.abort();
    const abort = new AbortController();
    asks.set(step, abort);
    const seen = gate.evidence.map((type) => artifactPath(d.artifactsDir, type)).filter((path) => existsSync(path));
    // A run that failed leaves no artifact to show; its log ends with what it printed or streamed.
    const failed = gate.kind === 'run_failed' && state.runs.findLast((r) => r.step === step);
    const log = failed && join(d.runDir, `${String(failed.id).padStart(3, '0')}-${step}.jsonl`);
    if (log && existsSync(log)) seen.push(log);
    const questions: Question[] = [
      {
        id: 'decision',
        kind: 'single_select',
        prompt: `${step}: ${gate.reason}`,
        ...(seen.length > 0 && { help: `See: ${seen.join(', ')}` }),
        options: gate.decisions.map((value) => ({ value, label: DECISION_LABELS[value] })),
      },
      { id: 'note', kind: 'text', prompt: 'Note for the next run (optional)', required: false },
      // A sandboxed step that failed may have been refused a host: a retry can let the box reach it first. An agent
      // refused a host often ends without its output, a verdict gate, so those ask too. A docker check runs offline.
      ...((d.box || (d.proxy && d.config.steps[step]?.kind === 'ai')) && gate.decisions.includes('retry')
        ? [{ id: 'allow_host', kind: 'text' as const, prompt: 'Host to allow before the retry, like registry.npmjs.org (optional)', required: false }]
        : []),
    ];
    ask(questions, abort.signal)
      .then(async (a) => {
        const host = typeof a.allow_host === 'string' ? a.allow_host.trim().toLowerCase() : '';
        if (host && a.decision === 'retry') await allowHost(host);
        post({ type: 'decide', step, decision: a.decision as Decision, ...(typeof a.note === 'string' && a.note && { note: a.note }) });
      })
      .catch((e) => {
        if (abort.signal.aborted) return;
        if ((e as Error).name === 'ExitPromptError') interrupt(); // Ctrl+C at the prompt
        else crash(e);
      })
      // The handlers above can throw too (a print to a closed terminal). Not after the finally: its wake would
      // let the loop exit before the crash is recorded.
      .catch(crash)
      .finally(() => {
        if (asks.get(step) === abort) asks.delete(step);
        wake();
      });
  };

  /**
   * Writes state.json whole or not at all: a crash mid-write leaves the last good copy. A check that cleaned
   * away the run folder or the lock (git clean -fdx) gets them back, so the flow can still be resumed.
   */
  let lockWarned = false;
  const save = () => {
    mkdirSync(d.runDir, { recursive: true });
    const pin = join(d.runDir, 'flow.json');
    if (!existsSync(pin)) writePin(d.dataDir, d.runDir, d.pinned);
    const file = join(d.runDir, 'state.json');
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...state, choices }, null, 2) + '\n');
    replaceFile(tmp, file);
    const held = readLock(d.lockPath);
    if (held === undefined) {
      try {
        mkdirSync(dirname(d.lockPath));
      } catch {
        // there already, or the folder itself has gone
      }
      try {
        publish(d.lockPath, JSON.stringify({ pid: process.pid, runDir: d.runDir }), false);
      } catch {
        // taken meanwhile, or the folder has gone: the next save looks again
      }
    } else if (held?.pid !== process.pid && !lockWarned) {
      lockWarned = true;
      print(`-- warning: a check deleted this folder's lock, and another lr-run-flow (pid ${String(held?.pid)}) took it; both are working here now`);
    }
  };
  const feed = (event: FlowEvent) => {
    const at = now().toISOString();
    const folded = event.type === 'run_ended' ? { ...event, costUsd: booked(event.run, event.costUsd) } : event;
    const r = advance(config.flow, state, folded.type === 'run_ended' || folded.type === 'cost' ? { ...folded, at } : folded); // the host's clock: the engine stays pure; this is the day the cost counts on
    mkdirSync(d.runDir, { recursive: true });
    appendFileSync(join(d.runDir, 'flow.jsonl'), JSON.stringify({ at, event: folded, commands: r.commands }) + '\n');
    state = r.state; // after the log line, so a crash never saves a transition flow.jsonl lacks
    if (event.type === 'run_ended' && d.meter) {
      // its folded cost counts now: not again from the meter, and a later line for it is late
      d.meter.folded.set(event.run, { reported: event.costUsd ?? 0, metered: d.meter.usd.get(event.run) ?? 0 });
      d.meter.usd.delete(event.run);
    }
    save();
    for (const c of r.commands) act(c);
    // A gate the engine has moved past (a rework replaced its step, the flow ended) needs no answer.
    for (const [step, abort] of asks) if (state.steps[step]?.state !== 'awaiting_approval') abort.abort();
    // A parked run answered, discarded by a rework, or the flow ended: its question needs no answer.
    for (const [id, abort] of parkAsks) {
      const r = state.runs.find((x) => x.id === id);
      if (!r || parkedRun(r.step) !== r) abort.abort();
    }
  };
  const act = (c: FlowCommand) => {
    if (c.type === 'run') {
      const wait = c.retry ? (deps.infraBackoffMs ?? INFRA_BACKOFF_MS)[c.retry - 1] ?? 0 : 0;
      if (c.retry) show(`-- ${c.step}: retrying in ${wait < 60_000 ? `${Math.round(wait / 1000)} s` : `${Math.round(wait / 60_000)} min`} (${c.retry} of ${INFRA_RETRIES})`);
      queued.push({ cmd: c, due: wait ? Date.now() + wait : 0 });
    }
    else if (c.type === 'gate') {
      show(`-- ${c.step} needs a decision`);
      if (asker && !stopping && !pausing) askGate(c.step, c.gate, asker); // once stopping or pausing, --resume asks it again
    }
    else if (c.type === 'park') {
      if (lateAnswered.has(c.run)) return; // answered as it parked: it is picked up at once, nothing to ask
      show(`-- ${c.step} parked: its question waits for you; nothing runs or bills meanwhile`);
      if (asker && !stopping && !pausing) askPark(c, asker);
    }
    else if (c.type === 'stop') {
      for (const id of c.runs) {
        live.get(id)?.run.stop();
        const i = queued.findIndex((q) => q.cmd.run === id);
        if (i !== -1) slots.release(place(queued.splice(i, 1)[0].cmd));
      }
    } else ended = c.status;
  };

  let hinted = false; // how to bring a file back is said once per run
  const launch = (cmd: RunCommand) => {
    const step = config.steps[cmd.step];
    const produces = config.flow.steps.find((s) => s.id === cmd.step)!.produces;
    // In a box, an agent's outputs are newest there until it ends: no other step's push may overwrite them.
    const mine = step.kind === 'ai' && d.box ? produces.map((type) => artifactPath(d.artifactsDir, type)) : [];
    for (const f of mine) producing.add(f);
    mkdirSync(d.runDir, { recursive: true });
    mkdirSync(d.artifactsDir, { recursive: true });
    // A tree of the folder as it stands, so a file an agent wipes can be brought back. A box with its own copy (OpenSandbox) gets none.
    // ponytail: spawnSync blocks the host while git walks the folder (untracked files at every launch); an async spawn if launches stall.
    let saved: string | undefined;
    let notSaved: string | undefined;
    if (step.kind === 'ai' && !d.box) {
      // The run's folder, and the runs folder when it is a proper subfolder, stay out of the tree. Real paths, as config.folder is:
      // a start through a symlink (macOS /tmp) would otherwise look outside the folder.
      let realRun: string;
      try {
        realRun = realpathSync.native(d.runDir);
      } catch (e) {
        throw new Error(`cannot read the run folder ${d.runDir}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
      }
      const out = [realRun, dirname(realRun)].filter((p) => p !== config.folder && inside(config.folder, p)).map((p) => relative(config.folder, p));
      const r = snapshot(d.repoPath, config.folder, join(d.runDir, 'snapshot.index'), out);
      if (r && 'tree' in r) saved = r.tree;
      else if (r) notSaved = r.error;
    }
    show(`-- ${cmd.step} attempt ${cmd.attempt} (${step.kind === 'shell' || step.kind === 'manual' ? step.kind : `${step.run.adapter} ${step.run.spec.model}${step.draft ? ', draft mode' : step.resolved ? `, ${step.resolved.class} in ${step.resolved.profile}` : ''}${saved ? `, snapshot ${saved.slice(0, 7)}` : ''}`})`);
    if (notSaved !== undefined) show(`-- warning: ${cmd.step}: no snapshot: ${printableLine(notSaved)}`);
    if (saved && !hinted) {
      hinted = true;
      show(SNAPSHOT_HINT);
    }
    // timeout_minutes counts the run's own time: the clock stops while one of its questions waits for a person.
    const minutes = step.kind === 'manual' ? undefined : step.timeoutMinutes;
    let left = minutes === undefined ? undefined : Math.min(minutes * 60_000, MAX_TIMER_MS);
    let timer: NodeJS.Timeout | undefined;
    let since = 0;
    let over = false; // the run ended or parked: an answer coming in after must not start its clock again
    const startClock = () => {
      if (left === undefined || over) return;
      since = Date.now();
      timer = setTimeout(() => run.stop(`timed out after ${minutes} minutes`), left);
    };
    const stopClock = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      left = Math.max(0, left! - (Date.now() - since));
    };
    let waiting = 0; // an agent's approvals may be open at once: the clock runs again once none is
    const ask: Answerer = async (qs, signal) => {
      if (waiting++ === 0) stopClock();
      try {
        return await asker!(qs, signal, `-- ${cmd.step} asks:`);
      } finally {
        if (--waiting === 0) startClock();
      }
    };
    const answer = asker ? ask : noTerminal;
    const iso = config.isolation;
    const approve = iso?.approvals && step.kind === 'ai' ? approver({ dataDir: d.dataDir, projectId: iso.projectId, folder: config.folder, ask: answer, show, step: cmd.step }) : undefined;
    const runCtx: ExecContext = { ...ctx, answer, ...(approve && { approve }), ...(ctx.sandbox && { sandbox: (o) => ctx.sandbox!({ ...o, run: cmd.run }) }) };
    // ponytail: outside Docker, parallel runs may each spend all that is left; the ceiling is checked again as each one ends. A Docker run's proxy counts spend as it happens.
    const mayStill = Math.min(budget > 0 ? budget - spentNow() : Infinity, projectLeft());
    const capUsd = mayStill === Infinity ? undefined : mayStill;
    // A run that picks a parked one up: a fork of its session on the first pick-up, except in a Docker box, which took the session with it.
    // Any later pick-up (a Retry after the resume failed, a restart after it was cut off) replays: a fork that failed once may fail the same way.
    // The automatic retries of a pick-up are not later ones: they are the runs just before this one, `retry` of them, and they fork again.
    const was = cmd.resumes ? state.runs.find((r) => r.id === cmd.resumes) : undefined;
    const pickedUpBefore = state.runs.filter((r) => r.id < cmd.run && r.step === cmd.step && r.resumes === cmd.resumes).length > (cmd.retry ?? 0);
    const resume = was?.parked && { parked: was.parked, answers: was.answers ?? {}, replay: config.sandbox?.runtime === 'docker' || pickedUpBefore };
    const run = step.kind === 'manual' ? execManual(step, cmd, produces, runCtx)
      : step.kind === 'shell' ? execShell(step.app ? appStepCommand(step, runCtx.sandbox?.({}), runCtx.node) : step.command, config.folder, cmd, produces, runCtx, step.app ? LAMPROOM_CODE : [])
      : execAi(step.run, cmd, produces, runCtx, {
        verdict: step.verdict, capUsd, ...(saved && { snapshot: saved }), parkAfterMs: deps.parkAfterMs, parkGraceMs: deps.parkGraceMs, parkNow: () => pausing, ...(resume && { resume }),
        // A run saving its place is bounded by its park grace: its clock stops for good, so a timeout cannot fail the park.
        onPark: () => {
          over = true;
          stopClock();
        },
      });
    live.set(cmd.run, { cmd, run });
    void run.ended.then(() => mine.forEach((f) => producing.delete(f))); // pulled back by now: the host's copy is current
    running.add(run);
    void run.ended.then(() => running.delete(run));
    post({ type: 'launched', run: cmd.run });
    startClock();
    run.ended
      .then(async (end) => {
        over = true;
        stopClock();
        slots.release(place(cmd)); // its slot, however it ended
        if (stopping) return; // stopAll feeds it
        if (d.proxy && step.kind === 'ai') {
          // Its tag dies with its box, so no later box can spend under it; the last spend line is in before the cost is folded. It stays live meanwhile: a stop now ends it too.
          await d.proxy.end(cmd.run).catch(() => {});
          await d.proxy.flush().catch(() => {});
          if (stopping) return;
        }
        live.delete(cmd.run);
        if (pausedManual.has(cmd.run)) return post({ type: 'run_ended', run: cmd.run, costUsd: 0, interrupted: true }); // paused, not failed: --resume asks it again
        show(`-- ${cmd.step} attempt ${cmd.attempt}: ${end.parked ? 'parked' : end.error ? `failed: ${end.error}` : (end.outcome ?? 'no outcome')}, ${cost(booked(cmd.run, end.costUsd))}`);
        // The host commits what an agent step left in a task worktree, before the next step starts from that tree. A stopped or parked step's
        // work stays for its rerun; a failed step's is committed, as the next step builds on it. Never in the person's own folder.
        if (wsRoot && step.kind === 'ai' && !end.parked && end.error !== STOPPED_BY_YOU) {
          const made = commitStep(d.repoPath, wsRoot, `${commitSubject(cmd.step, step.run.spec.prompt.preamble, basename(wsRoot))}\n\nLamproom-Run: ${basename(d.runDir)}`);
          if ('error' in made) show(printableLine(`-- ${cmd.step}: Lamproom could not commit: ${made.error}`));
        }
        const late = end.answers;
        if (late) lateAnswered.add(cmd.run);
        post({ type: 'run_ended', run: cmd.run, ...withoutAnswers(end) });
        if (late) {
          // Answered as it parked: picked up with that answer, as an answer to its parked question would be.
          keep(choicesOf(cmd.step, end.parked!.questions, late));
          post({ type: 'answered', run: cmd.run, answers: late });
        }
      })
      .catch(crash);
  };
  /** A manual step only waits for a person; it never counts toward --max-runs. */
  const manual = (c: RunCommand) => config.steps[c.step].kind === 'manual';
  /** Launches the due runs in order; `t` is the time this look is made at, ms since the epoch. */
  const pump = (t: number) => {
    slotWait = false;
    let atOnce: number | undefined; // the machine's cap, from Settings, read fresh each look; not --max-runs
    for (let i = 0; !stopping && !pausing && i < queued.length; ) {
      const { cmd, due } = queued[i];
      if (!manual(cmd)) {
        const full = [...live.values()].filter((x) => !manual(x.cmd)).length >= d.maxRuns;
        // still waiting, or no room: the ones behind it may go. A run that waits for a slot does not hold the others
        // back: this host's array is not its order in the line (a retry comes due behind later runs), and `claim`
        // grants only the first in line, so each due run is tried, and first come, first served still holds.
        if (due > t || full) {
          if (full) slots.release(place(cmd)); // a place held while this flow is full would block the other hosts: it rejoins at the back
          i++;
          continue;
        }
        atOnce ??= readAppSettings(d.dataDir).maxRuns;
        slots.enqueue(place(cmd));
        if (!slots.claim(place(cmd), atOnce)) {
          slotWait = true;
          // A run you started (the first, a Retry at a gate, a pick-up) says it; an automatic retry only if its attempt hasn't
          const said = cmd.retry ? `${cmd.step}#${cmd.attempt}` : `run ${cmd.run}`;
          if (!told.has(said)) {
            told.add(said).add(`${cmd.step}#${cmd.attempt}`);
            show(`-- ${cmd.step} waits its turn: this machine runs ${atOnce} at once (Settings → General → Runs at once)`);
          }
          i++;
          continue;
        }
      } else if (due > t) {
        i++;
        continue;
      }
      launch(queued.splice(i, 1)[0].cmd);
    }
  };

  /**
   * Stops launching and stops every live run; each one's end is fed as interrupted, so --resume reruns it. With `park`
   * (not on a crash), an agent waiting on a question parks instead, and --resume asks it again. With `refuse` (the budget is
   * spent), the proxy refuses the boxes' model calls, unless an agent parks: saving its place takes a model call, which the
   * park grace bounds.
   */
  const stopAll = async (park = true, refuse = false) => {
    stopping = true;
    // Runs that ended just before go first, so what they would start is stopped with the rest.
    while (inbox.length) feed(inbox.shift()!);
    const runs = [...live.values()];
    const unlaunched = queued.splice(0);
    unlaunched.forEach(({ cmd }) => slots.release(place(cmd)));
    live.clear();
    const parking = new Set(park ? runs.filter((x) => x.run.park()) : []);
    if (parking.size) show(`-- stopping: ${parking.size} agent(s) waiting on a question save their place first`);
    if (refuse && !parking.size) await d.proxy?.spent().catch(() => {}); // the boxes' next calls are refused while they are stopped
    runs.forEach((x) => parking.has(x) || x.run.stop());
    const ends = await Promise.all(runs.map((x) => x.run.ended));
    if (d.proxy && runs.some((x) => config.steps[x.cmd.step].kind === 'ai')) {
      // ponytail: one end at a time, each given up only after 5 s on a silent proxy (run-proxy.ts), so a stop of n agent
      // runs waits n × 5 s more there; send the ends all at once if that bites
      for (const x of runs) if (config.steps[x.cmd.step].kind === 'ai') await d.proxy.end(x.cmd.run).catch(() => {});
      await d.proxy.flush().catch(() => {}); // each one's last spend line is in before its end is fed
    }
    // ponytail: an answer that came as a Stop parked its run is not kept here; --resume asks the question again
    runs.forEach((x, i) => feed({ type: 'run_ended', run: x.cmd.run, ...withoutAnswers(ends[i]), ...(!ends[i].parked && { interrupted: true }) }));
    unlaunched.forEach(({ cmd }) => feed({ type: 'run_ended', run: cmd.run, costUsd: 0, interrupted: true }));
  };

  // Ctrl+C, SIGTERM or SIGHUP (R13, R29): the first stops the flow so --resume can continue it; another,
  // more than 300 ms later, quits at once.
  let stopAsked = false;
  let firstPress: number | undefined;
  function interrupt() {
    const at = now().getTime();
    if (firstPress === undefined) {
      firstPress = at;
      print('-- stopping');
      stopAsked = true;
      abortAsks();
      wake();
    } else if (at - firstPress > 300) {
      // Nothing waits any more: what still runs is killed. The lock stays behind, so the next lr-run-flow says so.
      for (const run of running) run.kill();
      for (const t of temps) rmSync(t, { recursive: true, force: true }); // as lr-run-agent's second press does (R29)
      (deps.exit ?? process.exit)(130);
    }
    // ponytail: under `pnpm lr-run-flow` one Ctrl+C arrives twice (the terminal's group signal plus pnpm's
    // forward); a second press within 300 ms counts as the same one.
  }
  const signals = deps.signals ?? process;
  const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const sig of STOP_SIGNALS) signals.on(sig, interrupt);
  // The page sees which host drives this run, and stops it as a first Ctrl+C would; the desktop app sees whether its quit stops it (`appPid`, as watchStop watches it).
  const writeHost = () => publish(join(d.runDir, 'host.json'), JSON.stringify({ pid: process.pid, page: d.page, appPid: appPidOf(), ...(pausing && { pausing }), ...(hostQueued && { queued: true }) }) + '\n', true); // whole, so a reader never sees it half-written
  writeHost();
  // A second Stop on the page is a repeat, not a second Ctrl+C: the page promises --resume can continue the run.
  const unwatch = watchStop(d.runDir, {
    stop: () => stopAsked || interrupt(),
    pause: () => {
      if (stopAsked || stopping || pausing) return;
      pausing = true;
      show('-- pausing: the runs going now finish, and nothing new starts');
      queued.forEach(({ cmd }) => slots.release(place(cmd))); // none starts now: they must not hold the line for other hosts
      for (const { cmd, run } of live.values()) {
        // One that has ended, or that a Stop in this same poll ended, keeps its end: a Not done, a "stopped by you"
        if (!running.has(run) || stoppedByYou.has(cmd.run)) continue;
        if (run.park()) continue; // an agent waiting on a question saves its place and ends
        if (manual(cmd)) {
          pausedManual.add(cmd.run); // a manual step's question is its own: it ends interrupted, and --resume asks it again
          run.stop();
        }
      }
      abortAsks(); // --resume asks them again
      wake();
      writeHost(); // last: should it throw, the pause has still been made, and the watch only warns
    },
    run: (id) => {
      if (stopAsked || stopping) return;
      // a launched run ends with that reason and its step waits at a gate; a queued one (a retry's wait included) never starts
      const l = live.get(id);
      if (l) {
        stoppedByYou.add(id);
        return l.run.stop(STOPPED_BY_YOU);
      }
      const i = queued.findIndex((q) => q.cmd.run === id);
      if (i !== -1) {
        slots.release(place(queued.splice(i, 1)[0].cmd));
        post({ type: 'run_ended', run: id, costUsd: 0, error: STOPPED_BY_YOU });
      } // any other id is ignored
    },
    warn: (e) => show(`-- warning: ${why(e)}; the run carries on`),
  });

  try {
    feed(d.first);
    for (;;) {
      if (crashed) throw crashed.error;
      if (!stopAsked && spentOut()) {
        overBudget = true;
        abortAsks(); // --resume asks them again
      }
      if (stopAsked || overBudget) {
        await stopAll(true, overBudget && !stopAsked);
        break;
      }
      if (inbox.length) {
        feed(inbox.shift()!);
        continue;
      }
      const t = Date.now();
      pump(t);
      if (inbox.length) continue; // the launches pump just reported
      if (hostQueued !== (slotWait && !live.size)) {
        hostQueued = !hostQueued;
        writeHost();
      }
      if (pausing && !live.size) {
        // what never launched is recorded as such, and --resume starts it
        queued.splice(0).forEach(({ cmd }) => {
          slots.release(place(cmd));
          feed({ type: 'run_ended', run: cmd.run, costUsd: 0, interrupted: true });
        });
        break;
      }
      if (!live.size && !queued.length && !asks.size && !parkAsks.size) break; // ended, or waiting on a person who is not here
      // wakes for an event, when the earliest waiting retry is due (by the same clock reading pump used), and while a run waits for a slot
      const next = Math.min(...queued.map((q) => q.due).filter((x) => x > t));
      const ms = Math.min(next === Infinity ? Infinity : Math.max(0, next - Date.now()), slotWait ? (deps.queuePollMs ?? QUEUE_POLL_MS) : Infinity);
      const timer = ms === Infinity ? undefined : setTimeout(() => wake(), Math.min(ms, MAX_TIMER_MS));
      await new Promise<void>((r) => (wake = r));
      clearTimeout(timer);
      wake = () => {};
    }
  } catch (e) {
    try {
      await stopAll(false);
      save();
    } finally {
      if (state.status === 'running') print(`-- continue with: pnpm lr-run-flow --resume ${arg(d.shown)}`);
    }
    throw e;
  } finally {
    for (const sig of STOP_SIGNALS) signals.off(sig, interrupt);
    unwatch();
    slots.releaseAll(); // a host killed outright cannot: the next claim finds its pid gone
    rmSync(join(d.runDir, 'host.json'), { force: true });
    try {
      rmSync(join(d.runDir, 'snapshot.index'), { force: true }); // the snapshots' working index; the trees stay in git
    } catch {
      // a leftover index is only a file in the run folder, and the next snapshot starts from it
    }
  }

  const status = ended ?? (stopAsked ? 'stopped' : 'paused');
  // Every end, pause included: a paused run's workspace can be cleaned. A failed copy never changes the run's result.
  // ponytail: a crash never gets here and makes no copy; the next end of a `--resume` makes it. No copy back on --resume.
  try {
    keepArtifacts(d.artifactsDir, d.runDir);
  } catch (e) {
    print(`-- warning: the artifacts were not kept in the run folder: ${why(e)}`);
  }
  // A Docker box wrote the folder on this machine: a .git it left there would run its config for the next git anyone runs in it.
  if (config.sandbox?.runtime === 'docker') plantedGits(d.repoPath, config.folder).forEach((l) => print(`-- warning: ${printableLine(l)}`));
  // Only a run that ended done commits, on the host: from its declared artifacts and the answers it collected.
  if (status === 'done') {
    try {
      const m = memoryOf();
      if (m) {
        const steps = config.flow.steps.map((s) => ({ id: s.id, ai: config.steps[s.id].kind === 'ai', produces: s.produces }));
        const { notes, refused } = runNotes({ run: basename(d.runDir), artifactsDir: d.artifactsDir, trust: m.trust, choices, steps });
        const n = addMemories(d.dataDir, m.id, notes, now());
        print(`-- memory: saved ${plural(n, 'note')} from this run${refused ? ` (${refused} left out: invisible characters, or what looks like a secret)` : ''}`);
      }
    } catch (e) {
      print(`-- memory: not saved: ${why(e)}`);
    }
  }
  const launched = state.runs.filter((r) => r.error !== 'not launched');
  const total = (runs: FlowState['runs']) => usd(sumCost(runs));
  const unknown = launched.filter((r) => r.costUsd === null).length;
  const unpriced = unknown ? `, cost unknown for ${plural(unknown, 'run')}` : '';
  const of = budget > 0 ? ` of ${usd(budget)}` : '';
  print(`-- flow ${status}: ${plural(launched.length, 'run')}, ${total(launched)}${budget > 0 ? claudeNote(sumCost(launched.filter(claudeRun(config.steps)))) : ''}${of} spent, ${total(launched.filter((r) => r.wasted))} wasted${unpriced}`);
  const waiting = config.flow.steps.map((s) => s.id).filter((id) => state.steps[id]?.state === 'awaiting_approval');
  if (status === 'paused' && waiting.length) print(`-- waiting for a decision: ${waiting.join(', ')}`);
  const answering = config.flow.steps.map((s) => s.id).filter((id) => parkedRun(id));
  if (status === 'paused' && answering.length) print(`-- waiting for an answer: ${answering.join(', ')}`);
  if (status === 'paused' && overFlow) print(`-- the budget is spent: ${total(state.runs)}${claudeNote(sumCost(state.runs.filter(claudeRun(config.steps))))} of ${usd(budget)}`);
  if (status === 'paused' && overProject) {
    // The cap is read again: it may have been raised, or taken off (none, or 0), since the run paused.
    const cap = projectCapUsd();
    const n = projectSpent(spentMonth);
    const c = claudeNote(projectClaude(spentMonth));
    const head = `-- the project's budget for ${monthName(spentMonth)}`;
    if (!cap) print(`${head} was spent: ${usd(n)}${c}; the project has no monthly cap now`);
    else if (n >= cap) print(`${head} is spent: ${usd(n)}${c} of ${usd(cap)}`);
    else print(`${head} was spent: ${usd(n)}${c}; the project's monthly cap is ${usd(cap)} now`);
  }
  if (d.box && (status === 'done' || status === 'failed')) {
    const patchPath = join(d.runDir, 'changes.patch');
    try {
      const patch = await d.box.patch();
      writeFileSync(patchPath, patch);
      const files = (patch.toString('latin1').match(/^diff --git /gm) ?? []).length;
      print(`-- changes: ${join(d.shown, 'changes.patch')} (${plural(files, 'file')}); review it, then: git -C ${arg(config.folder)} apply ${arg(patchPath)}`);
      await d.box.kill();
    } catch (e) {
      print(`-- warning: sandbox ${d.box.id}: cannot bring the changes back, so it is kept: ${(e as Error).message}`);
    }
  } else if (d.box) print(`-- sandbox ${d.box.id} kept for --resume`);
  const more = (overFlow ? ' --budget-usd <more>' : '') + (overProject && d.project!.budget().onLimit === 'ask' ? ' --over-project-budget' : '');
  if (status === 'paused' || status === 'stopped') print(`-- continue with: pnpm lr-run-flow --resume ${arg(d.shown)}${more}`);
  return { done: 0, failed: 1, paused: 3, stopped: 130 }[status];
}
