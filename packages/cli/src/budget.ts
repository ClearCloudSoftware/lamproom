/**
 * A project's monthly cap against what its runs spent (`Budget` in `settings.ts`). The month is the calendar month
 * in local time, as `'2026-11'`; a step run's cost counts in the month and on the local day it was spent (its record's
 * `costAt`), and a record with none counts on its run's start day. No Node imports: the pages use this too;
 * `projectSpendUsd` in `projects.ts` adds up the runs.
 */
import type { Budget } from './settings.ts';

/** Dollars; below a cent, to the tenth of a cent, so a cheap model's run does not read as free. */
export const usd = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

/** Said wherever a cap or ceiling shows a Claude figure: Claude runs on the subscription, so its dollars are what the API would charge, and they still count against the cap. */
export const claudeNote = (claudeUsd: number) => (claudeUsd > 0 ? ` (incl. ${usd(claudeUsd)} Claude at list price, not billed)` : '');

/** What a run cost in money: its spend less the Claude step runs', which the subscription does not bill. */
export const moneyUsd = (r: { spentUsd: number; claudeUsd?: number }) => r.spentUsd - (r.claudeUsd ?? 0);

const pad = (n: number) => String(n).padStart(2, '0');

/** The local month of `ms`, like `'2026-11'`; `''` for no time. */
export const monthOf = (ms: number) => {
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

/** The local day of `ms`, like `'2026-12-06'`; `''` for no time. */
export const dayOf = (ms: number) => {
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** A run folder's name starts with its local start time, `2026-11-12T13-32-04`; NaN when it does not. */
export const startOf = (run: string) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)/.exec(run);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
};

/** When a step run's cost was spent: its `costAt` when that is a string that parses to a time, else `start` (its run's start). Takes any shape: a box can write `state.json`. */
export const costTime = (costAt: unknown, start: number): number => {
  const t = typeof costAt === 'string' ? Date.parse(costAt) : NaN;
  return Number.isFinite(t) ? t : start;
};

/** The last `days` local days, oldest first, ending on the day of `now`. Built by date, not by 24 h steps: a DST day has 23 or 25 hours. */
export function windowDays(days: number, now: number): string[] {
  const t = new Date(now);
  return Array.from({ length: days }, (_, i) => dayOf(new Date(t.getFullYear(), t.getMonth(), t.getDate() - (days - 1 - i)).getTime()));
}

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const parts = (month: string) => month.split('-').map(Number) as [number, number];

/** `'2026-11'` as the lines say it: `November 2026`. */
export const monthName = (month: string) => {
  const [y, m] = parts(month);
  return `${NAMES[m - 1]} ${y}`;
};

/** The month after: `'2026-12'` → `January 2027`. */
export const nextMonthName = (month: string) => {
  const [y, m] = parts(month);
  return m === 12 ? monthName(`${y + 1}-01`) : monthName(`${y}-${pad(m + 1)}`);
};

/** `leftUsd`: Infinity with no cap, below 0 once overspent; `pct`: of the cap, rounded down. */
export interface BudgetState { capUsd: number | null; spentUsd: number; leftUsd: number; pct: number; alert: boolean; over: boolean }

export function budgetState(b: Budget, spentUsd: number): BudgetState {
  const cap = b.capUsd;
  if (!cap) return { capUsd: null, spentUsd, leftUsd: Infinity, pct: 0, alert: false, over: false };
  return { capUsd: cap, spentUsd, leftUsd: cap - spentUsd, pct: Math.floor((spentUsd / cap) * 100), alert: spentUsd >= (cap * b.alertAt) / 100, over: spentUsd >= cap };
}
