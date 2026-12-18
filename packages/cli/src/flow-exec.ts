/**
 * One run of one flow step: a shell command or an agent session. Each ends
 * with a RunEnd for the engine and never rejects.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { DOCKER_HOST_NAME, endWithProcess, killTree, posixShell } from '@lamproom/adapters';
import { SHIM_ENTRY } from '@lamproom/ask-user';
import { fingerprint, ZERO_USAGE } from '@lamproom/core';
import type { AgentProvider, AgentRun, AnswerValue, Answers, ApprovalCall, ExecHost, NormalizedEvent, Outcome, Parked, PlanWindow, PromptParts, Question, RunCommand, RunEnd, RunResult, RunSpec } from '@lamproom/core';
import { askAddress, runTemp, startBroker } from './ask/broker.ts';
import { APP_CHECK, appCheckCommand, inside } from './flow-config.ts';
import type { ManualStep, ShellStep } from './flow-config.ts';
import type { Answerer } from './ask/broker.ts';
import type { Adapter, RunConfig } from './config.ts';
import { choicesOf } from './memory.ts';
import type { Choice } from './memory.ts';
import { SECRET_NAME } from './secrets.ts';
import { openLog, streamRun, summaryLines, withAsking, WITHDRAWN, WITHDRAWN_QUEUED } from './run.ts';
import type { Log } from './run.ts';
import { processStart } from './lock.ts';
// processStart lives in lock.ts: the app imports it there, and this file pulls in run.ts, which the app's bundler can't load
export { processStart };
import { DRAFT_MODEL, isLocal } from './settings.ts';

/** How much of a shell step's output its artifact keeps: the end, where failures are. */
export const OUTPUT_TAIL = 20_000;
/** How much of a check's output its run log keeps as `output` lines (characters): every page poll reads the whole log. */
export const OUTPUT_LOGGED = 1_000_000;
const KILL_AFTER_MS = 2000;
/** How long a check's output may still arrive after its shell exits. */
const DRAIN_MS = 200;

/**
 * An agent failure that waiting may cure: a rate limit, an overload, a dropped connection. A number counts as an HTTP
 * status only after "API Error", "HTTP" or "status": OpenCode's "reached the limit of 500 steps" is no server error.
 */
// ponytail: reads the error text, since no adapter classifies its failures yet (Running Agent Work: exit classification is crude)
const TRANSIENT = /rate.?limit|too many requests|overloaded|\b(?:api ?error|http(?:\/[\d.]+)?|status(?:[ _]?code)?)\W{0,3}(?:429|500|502|503|504|529)\b|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network error/i;
export const isTransient = (error: string): boolean => TRANSIENT.test(error);

/**
 * `ended` never rejects. `stop(reason)`: the run ends with `reason` as its error, `stopped` by default.
 * `kill()`: SIGKILL now, for a host that must exit before the run ends.
 * `park()`: true when an agent's question was open and the run now saves its place and ends parked; false otherwise.
 */
export interface StepRun { ended: Promise<StepEnd>; stop(reason?: string): void; kill(): void; park(): boolean }
/** A run's end; a parked one may carry `answers`, given for its question as it parked, which the host resumes it with. */
export type StepEnd = RunEnd & { answers?: Answers };

/** How long an agent's question waits for an answer before the run is parked. */
export const PARK_AFTER_MS = 20 * 60_000;
/** How long a parked agent may take to write its notes and end its turn before it is stopped. */
export const PARK_GRACE_MS = 120_000;

const said = (v: AnswerValue | undefined) => (v == null ? '(no answer)' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));

/** The answers to a parked run's questions, as the run that picks it up is told them. */
export function answersText(questions: Question[], answers: Answers): string {
  return ['Your questions have been answered:', ...questions.map((q) => `- ${q.prompt}: ${said(answers[q.id])}`), 'Carry on where you left off.'].join('\n');
}

/**
 * The prompt of a run that picks up `parked`: a forked `session` has the task already, so it gets the answers and where to
 * write; a fresh run (a replay) gets the whole task, its notes to read, and the answers.
 */
export function resumePrompt(prompt: PromptParts, parked: Parked, answers: Answers, session: boolean, note?: string): PromptParts {
  const text = answersText(parked.questions, answers);
  // A replay's `prompt` already carries the note; a forked session does not, so it is added here.
  if (session) return { preamble: note ? `${text}\n\nA person's note for this attempt: ${note}` : text, inputs: [], outputs: prompt.outputs, closing: prompt.closing };
  return { ...prompt, preamble: `${prompt.preamble}\n\nYou started this step before and stopped to wait for answers. Read your notes in ${parked.notes} first.\n\n${text}` };
}
export interface ExecContext {
  artifactsDir: string;
  logDir: string;
  show(line: string): void;
  now(): Date;
  /**
   * Where steps run; absent, on this machine. `online` for agents, which reach their model APIs; `tmpDir` and
   * `mounts` (read-only) are host folders the process sees at the same paths. `run`: the step run the box is for;
   * behind a docker run's egress proxy its model calls carry that run's tag, so the proxy counts their spend against it.
   */
  sandbox?(o: { online?: boolean; tmpDir?: string; mounts?: string[]; run?: number }): ExecHost;
  /**
   * runtime: opensandbox, where the box does not share this disk: brings these files back from it.
   * Its presence means the box holds Lamproom's own code and reaches lr-run-flow only through a tunnel.
   */
  pull?(files: string[]): Promise<void>;
  /** The `node` Lamproom's own processes in a docker box run on (the ask shim, the app check): a kit box's, not its image's. Absent: `node` from PATH. */
  node?: string;
  // ai steps:
  makeProvider(adapter: Adapter): AgentProvider;
  answer: Answerer;
  /** Trusted runs: asks the owner before an agent's edit or shell command; `signal` withdraws the question. */
  approve?: (call: ApprovalCall, signal: AbortSignal) => Promise<boolean>;
  onInterrupt(): void;
  /** Live agent runs' temp folders, for a host that must exit before their runs end. */
  temps?: Set<string>;
  /** The choices a person made, and a manual step's note: Lamproom's own record of them, which memory is written from. Absent: none kept. */
  keep?(choices: Choice[]): void;
  /** The project's recalled memory for an attempt of `step` (prompt part 7), from its task and prompt; undefined when memory is off. */
  recall?(step: string, query: string): string | undefined;
  /** Keeps the subscription windows a step's agent (`agent`: its provider id) reported; a failure must not fail the run. Absent: not kept. */
  savePlan?(agent: string, windows: PlanWindow[]): void;
  /** Whether the project's memory is on now, so a done run saves its notes. Absent: it is not. */
  remembers?(): boolean;
  /** OpenCode config a step's model needs beyond the step's own (`models.ts`), for where the step runs and its proxy's routes; absent: none. */
  opencodeConfig?(model: string, hostName?: string, routes?: Readonly<Record<string, string>>): Record<string, unknown> | undefined;
}

/** Lamproom's own code an agent box mounts read-only: the shim and the adapters' plugins, and their dependencies (pnpm's links stay inside these two). */
export const LAMPROOM_CODE = ['packages', 'node_modules'].map((d) => join(resolve(SHIM_ENTRY, '../../../..'), d));

export const artifactPath = (artifactsDir: string, type: string): string => join(artifactsDir, `${type}.md`);


/** `env` without names ending in _KEY, _TOKEN, _SECRET or _PASSWORD (any case); `removed` lists them, sorted. */
export function shellEnv(env: NodeJS.ProcessEnv): { env: NodeJS.ProcessEnv; removed: string[] } {
  return {
    // `as`: the app's type check adds Next's required NODE_ENV to ProcessEnv; fromEntries loses it from the type, never from the value.
    env: Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET_NAME.test(k))) as NodeJS.ProcessEnv,
    removed: Object.keys(env).filter((k) => SECRET_NAME.test(k)).sort(),
  };
}

/** `<NNN>-<step>`: the run id, zero-padded, and the step; names the run's files in the log folder. */
const runName = (run: RunCommand) => `${String(run.run).padStart(3, '0')}-${run.step}`;

/** `<logDir>/<NNN>-<step>.jsonl` for one run, with `log(kind, body)` appending a line. */
function runLog(ctx: ExecContext, run: RunCommand) {
  const { fd } = openLog(ctx.logDir, runName(run));
  return {
    log: (kind: string, body: object) => appendFileSync(fd, JSON.stringify({ kind, at: ctx.now().toISOString(), ...body }) + '\n'),
    close: () => closeSync(fd),
  };
}

/** A shell that could not run its command, or that died by a signal: the setup failed, not the work. */
function setupFailure(code: number | null, sig: NodeJS.Signals | null, exec?: ExecHost): string | undefined {
  const sandboxed = !!exec;
  if (sig) return `killed by ${sig}`;
  // docker run's own failure (no image, no daemon): the container never ran. On the host 125 is the check's own.
  if (code === 125 && sandboxed) return 'exit code 125: the sandbox could not start the command';
  // 128 + SIGKILL: something in the check was killed from outside (the OOM killer, a sandbox limit). A container
  // and a shell that ran it in a child both hand on a signal as this code, not as a signal.
  // ponytail: only SIGKILL; 139 (SIGSEGV) and the like are the code under test crashing, which is its fail
  const mb = exec?.profile?.limits?.memoryMb;
  if (code === 137) return `exit code 137: killed by SIGKILL, out of memory most likely${mb ? ` (the sandbox's limit is ${mb} MB; see .lamproom.yaml)` : ''}`;
  if (code === 126) return 'exit code 126: the command cannot run';
  if (code === 127) return 'exit code 127: command not found';
  return undefined;
}

/** The inputs not in the artifacts folder, each said aloud: the step runs without them. */
function missingInputs(run: RunCommand, ctx: ExecContext): string[] {
  const missing = run.inputs.filter((type) => !existsSync(artifactPath(ctx.artifactsDir, type)));
  for (const type of missing) ctx.show(`-- ${run.step}: missing input ${type}; it runs without it`);
  return missing;
}

/**
 * An app step's command, built as it runs from this checkout's app-check and the step's pinned argument, never from the
 * pinned `command`, which names the checkout that started the run. The runner is named by its path in the box when one
 * maps Lamproom's code (`mapPath`), and by its host path when the box mounts the code there (docker) or none runs it.
 * `node`: what runs it (`ExecContext.node`).
 */
export function appStepCommand(step: ShellStep, box?: ExecHost, node?: string): string {
  return step.app && step.appArg !== undefined ? appCheckCommand(box?.mapPath?.(APP_CHECK) ?? APP_CHECK, step.appArg, node) : step.command;
}

/**
 * Runs `command` in `folder`: exit 0 is pass, any other exit a fail, except 126, 127, 137 and a death by a signal,
 * which are setup failures. The output's tail is `produces[0]`'s artifact and the run log's last line.
 * `mounts`: Lamproom's code or other host paths its sandbox shows read-only.
 */
export function execShell(command: string, folder: string, run: RunCommand, produces: string[], ctx: ExecContext, mounts: string[] = []): StepRun {
  let logger: ReturnType<typeof runLog> | undefined;
  try {
    logger = runLog(ctx, run);
    logger.log('start', { command, run });
  } catch (e) {
    logger?.close();
    return { ended: Promise.resolve({ costUsd: 0, error: `cannot set up the run: ${(e as Error).message}` }), stop: () => {}, kill: () => {}, park: () => false };
  }
  const { log, close } = logger;
  missingInputs(run, ctx);
  // On the host, `detached` makes the command and everything it starts one group, so stop() reaches all. Windows has no
  // groups: there stop() reaches the tree through the shell, and a child left attached dies with lr-run-flow.
  // In a sandbox, the container is the group: it ends with the shell, and stopping `docker` stops it.
  // stdin is /dev/null (or closed): a check never waits for input. A person's note reaches it as LAMPROOM_NOTE.
  const env = { ...shellEnv(process.env).env, LAMPROOM_ARTIFACTS: ctx.artifactsDir, ...(run.note !== undefined && { LAMPROOM_NOTE: run.note }) };
  const exec = ctx.sandbox?.({ mounts });
  // A sandbox runs Linux's `sh`; the host runs this machine's (Git for Windows' on Windows).
  const sh = exec ? 'sh' : posixShell(process.platform, env);
  if (!sh) {
    close();
    return { ended: Promise.resolve({ costUsd: 0, error: "shell steps need Git for Windows' sh.exe" }), stop: () => {}, kill: () => {}, park: () => false };
  }
  const child = exec
    ? exec.spawn(sh, ['-c', command], { cwd: folder, env })
    : spawn(sh, ['-c', command], { cwd: folder, env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdin?.end();
  // What the check leaves running in its group ends with it: SIGTERM at its shell's exit, SIGKILL after a grace, or at
  // once if this host exits first.
  if (!exec && process.platform !== 'win32') endWithProcess(child);
  try {
    // The group to stop, should this host die with the check still running; `started` tells it from a later one.
    // ponytail: a sandboxed check is not logged: its docker client is no group, and --rm ends the container when the client goes
    if (child.pid && !exec) log('pid', { pid: child.pid, group: true, started: processStart(child.pid) });
  } catch {
    // best effort, like the result line
  }
  let stopReason: string | undefined;
  let killer: NodeJS.Timeout | undefined;
  let settle!: (end: RunEnd) => void;
  const ended = new Promise<RunEnd>((resolve) => (settle = resolve));
  let done = false;
  let tail = '';
  let logged = 0;
  for (const s of [child.stdout, child.stderr]) {
    s.setEncoding('utf8');
    s.on('data', (d: string) => {
      tail = (tail + d).slice(-OUTPUT_TAIL);
      // The live log, a line per chunk as it arrives, up to OUTPUT_LOGGED; the result line still keeps the tail.
      if (done || logged > OUTPUT_LOGGED) return;
      const text = d.slice(0, OUTPUT_LOGGED - logged);
      logged += d.length > text.length ? OUTPUT_LOGGED + 1 : text.length;
      try {
        if (text) log('output', { text });
        if (logged > OUTPUT_LOGGED) log('output', { text: `-- the rest of the output is left out of this log, past ${OUTPUT_LOGGED} characters; its last ${OUTPUT_TAIL} are in the result\n` });
      } catch {
        // best effort, like the result line
      }
    });
  }
  const finish = (end: RunEnd, exitCode: number | null) => {
    if (done) return;
    done = true;
    clearTimeout(killer);
    try {
      log('result', { exitCode, ...end, output: tail });
    } catch {
      // Best effort: the end must still reach the host, whose own state writes report the disk trouble.
    } finally {
      close();
    }
    settle(end);
  };
  child.on('error', (e) => finish({ costUsd: 0, error: e.message }, null));
  /** The shell has exited: stop what it left running, save its output and report its verdict. */
  const over = (code: number | null, sig: NodeJS.Signals | null) => {
    if (done) return;
    let unsaved: string | undefined;
    if (produces[0]) {
      try {
        mkdirSync(ctx.artifactsDir, { recursive: true }); // the check may have cleaned it away (git clean -fdx)
        writeFileSync(artifactPath(ctx.artifactsDir, produces[0]), tail);
      } catch (e) {
        unsaved = `cannot save the output: ${(e as Error).message}`;
      }
    }
    const last = tail.split('\n').findLast((l) => l.trim());
    if (last) ctx.show(`-- ${run.step}: last output: ${last.trim().slice(0, 300)}`);
    const error = stopReason ?? unsaved ?? setupFailure(code, sig, exec);
    if (error) return finish({ costUsd: 0, error }, code);
    const end: RunEnd = { costUsd: 0, outcome: code === 0 ? 'pass' : 'fail' };
    if (code !== 0 && tail.trim()) end.fingerprint = fingerprint(tail);
    finish(end, code);
  };
  // The check is over when its shell exits. Output written before that drains in a moment; a background
  // command still holding the pipes after it would keep them open, so the end does not wait for them.
  let drain: NodeJS.Timeout | undefined;
  child.on('exit', (code, sig) => (drain = setTimeout(() => over(code, sig), DRAIN_MS)));
  child.on('close', (code, sig) => {
    clearTimeout(drain);
    over(code, sig);
  });

  /** False when the group has already gone. */
  const signal = (sig: NodeJS.Signals): boolean => {
    if (!exec) return child.pid !== undefined && killTree(child.pid, sig, true);
    try {
      return child.kill(sig);
    } catch {
      return false;
    }
  };
  return {
    ended,
    stop(reason = 'stopped') {
      if (done || stopReason) return;
      stopReason = reason;
      signal('SIGTERM');
      killer = setTimeout(() => signal('SIGKILL'), KILL_AFTER_MS);
    },
    kill() {
      signal('SIGKILL');
    },
    park: () => false,
  };
}

/**
 * Asks whoever answers the run to do what `step` says, then Done (pass) or Not done (fail) with a note. The note is the
 * run's reason and, when the step produces a type, that artifact's text. It runs nothing, costs $0 and has no timeout.
 */
export function execManual(step: ManualStep, run: RunCommand, produces: string[], ctx: ExecContext): StepRun {
  let logger: ReturnType<typeof runLog>;
  try {
    logger = runLog(ctx, run);
    logger.log('start', { manual: step.instructions, run });
  } catch (e) {
    return { ended: Promise.resolve({ costUsd: 0, error: `cannot set up the run: ${(e as Error).message}` }), stop: () => {}, kill: () => {}, park: () => false };
  }
  const { log, close } = logger;
  const seen = run.inputs.map((type) => artifactPath(ctx.artifactsDir, type)).filter((path) => existsSync(path));
  const help = [seen.length && `See: ${seen.join(', ')}`, run.note && `Note: ${run.note}`].filter(Boolean).join('\n');
  const questions: Question[] = [
    {
      id: 'done', kind: 'single_select', prompt: `${run.step}: ${step.instructions}`,
      ...(help && { help }),
      options: [{ value: 'pass', label: 'Done' }, { value: 'fail', label: 'Not done' }],
    },
    {
      id: 'note',
      kind: 'text',
      // a done run saves the note to memory (`runNotes`) while the project's memory is on
      prompt: (produces[0] ? `What you did, saved as ${produces[0]}` : 'Note for the next step (optional)') + (ctx.remembers?.() ? "; once the run is done, the project's memory keeps it for later runs" : ''),
      required: produces.length > 0,
    },
  ];
  const asking = new AbortController();
  let settle!: (end: RunEnd) => void;
  const ended = new Promise<RunEnd>((resolve) => (settle = resolve));
  let done = false;
  const finish = (end: RunEnd, output?: string) => {
    if (done) return;
    done = true;
    asking.abort(); // withdraws the question when the run is stopped
    try {
      log('result', { ...end, ...(output !== undefined && { output }) });
    } catch {
      // Best effort, as execShell's: the end must still reach the host.
    } finally {
      close();
    }
    settle(end);
  };
  ctx.answer(questions, asking.signal).then(
    (a) => {
      if (done) return; // stopped while answering: no note is written for a run that did not finish
      const note = typeof a.note === 'string' ? a.note : '';
      let unsaved: string | undefined;
      if (produces[0]) {
        try {
          mkdirSync(ctx.artifactsDir, { recursive: true });
          writeFileSync(artifactPath(ctx.artifactsDir, produces[0]), note);
        } catch (e) {
          unsaved = `cannot save the note: ${(e as Error).message}`;
        }
      }
      if (unsaved) return finish({ costUsd: 0, error: unsaved });
      if (note.trim()) ctx.keep?.([{ step: run.step, ask: 'note', text: note.trim() }]);
      finish({ costUsd: 0, outcome: a.done === 'pass' ? 'pass' : 'fail', ...(note.trim() && { reason: note.trim() }), ...(a.done !== 'pass' && { fingerprint: fingerprint('not done') }) }, note); // the note is no part of it: the same Not done twice is stuck
    },
    (e: unknown) => {
      if ((e as Error).name === 'ExitPromptError') ctx.onInterrupt(); // Ctrl+C at the prompt: the host stops this run next
      else if (!done) finish({ costUsd: 0, error: e instanceof Error ? e.message : String(e) });
    },
  );
  const stop = (reason = 'stopped') => finish({ costUsd: 0, error: reason });
  return { ended, stop, kill: () => stop(), park: () => false }; // a manual step is a person's question already
}

/** The verdict set_outcome wrote, when it wrote a valid one. */
function readOutcome(file: string): { outcome: Outcome; reason?: string } | undefined {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as { outcome?: unknown; reason?: unknown };
    if (v.outcome === 'pass' || v.outcome === 'fail') return { outcome: v.outcome, ...(typeof v.reason === 'string' && v.reason && { reason: v.reason }) };
  } catch {
    // no verdict reported
  }
  return undefined;
}

/** True when `path` was written at or after `since`: a copy left by an earlier attempt does not count. */
function writtenSince(path: string, since: number): boolean {
  try {
    return statSync(path).mtimeMs >= since;
  } catch {
    return false;
  }
}

/**
 * Runs one attempt of an agent step: inputs that exist go in the prompt, the rest are named as missing; the
 * verdict comes from set_outcome, else the provider's result; an output this run did not write is missing.
 * `verdict`: the step's routes or gate use the outcome; without it, set_outcome is not offered and no outcome kept.
 * `snapshot`: the git tree taken of the folder before this run, noted on its `start` line;
 * `capUsd`: the most this run may spend, what the flow's budget has left; the step's own `budget_usd` if lower.
 * A question left unanswered for `parkAfterMs` parks the run: the agent writes notes and ends its turn, and the run ends
 * `parked`, or at once while `parkNow()` holds (the flow is pausing); `onPark` is told when it starts saving its place. `resume`: this run picks a parked one up with its answers,
 * in a fork of its session where that survives and the provider can fork, else (`replay`, or no session) afresh with its notes.
 */
export function execAi(
  config: RunConfig,
  run: RunCommand,
  produces: string[],
  ctx: ExecContext,
  opts: { verdict?: boolean; capUsd?: number; snapshot?: string; parkAfterMs?: number; parkGraceMs?: number; parkNow?: () => boolean; onPark?: () => void; resume?: { parked: Parked; answers: Answers; replay: boolean } } = {},
): StepRun {
  const verdict = opts.verdict ?? true;
  let stopReason: string | undefined;
  let agent: AgentRun | undefined;
  let agentPid: number | undefined;
  let sessionId: string | undefined;
  let broker: Awaited<ReturnType<typeof startBroker>> | undefined;
  /** The agent's batches still waiting for an answer, on screen or queued, each with its park timer. */
  const open = new Map<number, NodeJS.Timeout>();
  /** Those batches' questions, which an answer's choices are read against; dropped when the batch is answered, withdrawn, parked or failed. */
  const asked = new Map<number, Question[]>();
  const notes = join(ctx.artifactsDir, '.parked', `${runName(run)}.md`);
  /** Set once parked: the questions the run waits on. `graceStopped`: the agent took too long to save its place. */
  let parkedQs: Question[] | undefined;
  let graceStopped = false;
  let grace: NodeJS.Timeout | undefined;
  const park = (): boolean => {
    if (parkedQs) return true;
    if (!broker || !open.size || stopReason) return false;
    try {
      mkdirSync(dirname(notes), { recursive: true });
    } catch {
      // the agent makes it, or says it could not write there
    }
    // `open` holds a batch exactly while the broker does: onQuestion adds it as the broker queues it and puts the first
    // in line on screen, in the same tick, and every way out (answered, withdrawn, parked, failed) closes it before the
    // next takes its turn. So with one open the broker has a batch on screen, and park() returns its questions.
    parkedQs = broker.park({ status: 'no_answer_yet', instruction: `No answer yet. Write what you have done and what is left to ${notes}, then end your turn. You will be resumed with the answers.` })!;
    grace = setTimeout(() => {
      graceStopped = true;
      agent?.stop();
    }, opts.parkGraceMs ?? PARK_GRACE_MS);
    opts.onPark?.();
    return true;
  };
  const closed = (batch: number) => {
    clearTimeout(open.get(batch));
    open.delete(batch);
    asked.delete(batch);
  };
  /** Withdraws the owner's open approval questions once the run is stopped or over. */
  const approving = new AbortController();
  let late: Answers | undefined;
  const ended = (async (): Promise<StepEnd> => {
    let logger: ReturnType<typeof runLog> | undefined;
    const log: Log = (kind, body) => logger?.log(kind, body);
    // The broker calls these from its own code, where a throw would go unhandled: they log best effort.
    const quietly: Log = (kind, body) => {
      try {
        log(kind, body);
      } catch {
        // the result line, or the host's next state write, reports the disk trouble
      }
    };
    // In a box that keeps its own disk, the verdict comes back with the artifacts; the run folder never goes in.
    const keptOutcome = ctx.pull ? join(ctx.artifactsDir, '.outcomes', `${runName(run)}.json`) : join(ctx.logDir, `${runName(run)}.outcome.json`);
    let outcomeFile = keptOutcome;
    let tmp: string | undefined;
    let hostDir: string | undefined;
    let tunnel: { close(): void } | undefined;
    let unexpose: (() => Promise<void>) | undefined;
    const noRun = (error: string): RunEnd => {
      const result: RunResult = { usage: ZERO_USAGE, exitCode: 1, error };
      log('result', { result });
      return { costUsd: 0, error };
    };
    try {
      let spec: RunSpec;
      try {
        logger = runLog(ctx, run);
        tmp = runTemp('lr-');
        ctx.temps?.add(tmp);
        // In a sandbox the shim reaches the broker over TCP: a Unix socket cannot cross Docker Desktop's VM.
        // In an OpenSandbox box it reaches it through the relay's tunnel: the box cannot dial this machine at all.
        const token = ctx.sandbox && !ctx.pull && randomBytes(24).toString('hex');
        // A container does not see the run folder: the verdict is written in the step's tmp and copied into the run folder after.
        if (token) outcomeFile = join(tmp, 'outcome.json');
        if (ctx.pull) hostDir = runTemp('lr-h-'); // apart from tmp, which is copied into the box
        broker = await startBroker(token ? { token } : askAddress(hostDir ?? tmp), ctx.answer, {
          onQuestion: (questions, batch) => {
            quietly('question', { batch, questions });
            asked.set(batch, questions);
            // While the flow pauses no one waits on its runs: a question asked then parks at once (next tick, once the broker holds it).
            open.set(batch, setTimeout(park, opts.parkNow?.() ? 0 : (opts.parkAfterMs ?? PARK_AFTER_MS)));
          },
          onAnswer: (answers, batch) => {
            const qs = asked.get(batch) ?? [];
            closed(batch);
            ctx.keep?.(choicesOf(run.step, qs, answers)); // choicesOf never throws
            quietly('answer', { batch, answers });
          },
          onWithdrawn: (batch, shown) => {
            closed(batch);
            quietly('withdrawn', { batch });
            ctx.show(shown ? WITHDRAWN : WITHDRAWN_QUEUED);
          },
          onParked: (batch, answers) => {
            const qs = asked.get(batch);
            closed(batch);
            quietly('parked', { batch, notes });
            // Answered as it parked: kept when that batch is all the run parked on, else asked again with the rest.
            if (answers && qs?.length === parkedQs?.length) {
              late = answers;
              quietly('answer', { batch, answers });
            }
          },
          onFailed: closed, // nothing waits on it any more: its park time must not run on
          onDone: () => {},
          // Ctrl+C stops the flow, and a Stop parks an agent waiting on its question: this one parks now, while its batch is on screen.
          onInterrupt: () => {
            park();
            ctx.onInterrupt();
          },
        });
        const outcome: Record<string, string> = verdict ? { LAMPROOM_OUTCOME_FILE: outcomeFile } : {};
        if (ctx.pull) {
          if (verdict) mkdirSync(dirname(outcomeFile), { recursive: true });
          const shim = ctx.sandbox!({}).mapPath?.(SHIM_ENTRY) ?? SHIM_ENTRY;
          spec = await withAsking(config, join(tmp, 'ask.sock'), tmp, outcome, 'node', shim);
          const plugins = (spec.capabilities ?? []).flatMap((c) => (c.mount.kind === 'plugin_dir' && !inside(tmp!, c.mount.path) ? [c.mount.path] : []));
          const exec = ctx.sandbox!({ online: true, tmpDir: tmp, mounts: plugins });
          // The box's own path (a Linux box, so POSIX); Task 9.7 refuses boxes on Windows.
          tunnel = await exec.tunnel!(join(tmp, 'ask.sock'), askAddress(hostDir!));
          spec.exec = exec;
        } else if (token) {
          // A box behind its run's egress proxy dials the proxy, which forwards the broker's port to this machine.
          spec = await withAsking(config, `${ctx.sandbox!({ online: true }).hostName ?? DOCKER_HOST_NAME}:${broker.port}`, tmp, { ...outcome, LAMPROOM_ASK_TOKEN: token }, ctx.node ?? 'node');
        } else {
          spec = await withAsking(config, askAddress(tmp), tmp, outcome);
        }
        if (ctx.sandbox && !ctx.pull) {
          // Lamproom's own code (the ask_user shim, OpenCode's guard plugin) and the step's plugins, at their host paths.
          const plugins = (spec.capabilities ?? []).flatMap((c) => (c.mount.kind === 'plugin_dir' && !inside(tmp!, c.mount.path) ? [c.mount.path] : []));
          spec.exec = ctx.sandbox({ online: true, tmpDir: tmp, mounts: [...LAMPROOM_CODE, ...plugins] });
          unexpose = await spec.exec.expose?.(broker.port!); // this run's broker only, while it runs
        }
        // The model's provider, pointed at Ollama or the proxy's route from where the step runs, known only now that spec.exec is.
        const native = config.adapter === 'opencode' && ctx.opencodeConfig?.(spec.model, spec.exec?.hostName, spec.exec?.routes);
        if (native) spec.capabilities = [...(spec.capabilities ?? []), { id: isLocal(spec.model) ? 'ollama' : 'openrouter', provider: 'opencode', mount: { kind: 'native', config: native } }];
      } catch (e) {
        return noRun(`cannot set up the run: ${(e as Error).message}`);
      }
      const ref = (type: string) => ({ type, path: artifactPath(ctx.artifactsDir, type) });
      const missing = missingInputs(run, ctx);
      // New objects: the config's own prompt and guards are shared by every attempt.
      const preamble =
        spec.prompt.preamble +
        (run.note ? `\n\nA person's note for this attempt: ${run.note}` : '') +
        (missing.length ? `\n\nMissing inputs (an earlier step did not write them): ${missing.join(', ')}` : '');
      // Absent, not empty, when nothing is recalled: the prompt is then exactly the six parts.
      const memory = ctx.recall?.(run.step, `${preamble}\n${spec.prompt.template ?? ''}`);
      spec.prompt = { ...spec.prompt, preamble, inputs: run.inputs.filter((type) => !missing.includes(type)).map(ref), outputs: produces.map(ref), ...(memory && { memory }) };
      const fresh = spec.prompt; // the whole task, should a forked session turn out to be gone
      if (opts.resume) {
        const { parked, answers, replay } = opts.resume;
        const fork = !replay && !!parked.sessionId && ctx.makeProvider(config.adapter).capabilities.has('resume_fork');
        if (fork) spec.resume = { sessionId: parked.sessionId!, fork: true };
        spec.prompt = resumePrompt(spec.prompt, parked, answers, fork, run.note);
      }
      spec.guards = { ...spec.guards, writeRoots: [...(spec.guards?.writeRoots ?? []), ctx.artifactsDir] };
      if (ctx.approve) {
        const approve = ctx.approve;
        // The run's own outputs pass: its artifacts folder is Lamproom's, already a write root of every step.
        spec.approve = (call) =>
          call.kind === 'edit' && inside(ctx.artifactsDir, resolve(spec.cwd, call.path)) ? Promise.resolve(true) : approve(call, approving.signal).catch((e: unknown) => {
            if ((e as Error).name === 'ExitPromptError') ctx.onInterrupt(); // Ctrl+C at the question
            throw e;
          });
      }
      if (opts.capUsd !== undefined) spec.limits = { ...spec.limits, maxBudgetUsd: Math.min(spec.limits?.maxBudgetUsd ?? Infinity, opts.capUsd) };
      log('start', { step: run.step, attempt: run.attempt, adapter: config.adapter, config: spec, ...(opts.snapshot && { snapshot: opts.snapshot }) });
      if (stopReason) return noRun(stopReason);

      const startedAt = Date.now();
      const launch = (s: RunSpec) => () => {
        agent = ctx.makeProvider(config.adapter).launch(s);
        agent.sessionId.then((id) => (sessionId = id), () => {}); // a parked run's session, for its resume to fork
        // To stop it, should this host die first; `started` tells it from a later process given the same pid. On this
        // machine its CLI leads a process group of its own, so what it started is stopped with it.
        agent.pid.then((pid) => {
          agentPid = pid;
          quietly('pid', { pid, ...(!ctx.sandbox && { group: true }), started: processStart(pid) });
        }, () => {});
        return agent;
      };
      const onEvent = (ev: NormalizedEvent) => {
        if (ev.type !== 'plan') return;
        try {
          // A window with no figure would wipe the one the probe knows: only the ones with a percentage are kept.
          const known = ev.windows.filter((w) => w.usedPct !== null);
          if (known.length) ctx.savePlan?.(config.adapter, known);
        } catch {} // ponytail: the meter is a convenience; a database error must not fail the run
      };
      let { result, failedTools, last } = await streamRun(launch(spec), log, ctx.show, onEvent);
      // A fork whose session is gone ends before its CLI starts one, so every Retry would end the same way: start over, with the answers.
      const firstError = result.error ?? (result.exitCode !== 0 ? `exit code ${result.exitCode}` : undefined);
      const spentNothing = !result.usage.costUsd && !(result.usage.input + result.usage.output + result.usage.cacheRead + result.usage.cacheWrite);
      if (opts.resume && spec.resume?.fork && !sessionId && !stopReason && firstError && !isTransient(firstError) && spentNothing) {
        // Gone, or never started (no CLI, a server that failed): the error says which, so the line names it instead of guessing.
        ctx.show(`-- ${run.step}: it could not start on its earlier session (${firstError.split('\n')[0].slice(0, 200)}); it starts over with your answers`);
        log('replay', { error: firstError });
        const again: RunSpec = { ...spec, prompt: resumePrompt(fresh, opts.resume.parked, opts.resume.answers, false, run.note) };
        delete again.resume;
        ({ result, failedTools, last } = await streamRun(launch(again), log, ctx.show, onEvent));
      }
      // Its own outputs and verdict only, before anything below reads them: other files may be newer here.
      await ctx.pull?.([...produces.map((type) => artifactPath(ctx.artifactsDir, type)), ...(verdict ? [outcomeFile] : []), ...(parkedQs ? [notes] : [])]);
      await broker.close(); // withdraw any question still open, so the log ends with the result
      broker = undefined;
      log('result', { result, ...(stopReason && { error: stopReason }) }); // why the host stopped it, if it did
      summaryLines(failedTools, last).forEach((l) => ctx.show(l));

      // A run cut off before its result has its running totals; Claude's carry tokens but no price yet.
      const { usage } = result;
      const tokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
      const costUsd = usage.costUsd ?? (tokens ? null : 0);
      // OpenCode reports 0 for a model it has no price for, so limits.budget_usd can never stop it. A local or :free model is really free; the free router is draft mode's, and the launch line says so.
      const model = config.spec.model;
      // Behind a docker run's proxy (its routes) the proxy counts each call at what OpenRouter says it billed, or else at the price saved when the model was approved, so a $0 from OpenCode no longer hides spend: nothing to warn of.
      const metered = !!spec.exec?.routes;
      if (config.adapter === 'opencode' && costUsd === 0 && tokens && model !== DRAFT_MODEL) {
        const line = isLocal(model) ? `-- ${run.step}: ${model} runs locally at $0, so only limits.max_turns or a timeout stops it`
          : model.endsWith(':free') ? `-- ${run.step}: ${model} is free, $0, so only limits.max_turns or a timeout stops it`
          : metered ? undefined
          : `-- ${run.step}: no price for ${model}: its cost shows as $0, and limits.budget_usd cannot stop it`;
        if (line) ctx.show(line);
      }
      // Parked: no outcome and no missing outputs, since the attempt is not over. Only the grace's own stop is forgiven.
      if (parkedQs && !stopReason && (graceStopped || (!result.error && result.exitCode === 0))) {
        return { costUsd, parked: { questions: parkedQs, notes, ...(sessionId && { sessionId }) }, ...(late && { answers: late }) };
      }
      const error = stopReason ?? result.error ?? (result.exitCode !== 0 ? `exit code ${result.exitCode}` : undefined);
      if (error) return { costUsd, error, ...(!stopReason && isTransient(error) && { transient: true as const }) };
      const end: RunEnd = { costUsd };
      if (outcomeFile !== keptOutcome && existsSync(outcomeFile)) copyFileSync(outcomeFile, keptOutcome);
      const reported = verdict ? readOutcome(keptOutcome) : undefined;
      if (reported) Object.assign(end, reported);
      else if (verdict && result.outcome) end.outcome = result.outcome;
      const unwritten = produces.filter((type) => !writtenSince(artifactPath(ctx.artifactsDir, type), startedAt));
      if (unwritten.length) end.missing = unwritten;
      return end;
    } finally {
      clearTimeout(grace);
      for (const t of open.values()) clearTimeout(t);
      approving.abort();
      tunnel?.close();
      await broker?.close();
      await unexpose?.().catch(() => {}); // a proxy that has exited has dropped the forward already
      logger?.close();
      if (hostDir) rmSync(hostDir, { recursive: true, force: true });
      if (tmp) {
        rmSync(tmp, { recursive: true, force: true });
        ctx.temps?.delete(tmp);
      }
    }
  })().catch((e: unknown): RunEnd => {
    agent?.stop(); // whatever failed, the agent must not go on unwatched
    return { costUsd: 0, error: e instanceof Error ? e.message : String(e) };
  });
  return {
    ended,
    stop(reason = 'stopped') {
      stopReason ??= reason;
      approving.abort();
      agent?.stop();
    },
    kill() {
      // No pid here: the agent runs in a box, which only its provider can reach.
      if (agentPid === undefined || agentPid <= 0) return agent?.stop();
      // On this machine its CLI's whole group, what it started too; a pid that leads no group (a provider that spawns
      // by itself) is killed alone, as in a box.
      if (ctx.sandbox || !killTree(agentPid, 'SIGKILL', true)) killTree(agentPid, 'SIGKILL');
    },
    park,
  };
}
