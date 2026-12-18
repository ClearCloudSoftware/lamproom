/** What a plan window row says, without React: the page's rows and the sidebar meter share it. */
import type { AgentPlan } from '../packages/cli/src/plan-usage.ts';

export type PlanWindow = AgentPlan['windows'][number];
/** `warn` and `crit` from the server's two levels, `lim` at 100 %, `past` once its reset time has gone by. */
export type Level = 'ok' | 'warn' | 'crit' | 'lim' | 'past';

const LABELS: Record<string, string> = { five_hour: '5-hour session', seven_day: 'Week, all models', seven_day_opus: 'Week, Opus', seven_day_sonnet: 'Week, Sonnet' };
const FIRST = ['five_hour', 'seven_day'];
const DAY_MS = 86_400_000;

/** A known id's name, else the server's label (a model-scoped window), else the id as it is. */
export const windowLabel = (w: PlanWindow) => LABELS[w.id] ?? w.label ?? w.id;

/** 5-hour and week first; the rest after them, in the order given. */
export const orderWindows = (ws: PlanWindow[]) => {
  const rank = (w: PlanWindow) => (FIRST.includes(w.id) ? FIRST.indexOf(w.id) : FIRST.length);
  return [...ws].sort((a, b) => rank(a) - rank(b));
};

export const pastReset = (w: PlanWindow, now: number) => w.resetsAt !== null && Date.parse(w.resetsAt) <= now;

export function windowLevel(w: PlanWindow, levels: { warning: number; critical: number }, now: number): Level {
  const p = w.usedPct ?? 0;
  return pastReset(w, now) ? 'past' : p >= 100 ? 'lim' : p >= levels.critical ? 'crit' : p >= levels.warning ? 'warn' : 'ok';
}

/** `2h 10m`; `spaced` (the page) `2 h 10 m`. Days and hours past 24 hours. */
export function duration(ms: number, spaced = false) {
  const m = Math.max(0, Math.round(ms / 60_000));
  const [a, au, b, bu] = m >= 1440 ? [Math.floor(m / 1440), 'd', Math.floor((m % 1440) / 60), 'h'] : m >= 60 ? [Math.floor(m / 60), 'h', m % 60, 'm'] : [m, 'm', 0, ''];
  const gap = spaced ? ' ' : '';
  return `${a}${gap}${au}${bu ? ` ${b}${gap}${bu}` : ''}`;
}

/** The time of day (`23:00`), with the weekday when it is a day or more away from `now`. */
export function clock(ms: number, now: number) {
  const time = new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return Math.abs(ms - now) >= DAY_MS ? `${new Date(ms).toLocaleDateString([], { weekday: 'short' })} ${time}` : time;
}

/** `42 % used · 58 % left`; nothing once past the reset, where the old figure is no longer true. */
export function usedText(w: PlanWindow, level: Level) {
  if (level === 'past') return '';
  if (w.usedPct === null) return 'no figure yet';
  const p = Math.round(w.usedPct);
  return `${p} % used · ${100 - p} % left`;
}

export function resetsText(w: PlanWindow, level: Level, now: number) {
  if (!w.resetsAt) return '';
  const at = Date.parse(w.resetsAt);
  return level === 'past' ? `reset at ${clock(at, now)}, no reading since` : `resets in ${duration(at - now, true)} (${clock(at, now)})`;
}

/** `as of 20:41, from a run`, or from the agent when it was asked directly. */
export const asOf = (w: PlanWindow, agentName: string) =>
  `as of ${new Date(w.seenAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}, from ${w.source === 'run' ? 'a run' : agentName}`;
