/**
 * What `lr-project set` saves, worked out the way the project settings pages do: each setting's value is the project's
 * override, else what it inherits (`resolveSettings`); a setting saved whole (budget, escalation, knowledge) is
 * written with the fields not given at the values they resolve to now, so giving one field pins the others, as turning
 * the override on does on the page. `inherit` drops the project's own value. `updateProject` then checks the result
 * with the schema the page's save goes through. `parseFlags` checks the syntax and needs no project; `buildEdit`
 * merges the parsed flags into a project.
 */
import { parseDecimal } from '../../core/src/hitl/question.ts';
import type { Project, ProjectEdit } from './projects.ts';
import { type AppSettings, type Budget, type From, type Knowledge, knowledgeText, NO_MAPS_WARNING, type Overrides, REBUILD, type Resolved, resolveSettings, type SettingKey, TRUST, type Trust } from './settings.ts';

export const FROM: Record<From, string> = { project: 'this project', type: 'its type', app: 'Lamproom settings' };
export const trustLine = ({ value, from }: Resolved['trust']) => `-- trust: ${TRUST[value].label}, ${TRUST[value].tier} (${FROM[from]})`;

/** Every flag of `set`; none given is "nothing to set". */
export const SET_FLAGS = [
  'trust', 'budget-usd', 'budget-alert-at', 'budget-on-limit', 'check-command',
  'memory', 'draft',
  'escalation', 'escalation-channel', 'escalation-nudge-min',
  'knowledge', 'knowledge-serena', 'knowledge-graphify', 'knowledge-rebuild',
] as const;
type Flag = (typeof SET_FLAGS)[number];

/** The flags as typed values. A group is `'inherit'` or the fields given; a field left out keeps what it resolves to. */
export interface Flags {
  trust?: Trust | 'inherit';
  checkCommand?: string;
  memory?: boolean | 'inherit';
  draft?: boolean | 'inherit';
  budget?: 'inherit' | { capUsd?: number; alertAt?: number; onLimit?: Budget['onLimit'] };
  escalation?: 'inherit' | { channel?: string; nudgeMin?: number };
  knowledge?: 'inherit' | { serena?: boolean; graphify?: boolean; rebuild?: Knowledge['rebuild'] };
}

/** A whole number from `min` to `max`, as the pages take one; undefined for anything else. */
const whole = (s: string, min: number, max: number) => (/^\d+$/.test(s) && +s >= min && +s <= max ? +s : undefined);

/**
 * `set`'s flags as typed values, or `{ error }` (a bad argument, exit 2). Only syntax: nothing here needs the project.
 * `--trust` is checked by the caller (`add` takes it too), so it is passed on as it is.
 */
export function parseFlags(v: Record<string, unknown>): Flags | { error: string } {
  const s = (k: Flag) => v[k] as string | undefined;
  const f: Flags = {};
  if (s('trust') !== undefined) f.trust = s('trust') as Trust | 'inherit';
  if (s('check-command') !== undefined) f.checkCommand = s('check-command');
  for (const k of ['memory', 'draft'] as const) {
    const x = s(k);
    if (x === undefined) continue;
    if (x === 'inherit') f[k] = 'inherit';
    else if (x === 'on' || x === 'off') f[k] = x === 'on';
    else return { error: `--${k}: on, off or inherit` };
  }
  /**
   * One setting kept whole, by its `flag` and its `fields`: `'inherit'` when the flag says so (alone), `'fields'` when
   * any is given, an error for `inherit` beside a field, or for a flag with no value of its own (`own` false) that says
   * anything but `inherit`; undefined when none is given.
   */
  const group = (flag: Flag, fields: Flag[], own = false): 'inherit' | 'fields' | { error: string } | undefined => {
    if (s(flag) === 'inherit') {
      const mixed = fields.find((x) => s(x) !== undefined);
      return mixed ? { error: `--${flag} inherit cannot go with --${mixed}` } : 'inherit';
    }
    if (s(flag) !== undefined && !own) return { error: `--${flag}: inherit` };
    return [flag, ...fields].some((x) => s(x) !== undefined) ? 'fields' : undefined;
  };

  const budget = group('budget-usd', ['budget-alert-at', 'budget-on-limit'], true);
  if (typeof budget === 'object') return budget;
  if (budget === 'inherit') f.budget = 'inherit';
  else if (budget) {
    const b: NonNullable<Extract<Flags['budget'], object>> = {};
    if (s('budget-usd') !== undefined) {
      const cap = parseDecimal(s('budget-usd')!);
      if (!(cap! > 0)) return { error: '--budget-usd: a dollar amount above 0, or inherit' };
      b.capUsd = cap;
    }
    if (s('budget-alert-at') !== undefined) {
      b.alertAt = whole(s('budget-alert-at')!, 1, 100);
      if (b.alertAt === undefined) return { error: '--budget-alert-at: a whole number from 1 to 100' };
    }
    const onLimit = s('budget-on-limit');
    if (onLimit !== undefined) {
      if (onLimit !== 'pause' && onLimit !== 'ask') return { error: '--budget-on-limit: pause or ask' };
      b.onLimit = onLimit;
    }
    f.budget = b;
  }

  const escalation = group('escalation', ['escalation-channel', 'escalation-nudge-min']);
  if (typeof escalation === 'object') return escalation;
  if (escalation === 'inherit') f.escalation = 'inherit';
  else if (escalation) {
    const e: NonNullable<Extract<Flags['escalation'], object>> = {};
    if (s('escalation-channel') !== undefined) e.channel = s('escalation-channel')!.trim();
    if (s('escalation-nudge-min') !== undefined) {
      e.nudgeMin = whole(s('escalation-nudge-min')!, 1, 120);
      if (e.nudgeMin === undefined) return { error: '--escalation-nudge-min: a whole number of minutes, 1 to 120' };
    }
    f.escalation = e;
  }

  const knowledge = group('knowledge', ['knowledge-serena', 'knowledge-graphify', 'knowledge-rebuild']);
  if (typeof knowledge === 'object') return knowledge;
  if (knowledge === 'inherit') f.knowledge = 'inherit';
  else if (knowledge) {
    const k: NonNullable<Extract<Flags['knowledge'], object>> = {};
    for (const id of ['serena', 'graphify'] as const) {
      const x = s(`knowledge-${id}`);
      if (x === undefined) continue;
      if (x !== 'on' && x !== 'off') return { error: `--knowledge-${id}: on or off` };
      k[id] = x === 'on';
    }
    const rebuild = s('knowledge-rebuild');
    if (rebuild !== undefined) {
      if (!Object.hasOwn(REBUILD, rebuild)) return { error: '--knowledge-rebuild: push, daily or manual' };
      k.rebuild = rebuild as Knowledge['rebuild'];
    }
    f.knowledge = k;
  }
  return f;
}

/** `error`: a flag that cannot apply to this project (exit 2). `edit`: the one `updateProject` call. `lines`: what to print for the settings this call changed, as `-- name: value (where from)`. */
export type Built = { edit: ProjectEdit; lines: string[] } | { error: string };

export function buildEdit(p: Project, app: AppSettings, f: Flags): Built {
  const now = resolveSettings(app, p.type, p.overrides);
  const ov: Overrides = { ...p.overrides };
  const touched = new Set<SettingKey>();
  const edit: ProjectEdit = {};

  if (f.trust === 'inherit') delete ov.trust;
  else if (f.trust !== undefined) ov.trust = f.trust;
  if (f.trust !== undefined) touched.add('trust');
  for (const k of ['memory', 'draft'] as const) {
    if (f[k] === undefined) continue;
    if (f[k] === 'inherit') delete ov[k];
    else ov[k] = f[k];
    touched.add(k);
  }

  if (f.budget === 'inherit') delete ov.budget;
  else if (f.budget) {
    const b: Budget = { ...now.budget.value, ...f.budget };
    if (b.capUsd === null) return { error: '--budget-alert-at and --budget-on-limit: this project has no monthly cap; give --budget-usd too' };
    ov.budget = { ...b, capUsd: b.capUsd };
  }
  if (f.budget) touched.add('budget');

  if (f.escalation === 'inherit') delete ov.escalation;
  else if (f.escalation) ov.escalation = { ...now.escalation.value, ...f.escalation };
  if (f.escalation) touched.add('escalation');

  if (f.knowledge === 'inherit') delete ov.knowledge;
  else if (f.knowledge) ov.knowledge = { ...now.knowledge.value, ...f.knowledge };
  if (f.knowledge) touched.add('knowledge');

  if (touched.size) edit.overrides = ov;
  if (f.checkCommand !== undefined) edit.checkCommand = f.checkCommand;

  // Worded from what is saved, so a setting that falls back shows where it falls back to.
  const after = resolveSettings(app, p.type, ov);
  const lines: string[] = [];
  const line = (k: SettingKey, text: string) => touched.has(k) && lines.push(`-- ${k}: ${text} (${FROM[after[k].from]})`);
  line('memory', after.memory.value ? 'on' : 'off');
  line('draft', after.draft.value ? 'on' : 'off');
  line('escalation', `${after.escalation.value.channel}, after ${after.escalation.value.nudgeMin} min`);
  line('knowledge', knowledgeText(after.knowledge.value));
  const kn = after.knowledge.value;
  if (touched.has('knowledge') && after.knowledge.from === 'project' && !kn.serena && !kn.graphify) lines.push(`-- warning: ${NO_MAPS_WARNING}`);
  return { edit, lines };
}
