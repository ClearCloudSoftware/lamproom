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
import { killTree } from '@lamproom/adapters';
import { expandHome } from './config.ts';
import { FLOW_NAME } from './flow-files.ts';

/** `overProjectBudget`: `--over-project-budget`, a start past an *ask me first* project's monthly cap. */
export interface StartInput { flow: string; folder: string; task: string; budgetUsd?: number; allowDirty?: boolean; workspace?: string; overProjectBudget?: boolean }
/** `askOver`: lr-run-flow refused for the project's cap (exit 4) and takes `--over-project-budget`, so the page may offer it. */
export type Refused = { ok: false; error: string; askOver?: true };
export type Started = { ok: true; name: string } | Refused;

const OVER = '--over-project-budget';
const CAP_REFUSED = 4; // lr-run-flow's exit code for a cap the flag lifts; its usage error, which names the flag too, exits 2
const refusedWith = (r: { said: string; code: number | null }): Refused => ({ ok: false, error: r.said, ...(r.code === CAP_REFUSED && { askOver: true as const }) });

const FLOW_MAIN = resolve(dirname(fileURLToPath(import.meta.url)), 'flow-main.ts');
// A start's setup comes first: the OpenRouter catalogue fetch (15 s when stale), Docker probes and `git worktree add`.
const WAIT_MS = 60_000;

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
  const args = [FLOW_MAIN, '--folder', folder, '--task', task, '--page'];
  if (input.budgetUsd !== undefined) args.push('--budget-usd', String(input.budgetUsd));
  if (input.allowDirty) args.push('--allow-dirty');
  if (input.workspace) args.push('--workspace', input.workspace);
  if (input.overProjectBudget) args.push(OVER);
  args.push(join(flowsDir, `${input.flow}.yaml`));
  const r = await launch(args, dirname(runsDir), dataDir, log, /^-- run folder (.+)$/m, waitMs, true);
  if ('said' in r) return refusedWith(r);
  return r.ready ? { ok: true, name: r.ready[1].trim().split(/[\\/]/).at(-1)! } : { ok: false, error: `lr-run-flow named no run folder within ${waitMs / 1000} s and ${r.stopped ? 'was stopped' : 'had already exited'}; its output is in ${log}` };
}

/**
 * Continues a paused run from the runs page: `lr-run-flow --resume <runDir> --page` in the background, its output
 * appended to `<runDir>/resume.log`. It resolves once lr-run-flow says it is resuming, or with what it said when it
 * refused; still deciding after the wait, it is taken as resuming, and the page follows it from the run's files.
 */
export async function resumeRun(runDir: string, dataDir: string | undefined, budgetUsd?: number, overProjectBudget?: boolean): Promise<{ ok: true } | Refused> {
  const budget = budgetUsd === undefined ? [] : ['--budget-usd', String(budgetUsd)];
  const r = await launch([FLOW_MAIN, '--resume', runDir, '--page', ...budget, ...(overProjectBudget ? [OVER] : [])], process.cwd(), dataDir, join(runDir, 'resume.log'), /^-- resuming /m);
  return 'said' in r ? refusedWith(r) : { ok: true };
}

/**
 * Starts lr-run-flow (`args`, after node) in the background with its output appended to `log`, and waits until what
 * it writes this time matches `ready`, or it exits first: then `said` is what it wrote. Neither within the wait: `{}`. With `stopOnTimeout` (a start: no run may
 * outlive a start that gave up) the wait's end reads the log once more and takes a run folder named by then as started;
 * else it stops lr-run-flow's process group (`stopped`: false when it had already gone), and a folder named in that window is a stopped run, still returned as `ready`
 * so its name is kept. A resume's silence is taken as resuming, so it is left running.
 */
async function launch(args: string[], cwd: string, dataDir: string | undefined, log: string, ready: RegExp, waitMs = WAIT_MS, stopOnTimeout = false): Promise<{ ready?: RegExpExecArray; stopped?: boolean } | { said: string; code: number | null }> {
  const out = openSync(log, 'a');
  const from = fstatSync(out).size; // an appended log holds earlier attempts' lines
  // lr-run-flow makes its run folder in LAMPROOM_RUNS_DIR, which it inherits, else in runs/ where it starts. flow-main
  // takes INIT_CWD over its cwd, and pnpm's (from `pnpm dev`) would be inherited: it is set to match. Its data folder
  // is the app's, given whole, as it does not start where the app does.
  const env = { ...process.env, INIT_CWD: cwd, ...(dataDir && { LAMPROOM_DATA_DIR: dataDir }) };
  const child = spawn(process.execPath, args, { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', out, out] });
  closeSync(out);
  child.unref();
  let exited: number | null | undefined;
  child.on('exit', (code) => (exited = code));
  for (const end = Date.now() + waitMs; Date.now() < end; ) {
    await new Promise((r) => setTimeout(r, 150));
    const text = readFileSync(log).subarray(from).toString('utf8');
    const m = ready.exec(text);
    if (m) return { ready: m };
    if (exited !== undefined) return { said: text.trim() || `lr-run-flow exited with ${exited}`, code: exited };
  }
  const named = () => ready.exec(readFileSync(log).subarray(from).toString('utf8'));
  if (!stopOnTimeout || exited !== undefined) return {};
  let m = named();
  if (m) return { ready: m };
  // Windows: a soft taskkill can't reach lr-run-flow, which has no window, and nothing follows it up here.
  const stopped = child.pid !== undefined && killTree(child.pid, process.platform === 'win32' ? 'SIGKILL' : 'SIGTERM', true);
  return (m = named()) ? { ready: m } : { stopped };
}
