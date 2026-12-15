/**
 * The flow designer's files: a folder of recipes, each `<name>.yaml`, checked the way `lr-run-flow --check` checks
 * one. A save writes the edit into the file's own YAML, so the lines it leaves alone stay as they were written.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isCollection, isMap, isScalar, isSeq, Pair, parse, parseDocument } from 'yaml';
import type { Document } from 'yaml';
import { isDir, isFile } from './config.ts';
import type { ModelRules } from './config.ts';
import { loadFlow } from './flow-config.ts';
import { currentVersion, listVersions, recordVersion, versionOf } from './flow-versions.ts';
import type { FlowVersion } from './flow-versions.ts';

export { versionOf };

/** A recipe's name is its file name less `.yaml`, and follows the rule for step names. */
export const FLOW_NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** `--check`'s verdict as `<field>: <message>` lines: errors stop a save, warnings do not. */
export interface FlowCheck { errors: string[]; warnings: string[] }
/**
 * A recipe as read; `version` names its text, so a save can tell that the file changed under it. `saved` is the
 * recorded version the file is, or null when it is not one: it was edited by hand since, it has no version yet
 * (`versioned` false: the designer says so, rather than "edited"), or no data folder was given or it could not be read.
 * `warning`: set when a save or a create wrote the file but the history could not record it.
 */
export interface FlowFile { name: string; text: string; version: string; raw: unknown; check: FlowCheck; saved: FlowVersion | null; versioned: boolean; warning?: string }
/** A library entry; `description` is the file's first line, when that is a comment. */
export interface FlowSummary {
  name: string;
  description: string;
  steps: string[];
  edges: { from: string; to: string; condition: string }[];
  gates: number;
  budgetUsd: number | null;
  errors: number;
  /** A step with an empty `shell:` runs the project's check_command, so a project without one can't run this flow. */
  needsCheckCommand: boolean;
}
export type SaveResult = { ok: true; file: FlowFile } | { ok: false; conflict: string } | { ok: false; check: FlowCheck };

/** The warning when the history could not record a save: the error's first line, at most 200 characters (a stack or a driver's whole message is not for the designer). */
export const unrecorded = (e: unknown) => {
  const first = (e instanceof Error ? e.message : String(e)).split('\n')[0];
  return `saved, but no version was recorded: ${first.length > 200 ? `${first.slice(0, 200)}…` : first}; the next save puts this text in History`;
};
const pathOf = (dir: string, name: string) => join(dir, `${name}.yaml`);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parsed = (text: string): unknown => {
  try {
    return parse(text);
  } catch {
    return null; // the check says why
  }
};

/**
 * Checks `text` as the recipe `name` in `dir`, on its own, as `lr-run-flow --check <dir>/<name>.yaml` would. `models`,
 * here and below: the app's approved OpenCode models, which the routes always pass.
 * `dataDir`, last of `readFlow`, `createFlow` and `saveFlow`: Lamproom's data folder, where each saved text is kept as a
 * version (flow-versions.ts). Without it nothing is recorded.
 */
export function checkFlow(dir: string, name: string, text: string, models?: ModelRules): FlowCheck {
  // A library that can't be read (its database won't open) leaves library skills unchecked, with a warning, so the
  // recipe still saves: a broken database costs a check, never the edit. A run still refuses such a step.
  let unread: Error | undefined;
  const ask = models?.libraryPlugin;
  const watched = ask && {
    ...models,
    libraryPlugin: (plugin: string) => {
      try {
        return ask(plugin);
      } catch (e) {
        unread ??= e as Error;
        throw e;
      }
    },
  };
  let r: ReturnType<typeof loadFlow>;
  try {
    r = loadFlow(`${name}.yaml`, dir, undefined, text, watched || models);
  } catch (e) {
    if (!unread) throw e;
    r = loadFlow(`${name}.yaml`, dir, undefined, text, { ...models!, libraryPlugin: undefined });
    const why = `skill: the skills library could not be read, so library skills were not checked: ${unread.message.split('\n')[0]}`;
    if (r.ok) r.config.warnings.push(why);
  }
  if (r.ok) return { errors: [], warnings: r.config.warnings };
  const prefix = `${name}.yaml: `;
  return { errors: r.errors.map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : l)), warnings: [] };
}

export function readFlow(dir: string, name: string, models?: ModelRules, dataDir?: string): FlowFile | undefined {
  const path = pathOf(dir, name);
  if (!isFile(path)) return undefined;
  const text = readFileSync(path, 'utf8');
  let saved: FlowVersion | null = null;
  let versioned = false;
  try {
    // ponytail: a broken lamproom.db costs the chip, not the flow: the designer still opens it.
    if (dataDir !== undefined) {
      saved = currentVersion(dataDir, path, text);
      versioned = saved !== null || listVersions(dataDir, path).length > 0;
    }
  } catch {
    saved = null;
  }
  return { name, text, version: versionOf(text), raw: parsed(text), check: checkFlow(dir, name, text, models), saved, versioned };
}

export function listFlows(dir: string, models?: ModelRules): FlowSummary[] {
  if (!isDir(dir)) return [];
  const names = readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -'.yaml'.length));
  return names.filter((n) => FLOW_NAME.test(n)).sort().map((name) => {
    const { text, raw, check } = readFlow(dir, name, models)!;
    const flow = isRecord(raw) ? raw : {};
    const steps = isRecord(flow.steps) ? flow.steps : {};
    const edges = (Array.isArray(flow.edges) ? flow.edges : []).filter(isRecord);
    return {
      name,
      description: /^#\s?(.*)/.exec(text)?.[1].trim() ?? '',
      steps: Object.keys(steps),
      edges: edges
        .filter((e) => typeof e.from === 'string' && typeof e.to === 'string')
        .map((e) => ({ from: e.from as string, to: e.to as string, condition: typeof e.condition === 'string' ? e.condition : 'always' })),
      gates: Object.values(steps).filter((s) => isRecord(s) && s.gate === 'approval').length,
      budgetUsd: typeof flow.budget_usd === 'number' ? flow.budget_usd : null,
      errors: check.errors.length,
      needsCheckCommand: Object.values(steps).some((s) => isRecord(s) && 'shell' in s && s.shell === null),
    };
  });
}

/** A new recipe holds only its budget, so it opens with the one thing left to do: add steps. */
const NEW_FLOW = 'budget_usd: 0 # the most the whole flow may spend, in dollars; 0 for no ceiling\n';

/** Undefined when the name is taken. `text`: what it starts as, an empty recipe unless given. */
export function createFlow(dir: string, name: string, text = NEW_FLOW, models?: ModelRules, dataDir?: string): FlowFile | undefined {
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(pathOf(dir, name), text, { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return undefined;
    throw e;
  }
  // A history that cannot record the text costs a warning, not the file: the write above stands.
  let warning: string | undefined;
  try {
    if (dataDir !== undefined) recordVersion(dataDir, pathOf(dir, name), text, 'designer');
  } catch (e) {
    warning = unrecorded(e);
  }
  const file = readFlow(dir, name, models, dataDir)!;
  return warning ? { ...file, warning } : file;
}

/** What saving `draft` over the recipe would write, and what `--check` says of it. */
export function draftFlow(dir: string, name: string, draft: unknown, models?: ModelRules): { text: string; check: FlowCheck } | undefined {
  const path = pathOf(dir, name);
  if (!isFile(path)) return undefined;
  const text = toYaml(readFileSync(path, 'utf8'), draft);
  return { text, check: checkFlow(dir, name, text, models) };
}

/** Writes `draft` over the recipe opened at `version`, unless the file changed since or the result fails the check. */
export function saveFlow(dir: string, name: string, draft: unknown, version: string, models?: ModelRules, dataDir?: string): SaveResult {
  const path = pathOf(dir, name);
  if (!isFile(path)) return { ok: false, conflict: `${name}.yaml is no longer in ${dir}` };
  const now = readFileSync(path, 'utf8');
  if (versionOf(now) !== version) return { ok: false, conflict: `${name}.yaml changed on disk after it was opened; open it again to see the change` };
  const text = toYaml(now, draft);
  const check = checkFlow(dir, name, text, models);
  if (check.errors.length) return { ok: false, check };
  // A hand edit since the last save stays in the history: record the file as it is before it is written over.
  // If the history cannot record it, the file is still written, with a warning; the designer version is tried only
  // if the disk one worked, so a busy database is waited on once.
  let saved: FlowVersion | null = null;
  let warning: string | undefined;
  try {
    if (dataDir !== undefined) recordVersion(dataDir, path, now, 'disk');
  } catch (e) {
    warning = unrecorded(e);
  }
  writeFileSync(path, text); // a failed write is an error, never a warning
  if (dataDir !== undefined && warning === undefined) {
    try {
      saved = recordVersion(dataDir, path, text, 'designer');
    } catch (e) {
      warning = unrecorded(e);
    }
  }
  return { ok: true, file: { name, text, version: versionOf(text), raw: parsed(text), check, saved, versioned: saved !== null, ...(warning && { warning }) } };
}

/**
 * `draft` written into the YAML `text`. Nodes the edit leaves alone keep their comments, and lines it leaves alone
 * keep their spacing, so a save changes only the lines whose meaning changed.
 */
export function toYaml(text: string, draft: unknown): string {
  const doc = parseDocument(text);
  doc.contents = merge(doc, doc.errors.length ? undefined : doc.contents, draft, []) as typeof doc.contents;
  const fresh = doc.toString({ lineWidth: 0 });
  // The library respaces every line it prints: keep the old line wherever only the spacing differs.
  const old = text.split('\n');
  const freshLines = fresh.split('\n');
  const kept = align(old.map(spacing), freshLines.map(spacing));
  const out = freshLines.map((line, i) => (kept[i] === undefined ? line : old[kept[i]])).join('\n');
  // Spacing inside a quoted string is not insignificant; if keeping a line changed a value, keep none.
  return JSON.stringify(parsed(out)) === JSON.stringify(parsed(fresh)) ? out : fresh;
}

/** `value` written over the YAML node `node`, in place while their shapes match. `siblings` style a new node. */
function merge(doc: Document, node: unknown, value: unknown, siblings: unknown[]): unknown {
  if (isMap(node) && isRecord(value)) {
    const key = (pair: Pair) => String(isScalar(pair.key) ? pair.key.value : pair.key);
    const before = node.items.map((p) => p.value);
    node.items = Object.entries(value).map(([k, v]) => {
      const pair = node.items.find((p) => key(p) === k);
      if (!pair) return new Pair(doc.createNode(k), create(doc, v, before));
      pair.value = merge(doc, pair.value, v, before);
      return pair;
    });
    return node;
  }
  if (isSeq(node) && Array.isArray(value)) {
    const before = [...node.items];
    node.items = value.map((v, i) => (i < before.length ? merge(doc, before[i], v, before) : create(doc, v, before)));
    return node;
  }
  if (isScalar(node) && !isRecord(value) && !Array.isArray(value)) {
    node.value = value; // keeps its comment, and a number keeps its decimals
    return node;
  }
  return create(doc, value, siblings);
}

/** A new node for `value`, written flow style when its siblings are: a new edge among `- { from: a, to: b }` lines. */
function create(doc: Document, value: unknown, siblings: unknown[]) {
  const node = doc.createNode(value);
  if (isCollection(node) && siblings.some((s) => isCollection(s) && s.flow)) node.flow = true;
  return node;
}

/** A line without its insignificant spacing: around flow brackets and commas, before a comment, at the end. */
const spacing = (line: string) => line.replace(/\s+$/, '').replace(/\s*([[\]{},])\s*/g, '$1').replace(/\s+#/, ' #');

/** For each line of `b`, the line of `a` it matches in a longest common subsequence, if any. */
function align(a: string[], b: string[]): (number | undefined)[] {
  const longest = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      longest[i][j] = a[i] === b[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
    }
  }
  const match: (number | undefined)[] = new Array(b.length);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) match[j++] = i++;
    else if (longest[i + 1][j] >= longest[i][j + 1]) i++;
    else j++;
  }
  return match;
}

/** A prompt file as read: `version` is null when it does not exist yet, so the first save creates it. */
export interface PromptFile { path: string; text: string; version: string | null }
export type PromptSave = { ok: true; file: PromptFile } | { ok: false; conflict: string } | { ok: false; refused: string };

/** `rel` as a file inside `dir`, or undefined: no absolute or `~` path, no `..` out, no recipe, no symlink out. */
function promptPath(dir: string, rel: string): string | undefined {
  if (!rel || isAbsolute(rel) || rel.startsWith('~') || rel.endsWith('.yaml')) return undefined;
  let root: string;
  try {
    root = realpathSync(dir);
  } catch {
    return undefined;
  }
  const abs = resolve(root, rel);
  const inside = (p: string) => {
    const r = relative(root, p);
    return r !== '' && !r.startsWith('..') && !isAbsolute(r);
  };
  if (!inside(abs)) return undefined;
  // ponytail: a swap between this check and the caller's write is not closed; that needs O_NOFOLLOW opens, which Windows lacks
  try {
    let at = abs; // the nearest part that exists, a dangling link included, must not lead out through a symlink
    while (!lstatSync(at, { throwIfNoEntry: false })) at = dirname(at);
    if (at !== root && !inside(realpathSync(at))) return undefined;
  } catch {
    return undefined; // a path under a file, a link loop, a dangling link, no access: nothing that can be checked
  }
  if (existsSync(abs) && !isFile(abs)) return undefined;
  return abs;
}

export function readPrompt(dir: string, rel: string): PromptFile | undefined {
  const abs = promptPath(dir, rel);
  if (!abs) return undefined;
  if (!existsSync(abs)) return { path: rel, text: '', version: null };
  const text = readFileSync(abs, 'utf8');
  return { path: rel, text, version: versionOf(text) };
}

/** Writes `text` over the prompt opened at `version` (null: it did not exist), unless it changed since. */
export function writePrompt(dir: string, rel: string, text: string, version: string | null): PromptSave {
  const abs = promptPath(dir, rel);
  if (!abs) return { ok: false, refused: `${rel}: a prompt must be a file inside the flows folder` };
  const now = existsSync(abs) ? versionOf(readFileSync(abs, 'utf8')) : null;
  if (now !== version) return { ok: false, conflict: `${rel} changed on disk after it was opened; open it again to see the change` };
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
  return { ok: true, file: { path: rel, text, version: versionOf(text) } };
}
