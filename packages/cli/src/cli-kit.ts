/**
 * What every `lr-` command shares: the output closures, the exit codes and the argument parser, so each command file
 * holds only what it does. Exit 0 done, 1 refused (with why), 2 a bad argument. `--help` or `-h` prints USAGE on stdout.
 */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { printableLine } from './ask/terminal.ts';

export type Io = { out: (line: string) => void; err: (line: string) => void };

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

/** Whether `args` ask for help: `--help` or `-h` before a `--`, the one place every `lr-` command stops looking; after it, both are text. */
export function asksHelp(args: string[]): boolean {
  const end = args.indexOf('--');
  return args.slice(0, end < 0 ? undefined : end).some((a) => a === '--help' || a === '-h');
}

type Kit = Pick<ReturnType<typeof cliKit>, 'usage' | 'help'>;

/**
 * The flags and positionals of a command with no subcommand, or the exit code to return: `help()`'s when `args` ask
 * for help (which wins over every other error: a person who asks for help gets it, whatever else they typed, `--name
 * --help` included, where the flag lacks its value; spell `--name=--help` to pass the text itself), or `usage()`'s for
 * a parse error.
 */
export function parseFlags(args: string[], options: ParseArgsOptionsConfig, kit: Kit): { v: Record<string, unknown>; pos: string[] } | number {
  if (asksHelp(args)) return kit.help();
  try {
    const { values: v, positionals: pos } = parseArgs({ args, options, allowPositionals: true, strict: true });
    return { v, pos };
  } catch (e) {
    return kit.usage((e as Error).message);
  }
}

/**
 * `args[0]` names the subcommand, `options` has the flags each one takes, and its keys are the subcommands there are.
 * Returns the parsed arguments, or the exit code to return, as `parseFlags`; an unknown subcommand is `usage()`'s.
 */
export function parse(args: string[], options: Record<string, ParseArgsOptionsConfig>, kit: Kit): { cmd: string; v: Record<string, unknown>; pos: string[] } | number {
  if (asksHelp(args)) return kit.help();
  const [cmd = '', ...rest] = args;
  if (!Object.hasOwn(options, cmd)) return kit.usage();
  const r = parseFlags(rest, options[cmd], kit);
  return typeof r === 'number' ? r : { cmd, ...r };
}
