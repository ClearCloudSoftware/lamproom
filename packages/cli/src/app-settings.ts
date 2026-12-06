/** The app's settings file: `settings.json` in Lamproom's data folder. The model is `settings.ts`. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offeredModels } from './agent-models.ts'; // a cycle (it reads settings from here); both only call each other at run time
import { isFile, writeJsonFile } from './config.ts';
import type { Result } from './projects.ts';
import { APP_DEFAULTS, type AppSettings, AppSettingsSchema, CLASSES, cellProblem, type Harness, PROFILES } from './settings.ts';

const fileOf = (dataDir: string) => join(dataDir, 'settings.json');

/** Lamproom's data folder for the CLIs: `LAMPROOM_DATA_DIR`, else `data/` in the app's folder, as the app has it. */
export const defaultDataDir = () =>
  process.env.LAMPROOM_DATA_DIR ? resolve(process.env.LAMPROOM_DATA_DIR) : resolve(dirname(fileURLToPath(import.meta.url)), '../../../data');

/**
 * A file from before model classes, made to fit: each agent keeps only its `path`, and an `internal` entry that still
 * names a model is replaced by its step's default. Without this the whole file would fail the schema and reset.
 */
function upgradeOld(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw; // the schema refuses it: the defaults
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  const out: Record<string, unknown> = { ...raw };
  if ('agents' in raw) out.agents = Object.fromEntries(Object.entries(APP_DEFAULTS.agents).map(([cli, d]) => [cli, 'path' in obj(obj(raw.agents)[cli]) ? { path: obj(obj(raw.agents)[cli]).path } : d]));
  if ('internal' in raw) out.internal = Object.fromEntries(Object.entries(APP_DEFAULTS.internal).map(([id, d]) => [id, id in obj(raw.internal) && !('model' in obj(obj(raw.internal)[id])) ? obj(raw.internal)[id] : d]));
  return out;
}

/**
 * The file read and checked: the settings it sets, or why it does not pass (`problem`). `unparsed` is set when the
 * file is not JSON at all, `invalid` (the rule broken) when it is JSON the schema refuses. No file is no problem.
 */
function load(dataDir: string): { data?: Partial<AppSettings>; problem?: string; unparsed?: true; invalid?: string } {
  const file = fileOf(dataDir);
  if (!isFile(file)) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return { problem: `${file} does not parse: ${(e as Error).message}`, unparsed: true };
  }
  const r = AppSettingsSchema.partial().safeParse(upgradeOld(raw));
  if (r.success) return { data: r.data };
  const { path, message } = r.error.issues[0];
  const invalid = `${path.length ? `${path.join('.')}: ` : ''}${message}`;
  return { problem: `${file} is not valid: ${invalid}`, invalid };
}

/** What is wrong with `settings.json`, if anything: it does not parse, or it breaks a rule of the schema. */
export const appSettingsProblem = (dataDir: string): string | undefined => load(dataDir).problem;

/**
 * What a run makes of `settings.json`: `refused` (the whole message) when it does not parse, since a run would
 * otherwise drop to the defaults' trust, cap and models unseen; `invalid` (the rule broken) when the schema refuses
 * it, which runs on the defaults as it always has.
 */
export function appSettingsForRun(dataDir: string): { refused?: string; invalid?: string } {
  const l = load(dataDir);
  return l.unparsed ? { refused: l.problem } : { invalid: l.invalid };
}

/** The app's settings: the defaults, with what `settings.json` sets over them. A file that does not pass reads as the defaults; `appSettingsProblem` says why. */
export function readAppSettings(dataDir: string): AppSettings {
  return { ...APP_DEFAULTS, ...load(dataDir).data };
}

/** Sets the keys given; a key holding an object is replaced whole. 400 with the first rule broken. */
export function updateAppSettings(dataDir: string, edit: Partial<AppSettings>): Result<AppSettings> {
  const r = AppSettingsSchema.partial().safeParse(edit);
  if (!r.success) return { ok: false, status: 400, error: r.error.issues[0].message };
  const problem = appSettingsProblem(dataDir);
  if (problem) return { ok: false, status: 409, error: `${problem}; fix or delete it, then save again` };
  const next = { ...readAppSettings(dataDir), ...r.data };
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
  writeJsonFile(fileOf(dataDir), next);
  return { ok: true, value: next };
}

