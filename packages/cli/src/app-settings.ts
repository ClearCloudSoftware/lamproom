/** The app's settings file: `settings.json` in Lamproom's data folder. The model is `settings.ts`. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
import { offeredModels } from './agent-models.ts'; // a cycle (it reads settings from here); both only call each other at run time
import { isFile, writeJsonFile } from './config.ts';
import type { Result } from './projects.ts';
import { APP_DEFAULTS, type AppSettings, AppSettingsSchema, CLASSES, cellProblem, type Harness, PROFILES } from './settings.ts';

const fileOf = (dataDir: string) => join(dataDir, 'settings.json');

/** Lamproom's data folder for the CLIs: `LAMPROOM_DATA_DIR`, else `data/` in the app's folder, as the app has it. */
export const defaultDataDir = () =>
  process.env.LAMPROOM_DATA_DIR ? resolve(process.env.LAMPROOM_DATA_DIR) : resolve(dirname(fileURLToPath(import.meta.url)), '../../../data');
/** The flows folder for the CLIs: `LAMPROOM_FLOWS_DIR`, else `flows/` in the app's folder (as `defaultDataDir`). */
export const defaultFlowsDir = () =>
  process.env.LAMPROOM_FLOWS_DIR ? resolve(process.env.LAMPROOM_FLOWS_DIR) : resolve(dirname(fileURLToPath(import.meta.url)), '../../../flows');
/**
 * The runs folder for the CLIs that read runs: `LAMPROOM_RUNS_DIR`, resolved from `cwd` (where pnpm ran) as
 * lr-run-flow resolves it, else `runs/` in the app's folder, where the app's runs go.
 */
export const defaultRunsDir = (cwd: string) =>
  process.env.LAMPROOM_RUNS_DIR ? resolve(cwd, process.env.LAMPROOM_RUNS_DIR) : resolve(dirname(fileURLToPath(import.meta.url)), '../../../runs');

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A file from before model classes, made to fit: each agent keeps only its `path`, and an `internal` entry that still
 * names a model is replaced by its step's default. Without this the whole file would fail the schema and reset. What is
 * no object, `agents` or `internal` or one of their entries, is left as it is, for the schema to name as it falls back.
 */
function upgradeOld(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  const { agents, internal } = raw;
  if (isObject(agents)) out.agents = Object.fromEntries(Object.entries(APP_DEFAULTS.agents).map(([cli, d]) => { const a = agents[cli]; return [cli, !isObject(a) ? (cli in agents ? a : d) : 'path' in a ? { path: a.path } : d]; }));
  if (isObject(internal)) out.internal = Object.fromEntries(Object.entries(APP_DEFAULTS.internal).map(([id, d]) => { const i = internal[id]; return [id, id in internal && !(isObject(i) && 'model' in i) ? i : d]; }));
  return out;
}

/**
 * The file read and checked, each key on its own: `raw` is the file's own object, `data` what its keys that pass set
 * (`agents` and `internal` per entry; an unknown entry is ignored), `invalid` each key or entry that fails and so falls
 * back to its default, and each unknown key, which is ignored; `problem` the whole message, `fallback` the message for
 * the keys that fall back alone. `unparsed` is set when the file is not JSON, or JSON that is not an object. No file is
 * no problem.
 */
function load(dataDir: string): { raw?: Record<string, unknown>; data?: Partial<AppSettings>; problem?: string; unparsed?: true; invalid?: string; fallback?: string; fellBack?: Set<string> } {
  const file = fileOf(dataDir);
  if (!isFile(file)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return { problem: `${file} does not parse: ${(e as Error).message}`, unparsed: true };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { problem: `${file} does not parse: it is not a JSON object`, unparsed: true };
  const raw = parsed as Record<string, unknown>;
  const old = upgradeOld(raw);
  const data: Record<string, unknown> = {};
  const bad: string[] = [];
  const fellBack = new Set<string>(); // the top-level keys in `bad`
  const check = (path: string, schema: z.ZodType, value: unknown): unknown => {
    const r = schema.safeParse(value);
    if (r.success) return r.data;
    const i = r.error.issues[0];
    bad.push(`${[path, ...i.path].join('.')}: ${i.message}`);
    fellBack.add(path.split('.')[0]);
  };
  for (const [key, schema] of Object.entries(AppSettingsSchema.shape) as [keyof AppSettings, z.ZodType][]) {
    if (!(key in old)) continue;
    const entries = key === 'agents' || key === 'internal' ? (schema as z.ZodObject).shape : undefined; // each entry on its own, over the defaults
    if (!entries) {
      const v = check(key, schema, old[key]);
      if (v !== undefined) data[key] = v;
      continue;
    }
    const mine = old[key];
    if (typeof mine !== 'object' || mine === null || Array.isArray(mine)) {
      bad.push(`${key}: must be an object`);
      fellBack.add(key);
      continue;
    }
    const defaults = APP_DEFAULTS[key] as Record<string, unknown>;
    data[key] = Object.fromEntries(Object.entries(entries).map(([id, s]) => [id, (id in mine && check(`${key}.${id}`, s as z.ZodType, (mine as Record<string, unknown>)[id])) || defaults[id]]));
  }
  // A key the schema does not know changes nothing read, but is named: a misspelt `budjet` would drop the cap unseen.
  const unknown = Object.keys(raw).filter((k) => !Object.hasOwn(AppSettingsSchema.shape, k)).map((k) => `${k}: unknown setting, ignored`);
  const all = [...bad, ...unknown];
  const say = (keys: string[]) => `${file}: ${keys.join('; ')}; Lamproom uses the default for each`;
  return { raw, data: data as Partial<AppSettings>, ...(all.length && { invalid: all.join('; '), problem: say(all) }), ...(bad.length && { fallback: say(bad), fellBack }) };
}

/** What is wrong with `settings.json`, if anything: it does not parse, a key breaks a rule of the schema and reads as its default, or a key is not one Lamproom knows and is ignored. */
export const appSettingsProblem = (dataDir: string): string | undefined => load(dataDir).problem;

/**
 * What in `settings.json` reads as a default, if anything: the file does not parse, or a key breaks its rule. An unknown
 * key changes nothing read, so it is left out: a reader that keeps its last good value checks this. `keys`: the keys that
 * reader uses; another key falling back is no reason for it to keep its last value. None given: any key.
 */
export const appSettingsFallback = (dataDir: string, ...keys: (keyof AppSettings)[]): string | undefined => {
  const l = load(dataDir);
  if (l.unparsed) return l.problem;
  return !keys.length || keys.some((k) => l.fellBack?.has(k)) ? l.fallback : undefined;
};

/**
 * What a run makes of `settings.json`: `refused` (the whole message) when it does not parse, since a run would
 * otherwise drop to the defaults' trust, cap and models unseen; `invalid` (each key that falls back, `key: rule; …`,
 * and each unknown key) when keys break the schema or are unknown, which runs on the default of each, said.
 */
export function appSettingsForRun(dataDir: string): { refused?: string; invalid?: string } {
  const l = load(dataDir);
  return l.unparsed ? { refused: l.problem } : { invalid: l.invalid };
}

/** The app's settings: the defaults, with what `settings.json` sets over them. A saved address that is the old default (`http://localhost:3000` or `http://127.0.0.1:3000`) reads as the new default. A file that does not parse reads as the defaults, and a key that does not pass as its default alone; `appSettingsProblem` says why. */
export function readAppSettings(dataDir: string): AppSettings {
  const s = { ...APP_DEFAULTS, ...load(dataDir).data };
  // The old default address (port 3000) is read as the new one; the file is not rewritten, the next save of the field is.
  if (/^http:\/\/(localhost|127\.0\.0\.1):3000\/?$/.test(s.address)) s.address = APP_DEFAULTS.address;
  return s;
}

/** Sets the keys given over the file's own object (what it holds that Lamproom does not know stays); a key holding an object is replaced whole. 400 with the first rule broken, 409 when the file does not parse. */
export function updateAppSettings(dataDir: string, edit: Partial<AppSettings>): Result<AppSettings> {
  const r = AppSettingsSchema.partial().safeParse(edit);
  if (!r.success) return { ok: false, status: 400, error: r.error.issues[0].message };
  const l = load(dataDir);
  if (l.unparsed) return { ok: false, status: 409, error: `${l.problem}; fix or delete it, then save again` };
  const next = { ...readAppSettings(dataDir), ...r.data }; // the merged view, for the cells below
  // Each cell set here must be a model its CLI lists (OpenCode: an approved one); a stale cell saved earlier is left alone.
  const mc = r.data.modelClasses;
  const offered = new Map<Harness, ReturnType<typeof offeredModels>>();
  for (const profile of mc ? PROFILES : [])
    for (const cls of CLASSES)
      for (const cli of Object.keys(mc!.profiles[profile][cls]) as Harness[]) {
        const cell = mc!.profiles[profile][cls][cli];
        if (!cell) continue;
        if (!offered.has(cli)) offered.set(cli, offeredModels(dataDir, cli));
        const problem = cellProblem(cli, cell, offered.get(cli)!, next.opencodeModels.map((a) => a.id));
        if (problem) return { ok: false, status: 400, error: `${profile} › ${cls} › ${cli}: ${problem}` };
      }
  writeJsonFile(fileOf(dataDir), { ...l.raw, ...r.data });
  return { ok: true, value: readAppSettings(dataDir) };
}

