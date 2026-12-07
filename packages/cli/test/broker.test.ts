import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { askBroker } from '@lamproom/ask-user';
import type { Answers, Question } from '@lamproom/core';
import { askAddress, runTemp, startBroker } from '../src/ask/broker.ts';
import type { Answerer, BrokerEvents } from '../src/ask/broker.ts';

/** Temp folders made by this file's tests, removed once they are done. */
const temps: string[] = [];
after(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));
function tempDir(prefix: string) {
  const dir = mkdtempSync(prefix);
  temps.push(dir);
  return dir;
}

const q = (id: string): Question => ({ id, prompt: `${id}?`, kind: 'text' });
const sock = () => join(tempDir('/tmp/lr-'), 'ask.sock');

/** Events recorded in order, by name. */
function recorder() {
  const seen: string[] = [];
  const events: BrokerEvents = {
    onQuestion: (qs, batch) => seen.push(`question:${batch}:${qs.map((x) => x.id).join(',')}`),
    onAnswer: (_a, batch) => seen.push(`answer:${batch}`),
    onWithdrawn: (batch, shown) => seen.push(`withdrawn:${batch}:${shown ? 'shown' : 'queued'}`),
    onDone: () => seen.push('done'),
    onInterrupt: () => seen.push('interrupt'),
    onParked: (batch) => seen.push(`parked:${batch}`),
    onFailed: (batch) => seen.push(`failed:${batch}`),
  };
  return { seen, events };
}

/** Resolves once `cond` holds, polling briefly. */
async function until(cond: () => boolean) {
  while (!cond()) await new Promise((r) => setTimeout(r, 5));
}

test('a request is answered by the answerer', async () => {
  const path = sock();
  const { seen, events } = recorder();
  const broker = await startBroker(path, async () => ({ a: 'x' }), events);
  assert.deepEqual(await askBroker(path, { questions: [q('a')] }), { answers: { a: 'x' } });
  await until(() => seen.includes('done'));
  assert.deepEqual(seen, ['question:1:a', 'answer:1', 'done']);
  await broker.close();
});

test('two requests at once are answered one after the other', async () => {
  const path = sock();
  const log: string[] = [];
  const answer: Answerer = async (qs) => {
    log.push(`start ${qs[0].id}`);
    await new Promise((r) => setTimeout(r, 20));
    log.push(`end ${qs[0].id}`);
    return { [qs[0].id]: qs[0].id.toUpperCase() } as Answers;
  };
  const broker = await startBroker(path, answer, recorder().events);
  const [a, b] = await Promise.all([askBroker(path, { questions: [q('a')] }), askBroker(path, { questions: [q('b')] })]);
  assert.deepEqual([a, b], [{ answers: { a: 'A' } }, { answers: { b: 'B' } }]);
  assert.equal(log.length, 4);
  assert.ok(log[1].startsWith('end') && log[2].startsWith('start'), log.join(' | '));
  await broker.close();
});

test('a dropped connection withdraws its question and aborts the prompt', async () => {
  const path = sock();
  const { seen, events } = recorder();
  let signal: AbortSignal | undefined;
  const answer: Answerer = (_qs, s) =>
    new Promise((_r, reject) => {
      signal = s;
      s.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const broker = await startBroker(path, answer, events);
  const conn = createConnection(path, () => conn.write(JSON.stringify({ questions: [q('a')] }) + '\n'));
  await until(() => signal !== undefined);
  conn.destroy();
  await until(() => seen.includes('withdrawn:1:shown'));
  assert.equal(signal!.aborted, true);
  await broker.close();
});

test('a queued batch is reported when it arrives, and its withdrawal names it', async () => {
  const path = sock();
  const { seen, events } = recorder();
  let release!: () => void;
  const first = new Promise<void>((r) => (release = r));
  const broker = await startBroker(path, async (qs) => (await first, { [qs[0].id]: 'x' }), events);
  const answered = askBroker(path, { questions: [q('a')] });
  await until(() => seen.includes('question:1:a'));
  const conn = createConnection(path, () => conn.write(JSON.stringify({ questions: [q('b')] }) + '\n'));
  await until(() => seen.includes('question:2:b'));
  conn.destroy();
  await until(() => seen.includes('withdrawn:2:queued'));
  release();
  assert.deepEqual(await answered, { answers: { a: 'x' } });
  await until(() => seen.includes('done'));
  assert.deepEqual(seen, ['question:1:a', 'question:2:b', 'withdrawn:2:queued', 'answer:1', 'done']);
  await broker.close();
});

test('close() withdraws a question on screen', async () => {
  const path = sock();
  const { seen, events } = recorder();
  let signal: AbortSignal | undefined;
  const answer: Answerer = (_qs, s) =>
    new Promise((_r, reject) => {
      signal = s;
      s.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const broker = await startBroker(path, answer, events);
  askBroker(path, { questions: [q('a')] }).catch(() => {});
  await until(() => signal !== undefined);
  await broker.close();
  assert.ok(seen.includes('withdrawn:1:shown'));
  assert.equal(signal!.aborted, true);
});

test('Ctrl+C in the prompt interrupts the run', async () => {
  const path = sock();
  const { seen, events } = recorder();
  const broker = await startBroker(path, async () => Promise.reject(Object.assign(new Error('x'), { name: 'ExitPromptError' })), events);
  assert.deepEqual(await askBroker(path, { questions: [q('a')] }), { error: 'stopped' });
  await until(() => seen.includes('done'));
  assert.deepEqual(seen, ['question:1:a', 'interrupt', 'failed:1', 'done']);
  await broker.close();
});

test('an answerer failure becomes an error reply, and the batch is reported failed', async () => {
  const path = sock();
  const { seen, events } = recorder();
  const broker = await startBroker(path, async () => Promise.reject(new Error('No one can answer questions in this run.')), events);
  assert.deepEqual(await askBroker(path, { questions: [q('a')] }), { error: 'No one can answer questions in this run.' });
  await until(() => seen.includes('done'));
  assert.deepEqual(seen, ['question:1:a', 'failed:1', 'done']);
  await broker.close();
});

test('a malformed request gets an error reply', async () => {
  const path = sock();
  const broker = await startBroker(path, async () => ({}), recorder().events);
  const reply = await new Promise<string>((resolve) => {
    const conn = createConnection(path, () => conn.write('not json\n'));
    let buf = '';
    conn.on('data', (d) => (buf += d));
    conn.on('close', () => resolve(buf));
  });
  assert.ok('error' in JSON.parse(reply));
  await broker.close();
});

test('a TCP broker answers a request with its token and drops one without', async () => {
  const { events } = recorder();
  const broker = await startBroker({ token: 'secret' }, async () => ({ a: 'yes' }), events);
  try {
    assert.ok(broker.port);
    const addr = `127.0.0.1:${broker.port}`;
    process.env.LAMPROOM_ASK_TOKEN = 'secret';
    assert.deepEqual(await askBroker(addr, { questions: [q('a')] }), { answers: { a: 'yes' } });
    process.env.LAMPROOM_ASK_TOKEN = 'wrong';
    await assert.rejects(askBroker(addr, { questions: [q('a')] }), /closed without answering/);
  } finally {
    delete process.env.LAMPROOM_ASK_TOKEN;
    await broker.close();
  }
});

const NO_ANSWER = { status: 'no_answer_yet', instruction: 'Write your notes.' } as const;

test('park answers the batch on screen and every queued one with no_answer_yet, and returns all their questions as one batch', async () => {
  const path = sock();
  const { seen, events } = recorder();
  let signal: AbortSignal | undefined;
  const answer: Answerer = (_qs, s) =>
    new Promise((_r, reject) => {
      signal = s;
      s.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const broker = await startBroker(path, answer, events);
  const first = askBroker(path, { questions: [q('a')] });
  await until(() => signal !== undefined);
  const second = askBroker(path, { questions: [q('b'), q('a')] }); // an id is unique within its batch only
  await until(() => seen.includes('question:2:b,a'));
  assert.deepEqual(broker.park(NO_ANSWER), [q('a'), q('b'), { ...q('a'), id: 'a-2' }]);
  assert.deepEqual(await Promise.all([first, second]), [NO_ANSWER, NO_ANSWER]);
  assert.equal(signal!.aborted, true);
  await until(() => seen.includes('done'));
  assert.ok(seen.includes('parked:1') && seen.includes('parked:2'), seen.join(' '));
  assert.ok(!seen.some((e) => e.startsWith('withdrawn')), seen.join(' '));
  await broker.close();
});

test('Ctrl+C whose interrupt parks the run gets its batch the park reply, as a Stop would', async () => {
  const path = sock();
  const { seen, events } = recorder();
  const broker: Awaited<ReturnType<typeof startBroker>> = await startBroker(path, async () => Promise.reject(Object.assign(new Error('x'), { name: 'ExitPromptError' })), {
    ...events,
    onInterrupt: () => void broker.park(NO_ANSWER), // as lr-run-flow's first Ctrl+C: an agent waiting on a question parks
  });
  assert.deepEqual(await askBroker(path, { questions: [q('a')] }), NO_ANSWER);
  await until(() => seen.includes('done'));
  assert.deepEqual(seen, ['question:1:a', 'parked:1', 'done']);
  await broker.close();
});

test('after park, a new batch gets the same reply at once', async () => {
  const path = sock();
  const { seen, events } = recorder();
  let asked = 0;
  const broker = await startBroker(path, async () => (asked++, {}), events);
  assert.equal(broker.park(NO_ANSWER), undefined);
  assert.deepEqual(await askBroker(path, { questions: [q('a')] }), NO_ANSWER);
  assert.equal(asked, 0);
  await broker.close();
  assert.deepEqual(seen, []);
});

test('runTemp keeps /tmp on POSIX and uses the temp folder on Windows', () => {
  const posix = runTemp('lr-', 'darwin');
  const win = runTemp('lr-', 'win32');
  temps.push(posix, win);
  assert.ok(posix.startsWith(realpathSync('/tmp')));
  assert.ok(win.startsWith(realpathSync(tmpdir())));
});

test('askAddress is a named pipe on Windows and ask.sock elsewhere', () => {
  assert.equal(askAddress('C:\\Users\\a\\AppData\\Local\\Temp\\lr-Ab12Cd', 'win32'), '\\\\.\\pipe\\lr-Ab12Cd');
  assert.equal(askAddress('/tmp/lr-x', 'darwin'), '/tmp/lr-x/ask.sock');
});
