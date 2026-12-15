import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Question } from '../../core/src/hitl/question.ts';
import { clearStops, either, pageAnswerer, watchStop } from '../src/ask/page.ts';

const qs: Question[] = [
  { id: 'decision', kind: 'single_select', prompt: 'review: approval needed', options: [{ value: 'approve', label: 'Approve' }] },
  { id: 'note', kind: 'text', prompt: 'Note', required: false },
];
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

test('a question goes to a file, an answer file from the page settles it, and both files go', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  const asked = pageAnswerer(dir)(qs, new AbortController().signal, 'review needs a decision');
  await until(() => existsSync(join(dir, 'asks')) && readdirSync(join(dir, 'asks')).length > 0);
  const [file] = readdirSync(join(dir, 'asks'));
  const ask = JSON.parse(readFileSync(join(dir, 'asks', file), 'utf8'));
  assert.equal(ask.heading, 'review needs a decision');
  assert.deepEqual(ask.questions, qs);
  writeFileSync(join(dir, 'answers', file), JSON.stringify({ decision: 'approve', note: null }));
  assert.deepEqual(await asked, { decision: 'approve', note: null });
  assert.deepEqual(readdirSync(join(dir, 'asks')), []);
  assert.deepEqual(readdirSync(join(dir, 'answers')), []);
});

test('the first answer wins and withdraws the other; an abort withdraws both', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  const terminal = async () => ({ decision: 'approve' });
  assert.deepEqual(await either(terminal, pageAnswerer(dir))(qs, new AbortController().signal), { decision: 'approve' });
  await until(() => readdirSync(join(dir, 'asks')).length === 0);
  assert.deepEqual(readdirSync(join(dir, 'asks')), []);

  const ab = new AbortController();
  const never = (_q: Question[], s: AbortSignal) => new Promise<never>((_, no) => s.addEventListener('abort', () => no(s.reason)));
  const asked = either(never, pageAnswerer(dir))(qs, ab.signal);
  ab.abort(new Error('stopping'));
  await assert.rejects(asked, /stopping/);
});

test('an answer the page wrote just before the question is taken down is handed on, not dropped; a half one is not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  for (const [text, kept] of [[JSON.stringify({ decision: 'approve', note: null }), true], ['{"decision":', false]] as const) {
    const ab = new AbortController();
    const asked = pageAnswerer(dir)(qs, ab.signal);
    const [file] = readdirSync(join(dir, 'asks'));
    writeFileSync(join(dir, 'answers', file), text); // before the page answerer's next look
    ab.abort(new Error('parked'));
    if (kept) assert.deepEqual(await asked, { decision: 'approve', note: null });
    else await assert.rejects(asked, /parked/);
    assert.deepEqual([readdirSync(join(dir, 'asks')), readdirSync(join(dir, 'answers'))], [[], []]);
  }
});

test('a stop file from the page stops the flow once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  let stops = 0;
  const unwatch = watchStop(dir, { stop: () => stops++ });
  writeFileSync(join(dir, 'stop'), '');
  await until(() => stops > 0);
  unwatch();
  assert.equal(stops, 1);
  assert.equal(existsSync(join(dir, 'stop')), false);
});

test('a live app keeps the run going: no stop while the app pid is alive', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  let stops = 0;
  // process.pid is alive; pid 1 is alive too, and answers EPERM when we aren't root (not Windows, where it may not exist)
  const pids = process.platform === 'win32' ? [process.pid] : [process.pid, 1];
  const unwatch = pids.map((pid) => watchStop(dir, { stop: () => stops++ }, pid));
  await new Promise((r) => setTimeout(r, 1000)); // two or three polls
  unwatch.forEach((u) => u());
  assert.equal(stops, 0);
});

test('a stops/<id> file stops that run once; the stop file still stops the flow', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  const runs: number[] = [];
  let all = 0;
  const unwatch = watchStop(dir, { stop: () => all++, run: (id) => runs.push(id) });
  mkdirSync(join(dir, 'stops'));
  writeFileSync(join(dir, 'stops', '3'), '');
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(runs, [3]);
  assert.equal(existsSync(join(dir, 'stops', '3')), false);
  writeFileSync(join(dir, 'stop'), '');
  await new Promise((r) => setTimeout(r, 900));
  unwatch();
  assert.equal(all, 1);
});

test('a pause file calls on.pause once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  let pauses = 0;
  const unwatch = watchStop(dir, { stop: () => assert.fail('no stop'), pause: () => pauses++ });
  writeFileSync(join(dir, 'pause'), '');
  await until(() => pauses > 0);
  await new Promise((r) => setTimeout(r, 900));
  unwatch();
  assert.equal(pauses, 1);
  assert.equal(existsSync(join(dir, 'pause')), false);
});

test("a file call the watch can't make is tried again at the next poll, and never crashes the host", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  let pauses = 0;
  const runs: number[] = [];
  // a `pause` that can't be removed (a folder here; on Windows, a file a scan holds) and a `stops` that can't be read
  mkdirSync(join(dir, 'pause'));
  writeFileSync(join(dir, 'pause', 'x'), '');
  writeFileSync(join(dir, 'stops'), '');
  const unwatch = watchStop(dir, { stop: () => assert.fail('no stop'), pause: () => pauses++, run: (id) => runs.push(id) });
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(pauses, 0, 'a pause it could not take is not acted on, or it would be again at every poll');
  rmSync(join(dir, 'pause'), { recursive: true });
  rmSync(join(dir, 'stops'));
  writeFileSync(join(dir, 'pause'), '');
  await until(() => pauses > 0);
  unwatch();
  assert.equal(pauses, 1);
});

test('the watch leaves files the page wrote before it started; clearStops removes what a crashed host left', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  writeFileSync(join(dir, 'pause'), ''); // a Pause clicked as soon as host.json appeared, before the watch began
  let pauses = 0;
  const unwatch = watchStop(dir, { stop: () => assert.fail('no stop'), pause: () => pauses++ });
  await until(() => pauses > 0);
  unwatch();
  for (const f of ['pause', 'stop']) writeFileSync(join(dir, f), '');
  mkdirSync(join(dir, 'stops'));
  writeFileSync(join(dir, 'stops', '1'), '');
  clearStops(dir);
  assert.deepEqual(readdirSync(dir), []);
});

test('a callback that throws is reported to warn, and the watch goes on: the host does not die in its timer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-page-'));
  const warned: string[] = [];
  let stops = 0;
  const unwatch = watchStop(dir, {
    stop: () => stops++,
    pause: () => {
      throw new Error('EPERM: rename host.json');
    },
    warn: (e) => warned.push(String((e as Error).message)),
  });
  writeFileSync(join(dir, 'pause'), '');
  await until(() => warned.length > 0);
  writeFileSync(join(dir, 'stop'), '');
  await until(() => stops > 0);
  unwatch();
  assert.deepEqual(warned, ['EPERM: rename host.json']);
  assert.equal(stops, 1);
});
