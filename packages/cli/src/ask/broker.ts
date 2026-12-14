/**
 * The lr-run-agent end of the ask protocol: listens on the run's Unix socket,
 * asks one batch at a time (first in, first out), and replies to the shim.
 * The worker broker will speak the same protocol later.
 *
 * See docs/Lamproom/Human In The Loop/Ask User MCP Server.md.
 */
import { mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import type { AddressInfo, Socket } from 'node:net';
import type { Answers, AskReply, AskRequest, Question } from '@lamproom/core';

/**
 * A fresh folder for one run. Short and real: a Unix socket path is limited to about 104 characters, and /tmp is a
 * link on macOS, so POSIX keeps /tmp. Windows has no /tmp, and its ask address is a pipe, which has no length limit.
 */
export function runTemp(prefix: string, platform: NodeJS.Platform = process.platform): string {
  return realpathSync(mkdtempSync(join(platform === 'win32' ? tmpdir() : '/tmp', prefix)));
}

/** Where the run's ask broker listens: a Unix socket in `dir`, or on Windows a named pipe named after `dir`. */
export function askAddress(dir: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `\\\\.\\pipe\\${win32.basename(dir)}` : join(dir, 'ask.sock');
}

/** Answers one batch; rejects with an error named 'ExitPromptError' when the owner pressed Ctrl+C. Must stop when `signal` aborts. */
export type Answerer = (questions: Question[], signal: AbortSignal) => Promise<Answers>;

export interface BrokerEvents {
  /** A batch arrived; `batch` numbers it within the run. It is shown at once, or queued behind the one on screen. */
  onQuestion(questions: Question[], batch: number): void;
  onAnswer(answers: Answers, batch: number): void;
  /** The batch's connection closed, or the broker closed, before it was answered; `shown` is false while it was queued. */
  onWithdrawn(batch: number, shown: boolean): void;
  /** No batch on screen or queued any more. */
  onDone(): void;
  /** The answerer reported Ctrl+C. A listener may park the batch there and then: it then gets the park reply. */
  onInterrupt(): void;
  /**
   * The batch was parked, on screen or queued: its question taken down, its agent told to save its place. `answers`: an
   * answer that came for the batch on screen just as it was taken down, which the agent never gets.
   */
  onParked(batch: number, answers?: Answers): void;
  /** The batch got an error in place of an answer: the answerer failed, or Ctrl+C stopped it. */
  onFailed(batch: number): void;
}

/** Tells an agent no one has answered yet: it saves its place and ends its turn. */
export type ParkReply = Extract<AskReply, { status: 'no_answer_yet' }>;

interface Job {
  id: number;
  questions: Question[];
  conn: Socket;
  abort: AbortController;
  parked?: true;
}

/**
 * `listen`: a Unix socket path, or TCP on 127.0.0.1 for a shim in a container (a socket cannot cross Docker
 * Desktop's VM); a TCP broker answers only requests carrying `token`, since any local process can connect.
 * `port` is the TCP port it took.
 */
export async function startBroker(
  listen: string | { token: string },
  answer: Answerer,
  events: BrokerEvents,
): Promise<{ close(): Promise<void>; park(reply: ParkReply): Question[] | undefined; port?: number }> {
  const token = typeof listen === 'string' ? undefined : listen.token;
  const queue: Job[] = [];
  const conns = new Set<Socket>();
  let current: Job | undefined;
  let current$: Promise<void> | undefined;
  let batches = 0;
  /** Once parked, every batch gets this reply: no one is there to answer it. */
  let parked: ParkReply | undefined;

  const reply = (conn: Socket, r: AskReply) => {
    if (!conn.destroyed) conn.end(JSON.stringify(r) + '\n');
  };

  /** Drop a queued job, or abort the one on screen (which then reports itself withdrawn). */
  const withdraw = (job: Job) => {
    const i = queue.indexOf(job);
    if (i !== -1) {
      queue.splice(i, 1);
      events.onWithdrawn(job.id, false);
    } else if (job === current) {
      job.abort.abort();
    }
  };

  const next = () => {
    if (current) return;
    const job = queue.shift();
    if (!job) return;
    current = job;
    current$ = (async () => {
      try {
        const answers = await answer(job.questions, job.abort.signal);
        if (job.parked) {
          events.onParked(job.id, answers);
          reply(job.conn, parked!);
        } else if (job.abort.signal.aborted) events.onWithdrawn(job.id, true);
        else {
          events.onAnswer(answers, job.id);
          reply(job.conn, { answers });
        }
      } catch (e) {
        const ctrlC = (e as Error).name === 'ExitPromptError';
        if (ctrlC && !job.parked && !job.abort.signal.aborted) events.onInterrupt(); // which may park this batch, as a Stop would
        if (job.parked) {
          events.onParked(job.id);
          reply(job.conn, parked!);
        } else if (job.abort.signal.aborted) events.onWithdrawn(job.id, true);
        else {
          events.onFailed(job.id);
          reply(job.conn, { error: ctrlC ? 'stopped' : e instanceof Error ? e.message : String(e) });
        }
      } finally {
        current = undefined;
        if (!queue.length) events.onDone();
        next();
      }
    })();
  };

  const server = createServer((conn) => {
    conns.add(conn);
    let buf = '';
    let job: Job | undefined;
    conn.on('data', (d) => {
      if (job) return;
      buf += d;
      const end = buf.indexOf('\n');
      if (end === -1) return;
      let request: AskRequest;
      try {
        request = JSON.parse(buf.slice(0, end)) as AskRequest;
        if (token !== undefined && (request as { token?: unknown }).token !== token) return void conn.destroy();
        if (!Array.isArray(request.questions)) throw new Error('no questions');
      } catch (e) {
        return reply(conn, { error: `bad request: ${(e as Error).message}` });
      }
      if (parked) return reply(conn, parked);
      job = { id: ++batches, questions: request.questions, conn, abort: new AbortController() };
      // Logged on arrival, so a batch withdrawn while it waits in the queue is still on record.
      events.onQuestion(job.questions, job.id);
      queue.push(job);
      next();
    });
    conn.on('close', () => {
      conns.delete(conn);
      if (job) withdraw(job);
    });
    conn.on('error', () => {}); // a dropped shim surfaces as 'close'
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    if (typeof listen === 'string') server.listen(listen, resolve);
    else server.listen(0, '127.0.0.1', resolve);
  });

  return {
    ...(token !== undefined && { port: (server.address() as AddressInfo).port }),
    /**
     * Replies `reply` to every batch, now and later, in place of an answer; returns the questions of the batch on screen
     * and those queued behind it, as one batch for the resume to ask.
     */
    park(reply$: ParkReply) {
      parked = reply$;
      const waiting = queue.splice(0);
      for (const job of waiting) {
        reply(job.conn, reply$);
        events.onParked(job.id);
      }
      if (!current) return undefined;
      current.parked = true;
      current.abort.abort();
      // An id is unique within its batch only: one that repeats an earlier one is numbered.
      const ids = new Set<string>();
      return [current, ...waiting].flatMap((job) => job.questions).map((q) => {
        let id = q.id;
        for (let n = 2; ids.has(id); n++) id = `${q.id}-${n}`;
        ids.add(id);
        return id === q.id ? q : { ...q, id };
      });
    },
    async close() {
      for (const job of [...queue]) withdraw(job);
      if (current) withdraw(current);
      await current$;
      for (const c of conns) c.destroy();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
