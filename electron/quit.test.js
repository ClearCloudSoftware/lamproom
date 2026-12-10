import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeRuns, liveRuns } from './quit.js';

const run = (flow, status, folder = '/work/app') => ({ flow, status, folder });

test('two runs: a plural message, one line each, and waiting reads waiting for you', () => {
  const { message, detail } = describeRuns([run('delivery', 'running', '/work/shop'), run('review', 'waiting')]);
  assert.equal(message, '2 runs are still going');
  const [a, b, blank, note] = detail.split('\n');
  assert.equal(a, 'delivery in shop (running)');
  assert.equal(b, 'review in app (waiting for you)');
  assert.equal(blank, '');
  assert.equal(note, 'Quitting stops the runs Lamproom started. Resume them later from the runs page; they continue where they stopped.');
});

test('one run: a singular message', () => {
  assert.equal(describeRuns([run('delivery', 'running')]).message, '1 run is still going');
});

test('eight runs: six are listed, then and 2 more', () => {
  const { detail } = describeRuns(Array.from({ length: 8 }, (_, i) => run(`f${i}`, 'running')));
  const lines = detail.split('\n');
  assert.equal(lines.filter((l) => l.includes(' in app ')).length, 6);
  assert.equal(lines[6], 'and 2 more');
});

test('Windows folders show their last part too', () => {
  assert.match(describeRuns([run('delivery', 'running', 'C:\\work\\shop')]).detail, /^delivery in shop \(running\)/);
});

test('a run folder an agent wrote cannot break the lines: control characters go, parts are cut at 80, missing fields read empty', () => {
  const { detail } = describeRuns([run('evil\nflow x', 'running', `/work/${'a'.repeat(200)}`), { flow: 7, status: 'running' }, { flow: { toString: 1 }, status: 'running' }]);
  const [a, b, c, blank] = detail.split('\n');
  assert.equal(a, `evil flow x in ${'a'.repeat(80)} (running)`);
  assert.equal(b, '7 in  (running)', 'a number reads as its digits, a missing folder as empty');
  assert.equal(c, ' in  (running)', 'an object whose toString throws reads empty');
  assert.equal(blank, '');
  assert.equal(describeRuns([run('f', 'running', '/work/a\nb')]).detail.split('\n')[0], 'f in a b (running)');
});

test('a folder whose toString throws still gets a description, so the dialog shows', () => {
  const { detail } = describeRuns([{ flow: 'f', status: 'running', folder: { toString: 1 } }]);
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

test('liveRuns gives nothing when the server throws, answers 500, or sends something else', async () => {
  assert.deepEqual(await liveRuns('http://x', async () => { throw new Error('down'); }), []);
  assert.deepEqual(await liveRuns('http://x', async () => ({ ok: false, status: 500, json: async () => [run('a', 'running')] })), []);
  assert.deepEqual(await liveRuns('http://x', async () => ({ ok: true, status: 200, json: async () => ({ error: 'no' }) })), []);
});
