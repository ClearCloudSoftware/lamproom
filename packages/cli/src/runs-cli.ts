/**
 * `lr-runs`: lists, shows, stops and pauses runs another process hosts (the app's, or a terminal's), through the
 * run-folder files the runs page writes (flow-logs.ts). Exit 0 done, 1 refused (with why), 2 a bad argument.
 */
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { printable, type Prompts } from './ask/terminal.ts';
import { listRuns, pauseRun, readBrief, readRun, stopRun } from './flow-logs.ts';
import { q } from './knowledge.ts';

/** `tty`: stdin and stdout are both a terminal; `prompts`: stand-ins for @inquirer/prompts (tests). */
export interface RunsDeps { cwd: string; dataDir: string; runsDir: string; tty: boolean; prompts?: Prompts }
type Io = { out: (line: string) => void; err: (line: string) => void };

const USAGE = `usage: pnpm lr-runs list [--json]
       pnpm lr-runs show <run> [--json]
       pnpm lr-runs stop <run> [--step <run number>]
       pnpm lr-runs pause <run>
<run>: a run folder's name in the runs folder, or its path.`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  list: { json: { type: 'boolean' } },
  show: { json: { type: 'boolean' } },
  stop: { step: { type: 'string' } },
  pause: {},
};

/** Where run argument `arg` is: a run folder's path when it holds a `/` or the platform's separator (resolved from `cwd`), else the run named `arg` in `runsDir`. */
export function runAt(arg: string, cwd: string, runsDir: string): { runsDir: string; name: string } {
  if (!arg.includes('/') && !arg.includes(sep)) return { runsDir, name: arg };
  const dir = resolve(cwd, arg);
  return { runsDir: dirname(dir), name: basename(dir) };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
/** A path as lr-run-flow's hints show it: quoted when the shell would split it. */
const shown = (s: string) => (/^[\w./-]+$/.test(s) ? s : q(s));

export async function runsCli(args: string[], io: Io, deps: RunsDeps): Promise<number> {
  // Flow names, steps, questions and folders come from the run folder, which the run's agents can write.
  const out = (s: string) => io.out(printable(s));
  const err = (s: string) => io.err(printable(s));
  const usage = (why?: string) => {
    err(why ? `lr-runs: ${why}\n${USAGE}` : USAGE);
    return 2;
  };
  const refused = (why: string) => {
    err(`lr-runs: ${why}`);
    return 1;
  };
  const [cmd = '', ...rest] = args;
  if (!Object.hasOwn(OPTIONS, cmd)) return usage();
  let v: Record<string, unknown>;
  let pos: string[];
  try {
    ({ values: v, positionals: pos } = parseArgs({ args: rest, options: OPTIONS[cmd], allowPositionals: true, strict: true }));
  } catch (e) {
    return usage((e as Error).message);
  }
  if (pos.length !== (cmd === 'list' ? 0 : 1)) return usage();
  const step = v.step as string | undefined;
  if (step !== undefined && !/^[1-9]\d*$/.test(step)) return usage('--step: a run number, like 2');

  try {
    if (cmd === 'list') {
      const runs = listRuns(deps.runsDir);
      if (v.json) out(JSON.stringify(runs, null, 2));
      else [`runs in ${deps.runsDir}`, ...(runs.length ? runs.map((r) => `${r.name}  ${r.status}  ${r.flow}  ${usd(r.spentUsd)}  ${r.folder}${r.inbox ? `  ${r.inbox} waiting on you` : ''}`) : ['no runs yet'])].forEach((l) => out(l));
      return 0;
    }
    const arg = pos[0];
    const { runsDir, name } = runAt(arg, deps.cwd, deps.runsDir);
    if (!readBrief(runsDir, name)) return refused(`no run ${name} in ${runsDir}`);
    const resume = `pnpm lr-run-flow --resume ${shown(join(runsDir, name))}`;
    if (cmd === 'show') {
      const r = readRun(runsDir, name);
      if (!r) return refused(`no run ${name} in ${runsDir}`); // gone since
      if (v.json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      const asks = r.status === 'waiting' && r.page ? r.asks.filter((a) => a.questions.length) : []; // as the inbox counts them
      [
        `${r.name} · ${r.flow} · ${r.status}${r.pausing ? ' (pausing)' : ''}`,
        `folder   ${r.folder}`,
        `sandbox  ${r.sandbox}`,
        `spent    ${usd(r.spentUsd)} of ${r.budgetUsd ? usd(r.budgetUsd) : 'no ceiling'}`,
        'steps',
        ...r.steps.map((s) => `  ${s.name}  ${s.state}  ${s.attempts}/${s.maxAttempts}  ${s.kind === 'ai' ? (s.model ?? s.adapter) : s.kind === 'shell' ? s.command : 'manual'}${s.gate ? `  ${s.gate.reason}` : ''}`),
        ...(asks.length ? ['asks', ...asks.map((a) => `  ${a.id}  ${a.questions[0].prompt}  → pnpm lr-runs answer ${shown(arg)} ${a.id}`)] : []),
        ...(r.artifacts.length ? ['artifacts', ...r.artifacts.map((a) => `  ${a.type}  ${a.file}`)] : []),
        ...(r.patch ? [`patch    ${join(runsDir, name, 'changes.patch')}`] : []),
        ...(r.status === 'paused' ? [`-- continue with: ${resume}`] : []),
      ].forEach((l) => out(l));
      return 0;
    }
    if (cmd === 'stop') {
      const why = stopRun(runsDir, name, step === undefined ? undefined : Number(step));
      if (why) return refused(why);
      out(step === undefined ? `-- asked ${name} to stop; continue it with: ${resume}` : `-- asked ${name} to stop run ${step}; its step waits for Retry or Fail`);
      return 0;
    }
    const why = pauseRun(runsDir, name);
    if (why) return refused(why);
    out(`-- asked ${name} to pause: the runs going finish and nothing new starts; continue it with: ${resume}`);
    return 0;
  } catch (e) {
    return refused((e as Error).message);
  }
}
