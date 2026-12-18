/** What a plan window row says, without React: the page's rows and the sidebar meter share it. */
import type { AgentPlan } from '../packages/cli/src/plan-usage.ts';

export type PlanWindow = AgentPlan['windows'][number];
/** `warn` and `crit` from the server's two levels, `lim` at 100 %, `past` once its reset time has gone by. */
export type Level = 'ok' | 'warn' | 'crit' | 'lim' | 'past';

const LABELS: Record<string, string> = { five_hour: '5-hour session', seven_day: 'Week, all models', seven_day_opus: 'Week, Opus', seven_day_sonnet: 'Week, Sonnet', seven_day_overage_included: 'Week, overage included' };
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
  return `${p} % used · ${Math.max(0, 100 - p)} % left`;
}

export function resetsText(w: PlanWindow, level: Level, now: number) {
  if (!w.resetsAt) return '';
  const at = Date.parse(w.resetsAt);
  return level === 'past' ? `reset at ${clock(at, now)}, no reading since` : `resets in ${duration(at - now, true)} (${clock(at, now)})`;
}

/** `as of 20:41, from a run`, or from the agent when it was asked directly. `sep` (the rail) `' ·'` for `as of 20:41 · from a run`. */
export const asOf = (w: PlanWindow, agentName: string, sep = ',') =>
  `as of ${new Date(w.seenAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}${sep} from ${w.source === 'run' ? 'a run' : agentName}`;

/** The rail's reset: `2h 10m`, or `Thu 03:00` from a day away. */
export const shortReset = (ms: number, now: number) => (ms - now >= DAY_MS ? clock(ms, now) : duration(ms - now));

/** What the rail's last line says for one agent, from its 5-hour and week windows: the limit, a past reset, the worst window's alert, else when it was read. */
export function railLine(agent: AgentPlan, now: number): { tone: 'ok' | 'warn' | 'crit'; text: string; limited: boolean } {
  const rows = [
    ['5h', agent.windows.find((w) => w.id === 'five_hour')],
    ['week', agent.windows.find((w) => w.id === 'seven_day')],
  ].flatMap(([k, w]) => (w ? [{ k: k as string, w: w as PlanWindow, level: windowLevel(w as PlanWindow, agent.levels, now) }] : []));
  const when = (w: PlanWindow) => (w.resetsAt ? ` · resets ${clock(Date.parse(w.resetsAt), now)}` : '');
  const [first] = rows;
  const limited = rows.filter((r) => r.level === 'lim').sort((a, b) => Date.parse(b.w.resetsAt ?? '') - Date.parse(a.w.resetsAt ?? ''))[0];
  const past = rows.find((r) => r.level === 'past');
  const worst = [...rows].sort((a, b) => (b.w.usedPct ?? 0) - (a.w.usedPct ?? 0))[0];
  if (!first) return { tone: 'ok', text: 'Plan usage shows once a run reports it. Sign in with claude /login to see it any time.', limited: false };
  if (limited) return { tone: 'crit', text: `Limited · ${agent.name} runs wait until ${limited.w.resetsAt ? clock(Date.parse(limited.w.resetsAt), now) : 'it resets'}`, limited: true };
  if (past) return { tone: 'ok', text: `${past.k} reset at ${clock(Date.parse(past.w.resetsAt as string), now)} · no reading since`, limited: false };
  if (worst.level === 'crit') return { tone: 'crit', text: `${worst.k} nearly used${when(worst.w)}`, limited: false };
  if (worst.level === 'warn') return { tone: 'warn', text: `${worst.k} at ${Math.round(worst.w.usedPct ?? 0)}%${when(worst.w)}`, limited: false };
  return { tone: 'ok', text: asOf(first.w, agent.name, ' ·'), limited: false };
}
