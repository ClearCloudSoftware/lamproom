import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeRuns, liveRuns } from './quit.js';

const APP = 4242; // this app's pid, as main.js passes process.pid
const NOTE = 'Quitting stops the runs this app started. Resume them later from the runs page; they continue where they stopped.';
/** A live run as GET /api/runs?live=1 lists it: one an app started carries that app's pid (this one's by default). */
const run = (flow, status, folder = '/work/app', appPid = APP) => ({ flow, status, folder, appPid });
/** One started from a terminal or by another server: no pid. */
const terminal = (flow) => ({ flow, status: 'running', folder: '/work/app' });

test('two runs the app started: a plural message, one line each, waiting reads waiting for you, and the note', () => {
  const { message, detail } = describeRuns([run('delivery', 'running', '/work/shop'), run('review', 'waiting')], APP);
  assert.equal(message, '2 runs started in this app are still going');
  assert.deepEqual(detail.split('\n'), ['delivery in shop (running)', 'review in app (waiting for you)', '', NOTE]);
});

test('one run: a singular message', () => {
  assert.equal(describeRuns([run('delivery', 'running')], APP).message, '1 run started in this app is still going');
});

test('only runs started outside the app: quitting stops none of them, so there is nothing to ask', () => {
  assert.equal(describeRuns([terminal('delivery'), terminal('review')], APP), undefined);
  assert.equal(describeRuns([run('delivery', 'running', '/work/app', 777)], APP), undefined, "another app's run watches that app, not this one");
  assert.equal(describeRuns([], APP), undefined);
});

test("runs of both kinds: only the app's own are counted and listed; one line says how many others keep going", () => {
  const one = describeRuns([terminal('nightly'), run('delivery', 'running')], APP);
  assert.equal(one.message, '1 run started in this app is still going');
  assert.deepEqual(one.detail.split('\n'), ['delivery in app (running)', '', '1 other run keeps going after you quit: it was started outside this app, from a terminal or another Lamproom server.', '', NOTE]);
  const three = describeRuns([terminal('a'), run('delivery', 'running'), terminal('b'), run('review', 'waiting', '/work/app', 777)], APP);
  assert.equal(three.message, '1 run started in this app is still going');
  assert.equal(three.detail.split('\n')[2], '3 other runs keep going after you quit: they were started outside this app, from a terminal or another Lamproom server.');
  assert.ok(!/^(a|b|review) in /m.test(three.detail), 'the others are counted, not listed');
});

test('a row with no appPid, as host.json was written before it was recorded, counts as going on, and never throws', () => {
  const old = { flow: 'old', status: 'running', folder: '/work/app' };
  assert.equal(describeRuns([old], APP), undefined);
  assert.match(describeRuns([old, null, 5, run('delivery', 'running')], APP).detail, /^delivery in app \(running\)\n\n3 other runs keep going/);
  assert.equal(describeRuns([old, run('delivery', 'running')], undefined), undefined, 'no pid to compare with: nothing stops');
});

test('nine runs, eight of them the app started: six are listed, then and 2 more, and the other is counted apart', () => {
  const { message, detail } = describeRuns([...Array.from({ length: 8 }, (_, i) => run(`f${i}`, 'running')), terminal('t')], APP);
  assert.equal(message, '8 runs started in this app are still going');
  const lines = detail.split('\n');
  assert.equal(lines.filter((l) => l.includes(' in app ')).length, 6);
  assert.equal(lines[6], 'and 2 more');
  assert.match(lines[8], /^1 other run keeps going/);
});

test('Windows folders show their last part too', () => {
  assert.match(describeRuns([run('delivery', 'running', 'C:\\work\\shop')], APP).detail, /^delivery in shop \(running\)/);
});

test('a run folder an agent wrote cannot break the lines: control characters go, parts are cut at 80, missing fields read empty', () => {
  const { detail } = describeRuns([run('evil\nflow x', 'running', `/work/${'a'.repeat(200)}`), { flow: 7, status: 'running', appPid: APP }, { flow: { toString: 1 }, status: 'running', appPid: APP }], APP);
  const [a, b, c, blank] = detail.split('\n');
  assert.equal(a, `evil flow x in ${'a'.repeat(80)} (running)`);
  assert.equal(b, '7 in  (running)', 'a number reads as its digits, a missing folder as empty');
  assert.equal(c, ' in  (running)', 'an object whose toString throws reads empty');
  assert.equal(blank, '');
  assert.equal(describeRuns([run('f', 'running', '/work/a\nb')], APP).detail.split('\n')[0], 'f in a b (running)');
});

test('a folder whose toString throws still gets a description, so the dialog shows', () => {
  const { detail } = describeRuns([{ flow: 'f', status: 'running', folder: { toString: 1 }, appPid: APP }], APP);
  assert.equal(detail.split('\n')[0], 'f in  (running)');
});

test('liveRuns asks the live list of the app and returns it', async () => {
  const asked = [];
  const list = [run('delivery', 'running')];
  const got = await liveRuns('http://127.0.0.1:5267', async (url, init) => {
    asked.push(url);
    assert.ok(init.signal);
    return { ok: true, status: 200, json: async () => list };
  });
  assert.deepEqual(asked, ['http://127.0.0.1:5267/api/runs?live=1']);
  assert.deepEqual(got, list);
});

test("liveRuns gives undefined, the list unread, when the server throws, answers 500, or sends something else", async () => {
  assert.equal(await liveRuns('http://x', async () => { throw new Error('down'); }), undefined);
  assert.equal(await liveRuns('http://x', async () => ({ ok: false, status: 500, json: async () => [run('a', 'running')] })), undefined);
  assert.equal(await liveRuns('http://x', async () => ({ ok: true, status: 200, json: async () => ({ error: 'no' }) })), undefined);
});

test('liveRuns gives up on a server that never answers, and the list reads as unread', async () => {
  const never = (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const started = Date.now();
  assert.equal(await liveRuns('http://x', never, 50), undefined);
  assert.ok(Date.now() - started < 2000);
});

test('a list that could not be read still asks, and says so', () => {
  const { message, detail } = describeRuns(undefined, APP);
  assert.equal(message, "Lamproom couldn't read which runs are going");
  assert.deepEqual(detail.split('\n\n'), ["Its server didn't send the list of runs, so runs started in this app may still be going.", NOTE]);
});
