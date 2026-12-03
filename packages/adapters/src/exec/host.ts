import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ExecHost } from '@lamproom/core';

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

/**
 * What to spawn for `command`. Off Windows, the input. On Windows, the first `.com`/`.exe`/`.bat`/`.cmd` on PATH ×
 * PATHEXT: an `.exe` as its path, and a `.cmd` or `.bat` (npm's shims) through the system's `cmd.exe` (`ComSpec`),
 * since Node refuses to spawn those without a shell. Not found: the input, so ENOENT stays ENOENT.
 */
// ponytail: the shim's own path goes in quotes unescaped, so a folder on PATH named like %VAR% would expand; no real install has one
export function hostCommand(
  command: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  isFile: (p: string) => boolean = existsSync,
): { command: string; args: string[]; windowsVerbatimArguments?: true } {
  if (platform !== 'win32') return { command, args };
  const get = (key: string) => Object.entries(env).find(([k]) => k.toUpperCase() === key)?.[1] ?? '';
  const exts = (get('PATHEXT') || RUNNABLE.join(';')).toLowerCase().split(';').filter((e) => RUNNABLE.includes(e));
  const dirs = /[\\/]/.test(command) ? [''] : get('PATH').split(';').map((d) => d.replace(/"/g, '')).filter((d) => path.win32.isAbsolute(d)); // a relative entry is the cwd's: a worktree's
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
  return { command, args };
}

/** The `host` tier: a plain child process on this machine, no sandbox. */
export const hostExecHost: ExecHost = {
  id: 'host',
  spawn: (command, args, { cwd, env }) => {
    const { command: file, args: argv, ...verbatim } = hostCommand(command, args, process.platform, env);
    return spawn(file, argv, { cwd, env, stdio: 'pipe', windowsHide: true, ...verbatim });
  },
};
