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
