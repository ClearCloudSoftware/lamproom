/**
 * `lr-runs`: lists, shows, stops, pauses and answers runs another process hosts (the app's, or a terminal's), through
 * the run-folder files the runs page writes (flow-logs.ts). Exit 0 done, 1 refused (with why), 2 a bad argument,
 * 130 Ctrl+C at a question.
 */
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { ParseArgsOptionsConfig } from 'node:util';
import { askStep } from '../../core/src/hitl/question.ts';
import { printable, type Prompts, terminalAnswerer } from './ask/terminal.ts';
import { cliKit, type Io, parse, parseFlags } from './cli-kit.ts';
import { shown } from './page-shared.ts';
import { answerInLamproom } from './escalation.ts';
import { dismissRun, listRuns, pauseRun, readBrief, readRun, type RunBrief, stopRun } from './flow-logs.ts';
import { readInbox } from './inbox.ts';

/** `tty`: stdin and stdout are both a terminal; `prompts`: stand-ins for @inquirer/prompts (tests). */
export interface RunsDeps { cwd: string; dataDir: string; runsDir: string; tty: boolean; prompts?: Prompts }

const USAGE = `usage: pnpm lr-runs list [--json]
       pnpm lr-runs show <run> [--json]
       pnpm lr-runs stop <run> [--step <run number>]
       pnpm lr-runs pause <run>
       pnpm lr-runs answer <run> [<ask id>] [--answers <json>]
       pnpm lr-runs dismiss <run>
<run>: a run folder's name in the runs folder, or its path.`;
const INBOX_USAGE = 'usage: pnpm lr-inbox [--json]';
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  list: { json: { type: 'boolean' } },
  show: { json: { type: 'boolean' } },
  stop: { step: { type: 'string' } },
  pause: {},
  dismiss: {},
  answer: { answers: { type: 'string' } },
};

/** Where run argument `arg` is: a run folder's path when it holds a `/` or the platform's separator (resolved from `cwd`), else the run named `arg` in `runsDir`. */
export function runAt(arg: string, cwd: string, runsDir: string): { runsDir: string; name: string } {
  if (!arg.includes('/') && !arg.includes(sep)) return { runsDir, name: arg };
  const dir = resolve(cwd, arg);
  return { runsDir: dirname(dir), name: basename(dir) };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
/** What continues the paused run `name`: the same command `lr-runs` and the inbox both print. */
const resumeHint = (runsDir: string, name: string) => `pnpm lr-run-flow --resume ${shown(join(runsDir, name))}`;
/** Oldest first; an ask with no readable time after the rest, by id, as the inbox ranks its cards. */
const byAge = (a: RunBrief['asks'][number], b: RunBrief['asks'][number]) => {
  const [x, y] = [Date.parse(a.at), Date.parse(b.at)];
  return Number(Number.isNaN(x)) - Number(Number.isNaN(y)) || x - y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
};
/** The asks a person can answer now, oldest first: as the inbox counts them, only while the run waits on the page. */
const openAsks = (r: RunBrief) => (r.status === 'waiting' && r.page ? r.asks.filter((a) => a.questions.length).sort(byAge) : []);

export async function runsCli(args: string[], io: Io, deps: RunsDeps): Promise<number> {
  const kit = cliKit('lr-runs', USAGE, io);
  const { out, err, usage, refused } = kit;
  const parsed = parse(args, OPTIONS, kit);
  if (typeof parsed === 'number') return parsed;
  const { cmd, v, pos } = parsed;
  const [least, most] = cmd === 'list' ? [0, 0] : cmd === 'answer' ? [1, 2] : [1, 1];
  if (pos.length < least || pos.length > most) return usage();
  const step = v.step as string | undefined;
  if (step !== undefined && !/^[1-9]\d*$/.test(step)) return usage('--step: a run number, like 2');

  try {
    if (cmd === 'list') {
      const runs = listRuns(deps.runsDir);
      if (v.json) io.out(printable(JSON.stringify(runs, null, 2)));
      else [`runs in ${deps.runsDir}`, ...(runs.length ? runs.map((r) => `${r.name}  ${r.status}  ${r.flow}  ${usd(r.spentUsd)}  ${r.folder}${r.inbox ? `  ${r.inbox} waiting on you` : ''}`) : ['no runs yet'])].forEach((l) => out(l));
      return 0;
    }
    const arg = pos[0];
    const { runsDir, name } = runAt(arg, deps.cwd, deps.runsDir);
    const brief = readBrief(runsDir, name);
    if (!brief) return refused(`no run ${name} in ${runsDir}`);
    const resume = resumeHint(runsDir, name);
    if (cmd === 'answer') {
      const open = openAsks(brief);
      const stuck = brief.status === 'paused' ? `; continue it with: ${resume}, which asks its gates and questions again` : !brief.page && brief.status !== 'done' && brief.status !== 'failed' ? '; it takes answers only in the terminal it runs in' : '';
      if (!open.length) return refused(`nothing to answer in ${name}: it is ${brief.status}${stuck}`);
      const id = pos[1];
      const ask = id === undefined ? open[0] : open.find((a) => a.id === id);
      if (!ask) return refused(`no open question ${id} in ${name}; pnpm lr-runs show ${shown(arg)} lists them`);
      let answers: Record<string, unknown>;
      if (v.answers !== undefined) {
        if (id === undefined) return usage('--answers needs the ask id');
        let given: unknown;
        try {
          given = JSON.parse(v.answers as string);
        } catch {
          // not JSON: refused below
        }
        if (!given || typeof given !== 'object' || Array.isArray(given)) {
          err('lr-runs: --answers: a JSON object, like {"decision":"approve"}');
          return 2;
        }
        answers = given as Record<string, unknown>;
      } else {
        if (!deps.tty) {
          err("lr-runs: no terminal to ask in; give the ask id and --answers '<json>'"); // a script or an agent: never wait on stdin
          return 2;
        }
        out(`-- ${name} · ${askStep(ask) ?? 'question'} (${ask.id})`);
        try {
          answers = await terminalAnswerer(deps.prompts, out)(ask.questions, new AbortController().signal);
        } catch (e) {
          if ((e as Error).name !== 'ExitPromptError') throw e;
          out('-- not answered'); // Ctrl+C
          return 130;
        }
      }
      // Answered on the page or in Slack while this one was asked: answerAsk's exclusive write keeps the first answer.
      const r = answerInLamproom(deps.dataDir, runsDir, name, ask.id, answers);
      if ('error' in r) {
        // Its host died while you answered: the run is paused now, and only --resume asks the question again.
        if (readBrief(runsDir, name)?.status === 'paused') return refused(`${name} stopped while you answered, so the answer was not taken; continue it with: ${resume}, which asks its gates and questions again`);
        return refused(r.error);
      }
      out(`-- answered ${ask.id}; the run takes it within a second`); // written already: Slack's repaint can take up to 15 seconds
      if (open.length > 1) out(`-- ${open.length - 1} more open: pnpm lr-runs answer ${shown(arg)}`);
      await r.noted;
      return 0;
    }
    if (cmd === 'show') {
      const r = readRun(runsDir, name);
      if (!r) return refused(`no run ${name} in ${runsDir}`); // gone since
      if (v.json) {
        io.out(printable(JSON.stringify(r, null, 2)));
        return 0;
      }
      const asks = openAsks(r);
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
    if (cmd === 'dismiss') {
      if (brief.status !== 'paused') return refused(`${name} is ${brief.status}, not paused; only a paused run can be dismissed`);
      if (!dismissRun(runsDir, name)) return refused(`${name} is not a paused run`); // changed since
      out(`-- dismissed ${name}: its gates leave the inbox; continue it with: ${resume}, and a gate it stops at again comes back`);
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

/** `lr-inbox`: what waits on a person, oldest first, each with the command that answers it, then the steps running now. */
export function inboxCli(args: string[], io: Io, deps: Pick<RunsDeps, 'dataDir' | 'runsDir'>): number {
  const kit = cliKit('lr-inbox', INBOX_USAGE, io); // summaries and step names come from run folders, as in lr-runs
  const { out, usage, refused } = kit;
  const parsed = parseFlags(args, { json: { type: 'boolean' } }, kit);
  if (typeof parsed === 'number') return parsed;
  if (parsed.pos.length) return usage(`unexpected argument '${parsed.pos[0]}'; it takes no arguments`);
  const json = !!parsed.v.json;
  try {
    const { cards, running } = readInbox(deps.runsDir, deps.dataDir);
    if (json) {
      io.out(printable(JSON.stringify({ cards, running }, null, 2)));
      return 0;
    }
    out(cards.length ? `${cards.length} waiting on you` : `nothing waiting on you in ${deps.runsDir}`); // a run started elsewhere is in another runs folder
    for (const c of cards) {
      out(`${c.kind}  ${c.run}  ${c.step}  ${c.summary}`);
      out(c.ask ? `  → pnpm lr-runs answer ${c.run} ${c.ask.id}` : `  → ${resumeHint(deps.runsDir, c.run)}`);
      if (c.kind === 'paused') out(`  → or pnpm lr-runs dismiss ${c.run}`);
    }
    if (running.length) out('running now');
    for (const s of running) out(`  ${s.run}  ${s.step}  ${s.model}`);
    return 0;
  } catch (e) {
    return refused((e as Error).message);
  }
}
