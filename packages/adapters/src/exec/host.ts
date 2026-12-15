import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ExecHost } from '@lamproom/core';
import { endWithProcess } from './terminate.ts';

const RUNNABLE = ['.com', '.exe', '.bat', '.cmd'];
// cmd.exe's special characters, plus `:`, so no `%NAME:…%` can name a variable: each `%` then follows `^^^`.
const CMD_META = /([()\][%!^"`<>&|;, *?:])/g;

/**
 * One argument for a `.cmd` shim, as node.exe's argv will read it. cmd.exe parses it twice: once for `/c`, and once
 * more when npm's shim passes `%*` on, so every special character gets `^` twice (`^^^`).
 */
function shimArg(arg: string): string {
  if (/[\r\n\0]/.test(arg)) throw new Error('an argument for a .cmd program holds a line break, and cmd.exe would cut the command there');
  const quoted = `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
  return quoted.replace(CMD_META, '^^^$1');
}

const envGet = (env: NodeJS.ProcessEnv, key: string) => Object.entries(env).find(([k]) => k.toUpperCase() === key)?.[1] ?? '';
// A relative PATH entry is the cwd's: a worktree's, which may hold a planted program.
const absoluteDirs = (env: NodeJS.ProcessEnv) => envGet(env, 'PATH').split(';').map((d) => d.replace(/"/g, '')).filter((d) => path.win32.isAbsolute(d));
// The same off Windows, where an empty entry is the cwd too.
const posixDirs = (env: NodeJS.ProcessEnv) => (env.PATH ?? '').split(':').filter((d) => d.startsWith('/'));
const runnable = (p: string) => {
  try {
    accessSync(p, constants.X_OK);
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const realOr = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const within = (root: string, p: string) => {
  const rel = path.posix.relative(root, p);
  return !path.posix.isAbsolute(rel) && rel.split('/')[0] !== '..';
};

/**
 * `env` with only PATH's absolute entries, off Windows: for a program Lamproom starts in a folder a box may write (a task
 * worktree, or a repo a box works in), or in a fresh clone of a repo no one has trusted yet. A relative entry (`.`, an
 * empty one, `node_modules/.bin`) is looked up from the spawn's cwd, where it finds a program a box planted or the repo
 * ships. `roots`: those folders (the repo, the worktree, the clone); an absolute entry under one goes too, as it finds the
 * same programs (direnv's `PATH_add node_modules/.bin`), by its path or its real path. Node looks a bare name up in the
 * env's PATH, and the program's own children inherit it. With no entry left, no PATH: an empty one would be the cwd, and
 * Node then looks in /usr/bin:/bin.
 * Windows: unchanged. isolation.ts refuses every non-Trusted run there, so no box writes a folder; a fresh clone there
 * still gets the whole PATH.
 */
export function absolutePath(env: NodeJS.ProcessEnv, roots: string[] = [], platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  if (platform === 'win32' || env.PATH === undefined) return env;
  const real = roots.map(realOr);
  const outside = (d: string) => !roots.some((r) => within(r, d)) && !real.some((r) => within(r, realOr(d)));
  const out: NodeJS.ProcessEnv = { ...env, PATH: posixDirs(env).filter(outside).join(':') };
  if (!out.PATH) delete out.PATH;
  return out;
}

/**
 * The `sh` that runs a shell step. Off Windows, `sh`. On Windows, Git for Windows' `sh.exe` as an absolute path (a bare
 * name would be looked up in the spawn's cwd first): `bin\sh.exe` beside the `git.exe` found on PATH (it puts `usr\bin`
 * on PATH, so `tail` and `date` are found), then `%ProgramFiles%\Git\bin\sh.exe`, then any `sh.exe` on PATH.
 * Nothing found: undefined.
 */
export function posixShell(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, isFile: (p: string) => boolean = existsSync): string | undefined {
  if (platform !== 'win32') return 'sh';
  const { join, dirname, isAbsolute } = path.win32;
  const dirs = absoluteDirs(env);
  const onPath = (name: string) => dirs.map((d) => join(d, name)).find(isFile);
  const git = onPath('git.exe');
  const pf = envGet(env, 'PROGRAMFILES');
  const candidates = [git && join(dirname(dirname(git)), 'bin', 'sh.exe'), join(isAbsolute(pf) ? pf : 'C:\\Program Files', 'Git', 'bin', 'sh.exe')];
  return candidates.find((c) => c && isFile(c)) || onPath('sh.exe');
}

/**
 * What to spawn for `command`: every host spawn of a bare name goes through it (git, the agent CLIs, the doctor's probes).
 * Off Windows, a bare name as the path of the first runnable file of that name in PATH's absolute entries, so one a box
 * planted where a relative entry finds it never runs; not found, the input, which Node looks up in the env's PATH, so
 * ENOENT stays ENOENT. On Windows, the first `.com`/`.exe`/`.bat`/`.cmd` in PATH's absolute entries × PATHEXT: an `.exe`
 * as its path, and a `.cmd` or `.bat` (npm's shims) through the system's `cmd.exe` (`ComSpec`), since Node refuses to
 * spawn those without a shell. A bare name not found there throws an `ENOENT` error that names it: spawned by name, it
 * would be looked up in the spawn's cwd first, a worktree or an untrusted repo that may hold a planted `git.exe`.
 */
// ponytail: the shim's own path goes in quotes unescaped, so a folder on PATH named like %VAR% would expand; no real install has one
// ponytail: off Windows, a program in no absolute entry is spawned by name, so one only a relative entry holds still runs; Lamproom's
// own git never relies on this (`absolutePath`), and an agent CLI that is not installed is a run that fails anyway
export function hostCommand(
  command: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  isFile: (p: string) => boolean = platform === 'win32' ? existsSync : runnable,
): { command: string; args: string[]; windowsVerbatimArguments?: true } {
  if (platform !== 'win32') {
    const found = command.includes('/') ? undefined : posixDirs(env).map((d) => path.posix.join(d, command)).find(isFile);
    return { command: found ?? command, args };
  }
  const get = (key: string) => envGet(env, key);
  const exts = (get('PATHEXT') || RUNNABLE.join(';')).toLowerCase().split(';').filter((e) => RUNNABLE.includes(e));
  const dirs = /[\\/]/.test(command) ? [''] : absoluteDirs(env);
  const names = path.win32.extname(command) ? [command] : exts.map((e) => command + e);
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.win32.join(dir, name);
      const ext = path.win32.extname(file).toLowerCase();
      if (!RUNNABLE.includes(ext) || !isFile(file)) continue;
      if (ext !== '.cmd' && ext !== '.bat') return { command: file, args };
      // An absolute cmd.exe: a bare name is looked up in the spawn's cwd first, a worktree that may hold a planted cmd.exe.
      const abs = (p: string) => (path.win32.isAbsolute(p) ? p : '');
      const cmd = abs(get('COMSPEC')) || path.win32.join(abs(get('SYSTEMROOT')) || 'C:\\Windows', 'System32', 'cmd.exe');
      // `/v:off`: delayed expansion can be on from the registry, and would expand `!VAR!` in an argument.
      return { command: cmd, args: ['/d', '/v:off', '/s', '/c', `""${file}" ${args.map(shimArg).join(' ')}"`], windowsVerbatimArguments: true };
    }
  }
  if (dirs[0] === '') return { command, args };
  throw Object.assign(new Error(`${command} is not installed, or not on PATH: install it, then start Lamproom again`), { code: 'ENOENT' });
}

/**
 * The `host` tier: a plain child process on this machine, no sandbox. Off Windows it leads a process group of its own,
 * so a stop (`terminate`'s `group`) reaches what it starts, and what it left running when it exits is stopped then, as a
 * check's is. That group no longer gets the terminal's Ctrl+C: whoever spawned it stops it, and if this process ends
 * first, the group ends with it (`endWithProcess`). Windows has no groups; there `taskkill /T` reaches its tree.
 */
export const hostExecHost: ExecHost = {
  id: 'host',
  spawn: (command, args, { cwd, env }) => {
    const { command: file, args: argv, ...verbatim } = hostCommand(command, args, process.platform, env);
    const detached = process.platform !== 'win32';
    const child = spawn(file, argv, { cwd, env, stdio: 'pipe', windowsHide: true, detached, ...verbatim });
    if (detached) endWithProcess(child);
    return child;
  },
};
