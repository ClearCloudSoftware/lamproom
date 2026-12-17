/**
 * One flow YAML, a reusable recipe -> a FlowDef for the engine, plus one
 * launch config per ai step, checked the way lr-run-agent checks a single run.
 * A run adds the folder to work in and the task; the recipe's own paths are
 * relative to its file.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isMap, isScalar, parseDocument } from 'yaml';
import { z } from 'zod';
import { DEFAULT_MAX_ATTEMPTS, isEgressHost, isRework, validateFlow } from '@lamproom/core';
import type { FlowDef } from '@lamproom/core';
import { CLOSING, configFromObject, isDir, isFile, issueLines, readPlugin, readYaml, RunSchema, SKILLS_PLUGIN, toAbs } from './config.ts';
import type { ModelRules, RunConfig } from './config.ts';
import { q } from './knowledge.ts';
import { PROJECT_FILE, projectSettings, withAnalysis } from './project.ts';
import type { Limits } from './project.ts';
import type { Isolation } from './isolation.ts';
import { CLASSES, cellProblem, DRAFT_MODEL, isLocal } from './settings.ts';
import type { ModelClass, Profile } from './settings.ts';

export const OUTCOME_CLOSING =
  'Before you stop, report your verdict with the set_outcome tool: "pass" if the work meets the task, "fail" if it does not, with a one-line reason.';

/**
 * `verdict`: its routes or its approval gate use the outcome, so it is offered set_outcome. `resolved`: the class it asked
 * for and the profile that picked its model, as the run started; absent for a step that named its model. `draft`: the step was moved to OpenCode on `DRAFT_MODEL`.
 */
export interface AiStep { kind: 'ai'; run: RunConfig; timeoutMinutes?: number; verdict: boolean; resolved?: { class: ModelClass; profile: Profile }; draft?: true }
/**
 * `fromProject`: the step's `shell:` is empty, so it runs the project's `check_command` (`.lamproom.yaml`).
 * `app`: the step runs `app-check.ts` on the project's `app:`, so its box mounts Lamproom's code. `appArg` is the app as
 * base64url JSON, pinned with the step; a run builds the command from it and the runner's path then (`appStepCommand`),
 * so `command` is only what is shown.
 */
export interface ShellStep { kind: 'shell'; command: string; timeoutMinutes: number; fromProject?: true; app?: true; appArg?: string }
/** The app check's runner: it starts the project's `app:` and fetches its pages. */
export const APP_CHECK = resolve(dirname(fileURLToPath(import.meta.url)), 'app-check.ts'); // not new URL(…): Turbopack bundles this file and reads that form as an asset
/** The command that runs app-check from `path` on the app `arg` (base64url JSON) with `node`; each word but `node` (Lamproom's own) goes through `q` once. */
export const appCheckCommand = (path: string, arg: string, node = 'node') => `${node} ${q(path)} ${q(arg)}`;
const NO_APP = 'no app: in .lamproom.yaml; not run';

/** A person does it: asked Done or Not done, their note is the step's one output. No cost, no timeout. */
export interface ManualStep { kind: 'manual'; instructions: string }
/**
 * Where steps run. `docker`: a throwaway, non-root container from `image` per step; `env` names this machine's
 * variables it gets, such as the agents' auth, and `egress` the hosts it may reach besides its agents' model APIs.
 * `opensandbox`: one OpenSandbox box per run holding the folder; only `egress` hosts are reachable, and `credentials` are injected on the way out, never put in the box.
 * `limits` are the project's (`.lamproom.yaml`), set as a run starts and pinned with it; a recipe has none.
 * `gvisor`: the containers run under gVisor's runsc, as an Untrusted project's do (`isolation.ts`); a recipe sets none.
 * `kit` and `home`: the project's image gets Lamproom's kit, and every box of a project its home (`project-image.ts`); set as a run starts, a recipe sets none.
 */
export type Sandbox =
  | { runtime: 'docker'; image: string; env: string[]; egress: string[]; limits?: Limits; gvisor?: true; kit?: { path: string }; home?: string }
  | { runtime: 'opensandbox'; image: string; egress: string[]; credentials: string[]; limits?: Limits };
/**
 * `folder`: the run's; `budgetUsd`: the most the whole flow may spend, 0 for no ceiling; `isolation`: where the run
 * works, decided by its project as it starts and pinned with it.
 */
export interface FlowConfig { yamlPath: string; name: string; folder: string; budgetUsd: number; flow: FlowDef; steps: Record<string, AiStep | ShellStep | ManualStep>; warnings: string[]; sandbox?: Sandbox; isolation?: Isolation }
export type FlowLoadResult = { ok: true; config: FlowConfig } | { ok: false; errors: string[] };
/**
 * What one run of a recipe adds, as typed: relative paths resolve against the folder lr-run-flow starts in.
 * `budgetUsd` replaces the recipe's `budget_usd` for this run. `draft`: the run's project is in draft mode, so every AI
 * step runs on OpenCode and `DRAFT_MODEL`.
 */
/** `projectFile`: `.lamproom.yaml`'s text to read in place of the folder's, null for none (`projectSettings`). `proposed`: the project's latest analysis, whose check and app commands apply where the file sets none (`withAnalysis`). */
export interface RunInputs { folder: string; task: string; budgetUsd?: number; draft?: boolean; projectFile?: string | null; proposed?: { checkCommand: string | null; appCommand: string | null } }

const SHELL_TIMEOUT_MINUTES = 30;
/** The limit a draft run gives an AI step that sets no `timeout_minutes`: on free models a step still going after this is almost always retrying 429s. */
export const DRAFT_TIMEOUT_MINUTES = 30;
/** Step names and artifact types become file names; lowercase only, since macOS treats Plan.md and plan.md as one file. */
const NAME = /^[a-z0-9][a-z0-9_-]*$/;
const DIGITS = 'a step name needs a letter; JavaScript would move it to the front';
const BAD_NAME = 'name may only use lowercase letters, digits, - and _';
const BOTH = 'set class or model, not both';
const both = (l?: { model?: string; class?: string }) => l?.model !== undefined && l.class !== undefined;
const PSEUDO_STEP = 'no START or END here; a flow starts at the step no edge points to (or the one entry: names) and ends when nothing is left to run';

/** lr-run-agent's keys, minus `folder`: every one optional, so `defaults` can fill it; plus `class`, resolved to a model here. */
const Launch = RunSchema.omit({ folder: true }).partial().extend({ class: z.enum(CLASSES).optional() });
const LAUNCH_KEYS = new Set(Object.keys(Launch.shape));
const StepSchema = Launch.extend({
  requires: z.array(z.string()).optional(),
  produces: z.array(z.string()).optional(),
  gate: z.literal('approval').optional(),
  max_attempts: z.number().int().min(1).optional(),
  shell: z.string().min(1).nullable().optional(), // null: the project's check_command
  app: z.literal(true).optional(), // the project's app check (app-check.ts)
  manual: z.string().trim().min(1, { error: 'say what the person does' }).optional(),
  write_roots: z.array(z.string().min(1)).optional(),
  timeout_minutes: z.number().positive().optional(),
});
const StepName = z.string({
  error: (i) =>
    typeof i.input === 'number' || typeof i.input === 'boolean'
      ? `YAML reads ${String(i.input)} as a ${typeof i.input}; quote the step name`
      : 'one step name; write one edge per pair of steps',
});
const VAR = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'must be a variable name');
/**
 * What an agent needs to reach, by adapter: its API host and the credential sent there. A local model needs this
 * machine, as a box names it (`DOCKER_HOST_NAME`), and no credential.
 */
export const NEEDS: Record<'claude' | 'openrouter' | 'ollama', { host: string; credential?: string }> = {
  claude: { host: 'api.anthropic.com', credential: 'CLAUDE_CODE_OAUTH_TOKEN' },
  openrouter: { host: 'openrouter.ai', credential: 'OPENROUTER_API_KEY' },
  ollama: { host: 'host.docker.internal' },
};
const RECIPE = 'not in a flow file: a flow is a reusable recipe, and each run gives its';
const FlowSchema = z.strictObject({
  budget_usd: z.number({ error: 'must be a number of dollars' }).min(0, { error: 'must be 0 or more; 0 means no ceiling' }),
  entry: StepName.optional(),
  defaults: Launch.optional(),
  sandbox: z
    .strictObject({
      runtime: z.enum(['docker', 'opensandbox']).default('docker'),
      image: z.string().min(1),
      env: z.array(VAR).optional(),
      egress: z.array(z.string().refine(isEgressHost, 'a host name or *.domain; IP addresses are not supported')).optional(),
      credentials: z.array(VAR).optional(),
    })
    .optional(),
  steps: z.record(z.string(), StepSchema).refine((s) => Object.keys(s).length > 0, 'needs at least one step'),
  edges: z
    .array(
      z.strictObject({
        from: StepName,
        to: StepName,
        condition: z.enum(['always', 'on_pass', 'on_fail'], { error: 'must be always, on_pass or on_fail' }).default('always'),
      }),
    )
    .default([]),
});

/** True when `p` is `dir` or below it. */
/** The warning for a model named outside a class; Lamproom's own flows do it on purpose, and lr-run-flow leaves it out for them. */
export const DIRECT_MODEL = 'names a model directly; class: lets the profile in use pick it';

export const inside = (dir: string, p: string) => {
  const rel = relative(dir, p);
  return !isAbsolute(rel) && rel.split(sep)[0] !== '..';
};

/**
 * Loads the recipe at `yamlPath` (relative to `baseDir`) for one `run`. Without one, as for `--check`, the recipe
 * is checked on its own: a stand-in folder and task let lr-run-agent's checks run. `text`, the flow designer's unsaved
 * edit, is checked in place of the file's YAML; its paths still resolve against the file's folder. `models`: the
 * app's approved OpenCode models; without them no model is checked.
 */
export function loadFlow(yamlPath: string, baseDir: string, run?: RunInputs, text?: string, models?: ModelRules): FlowLoadResult {
  const read = readYaml(yamlPath, baseDir, text);
  if (!read.ok) return read;
  const fail = (lines: string[]): FlowLoadResult => ({ ok: false, errors: lines.map((l) => `${yamlPath}: ${l}`) });
  const moved = [`folder: ${RECIPE} folder with --folder`, `task: ${RECIPE} task with --task`].filter((l) => Object.hasOwn(read.raw, l.split(':')[0]));
  if (moved.length) return fail(moved);
  const parsed = FlowSchema.safeParse(read.raw);
  const NO_BUDGET = 'budget_usd: required: the most the whole flow may spend, in dollars; 0 for no ceiling';
  if (!parsed.success) return fail(parsed.error.issues.flatMap((i) => issueLines(i, read.raw)).map((l) => (l === 'budget_usd: required' ? NO_BUDGET : l)));
  const y = parsed.data;
  const recipeDir = dirname(read.abs); // the recipe's prompts, skills and plugins sit beside it
  const budgetUsd = run?.budgetUsd ?? y.budget_usd;

  // Bad names and yamlgraph's pseudo-steps count as schema errors: nothing else is checked after them.
  const bad: string[] = [];
  // YAML reads an unquoted 007 or true as a number or a boolean, and the key turns into "7" or "true".
  const doc = parseDocument(text ?? readFileSync(read.abs, 'utf8'));
  const stepsNode = doc.get('steps');
  const flagged = new Set<string>();
  for (const item of isMap(stepsNode) ? stepsNode.items : []) {
    if (isScalar(item.key) && typeof item.key.value !== 'string') {
      flagged.add(String(item.key.value));
      // Quoting an integer would not help: JavaScript puts all-digit keys first, whatever the file's order.
      bad.push(typeof item.key.value === 'number' && Number.isInteger(item.key.value) ? `steps.${item.key.source}: ${DIGITS}` : `steps.${item.key.source}: YAML reads this name as a ${typeof item.key.value}; quote it: "${item.key.source}"`);
    }
  }
  for (const [name, st] of Object.entries(y.steps)) {
    if (!NAME.test(name)) bad.push(`steps.${name}: ${BAD_NAME}`);
    else if (/^\d+$/.test(name) && !flagged.has(name)) bad.push(`steps.${name}: ${DIGITS}`);
    for (const key of ['produces', 'requires'] as const) {
      (st[key] ?? []).forEach((type, i) => NAME.test(type) || bad.push(`steps.${name}.${key}.${i}: ${BAD_NAME}`));
    }
  }
  y.edges.forEach((e, i) => {
    for (const end of ['from', 'to'] as const) if (e[end] === 'START' || e[end] === 'END') bad.push(`edges.${i}.${end}: ${PSEUDO_STEP}`);
  });
  if (bad.length) return fail(bad);

  // Every other problem is collected, then printed in row order: 0 flow files, 1 graph, 2 step prompt,
  // 3 nothing to do, 4 launch key on a shell or manual step, 5 shell or manual outputs, 6 write_roots, 7 run checks.
  const found: [number, string][] = [];
  const err = (row: number, line: string) => found.push([row, line]);
  // ponytail: lr-run-agent's checks need a folder and a task file; a recipe checked alone gets its own folder and file.
  const folderAbs = run ? toAbs(run.folder, baseDir) : recipeDir;
  if (!isDir(folderAbs)) err(0, `--folder: not a directory: ${folderAbs}`);
  const folder = isDir(folderAbs) ? realpathSync.native(folderAbs) : folderAbs;
  const taskAbs = run ? toAbs(run.task, baseDir) : read.abs;
  if (!isFile(taskAbs)) err(0, `--task: not a file: ${taskAbs}`);
  else if (!readFileSync(taskAbs, 'utf8').trim()) err(0, '--task: file is empty');
  const filesOk = !found.length;

  const flow: FlowDef = {
    steps: Object.entries(y.steps).map(([id, st]) => ({
      id,
      requires: st.requires ?? [],
      produces: st.produces ?? [],
      approval: st.gate === 'approval',
      maxAttempts: st.max_attempts ?? DEFAULT_MAX_ATTEMPTS,
    })),
    edges: y.edges.map(({ from, to, condition }) => ({ from, to, condition })),
    ...(y.entry !== undefined && { entry: y.entry }),
  };
  const problems = validateFlow(flow);
  const where = (p: (typeof problems)[number]) => (p.entry ? 'entry' : p.edge !== undefined ? `edges.${p.edge}` : p.step !== undefined ? `steps.${p.step}` : 'steps');
  for (const p of problems) if (!p.warning) err(1, `${where(p)}: ${p.message}`);
  const warnings = problems.filter((p) => p.warning).map((p) => `${where(p)}: ${p.message}`);
  // Only rework reads max_attempts; set anywhere else, it would look like a limit and limit nothing.
  for (const [name, st] of Object.entries(y.steps)) {
    if (st.max_attempts !== undefined && !problems.some((p) => !p.warning) && !flow.edges.some((e) => e.to === name && isRework(flow, e))) {
      err(1, `steps.${name}.max_attempts: no rework route leads back to ${name}, so nothing reads it`);
    }
  }
  // ponytail: no placeholders are filled in yet; a {{name}} reaches the agent as written.
  const PLACEHOLDER = /\{\{[^}]*\}\}/;
  if (run && filesOk && PLACEHOLDER.test(readFileSync(taskAbs, 'utf8'))) warnings.push('--task: {{…}} is not filled in; the agent reads it as written');

  const steps: Record<string, AiStep | ShellStep | ManualStep> = {};
  if (both(y.defaults)) err(7, `defaults: ${BOTH}`);
  for (const [name, st] of Object.entries(y.steps)) {
    const at = `steps.${name}`;
    const launch = Object.fromEntries(Object.entries(st).filter(([k]) => LAUNCH_KEYS.has(k)));
    if (st.manual !== undefined) {
      if (st.shell !== undefined) err(4, `${at}: set shell or manual, not both`);
      if (st.app) err(4, `${at}: set app or manual, not both`);
      for (const key of Object.keys(launch)) err(4, `${at}.${key}: not used by a manual step`);
      if (st.write_roots) err(4, `${at}.write_roots: not used by a manual step`);
      if (st.timeout_minutes !== undefined) err(4, `${at}.timeout_minutes: not used by a manual step`);
      if (st.gate) err(4, `${at}.gate: a manual step already waits for a person`);
      if ((st.produces ?? []).length > 1) err(5, `${at}.produces: a manual step writes one artifact, the person's note`);
      const out = y.edges.filter((e) => e.from === name);
      if (out.length && out.every((e) => e.condition === 'always')) {
        warnings.push(`${at}: "Not done" still goes on to ${out.map((e) => e.to).join(', ')}; give the route condition: on_pass to stop on it`);
      }
      steps[name] = { kind: 'manual', instructions: st.manual };
      continue;
    }
    if (st.shell !== undefined || st.app) {
      const kind = st.app ? 'an app' : 'a shell';
      if (st.app && st.shell !== undefined) err(4, `${at}: set app or shell, not both`);
      for (const key of Object.keys(launch)) err(4, `${at}.${key}: not used by ${kind} step`);
      // write_roots guard an agent's file tools; on a check it would only look like a sandbox.
      if (st.write_roots) err(4, `${at}.write_roots: not used by ${kind} step`);
      if ((st.produces ?? []).length > 1) err(5, `${at}.produces: ${kind} step writes one artifact`);
      const timeoutMinutes = st.timeout_minutes ?? SHELL_TIMEOUT_MINUTES;
      // A check's failure only stops the flow where a route reads it; an `always` edge sends it on regardless.
      const out = y.edges.filter((e) => e.from === name);
      if (st.gate !== 'approval' && out.length && out.every((e) => e.condition === 'always')) {
        warnings.push(`${at}: a failed check still goes on to ${out.map((e) => e.to).join(', ')}; give the route condition: on_pass to stop on a failure`);
      }
      if (st.app) {
        // A box of the opensandbox runtime does not mount Lamproom's code, and cannot serve a page to the check.
        if (y.sandbox?.runtime === 'opensandbox') err(4, `${at}.app: not available under runtime: opensandbox; its box does not mount Lamproom's code`);
        else if (!run || !filesOk) {
          steps[name] = { kind: 'shell', command: '', timeoutMinutes, app: true }; // a recipe alone has no project
          if (!run) warnings.push(`${at}.app: runs the app: in ${PROJECT_FILE} of the folder it runs in; a run where none is set skips it`);
        } else {
          const project = withAnalysis(projectSettings(folder, run.projectFile), run.proposed);
          if (!project.ok) project.errors.forEach((l) => err(4, `${at}.app: ${l}`));
          else if (!project.settings.app) {
            steps[name] = { kind: 'shell', command: `echo ${q(NO_APP)}`, timeoutMinutes };
            warnings.push(`${at}.app: no app: in ${PROJECT_FILE} of the folder it runs in, so this step does not run the app`);
          } else {
            // base64url: one word of A-Za-z0-9_-, which no shell (Git's sh.exe included) can change on the way to node
            const appArg = Buffer.from(JSON.stringify(project.settings.app)).toString('base64url');
            steps[name] = { kind: 'shell', command: appCheckCommand(APP_CHECK, appArg), timeoutMinutes, app: true, appArg };
          }
        }
      } else if (st.shell !== null) steps[name] = { kind: 'shell', command: st.shell!, timeoutMinutes }; // shell or app is set here
      else if (!run || !filesOk) {
        steps[name] = { kind: 'shell', command: '', timeoutMinutes, fromProject: true }; // a recipe alone has no project
        if (!run) warnings.push(`${at}.shell: empty, so it runs the check_command in ${PROJECT_FILE} of the folder it runs in; a run where none is set is refused`);
      }
      else {
        const project = withAnalysis(projectSettings(folder, run.projectFile), run.proposed);
        if (!project.ok) project.errors.forEach((l) => err(4, `${at}.shell: ${l}`));
        else if (!project.settings.checkCommand) err(4, `${at}.shell: empty, so it runs the project's check_command, and ${join(folder, PROJECT_FILE)} sets none and the analysis proposed none`);
        else steps[name] = { kind: 'shell', command: project.settings.checkCommand, timeoutMinutes, fromProject: true };
      }
      continue;
    }

    const merged: z.infer<typeof Launch> = { ...y.defaults, ...launch }; // a step's key replaces the default whole
    // A step's own model or class beats either in defaults: the two never mix across levels.
    const level = st.model !== undefined || st.class !== undefined ? st : (y.defaults ?? {});
    if (both(st)) err(7, `${at}: ${BOTH}`);
    let template: string | undefined;
    if (merged.prompt !== undefined) {
      const path = toAbs(merged.prompt, recipeDir);
      if (!isFile(path)) err(2, `${at}.prompt: not a file: ${path}`);
      else {
        try {
          template = readFileSync(path, 'utf8');
        } catch (e) {
          err(2, `${at}.prompt: can't read ${path}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
        }
        if (template !== undefined && !template.trim()) err(2, `${at}.prompt: file is empty`);
        if (template !== undefined && PLACEHOLDER.test(template)) warnings.push(`${at}.prompt: {{…}} is not filled in; the agent reads it as written`);
      }
    } else if (merged.skill === undefined && merged.system_prompt === undefined) {
      err(3, `${at}: an ai step needs prompt, skill or system_prompt; set one on the step or in defaults`);
    }
    const plugin = merged.skill?.includes(':') ? merged.skill.slice(1).split(':')[0] : undefined;
    const listed = (merged.plugins ?? []).map((p) => toAbs(p, recipeDir)).filter(isDir);
    // With the library, configFromObject looks the plugin up there and refuses it when it is in neither.
    if (plugin && plugin !== SKILLS_PLUGIN && !models?.libraryPlugin && !listed.some((d) => readPlugin(d).name === plugin)) {
      warnings.push(`${at}.skill: plugin "${plugin}" is not in plugins:, so nothing checks it; the agent must already have it`);
    }
    // A recipe runs in many folders: its write roots are paths inside whichever one, relative to it.
    (st.write_roots ?? []).forEach((r, i) => {
      if (isAbsolute(r) || r.startsWith('~') || r.split(/[\\/]/).includes('..')) err(6, `${at}.write_roots.${i}: must be a path inside the folder, relative to it`);
    });
    const roots = (st.write_roots ?? []).map((r) => toAbs(r, folder));
    if (budgetUsd === 0 && merged.limits?.max_turns === undefined && merged.limits?.budget_usd === undefined) {
      warnings.push(`${at}: no limits.max_turns or limits.budget_usd, and the flow has no budget; nothing stops a looping agent`);
    }
    if (!filesOk || both(level)) continue; // every step would repeat the folder or task error; both is said above

    // A class (standard when neither is named) becomes the model and effort the profile in use gives; without the
    // rules, as in tests, a step still needs its model.
    const { class: asked, ...launchKeys } = merged;
    launchKeys.model = level.model;
    let resolved: AiStep['resolved'];
    if (run?.draft) {
      // ponytail: draft mode is a testing aid; one constant, no class (Deferred Work, Draft mode)
      launchKeys.adapter = 'opencode';
      launchKeys.model = DRAFT_MODEL;
      delete launchKeys.effort;
    } else if (level.model === undefined && merged.adapter && models?.resolveClass) {
      const cls = asked ?? 'standard';
      const cell = models.resolveClass(cls, merged.adapter);
      if ('error' in cell) {
        err(7, `${at}.class: ${cell.error}`);
        continue;
      }
      launchKeys.model = cell.model;
      // The effort set beside the class wins: the step's own, or the defaults' only when the class is theirs too.
      launchKeys.effort = st.effort ?? (level === st ? undefined : y.defaults?.effort) ?? cell.effort;
      resolved = { class: cls, profile: cell.profile };
    } else if (level.model !== undefined && models?.resolveClass) {
      const direct = `${level === st ? at : 'defaults'}.model: ${DIRECT_MODEL}`;
      if (!warnings.includes(direct)) warnings.push(direct); // a model in defaults is said once
    }
    // An effort the model does not take is refused, a named model's too, wherever its CLI's list knows the model.
    const { adapter, model, effort } = launchKeys;
    if (adapter && model && effort) {
      const levels = models?.efforts?.(adapter, model);
      const problem = levels && cellProblem(adapter, { model, effort }, [{ id: model, name: model, efforts: levels }]);
      // An effort inherited from defaults onto a step's own model is dropped (a step's class never inherits one);
      // one set beside the model is refused.
      if (problem && st.model !== undefined && st.effort === undefined) {
        warnings.push(`${at}.effort: ${model} has no ${effort} effort; the ${effort} from defaults is dropped`);
        delete launchKeys.effort;
      } else if (problem) {
        err(7, `${at}.effort: ${problem}`);
        continue;
      }
    }
    // The task file is every step's preamble; the step's own prompt is its template.
    const r = configFromObject({ ...launchKeys, folder, prompt: taskAbs }, recipeDir, models);
    if (!r.ok) {
      r.errors.forEach((l) => err(7, `${at}.${l}`));
      continue;
    }
    const { spec } = r.config;
    if (template !== undefined) spec.prompt.template = template;
    // The verdict is asked for, and set_outcome offered, where a route or the approval gate reads it.
    const verdict = st.gate === 'approval' || y.edges.some((e) => e.from === name && e.condition !== 'always');
    if (verdict) spec.prompt.closing = `${CLOSING} ${OUTCOME_CLOSING}`;
    const warning = r.config.adapter === 'opencode' && models?.warning(spec.model);
    if (warning) warnings.push(`${at}.model: ${warning}`);
    if (r.config.unrestrictedShell) warnings.push(`${at}: unrestricted shell: commands can write outside ${run ? folder : 'the folder'}`);
    if (st.write_roots) spec.guards = { ...spec.guards, writeRoots: roots }; // [] leaves only the artifacts folder
    const timeoutMinutes = st.timeout_minutes ?? (run?.draft ? DRAFT_TIMEOUT_MINUTES : undefined);
    steps[name] = {
      kind: 'ai',
      run: { yamlPath: read.abs, ...r.config },
      verdict,
      ...(resolved && { resolved }),
      ...(run?.draft && { draft: true as const }),
      ...(timeoutMinutes !== undefined && { timeoutMinutes }),
    };
  }

  if (found.length) return fail(found.sort((a, b) => a[0] - b[0]).map(([, line]) => line));
  let sandbox: Sandbox | undefined;
  if (y.sandbox?.runtime === 'opensandbox') {
    if (y.sandbox.env) return fail(['sandbox.env: only for runtime docker']);
    const known = Object.values(NEEDS).flatMap((n) => n.credential ?? []);
    const unknown = (y.sandbox.credentials ?? []).findIndex((c) => !known.includes(c));
    if (unknown !== -1) return fail([`sandbox.credentials.${unknown}: OpenSandbox injects only ${known.join(' and ')}`]);
    const needs = agentNeeds(steps);
    const hosts = needs.map((n) => n.host);
    const keys = needs.flatMap((n) => n.credential ?? []);
    // a draft run's own lists also get what the free router needs, or the step fails at run time
    sandbox = { runtime: 'opensandbox', image: y.sandbox.image, egress: y.sandbox.egress ? (run?.draft ? merge(y.sandbox.egress, hosts) : y.sandbox.egress) : hosts, credentials: y.sandbox.credentials ? (run?.draft ? merge(y.sandbox.credentials, keys) : y.sandbox.credentials) : keys };
    warnings.push("sandbox: agents' edits stay in the sandbox; the run ends with changes.patch to review");
  } else if (y.sandbox) {
    if (y.sandbox.credentials) return fail(['sandbox.credentials: only for runtime opensandbox']);
    const env = y.sandbox.env ?? [];
    // a docker box's egress takes no NEEDS hosts: model APIs go through routes, and Ollama through a forward
    sandbox = { runtime: 'docker', image: y.sandbox.image, env: run?.draft ? merge(env, agentNeeds(steps).flatMap((n) => n.credential ?? [])) : env, egress: y.sandbox.egress ?? [] };
    const keys = Object.values(NEEDS).flatMap((n) => n.credential ?? []);
    for (const name of env) if (!keys.includes(name)) warnings.push(`sandbox: ${name} goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY`);
  }
  return { ok: true, config: { yamlPath: read.abs, name: basename(read.abs, extname(read.abs)), folder, budgetUsd, flow, steps, warnings, ...(sandbox && { sandbox }) } };
}

const merge = (own: string[], needed: string[]) => [...new Set([...own, ...needed])];

/** What the flow's agents need to reach, each once: an agent on another provider (OpenCode's own login) needs nothing known. */
export const agentNeeds = (steps: FlowConfig['steps']) => [
  ...new Set(
    Object.values(steps).flatMap((st) =>
      st.kind !== 'ai' ? [] : st.run.adapter === 'claude-code' ? [NEEDS.claude] : st.run.spec.model.startsWith('openrouter/') ? [NEEDS.openrouter] : isLocal(st.run.spec.model) ? [NEEDS.ollama] : [],
    ),
  ),
];

/** Rework routes are dotted and marked ↺. */
export function toMermaid(flow: FlowDef, steps?: FlowConfig['steps']): string {
  const node = (id: string) => `n${flow.steps.findIndex((s) => s.id === id)}`;
  const label = { always: '', on_pass: '|pass|', on_fail: '|fail|' };
  return [
    'flowchart LR',
    ...flow.steps.map((s, i) => `  n${i}["${s.id}${s.approval ? ' (approval)' : ''}${steps?.[s.id]?.kind === 'manual' ? ' (manual)' : ''}"]`),
    ...flow.edges.map((e) =>
      isRework(flow, e) ? `  ${node(e.from)} -.->|fail ↺| ${node(e.to)}` : `  ${node(e.from)} -->${label[e.condition]} ${node(e.to)}`,
    ),
  ].join('\n');
}
