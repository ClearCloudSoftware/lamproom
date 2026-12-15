/**
 * Lamproom's own git calls on this machine, in a project's repo. A box writes the run's folder, so it can plant a
 * `.git` there or rewrite a worktree's; git run from that folder would use it, and its config runs commands
 * (core.fsmonitor, hooks, filters, diff.external…). So the git dir is found here without running git, only the
 * repo's own (mounted read-only in a box) or a worktree git made in it is accepted, and git is told which.
 */
import { spawn, spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { absolutePath, hostCommand } from '../exec/host.ts';
import { endWithProcess, killTree } from '../exec/terminate.ts';

export type GitDirs = { gitDir: string; workTree: string } | { error: string; noRepo?: true };

/** Why Lamproom refuses the `.git` in `dir` (a real path), one git did not make for the repo at `root`. */
const plantedError = (dir: string, root: string) => `${join(dir, '.git')} was not made by git for ${root}; a sandboxed step may have written it. Remove it and check the repo.`;

const exists = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/**
 * The git dir and work tree of `cwd` in the repo at `repoRoot`, or why Lamproom will not run git there. `noRepo`:
 * there is no `.git` at all, from `cwd` up to `repoRoot`.
 */
export function repoGitDirs(repoRoot: string, cwd: string): GitDirs {
  let root: string, here: string;
  try {
    root = realpathSync(repoRoot);
    here = realpathSync(cwd);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (here !== root && !here.startsWith(root + sep)) return { error: `${cwd} is not inside ${repoRoot}` };
  // The first .git up from cwd, as git would find it.
  let w = here;
  while (w !== root && !exists(join(w, '.git'))) w = dirname(w);
  const planted = { error: plantedError(w, root) };
  const top = join(root, '.git');
  if (!exists(join(w, '.git'))) return { error: `${root} is not a git repository`, noRepo: true };
  if (!exists(top)) return planted;
  // A link sits in the folder a box writes: the box could point it at a git dir of its own.
  const kind = lstatSync(top);
  if (kind.isSymbolicLink()) return { error: `${top} is a link; Lamproom needs the repo's git dir itself at ${top}` };
  if (!kind.isDirectory()) return { error: `${top} is a file; Lamproom needs the repo's git dir at ${top}` };
  const common = top; // root is a real path and top no link, so this is the git dir's real path
  if (here === common || here.startsWith(common + sep)) return { error: `${cwd} is inside the repo's git dir` };
  if (w === root) {
    // A task worktree's own .git is a file in its top folder, which a box can delete: the walk then ends at the repo, whose
    // git dir and work tree are the person's own. A folder under .lamproom/worktrees resolves to its worktree or is refused.
    const worktrees = join(root, '.lamproom', 'worktrees');
    if (here.startsWith(worktrees + sep)) return { error: `${cwd} is not a git worktree: it has no .git of its own (a sandboxed step may have deleted it), and Lamproom will not use ${root}'s instead; remove the folder and run the task again` };
    return { gitDir: common, workTree: root };
  }
  // A linked worktree's gitfile names its git dir in <common>/worktrees/, whose `gitdir` file, git's, names it back.
  try {
    const to = /^gitdir: (.+?)\s*$/.exec(readFileSync(join(w, '.git'), 'utf8'))?.[1];
    if (!to) return planted;
    const gitDir = realpathSync(resolve(w, to));
    if (dirname(gitDir) !== join(common, 'worktrees')) return planted;
    const back = resolve(gitDir, readFileSync(join(gitDir, 'gitdir'), 'utf8').trim());
    if (basename(back) !== '.git' || realpathSync(dirname(back)) !== w) return planted;
    return { gitDir, workTree: w };
  } catch {
    return planted; // a .git folder below the repo's, a gitfile pointing nowhere, or a back-pointer gone
  }
}

/** Whether the `.git` in `dir` is a submodule's: a gitfile naming a folder in `<repo>/.git/modules/`, whose config the box could not write. */
function submodule(repoRoot: string, dir: string): boolean {
  try {
    const to = /^gitdir: (.+?)\s*$/.exec(readFileSync(join(dir, '.git'), 'utf8'))?.[1];
    return !!to && realpathSync(resolve(dir, to)).startsWith(join(realpathSync(repoRoot), '.git', 'modules') + sep);
  } catch {
    return false; // a folder, or a gitfile pointing nowhere
  }
}

/**
 * Why each `.git` under `folder` (in the repo at `repoRoot`) is one Lamproom would refuse (`repoGitDirs`): one a box
 * planted or rewrote, which git a person runs there would use, config and all. Empty when all are git's own. A
 * submodule's is git's own; a nested clone is named, as Lamproom cannot tell it from a planted one.
 */
// ponytail: node_modules is not looked into (it can hold 100,000 files, and an IDE skips it too), nor a link to a folder.
export function plantedGits(repoRoot: string, folder: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // gone, or not readable: nothing git would find there either
    }
    for (const e of entries) {
      if (e.name === '.git') {
        if (submodule(repoRoot, dir)) continue;
        const r = repoGitDirs(repoRoot, dir);
        if (!('error' in r) || r.noRepo) continue;
        const root = realpathSync(repoRoot);
        found.push(r.error === plantedError(realpathSync(dir), root) ? `${join(dir, '.git')} was not made by git for ${root}: a sandboxed step may have written it, or it is a repo of its own; check it before you trust the repo, as git run there uses its config` : r.error);
      } else if (e.isDirectory() && e.name !== 'node_modules') walk(join(dir, e.name));
    }
  };
  walk(folder);
  return found;
}

/** Where git looks for hooks: nowhere. `-c` outranks the repo's own `core.hooksPath`. */
// ponytail: a folder never created, so no hook file is there; a same-user process could create it. Plain /dev/null on win32 would rely on how Git for Windows reads it.
const NO_HOOKS = process.platform === 'win32' ? join(tmpdir(), 'lamproom-no-hooks') : '/dev/null';

/**
 * The command `hostGit` and `hostGitAsync` both run, one copy so the two keep every protection: the pinned git dir and
 * work tree, no hooks, no fsmonitor, the submodule options; or `refused` when there is no git dir Lamproom may use.
 */
export function hostGitCommand(repoRoot: string, cwd: string, args: string[], env?: Record<string, string>): { argv: string[]; env: NodeJS.ProcessEnv } | { refused: string } {
  if (args[0]?.startsWith('-')) throw new Error(`hostGit: start with the subcommand, not ${args[0]}`); // so the submodule option lands after it
  const dirs = repoGitDirs(repoRoot, cwd);
  if ('error' in dirs) return { refused: dirs.error };
  // The config only sets a default, which a .gitmodules the box wrote overrides (`ignore = none`); the option does not.
  const [sub, ...rest] = args;
  const subArgs = sub === 'status' || sub === 'diff' ? [sub, '--ignore-submodules=all', ...rest] : args;
  return {
    argv: ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${NO_HOOKS}`, '-c', 'diff.ignoreSubmodules=all', '-c', 'status.submoduleSummary=false', '-c', 'submodule.recurse=false', '-c', 'push.recurseSubmodules=no', ...subArgs],
    // The pinned dirs win over a caller's env. PATH keeps its absolute entries only, so neither git nor a program git starts
    // by name is found where a box planted it in the folder.
    // ponytail: F1 takes "resolve from PATH's absolute entries only", through the env: Node finds a bare `git` in the env's PATH,
    // and the programs git itself starts (a filter a box's .gitattributes asks for, a credential helper, ssh, gpg) inherit it.
    // An absolute git alone, or `-C <folder>`, would still let git find those in the folder, its cwd either way.
    // An inherited GIT_INDEX_FILE (Lamproom started from a git hook, say) would point every call at another index; a
    // caller's own still counts (the snapshot's).
    env: absolutePath({ ...process.env, GIT_INDEX_FILE: undefined, ...env, GIT_DIR: dirs.gitDir, GIT_WORK_TREE: dirs.workTree }, [repoRoot, dirs.workTree]),
  };
}

/**
 * The git to spawn, by its path in the call's PATH (`hostCommand`): spawned by name on Windows, git would be looked up in
 * `cwd` first, a worktree a box may have planted a `git.exe` in. `error`: on Windows, none on PATH.
 */
function gitProgram(c: { argv: string[]; env: NodeJS.ProcessEnv }): { command: string; args: string[]; verbatim: { windowsVerbatimArguments?: true } } | { error: Error } {
  try {
    const { command, args, ...verbatim } = hostCommand('git', c.argv, process.platform, c.env);
    return { command, args, verbatim };
  } catch (e) {
    return { error: e as Error };
  }
}

/**
 * `git <args>` in `cwd`, in the repo at `repoRoot`, with the git dir `repoGitDirs` found, never one git discovers;
 * `refused` without running git when there is none it may use. Submodules are left alone: a box can replace theirs.
 * Hooks never run: `core.hooksPath` points at an empty path, because a repo that keeps its hooks in its work tree
 * (husky's `.husky/_`) keeps them where a box can write (see Deferred Work, "Lamproom's own git calls run no hooks").
 * `args` start with the subcommand; `buffer`: stdout as bytes; `env`: more variables for this call only (`GIT_INDEX_FILE`).
 * `commit` with nothing staged prints a full status, which goes into submodules whatever the command line says (a
 * committed `.gitmodules` `ignore = none` wins, `--no-status` does not stop it): check something is staged first.
 */
// ponytail: GIT_WORK_TREE is a path; a box swapping a folder for a link while git runs makes git read files elsewhere, never run config from there.
export function hostGit(repoRoot: string, cwd: string, args: string[], opts?: { maxBuffer?: number; env?: Record<string, string> }): SpawnSyncReturns<string> | { refused: string };
export function hostGit(repoRoot: string, cwd: string, args: string[], opts: { maxBuffer?: number; env?: Record<string, string>; buffer: true }): SpawnSyncReturns<Buffer> | { refused: string };
export function hostGit(repoRoot: string, cwd: string, args: string[], opts: { maxBuffer?: number; env?: Record<string, string>; buffer?: true } = {}): SpawnSyncReturns<string | Buffer> | { refused: string } {
  const c = hostGitCommand(repoRoot, cwd, args, opts.env);
  if ('refused' in c) return c;
  const git = gitProgram(c);
  if ('error' in git) {
    const none = opts.buffer ? Buffer.alloc(0) : '';
    return { pid: 0, output: [null, none, none], stdout: none, stderr: none, status: null, signal: null, error: git.error };
  }
  return spawnSync(git.command, git.args, {
    ...git.verbatim,
    cwd,
    env: c.env,
    encoding: opts.buffer ? 'buffer' : 'utf8',
    windowsHide: true,
    ...(opts.maxBuffer && { maxBuffer: opts.maxBuffer }),
  });
}

/**
 * `hostGit` without blocking the server, for a call that waits on the network (a push). `timeoutMs` ends the wait: `error`
 * then says so. Git leads a process group of its own (on Windows, a tree), and the time limit ends the whole of it, so
 * a transport git started (ssh, git-remote-http) that ignores the signal goes too; what git leaves when it exits goes
 * with it, and so does the group when this process ends. A non-zero exit is a `status`, not an `error`; `error` is only
 * for git not running or not finishing.
 */
export function hostGitAsync(repoRoot: string, cwd: string, args: string[], opts: { timeoutMs: number; env?: Record<string, string>; maxBuffer?: number }): Promise<{ status: number | null; stdout: string; stderr: string; error?: Error } | { refused: string }> {
  const c = hostGitCommand(repoRoot, cwd, args, opts.env);
  if ('refused' in c) return Promise.resolve(c);
  const git = gitProgram(c);
  if ('error' in git) return Promise.resolve({ status: null, stdout: '', stderr: '', error: git.error });
  return new Promise((done) => {
    let late = false;
    // spawn, not execFile, which doesn't pass `detached` on. `maxBuffer` caps what is kept of each stream.
    const child = spawn(git.command, git.args, { ...git.verbatim, cwd, env: c.env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    endWithProcess(child);
    const max = opts.maxBuffer ?? 16 * 1024 * 1024;
    const out = { stdout: '', stderr: '' };
    for (const k of ['stdout', 'stderr'] as const) {
      child[k].setEncoding('utf8');
      child[k].on('data', (d: string) => {
        if (out[k].length < max) out[k] += d.slice(0, max - out[k].length);
      });
    }
    const timer = setTimeout(() => {
      late = true;
      if (child.pid) killTree(child.pid, 'SIGKILL', true);
    }, opts.timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ status: null, ...out, error: e });
    });
    child.on('exit', () => clearTimeout(timer)); // the streams can close later, once what git left in its group is gone
    child.on('close', (code, signal) => {
      if (late) return done({ status: null, ...out, error: new Error(`timed out after ${opts.timeoutMs / 1000} s`) });
      done({ status: signal ? null : code, ...out }); // a death by a signal is a null status, as in spawnSync
    });
  });
}
