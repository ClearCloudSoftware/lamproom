/**
 * Settings, and where each one comes from: the app's own (`settings.json` in Lamproom's data folder), then what a
 * project type sets over them, then the project's overrides (kept on its record, `projects.ts`). What is about the
 * code, the sandbox limits and the check command, is the repo's (`project.ts`); what is about trust, money or this
 * machine is Lamproom's, here, so a cloned repo can never grant itself any of it. No Node imports: the pages use
 * this module too; `app-settings.ts` reads and writes the app's file.
 */
import type { TypeFlows } from '@lamproom/core';
import { z } from 'zod';
// This file, not the package index: the pages bundle this module, and the index reaches Node-only code.
import { EFFORTS } from '../../core/src/ports/agent-provider.ts';
import type { Effort, ProviderModel } from '../../core/src/ports/agent-provider.ts';

/** What "Allow from now on" saves on a project (`approvals.ts` matches calls against it): every file edit, or commands starting with `prefix` and no option after it. */
export type ApprovalRule = { kind: 'edit' } | { kind: 'shell'; prefix: string };
export const ruleText = (r: ApprovalRule) => (r.kind === 'edit' ? 'every file edit' : `commands starting "${r.prefix}", without options`);

export type Trust = 'trusted' | 'normal' | 'untrusted';
/** `capUsd`: the most the project's runs may spend in a month, null for no cap; `alertAt`: a percent of it. */
export interface Budget { capUsd: number | null; alertAt: number; onLimit: 'pause' | 'ask' }
/** A question nobody answered in Lamproom goes to `channel` after `nudgeMin` minutes. */
export interface Escalation { channel: string; nudgeMin: number }
export interface Knowledge { serena: boolean; graphify: boolean; rebuild: 'push' | 'daily' | 'manual' }
export interface Settings { trust: Trust; budget: Budget; escalation: Escalation; memory: boolean; knowledge: Knowledge; draft: boolean }
export type SettingKey = keyof Settings;
/** The agent CLIs Lamproom drives (Agent Providers). */
export type Harness = 'claude-code' | 'opencode';
export { EFFORTS };
export type { Effort };
/** How to run one agent CLI: `path` null for the one on PATH. */
export interface HarnessConfig { path: string | null }
/** How much a step is worth: a step asks for a class, and the profile in use says which model that is (Model Catalogue). */
export const CLASSES = ['deep', 'standard', 'fast'] as const;
export type ModelClass = (typeof CLASSES)[number];
export const PROFILES = ['quality', 'balanced', 'budget'] as const;
export type Profile = (typeof PROFILES)[number];
/** What a class runs on under one profile for one CLI; `effort` null only for a model that has no levels. */
export interface ClassCell { model: string; effort: Effort | null }
/** `inUse`: the profile every run resolves through; a cell is null when the profile has no model of that CLI for the class. */
export interface ModelClasses { inUse: Profile; profiles: Record<Profile, Record<ModelClass, Record<Harness, ClassCell | null>>> }
/**
 * `projectsFolder`: where new projects are cloned; null for Lamproom's own, `DEFAULT_PROJECTS_FOLDER`.
 * `agents`: how each harness is run; app-wide, as it is about this machine, so no project overrides it.
 * `opencodeModels`: the only models an OpenCode step may run on; app-wide, as it is about money and privacy.
 * `maxRuns`: the most agent and shell runs going at once on this machine across every flow (run-queue.ts); 0 for no limit.
 * `address`: where Lamproom's pages are reached, for the links Slack messages carry.
 */
export interface AppSettings extends Settings {
  projectsFolder: string | null;
  maxRuns: number;
  address: string;
  agents: Record<Harness, HarnessConfig>;
  modelClasses: ModelClasses;
  internal: Record<InternalStep, InternalStepConfig>;
  opencodeModels: ApprovedModel[];
}

/**
 * A model approved for OpenCode, free or paid: `id` as a step names it (`openrouter/<OpenRouter's id>`, or
 * `ollama/<name:tag>`); `free` and `price` (dollars per million input and output tokens) as its source listed it when
 * it was ticked. `local`: it runs in Ollama on this machine, free and private; absent on every OpenRouter model.
 */
export interface ApprovedModel { id: string; free: boolean; price: { in: number; out: number }; approvedAt: string; local?: true }
/** One model as OpenRouter lists it, prices in dollars per million tokens; `id` is OpenCode's, with `openrouter/`. */
export interface CatalogueModel { id: string; name: string; free: boolean; price: { in: number; out: number }; context: number | null }
export interface Catalogue { fetchedAt: string; models: CatalogueModel[] }

/** Where a local model's window was read from (`ollama.ts`); null: Ollama picks its own default, which Lamproom cannot see. */
export type ContextFrom = 'num_ctx' | 'OLLAMA_CONTEXT_LENGTH' | 'loaded';
/**
 * One model in Ollama on this machine: free, local, tool-capable. `context` is the window it actually runs with, null
 * when unknown (`contextFrom` null); `maxContext` the most the model takes; `size` bytes on disk.
 */
export interface OllamaModel extends CatalogueModel { local: true; contextFrom: ContextFrom | null; maxContext: number | null; size: number }
/**
 * Ollama as a check sees it: `models` as last listed (null before the first list), `down` why a run may not use it
 * now (set only at run start, which asks Ollama; the designer's check never does).
 */
export interface LocalModels { models: OllamaModel[] | null; down?: string }
/** Below this window an agent can outgrow its prompt: OpenCode's own takes about 7,000 tokens (handoff spec, V2.5). */
export const CONTEXT_FLOOR = 32_768;
export const contextWarning = (id: string, n: number) => `${id} runs with a ${n.toLocaleString('en-US')}-token window, which an agent can outgrow; set num_ctx on the model, or OLLAMA_CONTEXT_LENGTH`;
export const isLocal = (id: string) => id.startsWith('ollama/');

export const MODELS_PAGE = 'Settings → Agents → OpenCode models';
/** What a free model costs instead of money, as the pages and the flow check say it. */
export const FREE_WARNING = 'a free model: its provider may keep your prompts and train on them, and the prompts include the project’s code';
/** What every AI step runs on in draft mode: OpenCode on OpenRouter's free router (a testing aid; Deferred Work, Draft mode). */
export const DRAFT_MODEL = 'openrouter/openrouter/free';

const perM = (n: number) => `$${Number(n.toFixed(4))}`;
/**
 * Why an OpenCode step may not run on `id`, or undefined when it may: it must be approved, still be listed, and
 * cost no more than when it was approved. Without a catalogue only the approval is checked. A local model must still
 * be in Ollama, and Ollama must answer (`local.down`).
 */
export function modelProblem(id: string, approved: ApprovedModel[], catalogue: Catalogue | null, local?: LocalModels): string | undefined {
  const a = approved.find((m) => m.id === id);
  if (!a) return `${id} is not an approved model; approve it in ${MODELS_PAGE}`;
  if (isLocal(id)) {
    if (local?.down) return local.down;
    return local?.models && !local.models.some((m) => m.id === id) ? `${id} is no longer in Ollama; pick another model` : undefined;
  }
  if (!catalogue || !id.startsWith('openrouter/')) return undefined;
  const now = catalogue.models.find((m) => m.id === id);
  if (!now) return `${id} is no longer listed by OpenRouter; pick another model`;
  const rose = (['in', 'out'] as const).filter((k) => now.price[k] > a.price[k] + 1e-9);
  if (rose.length) {
    const was = rose.map((k) => `${k}put ${perM(a.price[k])} → ${perM(now.price[k])}`).join(', ');
    return `${id} costs more than when you approved it (${was} per million tokens); approve it again in ${MODELS_PAGE}`;
  }
  return undefined;
}

/**
 * The approved model the repo analyst runs on for $0: a local one first (private), then a free OpenRouter one; null when none.
 * ponytail: takes the first in list order; sort by context window if the picks turn out poor.
 */
export function freeAnalystModel(approved: ApprovedModel[]): ApprovedModel | null {
  return approved.find((m) => m.local) ?? approved.find((m) => m.free && !m.local) ?? null;
}

/** Free as OpenRouter lists it now, else as it was when approved. */
export const isFree = (id: string, approved: ApprovedModel[], catalogue: Catalogue | null) =>
  catalogue?.models.find((m) => m.id === id)?.free ?? approved.find((m) => m.id === id)?.free ?? false;

/**
 * What a step on `id` should be warned of, as one sentence: a free OpenRouter model's privacy, or a local model's
 * small window. A local model whose window is unknown is not warned of (decided 2026-11-15; see `ollama.ts`).
 */
export function modelWarning(id: string, approved: ApprovedModel[], catalogue: Catalogue | null, local?: LocalModels): string | undefined {
  if (isLocal(id)) {
    const n = local?.models?.find((m) => m.id === id)?.context;
    return n && n < CONTEXT_FLOOR ? contextWarning(id, n) : undefined;
  }
  return isFree(id, approved, catalogue) ? `${id} is ${FREE_WARNING}` : undefined;
}
/** The steps Lamproom runs for itself, outside any flow (`internal/<id>/`, `internal-steps.ts`). */
export type InternalStep = 'repo-analyst' | 'backlog-importer';
/** How one internal step runs, for every project: the model comes from `class`; `budgetUsd` is the most one run may spend. */
export interface InternalStepConfig { adapter: Harness; class: ModelClass; budgetUsd: number }
/** A project's own values; a key present is overridden. In an override, `budget.capUsd` is a number above 0. */
export type Overrides = Partial<Settings>;
/**
 * What a new project sets over its type on this OS. Windows has no sandbox yet (`isolation.ts` refuses every sandboxed run there),
 * so a new project is Trusted there. Revisit when path translation or another sandbox lands (Deferred Work, Sandboxes on Windows).
 */
export const platformOverrides = (os: string): Overrides => (os === 'win32' ? { trust: 'trusted' } : {});

export type ProjectTypeId = 'software' | 'research' | 'writing' | 'data';
/**
 * `flows`: the library flows a project of the type runs, the first in the library its default; `typeFlows`: the flow a
 * new project runs for each task type, when the library has it; `defaults`: what the type sets over the app's settings.
 */
export interface ProjectType { id: ProjectTypeId; name: string; text: string; flows: string[]; typeFlows?: TypeFlows; defaults: Partial<Settings>; soon?: true }

export const PROJECT_TYPES: Record<ProjectTypeId, ProjectType> = {
  software: {
    id: 'software',
    name: 'Software',
    text: 'A codebase agents read, change and test. Flows run steps against a clone of the repo.',
    flows: ['delivery', 'review-loop'],
    typeFlows: { task: 'feature', bug: 'bugfix' },
    defaults: { trust: 'normal', knowledge: { serena: true, graphify: true, rebuild: 'push' } },
  },
  research: { id: 'research', name: 'Research', text: 'Questions answered from sources, with citations kept as artifacts.', flows: [], defaults: {}, soon: true },
  writing: { id: 'writing', name: 'Writing', text: 'Docs and long-form text drafted, reviewed and edited by steps.', flows: [], defaults: {}, soon: true },
  data: { id: 'data', name: 'Data', text: 'Notebooks and pipelines, checked by running them.', flows: [], defaults: {}, soon: true },
};

/** Each trust tier as the pages and the clone log name it. */
export const TRUST: Record<Trust, { label: string; tier: string; text: string }> = {
  trusted: { label: 'Trusted', tier: 'on this machine', text: 'No sandbox: agents run as you. They ask before each file edit and shell command; “Allow from now on” keeps the answer for this project. A command you allow can do anything you can, including answering Lamproom’s questions.' },
  normal: { label: 'Normal', tier: 'container', text: 'A throwaway container per step. Only the repo’s folder is writable. Agents reach their model APIs through Lamproom’s proxy, which holds the keys, and only the hosts the project allows.' },
  untrusted: { label: 'Untrusted', tier: 'gVisor', text: 'A container under gVisor, a stronger wall for code nobody has reviewed. Needs a Linux host with gVisor; anywhere else, runs are refused.' },
};
export const trustText = (t: Trust) => `${TRUST[t].label}: ${TRUST[t].tier}`;

// The words the pages and `lr-project set` say about a project's settings; one copy, so they cannot drift.
export const ON_LIMIT = { pause: 'pause new runs', ask: 'ask me first' } as const;
export const REBUILD = { push: 'when the base branch moves', daily: 'once a day', manual: 'only when I ask' } as const;
export const KNOWLEDGE = {
  serena: { name: 'Serena', what: 'a symbol index: agents find definitions and references by symbol, read-only', cost: 'local, no AI calls, free', via: 'an MCP server every agent step can call' },
  graphify: { name: 'graphify', what: 'a graph of the modules, calls and imports, parsed from the code, with a report of its main parts', cost: 'local, no AI calls, free', via: 'graphify-out/, readable by every step' },
} as const;
export const knowledgeText = (kn: Knowledge) => {
  const on = (['serena', 'graphify'] as const).filter((id) => kn[id]).map((id) => KNOWLEDGE[id].name);
  return on.length ? `${on.join(' and ')}, rebuilt ${REBUILD[kn.rebuild]}` : 'none';
};
export const budgetText = (b: Budget) => (b.capUsd ? `$${b.capUsd} a month · alert at ${b.alertAt}% · then ${ON_LIMIT[b.onLimit]}` : 'no cap: only each flow’s own budget');
/** What follows from a trust tier, or from knowledge with no maps, on a machine: `os` is the machine's (`AppView.machine.os`); `flows` are the project type's. */
export const trustedWarning = (flows: string[]) => `With no sandbox, agents in ${flows.join(' and ') || 'flows'} stop before each file edit and shell command until you allow it.`;
/** `who`: what is refused: the project the page is about, or on the app-wide page the projects that inherit the setting. */
export const gvisorWarning = (os: string, who = 'this project') => `gVisor runs on Linux only; on this ${os === 'darwin' ? 'Mac' : 'machine'}, every run of ${who} is refused.`;
export const windowsWarning = (who = 'this project') => `Windows cannot run sandboxes yet, so every run of ${who} is refused; Trusted runs on this machine.`;
export const WINDOWS_WARNING = windowsWarning();
export const NO_MAPS_WARNING = 'With no maps, agents find their way by reading files, which costs more tokens on a large repo.';

export const DEFAULT_PROJECTS_FOLDER = '~/Lamproom/projects';

/** Each harness as the pages name it. `login`: whose credentials it runs on; Lamproom keeps only an OpenRouter key. */
export const HARNESSES: Record<Harness, { name: string; bin: string; text: string; login: string; model: string }> = {
  'claude-code': {
    name: 'Claude Code',
    bin: 'claude',
    text: 'Anthropic’s CLI, driven through the Agent SDK.',
    login: 'Runs on the installed claude login, your Claude subscription. An exported ANTHROPIC_API_KEY is not passed on.',
    model: 'an alias (haiku, sonnet, opus) or a full model id',
  },
  opencode: {
    name: 'OpenCode',
    bin: 'opencode',
    text: 'An open-source CLI that runs other providers’ models, one local server per run.',
    login: 'Runs on the OpenRouter key saved in Settings → Connections → OpenRouter, else on the credentials OpenCode stores itself (opencode auth login). It has no Claude subscription login, so its runs are billed by that provider. Models named ollama/… run in Ollama on this machine and need no key.',
    model: 'providerID/modelID, like openrouter/deepseek/deepseek-v4.1-flash',
  },
};

/** Each internal step as the settings page names it; `fixed`: what it may touch, which no setting changes. */
export const INTERNAL_STEPS: Record<InternalStep, { name: string; text: string; fixed: string }> = {
  'repo-analyst': {
    name: 'Repo analyst',
    text: 'Reads a newly cloned project and proposes its stack, its check command and the package registries its sandbox must reach. Runs once per new project.',
    fixed: 'Reads the repo; writes only its proposal. No shell, no network.',
  },
  'backlog-importer': {
    name: 'Backlog importer',
    text: 'Reads an existing markdown backlog and maps each piece of work in it to a task: title, body, acceptance criteria, non-goals. Runs on every backlog import; the parser takes over if it fails.',
    fixed: 'Sees only the file’s text; writes only the task list. No other tools.',
  },
};

const claudeCell = (model: string, effort: Effort): Record<Harness, ClassCell | null> => ({ 'claude-code': { model, effort }, opencode: null });

export const APP_PORT = 5267;

export const APP_DEFAULTS: AppSettings = {
  projectsFolder: null,
  maxRuns: 4,
  address: `http://127.0.0.1:${APP_PORT}`,
  trust: 'normal',
  budget: { capUsd: null, alertAt: 80, onLimit: 'pause' },
  escalation: { channel: '#lamproom', nudgeMin: 5 },
  memory: false,
  knowledge: { serena: false, graphify: false, rebuild: 'manual' },
  draft: false,
  agents: { 'claude-code': { path: null }, opencode: { path: null } },
  // Every OpenCode cell is null: nothing is approved on a fresh install. Balanced gives the internal steps what they ran on before.
  modelClasses: {
    inUse: 'balanced',
    profiles: {
      quality: { deep: claudeCell('opus', 'xhigh'), standard: claudeCell('opus', 'high'), fast: claudeCell('sonnet', 'medium') },
      balanced: { deep: claudeCell('opus', 'high'), standard: claudeCell('sonnet', 'high'), fast: claudeCell('haiku', 'medium') },
      budget: { deep: claudeCell('sonnet', 'high'), standard: claudeCell('sonnet', 'medium'), fast: claudeCell('haiku', 'low') },
    },
  },
  // The analyst reads a repo (standard); the importer maps text (fast), as backlog Story 7.3 runs it on haiku.
  internal: {
    'repo-analyst': { adapter: 'claude-code', class: 'standard', budgetUsd: 0.5 },
    'backlog-importer': { adapter: 'claude-code', class: 'fast', budgetUsd: 0.25 },
  },
  // None: an OpenCode step runs only on a model someone approved.
  opencodeModels: [],
};

const CAP = 'a dollar amount above 0';
const ALERT = 'alert at 1 to 100 percent';
const CHANNEL = 'a Slack channel, like #billing-alerts';
const NUDGE = '1 to 120 minutes';
export const ADDRESS = `a web address, like http://127.0.0.1:${APP_PORT}`;
export const ADDRESS_RE = /^https?:\/\/[^\s/]+(\/\S*)?$/;
export const MAX_RUNS = 'a whole number from 0 to 64; 0 for no limit';
export const FOLDER = 'a folder path: absolute, or starting with ~/';
/** An absolute path, or one from the home folder. */
export const FOLDER_RE = /^(~\/|\/)\S/;
const PROGRAM = 'a program path: absolute, or starting with ~/';
const CLAUDE_MODEL = `a Claude model: ${HARNESSES['claude-code'].model}`;

const cap = z.number({ error: CAP }).positive({ error: CAP });
const budget = (capUsd: z.ZodType<number | null>) =>
  z.strictObject({
    capUsd,
    alertAt: z.number({ error: ALERT }).int({ error: ALERT }).min(1, { error: ALERT }).max(100, { error: ALERT }),
    onLimit: z.enum(['pause', 'ask']),
  });
const shape = {
  trust: z.enum(['trusted', 'normal', 'untrusted']),
  escalation: z.strictObject({
    channel: z.string().regex(/^#[a-z0-9][a-z0-9_-]*$/, { error: CHANNEL }),
    nudgeMin: z.number({ error: NUDGE }).int({ error: NUDGE }).min(1, { error: NUDGE }).max(120, { error: NUDGE }),
  }),
  memory: z.boolean(),
  knowledge: z.strictObject({ serena: z.boolean(), graphify: z.boolean(), rebuild: z.enum(['push', 'daily', 'manual']) }),
  draft: z.boolean(),
};

/** A model id each harness's CLI would take. */
const MODELS = {
  'claude-code': z.string().trim().regex(/^[\w.[\]-]+$/, { error: CLAUDE_MODEL }),
  // As lr-run-agent checks it (`config.ts`): OpenCode's model ids are always providerID/modelID.
  opencode: z.string().trim().regex(/^[^\s/]+\/\S+$/, { error: HARNESSES.opencode.model }),
};
const harness = z.strictObject({ path: z.string().trim().regex(FOLDER_RE, { error: PROGRAM }).nullable() });

/** Each harness's settings, as the server checks them and the agents page checks each field. */
export const HARNESS_SCHEMAS = { 'claude-code': harness, opencode: harness };

/** One internal step's settings. */
export const INTERNAL_STEP_SCHEMA = z.strictObject({ adapter: z.enum(['claude-code', 'opencode']), class: z.enum(CLASSES), budgetUsd: cap });

/** One cell's shape; whether the model exists and takes the effort is `cellProblem`, which needs the CLI's list. */
const cell = (h: Harness) => z.strictObject({ model: MODELS[h], effort: z.enum(EFFORTS).nullable() }).nullable();
const classes = z.strictObject({ 'claude-code': cell('claude-code'), opencode: cell('opencode') });
const profile = z.strictObject({ deep: classes, standard: classes, fast: classes });
export const MODEL_CLASSES_SCHEMA = z.strictObject({ inUse: z.enum(PROFILES), profiles: z.strictObject({ quality: profile, balanced: profile, budget: profile }) });

/**
 * Why a cell can't be saved, or undefined. `offered` null: the CLI was never listed, so only the shape is checked.
 * `approved`: OpenCode's approved ids, to tell an unapproved model from an approved one its list lacks.
 */
export function cellProblem(cli: Harness, cell: ClassCell, offered: ProviderModel[] | null, approved: string[] = []): string | undefined {
  if (!offered) return undefined;
  const m = offered.find((x) => x.id === cell.model);
  if (!m && cli === 'opencode' && approved.includes(cell.model)) return `${cell.model} is approved, but opencode does not list it on this machine`;
  if (!m) return cli === 'opencode' ? `${cell.model} is not an approved model; approve it in ${MODELS_PAGE}` : `${cell.model} is not a ${cli} model on this machine`;
  if (!cell.effort) return m.efforts.length ? `${cell.model} needs an effort level: ${m.efforts.join(', ')}` : undefined;
  if (!m.efforts.includes(cell.effort)) return `${cell.model} has no ${cell.effort} effort; it takes ${m.efforts.join(', ') || 'none'}`;
  return undefined;
}

/**
 * What a class gives under the profile in use, or why a run would refuse it: no cell, or `cellProblem`.
 * The one lookup the runs (`modelRules().resolveClass`) and the Internal steps page share.
 */
export function resolveCell(classes: ModelClasses, cls: ModelClass, cli: Harness, offered: ProviderModel[] | null, approved: string[] = []): { model: string; effort?: Effort; profile: Profile } | { error: string } {
  const profile = classes.inUse;
  const cell = classes.profiles[profile][cls][cli];
  if (!cell) return { error: `no ${cli} model for ${cls} in ${profile}` };
  const problem = cellProblem(cli, cell, offered, approved);
  return problem ? { error: problem } : { model: cell.model, ...(cell.effort && { effort: cell.effort }), profile };
}

const usd = z.number().nonnegative();
/** The approved models, each id once. */
export const APPROVED_MODELS_SCHEMA = z
  .array(
    z.strictObject({
      id: z.string().regex(/^(openrouter|ollama)\/\S+$/, { error: 'an OpenRouter or Ollama model, like openrouter/deepseek/deepseek-v4.1-flash or ollama/gemma4:26b-64k' }),
      free: z.boolean(),
      price: z.strictObject({ in: usd, out: usd }),
      approvedAt: z.string(),
      local: z.literal(true).optional(),
    }),
  )
  .refine((ms) => new Set(ms.map((m) => m.id)).size === ms.length, { error: 'each model once' });

export const OverridesSchema: z.ZodType<Overrides> = z.strictObject({ ...shape, budget: budget(cap) }).partial();
export const AppSettingsSchema = z.strictObject({
  ...shape,
  budget: budget(cap.nullable()),
  projectsFolder: z.string().trim().regex(FOLDER_RE, { error: FOLDER }).nullable(),
  maxRuns: z.number({ error: MAX_RUNS }).int({ error: MAX_RUNS }).min(0, { error: MAX_RUNS }).max(64, { error: MAX_RUNS }),
  address: z.string().trim().regex(ADDRESS_RE, { error: ADDRESS }).transform((a) => a.replace(/\/+$/, '')),
  agents: z.strictObject(HARNESS_SCHEMAS),
  modelClasses: MODEL_CLASSES_SCHEMA,
  internal: z.strictObject({ 'repo-analyst': INTERNAL_STEP_SCHEMA, 'backlog-importer': INTERNAL_STEP_SCHEMA }),
  opencodeModels: APPROVED_MODELS_SCHEMA,
});

export type From = 'app' | 'type' | 'project';
export type Resolved = { [K in SettingKey]: { value: Settings[K]; from: From } };

/** Each setting's value for a project, and where it came from: its override, else its type's, else the app's. No type, or one PROJECT_TYPES does not own (a hand-edited record), resolves on the app's values. */
export function resolveSettings(app: AppSettings, type: ProjectTypeId | null, ov: Overrides): Resolved {
  const typed = type !== null && Object.hasOwn(PROJECT_TYPES, type) ? PROJECT_TYPES[type].defaults : {};
  const one = <K extends SettingKey>(k: K) =>
    ov[k] !== undefined ? { value: ov[k] as Settings[K], from: 'project' as const } : typed[k] !== undefined ? { value: typed[k] as Settings[K], from: 'type' as const } : { value: app[k], from: 'app' as const };
  return { trust: one('trust'), budget: one('budget'), escalation: one('escalation'), memory: one('memory'), knowledge: one('knowledge'), draft: one('draft') };
}
