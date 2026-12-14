import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { guardQueue, openRunQueue } from '../src/run-queue.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'lr-queue-'));
const at = (run: number, runDir = '/runs/a') => ({ runDir, run });
const up = { alive: () => true };

test('claim gives a slot while fewer than the cap run, and keeps the rest in line', () => {
  const q = openRunQueue(dir(), { pid: 1, ...up });
  for (const n of [1, 2, 3]) q.enqueue(at(n));
  assert.deepEqual([1, 2, 3].map((n) => q.claim(at(n), 2)), [true, true, false]);
  q.release(at(1));
  assert.equal(q.claim(at(3), 2), true);
});

test('the line is first come, first served across hosts', () => {
  const d = dir();
  const a = openRunQueue(d, { pid: 1, ...up });
  const b = openRunQueue(d, { pid: 2, ...up });
  a.enqueue(at(1, '/a'));
  b.enqueue(at(1, '/b'));
  a.enqueue(at(2, '/a'));
  assert.equal(a.claim(at(1, '/a'), 1), true);
  a.release(at(1, '/a'));
  assert.equal(a.claim(at(2, '/a'), 1), false);
  assert.equal(b.claim(at(1, '/b'), 1), true);
});

test('a host that has gone gives up its places and its slots', () => {
  const d = dir();
  let goneUp = true;
  const gone = openRunQueue(d, { pid: 11, ...up });
  const here = openRunQueue(d, { pid: 12, alive: (pid) => pid !== 11 || goneUp });
  gone.enqueue(at(1, '/gone'));
  gone.claim(at(1, '/gone'), 1);
  here.enqueue(at(1, '/here'));
  assert.equal(here.claim(at(1, '/here'), 1), false);
  goneUp = false;
  assert.equal(here.claim(at(1, '/here'), 1), true);
});

test('a cap lowered below the runs going starts nothing until enough have ended', () => {
  const q = openRunQueue(dir(), { pid: 1, ...up });
  for (const n of [1, 2, 3]) q.enqueue(at(n));
  q.claim(at(1), 3);
  q.claim(at(2), 3);
  assert.equal(q.claim(at(3), 1), false);
  q.release(at(1));
  assert.equal(q.claim(at(3), 1), false);
  q.release(at(2));
  assert.equal(q.claim(at(3), 1), true);
});

test('a cap of 0 is no limit, and releaseAll frees only this host', () => {
  const d = dir();
  const a = openRunQueue(d, { pid: 1, ...up });
  const b = openRunQueue(d, { pid: 2, ...up });
  for (const n of [1, 2, 3, 4, 5]) a.enqueue(at(n));
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => a.claim(at(n), 0)), [true, true, true, true, true]);
  b.enqueue(at(1, '/b'));
  assert.equal(b.claim(at(1, '/b'), 5), false); // five run, the cap is 5
  a.releaseAll();
  assert.equal(b.claim(at(1, '/b'), 5), true);
  b.enqueue(at(2, '/b'));
  assert.equal(b.claim(at(2, '/b'), 1), false); // b's own slot is still held
});

test('joining again keeps the place; a host resumed over a dead one takes its row', () => {
  const d = dir();
  let deadUp = true;
  const old = openRunQueue(d, { pid: 21, ...up });
  const q = openRunQueue(d, { pid: 22, alive: (pid) => pid !== 21 || deadUp });
  old.enqueue(at(1, '/old'));
  q.enqueue(at(1));
  q.enqueue(at(2));
  q.enqueue(at(1)); // again: still ahead of run 2
  assert.equal(q.claim(at(2), 1), false);
  old.release(at(1, '/old'));
  assert.equal(q.claim(at(1), 1), true);
  // the same run, enqueued by a host that was killed, then resumed by another
  const killed = openRunQueue(d, { pid: 23, alive: () => true });
  killed.enqueue(at(9, '/r'));
  deadUp = false;
  const resumed = openRunQueue(d, { pid: 24, alive: (pid) => pid !== 23 });
  resumed.enqueue(at(9, '/r'));
  q.release(at(1));
  assert.equal(resumed.claim(at(9, '/r'), 1), false); // run 2 is ahead of it
  assert.equal(q.claim(at(2), 1), true);
  q.release(at(2));
  assert.equal(resumed.claim(at(9, '/r'), 1), true); // its row was swept with the dead host's, and it joined the line again
});

/**
 * A host in its own process, as each lr-run-flow is: opens the queue with the real pid check and says `ready`, claims
 * the last slot for its run at the start time it is sent, prints what it got, and lives on until its stdin ends.
 */
const host = (data: string, runDir: string) => `import { openRunQueue } from ${JSON.stringify(new URL('../src/run-queue.ts', import.meta.url).href)};
const q = openRunQueue(${JSON.stringify(data)});
console.log('ready');
process.stdin.once('data', (start) => {
  while (Date.now() < Number(start)); // both claim at the same moment
  console.log(q.claim({ runDir: ${JSON.stringify(runDir)}, run: 1 }, 1));
});`;

test('two processes claiming the last slot: exactly one gets it', { timeout: 60_000 }, async () => {
  for (let round = 1; round <= 10; round++) {
    const d = dir();
    openRunQueue(d); // the database exists before any run, as the app made it: the round races the claim, not the first open
    const hosts = ['/runs/a', '/runs/b'].map((runDir) => {
      const c = spawn(process.execPath, ['--input-type=module', '-e', host(d, runDir)], { stdio: ['pipe', 'pipe', 'inherit'] });
      const lines = createInterface({ input: c.stdout })[Symbol.asyncIterator]();
      return { c, closed: new Promise((r) => c.on('close', r)), line: async () => (await lines.next()).value as string | undefined };
    });
    try {
      assert.deepEqual(await Promise.all(hosts.map((h) => h.line())), ['ready', 'ready'], `round ${round}`);
      const start = Date.now() + 50;
      for (const h of hosts) h.c.stdin.write(`${start}\n`);
      assert.deepEqual((await Promise.all(hosts.map((h) => h.line()))).sort(), ['false', 'true'], `round ${round}`);
    } finally {
      for (const h of hosts) h.c.stdin.end(); // the winner held its slot until both had answered: one that exits would be swept
      await Promise.all(hosts.map((h) => h.closed));
    }
  }
});

test('a queue call that throws mid-run is warned of once and the run carries on: a claim then lets the run go', () => {
  const busy = () => {
    throw new Error('database is locked\nmore');
  };
  const warned: string[] = [];
  const q = guardQueue({ enqueue: busy, claim: busy, release: busy, releaseAll: busy }, (why) => warned.push(why));
  q.enqueue(at(1));
  assert.equal(q.claim(at(1), 1), true);
  q.release(at(1));
  q.releaseAll();
  assert.deepEqual(warned, ['database is locked']);
  // a queue that works is passed through
  const real = guardQueue(openRunQueue(dir(), { pid: 1, ...up }), () => assert.fail('no warning'));
  real.enqueue(at(1));
  real.enqueue(at(2));
  assert.deepEqual([real.claim(at(1), 1), real.claim(at(2), 1)], [true, false]);
});
