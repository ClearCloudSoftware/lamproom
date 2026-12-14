import { spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

/** Default grace between SIGTERM and SIGKILL. */
export const KILL_GRACE_MS = 5000;

/**
 * Signals process `pid`, or its process group with `group`; false only when it has gone. Windows has no groups and
 * no signals: there `taskkill /T` stops the tree, and only SIGKILL adds `/F`. A soft taskkill "fails" on a console
 * process with no window, so a SIGTERM there does nothing the follow-up SIGKILL won't; `pid` alive is what counts.
 */
// ponytail: `taskkill /T` follows parent pids from a live root; what a dead root left running is out of reach (a Job Object would reach it; Node has none)
export function killTree(pid: number, sig: NodeJS.Signals | 0, group = false, platform: NodeJS.Platform = process.platform, run = spawnSync): boolean {
  const win = platform === 'win32';
  try {
    process.kill(group && !win ? -pid : pid, win ? 0 : sig);
  } catch {
    return false;
  }
  if (win && sig !== 0) run('taskkill', ['/pid', String(pid), '/T', ...(sig === 'SIGKILL' ? ['/F'] : [])], { windowsHide: true });
  return true;
}

/**
 * SIGTERM now; SIGKILL after `graceMs` if the child has not exited, so a stuck CLI cannot hang a run. With `group` (a
 * host child, which leads one), both go to its process group, so what it started goes too. On Windows, its whole tree.
 */
export function terminate(child: ChildProcess, graceMs = KILL_GRACE_MS, group = false, platform: NodeJS.Platform = process.platform, run = spawnSync): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const signal = (sig: NodeJS.Signals) => ((group || platform === 'win32') && child.pid ? killTree(child.pid, sig, group, platform, run) : child.kill(sig));
  signal('SIGTERM');
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) signal('SIGKILL');
  }, graceMs);
  timer.unref(); // never keeps Node alive on its own
  child.once('exit', () => clearTimeout(timer));
}

/**
 * The process groups to end with this process, by leader pid. On `globalThis` with their one exit hook, so a bundled
 * copy of this module and a dev-server reload share both.
 */
function groups(): Set<number> {
  const g = globalThis as { __lrHostGroups?: Set<number> };
  if (!g.__lrHostGroups) process.on('exit', endChildren);
  return (g.__lrHostGroups ??= new Set());
}

/**
 * `child`'s process group ends when this process ends, unless the group is gone first. When `child` exits, what it
 * left running in its group gets SIGTERM, then SIGKILL after `KILL_GRACE_MS`; the group is tracked until then, and no
 * longer, so a pid used again later is never signalled.
 */
export function endWithProcess(child: ChildProcess): void {
  const { pid } = child;
  if (!pid) return;
  const tracked = groups().add(pid);
  child.once('exit', () => {
    if (!killTree(pid, 'SIGTERM', true)) tracked.delete(pid); // its group went with it
    else setTimeout(() => tracked.delete(pid) && killTree(pid, 'SIGKILL', true), KILL_GRACE_MS).unref();
  });
}

/**
 * SIGKILL now to each group `endWithProcess` still tracks (on Windows, `taskkill /T /F`), as an exit hook gets no time
 * for a grace. Calling it again does no harm, and it never throws.
 */
export function endChildren(): void {
  const tracked = groups();
  for (const pid of tracked) {
    tracked.delete(pid);
    killTree(pid, 'SIGKILL', true);
  }
}

/**
 * Ends the tracked groups when this process gets SIGINT, SIGTERM or SIGHUP, before whatever handler Next installs later; a
 * server killed after a short grace never reaches its `exit` hook. Once per process. A hook that is the only listener
 * would stop Node's default action, so it removes itself and sends the signal again: the process then ends as it would
 * have, by the signal.
 */
export function endChildrenOnSignals(): void {
  const g = globalThis as { __lrEndOnSignals?: boolean };
  if (g.__lrEndOnSignals) return;
  g.__lrEndOnSignals = true;
  // SIGHUP: the terminal running `pnpm dev` closed. On Windows Node raises it when the console window closes.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    const hook = () => {
      endChildren();
      if (process.listenerCount(sig) > 1) return;
      process.removeListener(sig, hook);
      process.kill(process.pid, sig);
    };
    process.on(sig, hook);
  }
}
