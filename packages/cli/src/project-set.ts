/**
 * What `lr-project set` saves, worked out the way the project settings pages do: each setting's value is the project's
 * override, else what it inherits (`resolveSettings`); a setting saved whole (budget, escalation, knowledge) is
 * written with the fields not given at the values they resolve to now, so giving one field pins the others, as turning
 * the override on does on the page. `inherit` drops the project's own value. `updateProject` then checks the result
 * with the schema the page's save goes through.
 */
import { parseDecimal } from '../../core/src/hitl/question.ts';
import type { Project, ProjectEdit } from './projects.ts';
import { type AppSettings, type Budget, type From, type Knowledge, type Overrides, type Resolved, resolveSettings, type SettingKey, TRUST, type Trust } from './settings.ts';

export const FROM: Record<From, string> = { project: 'this project', type: 'its type', app: 'Lamproom settings' };
export const trustLine = ({ value, from }: Resolved['trust']) => `-- trust: ${TRUST[value].label}, ${TRUST[value].tier} (${FROM[from]})`;

/** Every flag of `set`; none given is "nothing to set". */
export const SET_FLAGS = [
  'trust', 'budget-usd', 'budget-alert-at', 'budget-on-limit', 'check-command',
  'memory', 'draft',
  'escalation', 'escalation-channel', 'escalation-nudge-min',
  'knowledge', 'knowledge-serena', 'knowledge-graphify', 'knowledge-rebuild',
] as const;

// The pages' words (app/projects/settings-model.ts); that file is under app/, so the few strings are here too.
const ON_LIMIT = { pause: 'pause new runs', ask: 'ask me first' } as const;
const REBUILD = { push: 'when the base branch moves', daily: 'once a day', manual: 'only when I ask' } as const;
const knowledgeText = (k: Knowledge) => {
  const on = [k.serena && 'Serena', k.graphify && 'graphify'].filter(Boolean);
  return on.length ? `${on.join(' and ')}, rebuilt ${REBUILD[k.rebuild]}` : 'none';
};
export const budgetText = (b: Resolved['budget']['value']) => (b.capUsd === null ? 'no cap' : `$${b.capUsd} a month, alert at ${b.alertAt}%, then ${ON_LIMIT[b.onLimit]}`);

/** `error`: a bad argument (exit 2). `edit`: the one `updateProject` call. `lines`: what to print for the settings this call changed, in `-- name: value (where from)` form. */
export type Built = { edit: ProjectEdit; lines: string[] } | { error: string };

/** A whole number from `min` to `max`, as the pages take one; undefined for anything else. */
const whole = (s: string, min: number, max: number) => (/^\d+$/.test(s) && +s >= min && +s <= max ? +s : undefined);

export function buildEdit(p: Project, app: AppSettings, v: Record<string, unknown>): Built {
  const s = (k: (typeof SET_FLAGS)[number]) => v[k] as string | undefined;
  const now = resolveSettings(app, p.type, p.overrides);
  const ov: Overrides = { ...p.overrides };
  const touched = new Set<SettingKey>();
  const edit: ProjectEdit = {};

  if (s('trust') !== undefined) {
    if (s('trust') === 'inherit') delete ov.trust;
    else ov.trust = s('trust') as Trust;
    touched.add('trust');
  }
  for (const k of ['memory', 'draft'] as const) {
    const x = s(k);
    if (x === undefined) continue;
    if (x === 'inherit') delete ov[k];
    else if (x === 'on' || x === 'off') ov[k] = x === 'on';
    else return { error: `--${k}: on, off or inherit` };
    touched.add(k);
  }

  /** True when `flag` is `inherit`: the setting is dropped. A string is the usage error for `inherit` beside one of the group's own fields. */
  const inherit = (k: SettingKey, flag: (typeof SET_FLAGS)[number], fields: (typeof SET_FLAGS)[number][]): string | boolean => {
    if (s(flag) !== 'inherit') return false;
    const mixed = fields.find((f) => s(f) !== undefined);
    if (mixed) return `--${flag} inherit cannot go with --${mixed}`;
    delete ov[k];
    touched.add(k);
    return true;
  };

  const budgetFields = ['budget-alert-at', 'budget-on-limit'] as const;
  const gone = inherit('budget', 'budget-usd', [...budgetFields]);
  if (typeof gone === 'string') return { error: gone };
  if (!gone && (s('budget-usd') !== undefined || budgetFields.some((f) => s(f) !== undefined))) {
    const cap = s('budget-usd') === undefined ? undefined : parseDecimal(s('budget-usd')!);
    if (s('budget-usd') !== undefined && !(cap! > 0)) return { error: '--budget-usd: a dollar amount above 0, or inherit' };
    const alertAt = s('budget-alert-at') === undefined ? undefined : whole(s('budget-alert-at')!, 1, 100);
    if (s('budget-alert-at') !== undefined && alertAt === undefined) return { error: '--budget-alert-at: a whole number from 1 to 100' };
    const onLimit = s('budget-on-limit') as Budget['onLimit'] | undefined;
    if (onLimit !== undefined && onLimit !== 'pause' && onLimit !== 'ask') return { error: '--budget-on-limit: pause or ask' };
    const b: Budget = { ...now.budget.value, ...(cap !== undefined && { capUsd: cap }), ...(alertAt !== undefined && { alertAt }), ...(onLimit !== undefined && { onLimit }) };
    if (b.capUsd === null) return { error: '--budget-alert-at and --budget-on-limit: this project has no monthly cap; give --budget-usd too' };
    ov.budget = { ...b, capUsd: b.capUsd };
    touched.add('budget');
  }

  const escFields = ['escalation-channel', 'escalation-nudge-min'] as const;
  const escGone = inherit('escalation', 'escalation', [...escFields]);
  if (typeof escGone === 'string') return { error: escGone };
  if (!escGone && s('escalation') !== undefined) return { error: '--escalation: inherit' };
  if (!escGone && escFields.some((f) => s(f) !== undefined)) {
    const nudge = s('escalation-nudge-min') === undefined ? undefined : whole(s('escalation-nudge-min')!, 1, 120);
    if (s('escalation-nudge-min') !== undefined && nudge === undefined) return { error: '--escalation-nudge-min: a whole number of minutes, 1 to 120' };
    ov.escalation = { ...now.escalation.value, ...(s('escalation-channel') !== undefined && { channel: s('escalation-channel')!.trim() }), ...(nudge !== undefined && { nudgeMin: nudge }) };
    touched.add('escalation');
  }

  const knFields = ['knowledge-serena', 'knowledge-graphify', 'knowledge-rebuild'] as const;
  const knGone = inherit('knowledge', 'knowledge', [...knFields]);
  if (typeof knGone === 'string') return { error: knGone };
  if (!knGone && s('knowledge') !== undefined) return { error: '--knowledge: inherit' };
  if (!knGone && knFields.some((f) => s(f) !== undefined)) {
    const kn: Knowledge = { ...now.knowledge.value };
    for (const f of ['serena', 'graphify'] as const) {
      const x = s(`knowledge-${f}`);
      if (x === undefined) continue;
      if (x !== 'on' && x !== 'off') return { error: `--knowledge-${f}: on or off` };
      kn[f] = x === 'on';
    }
    const rebuild = s('knowledge-rebuild');
    if (rebuild !== undefined) {
      if (!Object.hasOwn(REBUILD, rebuild)) return { error: '--knowledge-rebuild: push, daily or manual' };
      kn.rebuild = rebuild as Knowledge['rebuild'];
    }
    ov.knowledge = kn;
    touched.add('knowledge');
  }

  if (touched.size) edit.overrides = ov;
  if (s('check-command') !== undefined) edit.checkCommand = s('check-command');

  // Worded from what is saved, so a setting that falls back shows where it falls back to.
  const after = resolveSettings(app, p.type, ov);
  const lines: string[] = [];
  const line = (k: SettingKey, text: string) => touched.has(k) && lines.push(`-- ${k}: ${text} (${FROM[after[k].from]})`);
  line('memory', after.memory.value ? 'on' : 'off');
  line('draft', after.draft.value ? 'on' : 'off');
  line('escalation', `${after.escalation.value.channel}, after ${after.escalation.value.nudgeMin} min`);
  line('knowledge', knowledgeText(after.knowledge.value));
  const kn = after.knowledge.value;
  if (after.knowledge.from === 'project' && !kn.serena && !kn.graphify) lines.push('-- warning: with no maps, agents read files instead, which costs more tokens on a large repo');
  return { edit, lines };
}
