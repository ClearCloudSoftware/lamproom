/**
 * What every `lr-` command shares: the output closures, the exit codes and the argument parser, so each command file
 * holds only what it does. Exit 0 done, 1 refused (with why), 2 a bad argument. `--help` or `-h` prints USAGE on stdout.
 */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { printableLine } from './ask/terminal.ts';
import { q } from './knowledge.ts';

export type Io = { out: (line: string) => void; err: (line: string) => void };

/** A path or name as a printed command shows it: quoted only when the shell would split or expand it. */
export const shown = (s: string) => (/^[\w./-]+$/.test(s) ? s : q(s));

/** `name`: the command as typed, like `lr-project`. `out` and `err` take one line each: what they print can come from a run folder or projects.json, which an agent can write. */
export function cliKit(name: string, usage: string, io: Io) {
  const err = (s: string) => io.err(printableLine(s));
  return {
    out: (s: string) => io.out(printableLine(s)),
    err,
    usage(why?: string): 2 {
      if (why) err(`${name}: ${why}`);
      io.err(usage);
      return 2;
    },
    refused(why: string): 1 {
      err(`${name}: ${why}`);
      return 1;
    },
    /** What `--help` does: USAGE on stdout, exit 0. */
    help(): 0 {
      io.out(usage);
      return 0;
    },
  };
}

/**
 * `args[0]` names the subcommand, `options` has the flags each one takes, and its keys are the subcommands there are.
 * `--help` or `-h` before a `--` wins over every other error: a person who asks for help gets it, whatever else they typed.
 * That includes `--name --help`, where the flag lacks its value (spell `--name=--help` to pass the text itself).
 * Returns the parsed arguments, or the exit code to return: `help()`'s, or `usage()`'s for an unknown subcommand or a parse error.
 */
export function parse(args: string[], options: Record<string, ParseArgsOptionsConfig>, usage: (why?: string) => number, help: () => number): { cmd: string; v: Record<string, unknown>; pos: string[] } | number {
  const end = args.indexOf('--');
  if (args.slice(0, end < 0 ? undefined : end).some((a) => a === '--help' || a === '-h')) return help();
  const [cmd = '', ...rest] = args;
  if (!Object.hasOwn(options, cmd)) return usage();
  try {
    const { values: v, positionals: pos } = parseArgs({ args: rest, options: options[cmd], allowPositionals: true, strict: true });
    return { cmd, v, pos };
  } catch (e) {
    return usage((e as Error).message);
  }
}
