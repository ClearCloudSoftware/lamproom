/**
 * The settings pages' model, shared by the wizard, the project page and the app settings page: a draft of what is
 * typed (numbers as text, as the fields hold them), the rules the pages check, and the words they say. The server
 * checks the same rules again (`packages/cli/src/settings.ts`, `project.ts`).
 */
import { IMAGE_REF, IMAGE_REF_ERROR } from '../../packages/cli/src/box-image.ts';
import type { Limits } from '../../packages/cli/src/project.ts';
import { type AppSettings, budgetText, freeAnalystModel, type From, gvisorWarning, HARNESSES, type Knowledge, KNOWLEDGE, knowledgeText, NO_MAPS_WARNING, ON_LIMIT, type Overrides, platformOverrides, type ProjectTypeId, REBUILD, type Resolved, resolveSettings, type SettingKey, type Settings, type Trust, TRUST, trustedWarning, trustText, windowsWarning } from '../../packages/cli/src/settings.ts';

export type PageId = 'overview' | 'sandbox' | 'network' | 'budget' | 'escalation' | 'memory' | 'knowledge' | 'draft';
/** `key`: the setting the page's override switch sets; `errs`: the fields whose errors belong to it. */
export interface SettingPageDef { id: PageId; title: string; key?: SettingKey; errs?: Field[]; intro: string; appIntro?: string }

export const SETTING_PAGES: SettingPageDef[] = [
  { id: 'overview', title: 'Overview', intro: 'What the repository decides, and every setting at a glance. Pick one to change it.', appIntro: 'What every project inherits until its type or the project itself sets otherwise.' },
  { id: 'sandbox', title: 'Sandbox', key: 'trust', errs: ['memMb', 'cpus', 'image'], intro: 'How far you trust this repo decides how its steps are boxed in.', appIntro: 'How far you trust the projects that inherit this decides how their steps are boxed in.' },
  { id: 'network', title: 'Network', intro: 'What the sandbox may reach. Nothing else gets out.' },
  { id: 'budget', title: 'Budget', key: 'budget', errs: ['cap', 'alertAt'], intro: 'A ceiling on what the whole project spends, over every flow and run.', appIntro: 'A ceiling on what each project that inherits this spends, over every flow and run.' },
  { id: 'escalation', title: 'Escalation', key: 'escalation', errs: ['channel', 'nudge'], intro: 'Where and how soon a question nobody answered in Lamproom is posted to chat.' },
  { id: 'memory', title: 'Memory', key: 'memory', intro: 'Whether runs remember facts about this codebase between them.', appIntro: 'Whether runs remember facts about their project’s code between them.' },
  { id: 'knowledge', title: 'Knowledge', key: 'knowledge', intro: 'Maps of the code that agents query instead of reading every file. Lamproom rebuilds them from the repo; nobody edits them by hand.', appIntro: 'Maps of each project’s code that agents query instead of reading every file. Lamproom rebuilds them from its repo; nobody edits them by hand.' },
  { id: 'draft', title: 'Draft mode', key: 'draft', intro: 'Every AI step runs on OpenCode with OpenRouter’s free router, so trying flows out on this project costs nothing.', appIntro: 'Every AI step runs on OpenCode with OpenRouter’s free router, so trying flows out costs nothing in the projects that inherit this.' },
];

// The words these pages and `lr-project set` share live in settings.ts; the pages import them from here.
export { KNOWLEDGE, knowledgeText, ON_LIMIT, REBUILD };

/** What a field holds as typed. */
export interface Values {
  trust: Trust;
  cap: string;
  alertAt: string;
  onLimit: 'pause' | 'ask';
  channel: string;
  nudge: string;
  memory: boolean;
  knowledge: Knowledge;
  draft: boolean;
  memMb: string;
  cpus: string;
  image: string;
}
export type Field = 'cap' | 'alertAt' | 'channel' | 'nudge' | 'memMb' | 'cpus' | 'image';
/** `ov`: which settings this project overrides; `v`: their values, and the repo's limits. */
export interface Draft { ov: Record<SettingKey, boolean>; v: Values }
/**
 * `base`: each setting as it would be with no override (type, then app); `repo`: the repo's name and base branch, for
 * the knowledge page; `flows`: the type's;
 * `autoImage`: the box image the repo analysis picks (null: none); only the project's own pages set it, the wizard has no analysis yet.
 */
export interface Ctx { autoImage?: string | null; base: Resolved; os: string; typeName: string; flows: string[]; repo?: { name: string; branch: string | null } }
export type Mode = 'project' | 'app';

const KEYS: SettingKey[] = ['trust', 'budget', 'escalation', 'memory', 'knowledge', 'draft'];
const text = (n: number | null | undefined) => (n == null ? '' : String(n));

/** One setting's value into the draft's fields. */
function fill<K extends SettingKey>(v: Values, k: K, value: Settings[K]) {
  if (k === 'budget') {
    const b = value as Settings['budget'];
    Object.assign(v, { cap: text(b.capUsd), alertAt: String(b.alertAt), onLimit: b.onLimit });
  } else if (k === 'escalation') {
    const e = value as Settings['escalation'];
    Object.assign(v, { channel: e.channel, nudge: String(e.nudgeMin) });
  } else if (k === 'knowledge') v.knowledge = { ...(value as Knowledge) };
  else Object.assign(v, { [k]: value });
}

/** A draft of a project's settings as they stand: its overrides switched on, the rest showing what they inherit. `image`: the repo's box image. */
export function draftFrom(resolved: Resolved, limits: Limits, image?: string | null): Draft {
  const v = { memMb: text(limits.memoryMb), cpus: text(limits.cpus), image: image ?? '' } as Values;
  for (const k of KEYS) fill(v, k, resolved[k].value);
  return { ov: Object.fromEntries(KEYS.map((k) => [k, resolved[k].from === 'project'])) as Draft['ov'], v };
}

/** The wizard's first draft: the project's type over the app's settings, plus what a new project sets on this OS (Windows: Trusted). */
export const newProjectDraft = (app: AppSettings, type: ProjectTypeId, os: string): Draft => draftFrom(resolveSettings(app, type, platformOverrides(os)), {});

/** Turning an override on starts it from the inherited value, so nothing changes until you change it. */
export function toggle(d: Draft, k: SettingKey, on: boolean, base: Resolved): Draft {
  const next = { ov: { ...d.ov, [k]: on }, v: { ...d.v, knowledge: { ...d.v.knowledge } } };
  if (on) fill(next.v, k, base[k].value);
  return next;
}

/** The draft's value for one setting, as the server stores it. */
function valueOf<K extends SettingKey>(v: Values, k: K): Settings[K] {
  const out: Settings = {
    trust: v.trust,
    budget: { capUsd: v.cap.trim() === '' ? null : Number(v.cap), alertAt: Number(v.alertAt), onLimit: v.onLimit },
    escalation: { channel: v.channel.trim(), nudgeMin: Number(v.nudge) },
    memory: v.memory,
    knowledge: v.knowledge,
    draft: v.draft,
  };
  return out[k];
}
/** What the project sets, for the record. */
export const toOverrides = (d: Draft): Overrides => Object.fromEntries(KEYS.filter((k) => d.ov[k]).map((k) => [k, valueOf(d.v, k)]));
/** Every setting, for the app's own. */
export const toSettings = (d: Draft): Settings => Object.fromEntries(KEYS.map((k) => [k, valueOf(d.v, k)])) as unknown as Settings;
/** The repo's limits, for its `.lamproom.yaml`; an empty field is no limit. */
export const toLimits = (d: Draft): Limits => ({ ...(d.v.memMb.trim() && { memoryMb: Number(d.v.memMb) }), ...(d.v.cpus.trim() && { cpus: Number(d.v.cpus) }) });

/** Whether the page offers the box image: a project's own pages do (they set `autoImage`), the wizard and the app's page do not. */
export const offersImage = (ctx: Ctx, mode: Mode): boolean => mode === 'project' && ctx.autoImage !== undefined;

/**
 * What the analysis card says of the box image the analysis picked (`picked`): a Trusted run uses this computer, an image
 * the repo's `.lamproom.yaml` names (`override`) wins, and an Untrusted run with a project image is refused (`project-image.ts`).
 */
export function imageNote(trust: Trust, override: string | null, picked: string): { kind: 'host' } | { kind: 'override' | 'refused' | 'analysis'; image: string } {
  if (trust === 'trusted') return { kind: 'host' };
  if (trust === 'untrusted' && override !== 'lamproom:cli') return { kind: 'refused', image: override ?? picked };
  return override ? { kind: 'override', image: override } : { kind: 'analysis', image: picked };
}

/** The repo's box image for its `.lamproom.yaml`; null removes it (an empty field). */
export const toImage = (d: Draft): string | null => d.v.image.trim() || null;

/** Each setting's value in effect: the draft's where it is overridden (always, for the app's own page). */
export const effective = <K extends SettingKey>(d: Draft, ctx: Ctx, k: K, mode: Mode = 'project'): Settings[K] => (mode === 'app' || d.ov[k] ? valueOf(d.v, k) : ctx.base[k].value);

/** Every rule the pages check: errors block saving, warnings only say what will happen. */
export function problems(d: Draft, ctx: Ctx, mode: Mode = 'project') {
  const v = d.v;
  const on = (k: SettingKey) => mode === 'app' || d.ov[k];
  const whole = (s: string, min: number, max: number) => s.trim() !== '' && Number.isInteger(+s) && +s >= min && +s <= max;
  const positive = (s: string) => Number.isFinite(+s) && +s > 0;
  const errors: Partial<Record<Field, string>> = {};
  if (on('budget')) {
    if (!(mode === 'app' && v.cap.trim() === '') && !positive(v.cap)) errors.cap = 'a dollar amount above 0';
    else if (!whole(v.alertAt, 1, 100)) errors.alertAt = 'alert at 1 to 100 percent';
  }
  if (on('escalation')) {
    if (!/^#[a-z0-9][a-z0-9_-]*$/.test(v.channel.trim())) errors.channel = 'a Slack channel, like #billing-alerts';
    else if (!whole(v.nudge, 1, 120)) errors.nudge = '1 to 120 minutes';
  }
  if (v.memMb.trim() !== '' && !whole(v.memMb, 64, Infinity)) errors.memMb = 'a whole number of MB, 64 or more';
  else if (v.cpus.trim() !== '' && !positive(v.cpus)) errors.cpus = 'more than 0; 1.5 is a CPU and a half';
  if (v.image.trim() !== '' && !IMAGE_REF.test(v.image.trim())) errors.image = IMAGE_REF_ERROR;

  const warns: { page: PageId; text: string; caution?: true }[] = [];
  const trust = effective(d, ctx, 'trust', mode);
  if (trust === 'trusted') warns.push({ page: 'sandbox', text: trustedWarning(ctx.flows) });
  const who = mode === 'app' ? 'a project that inherits this' : undefined;
  if (trust === 'untrusted' && ctx.os !== 'linux')
    warns.push({ page: 'sandbox', text: gvisorWarning(ctx.os, who) });
  if (ctx.os === 'win32' && trust !== 'trusted')
    warns.push({ page: 'sandbox', text: windowsWarning(who) });
  const kn = effective(d, ctx, 'knowledge', mode);
  if (!kn.serena && !kn.graphify && on('knowledge')) warns.push({ page: 'knowledge', text: NO_MAPS_WARNING });
  return { errors, warns, ok: Object.keys(errors).length === 0 };
}

export const limitsText = (v: Values) => [v.memMb.trim() && `${v.memMb.trim()} MB`, v.cpus.trim() && `${v.cpus.trim()} CPUs`].filter(Boolean).join(' · ');

/** One setting's value in words. */
export function describe<K extends SettingKey>(k: K, value: Settings[K]): string {
  const x = value as Settings[SettingKey];
  switch (k) {
    case 'trust':
      return trustText(x as Trust);
    case 'budget': {
      const b = x as Settings['budget'];
      return budgetText(b);
    }
    case 'escalation': {
      const e = x as Settings['escalation'];
      return `${e.channel}, after ${e.nudgeMin} min`;
    }
    case 'memory':
      return x ? 'on: runs remember facts about their project’s code' : 'off: runs start without project memories';
    case 'knowledge':
      return knowledgeText(x as Knowledge);
    default:
      return x ? 'on: every AI step on OpenRouter’s free router' : 'off: steps use their own models';
  }
}

/** What each setting comes to, in the draft; the sandbox's with the repo's limits. */
export function summary(d: Draft, ctx: Ctx, mode: Mode = 'project'): Record<SettingKey, string> {
  const s = Object.fromEntries(KEYS.map((k) => [k, describe(k, effective(d, ctx, k, mode))])) as Record<SettingKey, string>;
  const lim = limitsText(d.v);
  if (lim) s.trust += ` · ${lim}`;
  return s;
}

/** Where a value comes from, as the pages label it. */
export const fromLabel = (from: From, typeName: string) => ({ app: 'app settings', type: `${typeName} type`, project: 'this project' })[from];

/** The few words beside an overridden setting in the rail; an empty mark already means inherited. */
export function note(d: Draft, k: SettingKey | undefined): string {
  if (!k || !d.ov[k]) return '';
  const v = d.v;
  return {
    trust: () => TRUST[v.trust].tier,
    budget: () => `$${v.cap || '?'}/mo`,
    escalation: () => v.channel,
    knowledge: () => `${[v.knowledge.serena, v.knowledge.graphify].filter(Boolean).length} on`,
    memory: () => (v.memory ? 'on' : 'off'),
    draft: () => (v.draft ? 'on' : 'off'),
  }[k]();
}

/**
 * What the repo analysis costs, in the words the wizard shows. Draft mode and an approved local or free model make it
 * free (`startAnalysis` picks the same model); otherwise it is the analyst's budget, and on Claude Code `hint` asks
 * the wizard to point at where a free model is approved.
 */
export function analysisPrice(app: AppSettings, draft: boolean): { text: string; free: boolean; hint?: 'approve' } {
  if (draft) return { text: 'free, runs on the free router (draft mode)', free: true };
  const cfg = app.internal['repo-analyst'];
  const free = cfg.adapter === 'claude-code' ? freeAnalystModel(app.opencodeModels) : null;
  if (free) return { text: `free, runs on ${free.id}${free.local ? ' on this machine' : ' (the provider may keep the code)'}`, free: true };
  const text = `up to $${cfg.budgetUsd.toFixed(2)} on ${HARNESSES[cfg.adapter].name} (${cfg.class})`;
  return cfg.adapter === 'claude-code' ? { text, free: false, hint: 'approve' } : { text, free: false };
}

/** The wizard's done card: what comes next, following the *analyse the repo after cloning* box. */
export const nextAfterClone = (analyse: boolean): string =>
  analyse ? 'Next: accept the proposals below, or later on the project page.' : 'No analysis runs. Press Analyse below, or on the project page later, to start one.';

/**
 * Whether the clone's log says the knowledge build has been started (or refused) or the analysis settled, which is when
 * `startKnowledgeBuild` has recorded the build: until then an Analyse click would race the automatic analysis.
 */
export const analysisSettled = (lines: string[]): boolean => lines.some((l) => /^-- (knowledge build|analysis) /.test(l));

type Clone = { phase: string; lines: string[]; followUp?: true };
/** A done clone with an analysis to follow that has not said anything yet: the log is still filling, and Analyse waits. */
export const awaitingFollowUp = (j: Clone): boolean => j.phase === 'done' && !!j.followUp && !analysisSettled(j.lines);
/**
 * How soon the wizard reads the clone again: not once it failed, the server forgot it, or it is done with nothing more
 * to say; a done clone keeps being read until its follow-up has written its first line (it always does: see `followUp`).
 */
export const clonePollMs = (j: Clone | undefined, lost: boolean): number | false => (lost || (j && (j.phase === 'failed' || (j.phase === 'done' && !awaitingFollowUp(j)))) ? false : 500);
