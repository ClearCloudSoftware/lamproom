import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asOf, clock, duration, orderWindows, pastReset, railLine, resetsText, shortReset, usedText, windowLabel, windowLevel, type PlanWindow } from '../components/plan-usage-format.ts';

const levels = { warning: 75, critical: 90 };
const at = (h: number, m = 0, d = 18) => new Date(2026, 11, d, h, m).getTime(); // local time: the format is local too
const win = (over: Partial<PlanWindow> = {}): PlanWindow => ({ id: 'five_hour', usedPct: 42, resetsAt: new Date(at(23)).toISOString(), source: 'run', seenAt: new Date(at(20, 41)).toISOString(), ...over });

test('window labels: known ids, the server label for other scoped ones, else the id', () => {
  assert.deepEqual(
    [windowLabel(win()), windowLabel(win({ id: 'seven_day' })), windowLabel(win({ id: 'seven_day_opus' })), windowLabel(win({ id: 'seven_day_sonnet' }))],
    ['5-hour session', 'Week, all models', 'Week, Opus', 'Week, Sonnet'],
  );
  assert.equal(windowLabel(win({ id: 'seven_day_overage_included' })), 'Week, overage included');
  assert.equal(windowLabel(win({ id: 'seven_day_haiku', label: 'Week, Haiku' })), 'Week, Haiku');
  assert.equal(windowLabel(win({ id: 'monthly' })), 'monthly');
});

test('5-hour and week come first, the rest keep their order', () => {
  const ids = (ws: PlanWindow[]) => orderWindows(ws).map((w) => w.id);
  assert.deepEqual(ids(['seven_day_opus', 'seven_day', 'x', 'five_hour'].map((id) => win({ id }))), ['five_hour', 'seven_day', 'seven_day_opus', 'x']);
});

test('colour level: grey below warning, amber from it, red from critical, striped at the limit, outlined past the reset', () => {
  const now = at(20, 45);
  const lv = (usedPct: number | null, resetsAt?: string | null) => windowLevel(win({ usedPct, ...(resetsAt !== undefined && { resetsAt }) }), levels, now);
  assert.deepEqual([lv(0), lv(74.9), lv(75), lv(89), lv(90), lv(99), lv(100), lv(null)], ['ok', 'ok', 'warn', 'warn', 'crit', 'crit', 'lim', 'ok']);
  assert.equal(lv(100, new Date(at(20, 45)).toISOString()), 'past'); // reset at this very minute: past
  assert.equal(lv(50, new Date(at(20, 46)).toISOString()), 'ok');
  assert.equal(lv(50, null), 'ok');
  assert.equal(windowLevel(win({ usedPct: 80 }), { warning: 50, critical: 80 }, now), 'crit'); // the server's levels, not fixed numbers
  assert.equal(pastReset(win({ resetsAt: new Date(at(20)).toISOString() }), now), true);
});

test('durations: minutes, hours and minutes, days and hours; spaced for the page', () => {
  const min = 60_000;
  assert.deepEqual([duration(0), duration(9 * min), duration(130 * min), duration(1500 * min), duration(-5 * min)], ['0m', '9m', '2h 10m', '1d 1h', '0m']);
  assert.deepEqual([duration(130 * min, true), duration(9 * min, true), duration(1500 * min, true)], ['2 h 10 m', '9 m', '1 d 1 h']);
});

test('clock: the time today, the weekday and time past a day', () => {
  const now = at(20, 45);
  assert.equal(clock(at(23), now), '23:00');
  assert.equal(clock(at(0, 5, 19), now), '00:05');
  const later = clock(at(3, 0, 20), now);
  assert.match(later, /^\S+ 03:00$/);
});

test('row texts', () => {
  const now = at(20, 45);
  assert.equal(usedText(win(), 'ok'), '42 % used · 58 % left');
  assert.equal(usedText(win({ usedPct: 99.6 }), 'crit'), '100 % used · 0 % left');
  assert.equal(usedText(win({ usedPct: 112 }), 'lim'), '112 % used · 0 % left');
  assert.equal(usedText(win({ usedPct: null }), 'ok'), 'no figure yet');
  assert.equal(usedText(win(), 'past'), '');
  assert.equal(resetsText(win(), 'ok', now), 'resets in 2 h 15 m (23:00)');
  assert.equal(resetsText(win({ resetsAt: new Date(at(20, 0)).toISOString() }), 'past', now), 'reset at 20:00, no reading since');
  assert.equal(resetsText(win({ resetsAt: null }), 'ok', now), '');
  assert.equal(asOf(win(), 'Claude'), 'as of 20:41, from a run');
  assert.equal(asOf(win({ source: 'probe' }), 'Claude'), 'as of 20:41, from Claude');
});

test('the rail: a short reset, the weekday and time past a day', () => {
  const now = at(20, 45);
  assert.equal(shortReset(at(23), now), '2h 15m');
  assert.match(shortReset(at(3, 0, 20), now), /^\S+ 03:00$/);
});

test('the rail line: no reading, limited, past reset, the worst window, else as of', () => {
  const now = at(20, 45);
  const agent = (...ws: PlanWindow[]) => ({ id: 'claude-code' as const, name: 'Claude', plan: 'max', levels, windows: ws });
  const five = (usedPct: number | null, h = 23) => win({ usedPct, resetsAt: new Date(at(h)).toISOString() });
  const week = (usedPct: number) => win({ id: 'seven_day', usedPct, resetsAt: new Date(at(3, 0, 22)).toISOString() });
  assert.deepEqual(railLine(agent(), now), { tone: 'ok', text: 'Plan usage shows once a run reports it. Sign in with claude /login to see it any time.', limited: false });
  assert.deepEqual(railLine(agent(five(100), week(40)), now), { tone: 'crit', text: 'Limited · Claude runs wait until 23:00', limited: true });
  assert.deepEqual(railLine(agent(five(10, 20), week(40)), now), { tone: 'ok', text: '5h reset at 20:00 · no reading since', limited: false });
  assert.deepEqual(railLine(agent(five(83), week(40)), now), { tone: 'warn', text: '5h at 83% · resets 23:00', limited: false });
  assert.match(railLine(agent(five(10), week(95)), now).text, /^week nearly used · resets \S+ 03:00$/);
  assert.equal(railLine(agent(win({ usedPct: 83, resetsAt: null })), now).text, '5h at 83%');
  // several windows at the limit: the one that resets last names the wait
  assert.equal(railLine(agent(five(100), { ...week(100), resetsAt: new Date(at(3, 0, 22)).toISOString() }), now).text.replace(/ \S+ 03:00$/, ''), 'Limited · Claude runs wait until');
  assert.equal(railLine(agent(five(10), week(95)), now).tone, 'crit');
  assert.deepEqual(railLine(agent(five(42), week(40)), now), { tone: 'ok', text: 'as of 20:41 · from a run', limited: false });
  assert.equal(asOf(win(), 'Claude', ' ·'), 'as of 20:41 · from a run');
});
