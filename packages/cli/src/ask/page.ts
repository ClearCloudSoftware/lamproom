/**
 * lr-run-flow's page channel (`--page`): what the terminal would ask is also written to `<runDir>/asks/<id>.json`,
 * and the runs page answers by writing `<runDir>/answers/<id>.json`. The first answer, terminal or page, wins.
 * A page writing `<runDir>/stop` asks the flow to stop, as one Ctrl+C would; `<runDir>/stops/<run id>`, that one run.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { checkQuestions } from '../../../core/src/hitl/question.ts';
import type { Answers, Question } from '../../../core/src/hitl/question.ts';

const POLL_MS = 400;
let next = 0;

/** A batch of questions as lr-run-flow asks it; the page and memory check what they read through it. */
export const QuestionsSchema = z
  .array(
    z.object({
      id: z.string(),
      prompt: z.string(),
      help: z.string().optional(),
      kind: z.enum(['yes_no', 'single_select', 'multi_select', 'text', 'number']),
      options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
      required: z.boolean().optional(),
    }),
  )
  .refine((qs) => !qs.length || checkQuestions(qs) === undefined); // ids once, prompts set, selects with options
/** The kinds whose answers are one of the asker's own options; a typed answer can be anything (a token, a password). */
export const CHOICES: ReadonlySet<Question['kind']> = new Set(['yes_no', 'single_select', 'multi_select']);

/** An ask as the page reads it: `heading` says who asks (a step's gate, or a step's agent). */
export interface PageAsk { id: string; heading: string; questions: Question[]; at: string }

/** Every required question has an answer: the page's file is taken as written only then. */
const complete = (questions: Question[], a: unknown): a is Answers =>
  typeof a === 'object' && a !== null && questions.every((q) => q.required === false || (a as Record<string, unknown>)[q.id] != null);

export function pageAnswerer(runDir: string) {
  return (questions: Question[], signal: AbortSignal, heading = ''): Promise<Answers> => {
    const id = `${Date.now()}-${next++}`;
    const ask = join(runDir, 'asks', `${id}.json`);
    const answer = join(runDir, 'answers', `${id}.json`);
    mkdirSync(join(runDir, 'asks'), { recursive: true });
    mkdirSync(join(runDir, 'answers'), { recursive: true });
    writeFileSync(ask, JSON.stringify({ id, heading, questions, at: new Date().toISOString() } satisfies PageAsk));
    return new Promise<Answers>((resolve, reject) => {
      const done = () => {
        clearInterval(timer);
        signal.removeEventListener('abort', aborted);
        rmSync(ask, { force: true });
        rmSync(answer, { force: true });
      };
      const read = (): unknown => {
        try {
          return JSON.parse(readFileSync(answer, 'utf8'));
        } catch {
          return undefined; // none, or still being written
        }
      };
      // An answer the page wrote just as the question was taken down (the run parked) is handed on, not dropped.
      const aborted = () => {
        const late = read();
        done();
        if (complete(questions, late)) resolve(late);
        else reject(signal.reason);
      };
      const timer = setInterval(() => {
        if (!existsSync(answer)) return;
        const a = read();
        if (a === undefined) return; // still being written
        done();
        if (complete(questions, a)) resolve(a);
        else reject(new Error('the page sent an incomplete answer'));
      }, POLL_MS);
      if (signal.aborted) aborted();
      else signal.addEventListener('abort', aborted);
    });
  };
}

/** Asks both; the first answer wins and withdraws the other. One that fails on its own leaves the other asking. */
export function either(a: (q: Question[], s: AbortSignal, h?: string) => Promise<Answers>, b: (q: Question[], s: AbortSignal, h?: string) => Promise<Answers>) {
  return (questions: Question[], signal: AbortSignal, heading?: string): Promise<Answers> => {
    const both = new AbortController();
    const stop = () => both.abort(signal.reason);
    signal.addEventListener('abort', stop);
    return Promise.any([a(questions, both.signal, heading), b(questions, both.signal, heading)])
      .catch((e: AggregateError) => {
        throw signal.aborted ? signal.reason : e.errors.find((x) => (x as Error)?.name === 'ExitPromptError') ?? e.errors[0];
      })
      .finally(() => {
        signal.removeEventListener('abort', stop);
        both.abort();
      });
  };
}

/** The pid of the desktop app that started this run (`LAMPROOM_APP_PID`, set by the desktop shell); undefined for a run started anywhere else. */
export function appPidOf(): number | undefined {
  const pid = Number(process.env.LAMPROOM_APP_PID);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
}

/**
 * Removes the stop, pause and `stops/` files a host that crashed left behind, so they cannot hit the run that resumes.
 * A resume calls it before it names its host, so a Pause the page writes once it sees the host is never removed.
 */
export function clearStops(runDir: string): void {
  for (const f of ['stop', 'pause', 'stops']) rmSync(join(runDir, f), { recursive: true, force: true });
}

/** Removes `path`; false when it can't (on Windows, a file another process holds open): the next poll tries again. */
function took(path: string): boolean {
  try {
    rmSync(path, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Calls `on.stop` once `<runDir>/stop` appears (the file is taken away), and once when the app that started the run
 * (`appPidOf`) is gone; calls `on.run(id)` for each `<runDir>/stops/<id>` that appears (also taken away); calls
 * `on.pause` once `<runDir>/pause` appears (taken away too). A file is acted on only once it is taken away; a file call
 * that fails is tried again at the next poll, never thrown from the timer; a callback that throws is passed to `on.warn`
 * and the watch goes on. What a crashed host left is `clearStops`'s.
 * `file`: the stop file, when it is not `<runDir>/stop` (a preview's `<state>.stop`).
 * Returns the function that stops watching.
 */
export function watchStop(runDir: string, on: { stop(): void; pause?(): void; run?(id: number): void; warn?(e: unknown): void }, appPid = appPidOf(), file = join(runDir, 'stop')): () => void {
  const stops = join(runDir, 'stops');
  const pause = join(runDir, 'pause');
  const safely = (f: () => void) => {
    try {
      f();
    } catch (e) {
      on.warn?.(e); // thrown from this timer it would end the host, with the file already taken away
    }
  };
  const timer = setInterval(() => {
    if (appPid && !alive(appPid)) {
      appPid = undefined; // ponytail: a 400 ms poll; a reused pid keeps the run going until its own end or a Stop
      safely(on.stop);
    }
    let names: string[] = [];
    try {
      if (existsSync(stops)) names = readdirSync(stops);
    } catch {
      // unreadable now: the next poll
    }
    for (const name of names) if (/^[1-9]\d*$/.test(name) && took(join(stops, name))) safely(() => on.run?.(Number(name)));
    if (existsSync(pause) && took(pause)) safely(() => on.pause?.());
    if (existsSync(file) && took(file)) safely(on.stop);
  }, POLL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** False only when the process is gone; `EPERM` means it exists but isn't ours. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
