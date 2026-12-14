/**
 * `lr-settings`: shows and changes the app's settings from a terminal, over the functions the settings page calls
 * (app-settings.ts), so a terminal saves nothing the page would refuse. Exit 0 done, 1 refused (with why), 2 a bad argument.
 * Credentials are not here: they live in `secrets.json`, and no key of the settings file holds one.
 */
import type { ParseArgsOptionsConfig } from 'node:util';
import { appSettingsProblem, readAppSettings, updateAppSettings } from './app-settings.ts';
import { printable } from './ask/terminal.ts';
import { cliKit, type Io, parse } from './cli-kit.ts';
import { AppSettingsSchema } from './settings.ts';

const USAGE = `usage: pnpm lr-settings show [<key>] [--json]
       pnpm lr-settings set '<json>'
set takes the keys to change, like '{"maxRuns":8,"draft":false}'. A key that holds an object (budget, escalation, knowledge, agents, internal, opencodeModels, modelClasses) is replaced whole, so give all of its fields.`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = { show: { json: { type: 'boolean' } }, set: {} };
const KEYS = Object.keys(AppSettingsSchema.shape);

export function settingsCli(args: string[], io: Io, deps: { dataDir: string }): number {
  const kit = cliKit('lr-settings', USAGE, io);
  const { out, usage, refused } = kit;
  const parsed = parse(args, OPTIONS, kit);
  if (typeof parsed === 'number') return parsed;
  const { cmd, v, pos } = parsed;
  if (pos.length > 1 || (cmd === 'set' && pos.length !== 1)) return usage();
  const problem = () => {
    const p = appSettingsProblem(deps.dataDir);
    if (p) out(`-- problem: ${p}`);
  };

  if (cmd === 'show') {
    if (pos[0] !== undefined && !Object.hasOwn(AppSettingsSchema.shape, pos[0])) return usage(`${pos[0]} is not a setting; the settings are ${KEYS.join(', ')}`);
    const app = readAppSettings(deps.dataDir) as unknown as Record<string, unknown>;
    const rows = pos[0] === undefined ? app : { [pos[0]]: app[pos[0]] };
    if (v.json) io.out(printable(JSON.stringify({ app: rows, problem: appSettingsProblem(deps.dataDir) }, null, 2)));
    else {
      for (const [k, val] of Object.entries(rows)) out(`${k}  ${JSON.stringify(val)}`);
      problem();
    }
    return 0;
  }

  let edit: unknown;
  try {
    edit = JSON.parse(pos[0]);
  } catch {
    // not JSON: the usage below
  }
  if (typeof edit !== 'object' || edit === null || Array.isArray(edit)) return usage('a JSON object, like {"maxRuns":8}');
  if (!Object.keys(edit).length) return usage('nothing to set; give at least one key');
  const r = updateAppSettings(deps.dataDir, edit);
  if (!r.ok) return refused(r.error); // 400 and 409 alike: the argument parsed
  const saved = r.value as unknown as Record<string, unknown>;
  for (const k of Object.keys(edit)) out(`-- ${k}: ${JSON.stringify(saved[k])}`);
  problem();
  return 0;
}
