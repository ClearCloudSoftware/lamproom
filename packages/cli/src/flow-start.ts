/**
 * Starting and resuming a run from the runs page: `lr-run-flow --page` in the background. A new run starts in the folder
 * that holds `runs/`, with the page's task text written to a file first; it resolves once lr-run-flow names its run
 * folder, or with what lr-run-flow said when it refused to start. `dataDir`: the app's data folder, where lr-run-flow finds
 * the projects.
 */
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandHome } from './config.ts';
import { FLOW_NAME } from './flow-files.ts';

/** `from`: with `workspace`, another task's id; a new workspace starts at that task's branch. `overProjectBudget`: `--over-project-budget`, a start past an *ask me first* project's monthly cap. */
export interface StartInput { flow: string; folder: string; task: string; budgetUsd?: number; allowDirty?: boolean; workspace?: string; from?: string; overProjectBudget?: boolean }
/** `askOver`: lr-run-flow refused for the project's cap (exit 4) and takes `--over-project-budget`, so the page may offer it. */
export type Refused = { ok: false; error: string; askOver?: true };
export type Started = { ok: true; name: string } | Refused;

const OVER = '--over-project-budget';
const CAP_REFUSED = 4; // lr-run-flow's exit code for a cap the flag lifts; its usage error, which names the flag too, exits 2
const refusedWith = (r: { said: string; code: number | null }): Refused => ({ ok: false, error: r.said, ...(r.code === CAP_REFUSED && { askOver: true as const }) });

const FLOW_MAIN = resolve(dirname(fileURLToPath(import.meta.url)), 'flow-main.ts');

/**
 * The variable that names a start's file, `<log>.start`: the page makes it when it gives up on the start, and
 * lr-run-flow just before it names its run folder. Whoever makes it first wins: lr-run-flow ends itself between its
 * setup steps once the page's is there (flow-run.ts), and the page waits for a run folder once lr-run-flow's is.
 */
export const START_FILE = 'LAMPROOM_START_FILE';

/** Makes the start's file: `mine`, `theirs` when the other side made it first, or `unwritable`. */
export function claimStart(file: string): 'mine' | 'theirs' | 'unwritable' {
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
    return 'mine';
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EEXIST' ? 'theirs' : 'unwritable';
  }
}
// A start's setup comes first: the OpenRouter catalogue fetch (15 s when stale), Docker probes and `git worktree add`.
// lr-run-flow prints a line before each, so a start is given up only after this long with no new output.
const WAIT_MS = 60_000;

/**
 * The one line that says why a start was refused: lr-run-flow's first line that is not one of its own `-- ` progress
 * lines (`-- checking Docker` comes before the reason), else the last line, which it writes as it refuses, so a reason
 * that starts with `-- ` is kept. For a log that shows a refusal on one line.
 */
export const refusalLine = (error: string): string => {
  const lines = error.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => !l.startsWith('-- ')) ?? lines.at(-1) ?? 'lr-run-flow gave no reason';
};

export async function startRun(runsDir: string, flowsDir: string, input: StartInput, dataDir?: string, waitMs = WAIT_MS): Promise<Started> {
  if (!FLOW_NAME.test(input.flow)) return { ok: false, error: `"${input.flow}": not a flow name` };
  if (!input.task.trim()) return { ok: false, error: 'the task is empty' };
  const folder = expandHome(input.folder);
  if (!isAbsolute(folder)) return { ok: false, error: 'the folder must be an absolute path, or start with ~/' };
  // The task and lr-run-flow's own output, kept beside the runs; a dot folder, so it is never listed as a run.
  const scratch = join(runsDir, '.started');
  mkdirSync(scratch, { recursive: true });
  const id = `${Date.now()}-${process.pid}`;
  const task = join(scratch, `${id}.task.md`);
  const log = join(scratch, `${id}.log`);
  writeFileSync(task, input.task.endsWith('\n') ? input.task : `${input.task}\n`);
  const args = ['--folder', folder, '--task', task, '--page'];
  if (input.budgetUsd !== undefined) args.push('--budget-usd', String(input.budgetUsd));
  if (input.allowDirty) args.push('--allow-dirty');
  if (input.workspace) args.push('--workspace', input.workspace);
  if (input.from !== undefined) args.push('--from', input.from);
  if (input.overProjectBudget) args.push(OVER);
  args.push(join(flowsDir, `${input.flow}.yaml`));
  const r = await launch(args, dirname(runsDir), dataDir, log, /^-- run folder (.+)$/m, waitMs, true, FLOW_MAIN, runsDir);
  // a start always ends named, refused, or given up on (`said` then says so)
  return 'said' in r ? refusedWith(r) : { ok: true, name: r.ready![1].trim().split(/[\\/]/).at(-1)! };
}

/**
 * Continues a paused run from the runs page: `lr-run-flow --resume <runDir> --page` in the background, its output
 * appended to `<runDir>/resume.log`. It resolves once lr-run-flow says it is resuming, or with what it said when it
 * refused; still deciding after the wait, it is taken as resuming, and the page follows it from the run's files.
 */
export async function resumeRun(runDir: string, dataDir: string | undefined, budgetUsd?: number, overProjectBudget?: boolean): Promise<{ ok: true } | Refused> {
  const budget = budgetUsd === undefined ? [] : ['--budget-usd', String(budgetUsd)];
  const r = await launch(['--resume', runDir, '--page', ...budget, ...(overProjectBudget ? [OVER] : [])], process.cwd(), dataDir, join(runDir, 'resume.log'), /^-- resuming /m);
  return 'said' in r ? refusedWith(r) : { ok: true };
}

/**
 * Starts `script` (lr-run-flow's entry, or a test's stand-in) with `args` in the background, its output appended to
 * `log`, and waits until what it writes this time matches `ready`, or it exits first: then `said` is what it wrote.
 * The wait ends only after `waitMs` with no new output, not `waitMs` after the start. A resume's silence is taken as
 * resuming, so it is left running: `{}`. With `stopOnTimeout` (a start: no run may outlive a start that gave up) the
 * wait's end reads the log once more and takes a run folder named by then as started; else it makes the start's file
 * (`START_FILE`) and stops lr-run-flow (on Windows the file alone asks it to stop), and `said` says so. When lr-run-flow
 * made that file first, it is naming its run folder, and the wait goes on for it. A folder named as it stops is a
 * stopped run, still returned as `ready` so its name is kept.
 */
export async function launch(args: string[], cwd: string, dataDir: string | undefined, log: string, ready: RegExp, waitMs = WAIT_MS, stopOnTimeout = false, script = FLOW_MAIN, runsDir?: string, platform: NodeJS.Platform = process.platform): Promise<{ ready?: RegExpExecArray } | { said: string; code: number | null }> {
  const out = openSync(log, 'a');
  const from = fstatSync(out).size; // an appended log holds earlier attempts' lines
  const startFile = `${log}.start`;
  // lr-run-flow makes its run folder in LAMPROOM_RUNS_DIR, else in Lamproom's own runs/, wherever it starts. A start is
  // given the folder the page reads, and passes it whole, so the run lands there. flow-main takes INIT_CWD over its cwd,
  // and pnpm's (from `pnpm dev`) would be inherited: it is set to match. Its data folder is the app's, given whole too.
  const env = { ...process.env, INIT_CWD: cwd, ...(dataDir && { LAMPROOM_DATA_DIR: dataDir }), ...(runsDir && { LAMPROOM_RUNS_DIR: runsDir }), ...(stopOnTimeout && { [START_FILE]: startFile }) };
  let child;
  try {
    child = spawn(process.execPath, [script, ...args], { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', out, out] });
  } finally {
    closeSync(out); // the child holds its own copy; a spawn() that throws (ENOMEM) must not leave this one open
  }
  child.unref();
  let exited: number | null | undefined;
  let unstarted: string | undefined;
  child.on('exit', (code) => (exited = code));
  // It never started (ENOENT, EAGAIN): no 'exit' follows. Node throws some failures (ENOMEM) from spawn() instead; that
  // rejects this call, and the app's run routes answer with its message.
  child.on('error', (e) => (unstarted = e.message));
  const output = () => readFileSync(log).subarray(from);
  /** What lr-run-flow came to: named, refused or unstarted; undefined after `ms` with no new output. */
  const watch = async (ms: number) => {
    // Not Date.now(): a clock set forward would end a healthy start, and so would a laptop's sleep (performance.now()
    // stands still in sleep on macOS and Linux).
    for (let seen = 0, since = performance.now(); performance.now() - since < ms; ) {
      await new Promise((r) => setTimeout(r, 150));
      if (unstarted !== undefined) return { said: `lr-run-flow could not start: ${unstarted}`, code: null };
      const bytes = output();
      const text = bytes.toString('utf8');
      const m = ready.exec(text);
      if (m) return { ready: m };
      if (exited !== undefined) return { said: text.trim() || `lr-run-flow exited with ${exited}`, code: exited };
      if (bytes.length > seen) {
        seen = bytes.length;
        since = performance.now();
      }
    }
    return undefined;
  };
  const r = await watch(waitMs);
  if (r) return r;
  if (!stopOnTimeout) return {};
  const named = () => ready.exec(output().toString('utf8'));
  let m = named();
  if (m) return { ready: m };
  const claim = claimStart(startFile);
  // lr-run-flow took the file just before naming its run folder, with nothing to wait on in between: the line comes now, or a refusal.
  if (claim === 'theirs') return (await watch(10_000)) ?? { said: `lr-run-flow took its start but named no run folder; its output is in ${log}`, code: null };
  // On Windows what lr-run-flow started ends with it, so a stop would cut off the `git worktree add` it waits on: the file
  // alone asks it to stop, and it ends itself before its next setup step. Elsewhere it is stopped too, alone, not its
  // group: a `git worktree add` or Docker probe it waits on finishes, and lr-run-flow, which has no signal handlers
  // until its run folder is named, ends at once. With no file made, it is stopped on Windows too.
  const quiet = `after ${waitMs / 1000} s with no new output`;
  if (platform === 'win32' && claim === 'mine') return { said: `lr-run-flow named no run folder ${quiet}, so it was asked to stop before its next setup step; its output is in ${log}`, code: null };
  let stopped = false;
  try {
    stopped = child.pid !== undefined && process.kill(child.pid, 'SIGTERM');
  } catch {
    // it had gone already
  }
  if ((m = named())) return { ready: m };
  return { said: `lr-run-flow named no run folder and ${stopped ? `was stopped ${quiet}` : 'had already exited'}; its output is in ${log}`, code: null };
}
