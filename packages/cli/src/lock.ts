/** lr-run-flow's folder lock, as other readers see it: `<folder>/.lamproom/lock` holds the pid of the lr-run-flow working there. */
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';

/** Why a run may not use `dir` (a `.lamproom` or its `worktrees`), when it is a link: a run writes and deletes through it. */
export function linkRefusal(dir: string): string | undefined {
  try {
    if (lstatSync(dir).isSymbolicLink()) return `${dir} is a link; remove it: Lamproom keeps its lock, artifacts and maps there`;
  } catch {
    // absent: a run makes it
  }
  return undefined;
}

/** The pid of the live lr-run-flow holding the lock at `path`; undefined when there is none. */
export function heldBy(path: string): number | undefined {
  const held = readLock(path);
  return held && typeof held.pid === 'number' && alive(held.pid) ? held.pid : undefined;
}

/** False when `pid` names no process. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // there, but not ours to signal
  }
}

/** The lock's content; undefined when there is no lock, null when it cannot be read. */
export function readLock(path: string): { pid?: unknown; runDir?: unknown } | null | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null;
  }
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === 'object' && v !== null ? v : null;
  } catch {
    return null;
  }
}

/**
 * When process `pid` started: as `ps` prints it, or on Windows as PowerShell's ISO 8601 `StartTime`; undefined when
 * it has gone or the tool cannot say. With the pid it tells a run's process from a later one given the same pid.
 */
export function processStart(pid: number, platform: NodeJS.Platform = process.platform, run = spawnSync): string | undefined {
  if (!(pid > 0)) return undefined;
  // A probe that stalls would block lr-run-flow, Stop included; past the timeout it has no status: unknown.
  const timeout = 5000;
  const ps =
    platform === 'win32'
      ? run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).StartTime.ToString('o')`], { encoding: 'utf8', windowsHide: true, timeout })
      : run('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout });
  return (ps.status === 0 && ps.stdout.trim()) || undefined;
}
