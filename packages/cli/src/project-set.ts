/**
 * What `lr-project set` saves, worked out the way the project settings pages do: each setting's value is the project's
 * override, else what it inherits (`resolveSettings`); a setting saved whole (budget, escalation, knowledge) is
 * written with the fields not given at the values they resolve to now, so giving one field pins the others, as turning
 * the override on does on the page. `inherit` drops the project's own value. `updateProject` then checks the result
 * with the schema the page's save goes through. `parseFlags` checks the syntax and needs no project; `buildEdit`
 * merges the parsed flags into a project.
 */
import { RUNNABLE_TYPES, type RunnableType } from '@lamproom/core';
import type { ParseArgsOptionsConfig } from 'node:util';
import { parseDecimal } from '../../core/src/hitl/question.ts';
import { HOST, MAX_HOSTS } from './analysis.ts';
import { MAX_CAP } from './ready-starts.ts';
import { type ApprovalRule, ApprovalRuleSchema } from './approvals.ts';
import { type Limits, limitsError, projectSettings } from './project.ts';
import type { Project, ProjectEdit } from './projects.ts';
import { type AppSettings, type Budget, type From, gvisorWarning, type Knowledge, knowledgeText, NO_MAPS_WARNING, type Overrides, PROJECT_TYPES, REBUILD, type Resolved, resolveSettings, ruleText, type SettingKey, TRUST, type Trust, trustedWarning, WINDOWS_WARNING } from './settings.ts';

export const FROM: Record<From, string> = { project: 'this project', type: 'its type', app: 'Lamproom settings' };
export const trustLine = ({ value, from }: Resolved['trust']) => `-- trust: ${TRUST[value].label}, ${TRUST[value].tier} (${FROM[from]})`;

/** Every flag of `set`; none given is "nothing to set". */
export const SET_FLAGS = [
  'name', 'flow', 'type-flow', 'auto-start', 'runs-at-once', 'base-branch',
  'trust', 'budget-usd', 'budget-alert-at', 'budget-on-limit', 'check-command',
  'memory', 'draft',
  'escalation', 'escalation-channel', 'escalation-nudge-min',
  'knowledge', 'knowledge-serena', 'knowledge-graphify', 'knowledge-rebuild',
  'memory-mb', 'cpus', 'allow-host', 'drop-host',
  'allow-edits', 'revoke-edits', 'allow-shell', 'revoke-shell', 'clear-approvals',
] as const;
type Flag = (typeof SET_FLAGS)[number];
const SWITCHES = new Set<Flag>(['allow-edits', 'revoke-edits', 'clear-approvals']);
const REPEATED = new Set<Flag>(['type-flow', 'allow-host', 'drop-host', 'allow-shell', 'revoke-shell']);
/** `parseArgs`' option for each flag: a switch, a value that may be given again, or a value. */
export const SET_OPTIONS: ParseArgsOptionsConfig = Object.fromEntries(
  SET_FLAGS.map((f) => [f, SWITCHES.has(f) ? { type: 'boolean' } : REPEATED.has(f) ? { type: 'string', multiple: true } : { type: 'string' }]),
);

/** The flags as typed values. A group is `'inherit'` or the fields given; a field left out keeps what it resolves to. */
export interface Flags {
  name?: string;
  /** Empty: no default flow, as on the page. */
  flow?: string;
  /** A task type's own flow; empty: back to the default flow, as on the Flows page. */
  typeFlows?: Partial<Record<RunnableType, string>>;
  /** Whether ready-for-agent cards start by themselves, and how many cards may be in progress at once. */
  readyStart?: { auto?: boolean; cap?: number };
  /** Empty: none, as on the page. */
  baseBranch?: string;
  trust?: Trust | 'inherit';
  checkCommand?: string;
  memory?: boolean | 'inherit';
  draft?: boolean | 'inherit';
  budget?: 'inherit' | { capUsd?: number; alertAt?: number; onLimit?: Budget['onLimit'] };
  escalation?: 'inherit' | { channel?: string; nudgeMin?: number };
  knowledge?: 'inherit' | { serena?: boolean; graphify?: boolean; rebuild?: Knowledge['rebuild'] };
  /** The repo's limits; `null` is `none`: that one limit is removed. */
  limits?: { memoryMb?: number | null; cpus?: number | null };
  /** Lower case, as `updateProject` keeps them. */
  hosts?: { allow: string[]; drop: string[] };
  approvals?: { clear: boolean; allowEdits: boolean; revokeEdits: boolean; allowShell: string[]; revokeShell: string[] };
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
  if (s('name') !== undefined) {
    if (!s('name')!.trim()) return { error: '--name: name the project' };
    f.name = s('name');
  }
  if (s('flow') !== undefined) f.flow = s('flow')!.trim();
  for (const pair of (v['type-flow'] as string[] | undefined) ?? []) {
    const m = /^([a-z]+)=(.*)$/.exec(pair.trim());
    if (!m) return { error: '--type-flow: give task=<flow> or bug=<flow>' };
    if (!(RUNNABLE_TYPES as readonly string[]).includes(m[1])) return { error: `--type-flow: ${m[1]} runs no flow of its own; give task=<flow> or bug=<flow>` };
    f.typeFlows = { ...f.typeFlows, [m[1]]: m[2].trim() };
  }
  if (s('auto-start') !== undefined) {
    if (s('auto-start') !== 'on' && s('auto-start') !== 'off') return { error: '--auto-start: on or off' };
    f.readyStart = { auto: s('auto-start') === 'on' };
  }
  if (s('runs-at-once') !== undefined) {
    const cap = whole(s('runs-at-once')!, 1, MAX_CAP);
    if (cap === undefined) return { error: `--runs-at-once: a whole number from 1 to ${MAX_CAP}` };
    f.readyStart = { ...f.readyStart, cap };
  }
  if (s('base-branch') !== undefined) f.baseBranch = s('base-branch')!.trim();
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

  const limits: NonNullable<Flags['limits']> = {};
  for (const [flag, key] of [['memory-mb', 'memoryMb'], ['cpus', 'cpus']] as const) {
    const x = s(flag);
    if (x === undefined) continue;
    if (x === 'none') {
      limits[key] = null;
      continue;
    }
    const n = parseDecimal(x) ?? NaN;
    const bad = limitsError({ [key]: n }); // the page's own words and rules
    if (bad) return { error: `--${flag}: ${bad}, or none` };
    limits[key] = n;
  }
  if (Object.keys(limits).length) f.limits = limits;

  const many = (k: Flag) => (v[k] as string[] | undefined) ?? [];
  const allow = many('allow-host').map((h) => h.trim().toLowerCase());
  const drop = many('drop-host').map((h) => h.trim().toLowerCase());
  const badHost = allow.find((h) => !HOST.test(h));
  if (badHost !== undefined) return { error: `--allow-host: ${badHost} is not a host name` };
  const both = allow.find((h) => drop.includes(h));
  if (both) return { error: `--allow-host and --drop-host both name ${both}` };
  if (allow.length || drop.length) f.hosts = { allow, drop };

  const lineBreak = many('allow-shell').find((x) => /[\r\n]/.test(x)); // the page's rules refuse a newline; \r would pass as a space
  if (lineBreak !== undefined) return { error: '--allow-shell: a rule is one line of command words, with no line break' };
  const prefix = (x: string) => x.trim().split(/\s+/).join(' '); // a rule's words are matched one space apart
  const a = { clear: !!v['clear-approvals'], allowEdits: !!v['allow-edits'], revokeEdits: !!v['revoke-edits'], allowShell: many('allow-shell').map(prefix), revokeShell: many('revoke-shell').map(prefix) };
  for (const p of a.allowShell) {
    const r = ApprovalRuleSchema.safeParse({ kind: 'shell', prefix: p });
    if (!r.success) return { error: `--allow-shell: "${p}" cannot be saved (${r.error.issues[0].message}); each word is letters, digits, . _ or -, starting with a letter or digit, and no shell or program that runs what it is given` };
  }
  if (a.allowEdits && a.revokeEdits) return { error: '--allow-edits and --revoke-edits cannot go together' };
  const same = a.allowShell.find((p) => a.revokeShell.includes(p));
  if (same !== undefined) return { error: `--allow-shell and --revoke-shell both name "${same}"` };
  // Which of the two comes first would change what is saved: clearing is the only change in its call.
  if (a.clear && (a.allowEdits || a.revokeEdits || a.allowShell.length || a.revokeShell.length)) return { error: '--clear-approvals cannot go with another approvals flag' };
  if (a.clear || a.allowEdits || a.revokeEdits || a.allowShell.length || a.revokeShell.length) f.approvals = a;
  return f;
}

/** `refused`: a flag that cannot apply to this project (exit 1). `edit`: the one `updateProject` call. `lines`: what to print for the settings this call changed, as `-- name: value (where from)`. */
export type Built = { edit: ProjectEdit; lines: string[] } | { refused: string };

/** `os`: the machine's (`os.platform()`); the trust warnings depend on it, as on the page. */
export function buildEdit(p: Project, app: AppSettings, f: Flags, os: string): Built {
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
    if (b.capUsd === null) return { refused: '--budget-alert-at and --budget-on-limit: this project has no monthly cap; give --budget-usd too' };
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
  // The fields of the project's General settings page, saved as its form saves them: empty is none.
  if (f.name !== undefined) edit.name = f.name;
  if (f.flow !== undefined) edit.defaultFlow = f.flow || null;
  if (f.typeFlows) edit.typeFlows = Object.fromEntries(Object.entries(f.typeFlows).map(([t, flow]) => [t, flow || null]));
  if (f.readyStart) edit.readyStart = f.readyStart;
  if (f.baseBranch !== undefined) edit.baseBranch = f.baseBranch || null;

  const extra: string[] = []; // what the lines below say about the limits, hosts and approvals
  if (f.limits) {
    const file = projectSettings(p.repoPath);
    if (!file.ok) return { refused: `${p.repoPath}'s .lamproom.yaml does not pass, so its limits cannot be changed: ${file.errors.join('; ')}` };
    const next: Limits = { ...file.settings.limits };
    for (const key of ['memoryMb', 'cpus'] as const) {
      const x = f.limits[key];
      if (x === null) delete next[key];
      else if (x !== undefined) next[key] = x;
    }
    edit.limits = next;
    extra.push(`-- limits: ${[next.memoryMb && `${next.memoryMb} MB`, next.cpus && `${next.cpus} CPUs`].filter(Boolean).join(' · ') || 'none'} (this repo's .lamproom.yaml)`);
  }

  if (f.hosts) {
    const have = p.networkHosts ?? [];
    const lower = have.map((h) => h.toLowerCase());
    for (const h of f.hosts.drop) if (!lower.includes(h)) extra.push(`-- warning: ${h} was not an allowed host`);
    const next = [...new Set([...lower.filter((h) => !f.hosts!.drop.includes(h)), ...f.hosts.allow])].sort(); // as updateProject stores them
    edit.networkHosts = next;
    extra.push(`-- network hosts: ${next.join(', ') || 'none'} (${next.length} of ${MAX_HOSTS})`);
  }

  if (f.approvals) {
    const a = f.approvals;
    // Only the rules that pass the schema are kept and sent: updateProject drops the others, so they are named, not shown as saved.
    const stored: unknown[] = p.approvals ?? [];
    const live = stored.filter((r): r is ApprovalRule => ApprovalRuleSchema.safeParse(r).success);
    const dead = stored.filter((r) => !live.includes(r as ApprovalRule));
    if (dead.length && !a.clear) extra.push(`-- warning: dropped ${dead.length} saved rule${dead.length === 1 ? '' : 's'} that no longer pass${dead.length === 1 ? 'es' : ''}: ${dead.map((r) => JSON.stringify(r)).join('; ')}`);
    const next = a.clear ? [] : live.filter((r) => !(r.kind === 'edit' ? a.revokeEdits : a.revokeShell.includes(r.prefix)));
    if (a.allowEdits && !next.some((r) => r.kind === 'edit')) next.push({ kind: 'edit' });
    for (const prefix of a.allowShell) if (!next.some((r) => r.kind === 'shell' && r.prefix === prefix)) next.push({ kind: 'shell', prefix });
    for (const prefix of a.revokeShell) if (!live.some((r) => r.kind === 'shell' && r.prefix === prefix)) extra.push(`-- warning: no saved rule for "${prefix}"`);
    if (a.revokeEdits && !live.some((r) => r.kind === 'edit')) extra.push('-- warning: no saved rule for file edits');
    edit.approvals = next;
    extra.push(`-- approvals: ${next.map(ruleText).join('; ') || 'none'}`);
  }

  // Worded from what is saved, so a setting that falls back shows where it falls back to.
  const after = resolveSettings(app, p.type, ov);
  const lines: string[] = [];
  const line = (k: SettingKey, text: string) => touched.has(k) && lines.push(`-- ${k}: ${text} (${FROM[after[k].from]})`);
  line('memory', after.memory.value ? 'on' : 'off');
  line('draft', after.draft.value ? 'on' : 'off');
  line('escalation', `${after.escalation.value.channel}, after ${after.escalation.value.nudgeMin} min`);
  line('knowledge', knowledgeText(after.knowledge.value));
  const kn = after.knowledge.value;
  if (f.trust !== undefined) {
    // The page's three warnings for a trust tier on this machine.
    const t = after.trust.value;
    if (t === 'trusted') lines.push(`-- warning: ${trustedWarning(Object.hasOwn(PROJECT_TYPES, p.type) ? PROJECT_TYPES[p.type].flows : [])}`);
    if (t === 'untrusted' && os !== 'linux') lines.push(`-- warning: ${gvisorWarning(os)}`);
    if (os === 'win32' && t !== 'trusted') lines.push(`-- warning: ${WINDOWS_WARNING}`);
  }
  lines.push(...extra);
  if (touched.has('knowledge') && after.knowledge.from === 'project' && !kn.serena && !kn.graphify) lines.push(`-- warning: ${NO_MAPS_WARNING}`);
  return { edit, lines };
}
