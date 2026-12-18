/**
 * `pnpm lr-run-agent <task.yaml>`: launch the configured provider, print its
 * events live and append them to runs/<stamp>-<adapter>.jsonl as they come.
 */
import { appendFileSync, closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZERO_USAGE } from '@lamproom/core';
import type { AgentProvider, AgentRun, NormalizedEvent, RunResult, RunSpec } from '@lamproom/core';
import { ClaudeCodeProvider, OpencodeProvider } from '@lamproom/adapters';
import type { connectBox, dockerExecHost, openBox, openRunProxy, pruneProxyNetworks } from '@lamproom/adapters';
import { SHIM_ENTRY } from '@lamproom/ask-user';
import { askAddress, runTemp, startBroker } from './ask/broker.ts';
import type { Answerer } from './ask/broker.ts';
import type { DockerProbe } from './project-image.ts';
import { noTerminal, printable, terminalAnswerer } from './ask/terminal.ts';
import { loadConfig, SKILLS_PLUGIN } from './config.ts';
import { opencodeConfigFor, prepareRun } from './models.ts';
import type { Adapter, RunConfig } from './config.ts';
import { asksHelp } from './cli-kit.ts';
import type { stopPreview } from './preview.ts';

export interface RunDeps {
  /** Base for every relative path. */
  cwd: string;
  makeProvider?: (adapter: Adapter) => AgentProvider;
  print?: (line: string) => void;
  printErr?: (line: string) => void;
  /** Where 'SIGINT' is listened on. */
  signals?: NodeJS.EventEmitter;
  /** Used by the second Ctrl+C. */
  exit?: (code: number) => void;
  now?: () => Date;
  /** Answers the agent's questions; default: the terminal, or a refusal when stdin is not one. */
  answer?: Answerer;
  /** Someone can answer at this terminal; default: `answer` is given, or stdin is a TTY. */
  canAsk?: boolean;
  /** runtime: opensandbox; default: the adapters' own. */
  openBox?: typeof openBox;
  connectBox?: typeof connectBox;
  /** runtime: docker with an agent step: the run's egress proxy; default: the adapters' own. */
  openRunProxy?: typeof openRunProxy;
  pruneProxyNetworks?: typeof pruneProxyNetworks;
  /** runtime: docker: each step's box; default: the adapters' own. */
  dockerExecHost?: typeof dockerExecHost;
  /** runtime: docker without a project memory limit; default: a quarter of what `docker info` reports. */
  dockerMemoryMb?: () => number | undefined;
  /**
   * Lamproom's data folder: where lr-run-flow finds the projects (absent: LAMPROOM_DATA_DIR from `cwd`, else Lamproom's
   * own `data/`, `dataDirOf`), and OpenCode steps then run only on its approved models, on its saved OpenRouter key.
   * The CLIs always pass it (`defaultDataDir()`); without it, as in tests, no model is checked.
   */
  dataDir?: string;
  /**
   * Where lr-run-flow puts its run folders. The CLIs pass `defaultRunsDir(cwd)`, so the app lists the runs and counts their
   * spend; absent, as in tests: `LAMPROOM_RUNS_DIR` from `cwd`, else `runs/` in `cwd`.
   */
  runsDir?: string;
  /** How long lr-run-flow waits before each automatic retry of a transient failure; default: `INFRA_BACKOFF_MS`. */
  infraBackoffMs?: number[];
  /** How often a run waiting for a slot on this machine looks again, in ms; default 1000. */
  queuePollMs?: number;
  /** How long lr-run-flow lets an agent's question wait before it parks the run; default: `PARK_AFTER_MS`. */
  parkAfterMs?: number;
  /** How long a parked agent may take to save its place before it is stopped; default: `PARK_GRACE_MS`. */
  parkGraceMs?: number;
  /** The isolation tier's Docker checks; default: `dockerHasGvisor` and `dockerNotReady` (project.ts). */
  docker?: { gvisor(): boolean; notReady(image: string): string | undefined };
  /** A project image's Docker checks and pull; default: `dockerProbe` (project-image.ts). */
  probe?: DockerProbe;
  /** Stops the workspace's preview before a run takes it; default: `stopPreview` (preview.ts). */
  stopPreview?: typeof stopPreview;
}

/** Lamproom's own data folder, `data/` at the repo root, wherever lr-run-flow is started from. */
const OWN_DATA = fileURLToPath(new URL('../../../data', import.meta.url));
/** Lamproom's own runs folder, `runs/` at the repo root: where the app lists runs and counts their spend. */
export const OWN_RUNS = fileURLToPath(new URL('../../../runs', import.meta.url));
/** Lamproom's data folder: LAMPROOM_DATA_DIR, else its own, as the app has it. */
export const dataDirOf = (deps: Pick<RunDeps, 'cwd' | 'dataDir'>) => deps.dataDir ?? (process.env.LAMPROOM_DATA_DIR ? resolve(deps.cwd, process.env.LAMPROOM_DATA_DIR) : OWN_DATA);

export const WITHDRAWN = '-- question withdrawn: the agent stopped waiting';
export const WITHDRAWN_QUEUED = '-- question withdrawn before it was shown: the agent stopped waiting';

/**
 * The spec as launched: the ask_user shim on `socket`, Claude's own question tool off (so the agent asks
 * through ask_user), and the `skills:` folders copied into a `local` plugin under `tmp`. `env` joins the shim's;
 * `node` runs `shimEntry` (in a sandbox, `node` from PATH and the shim where the box keeps Lamproom's code).
 */
export async function withAsking(config: RunConfig, socket: string, tmp: string, env: Record<string, string> = {}, node = process.execPath, shimEntry = SHIM_ENTRY): Promise<RunSpec> {
  const { adapter, spec, skills } = config;
  const out: RunSpec = {
    ...spec,
    tools: [...(spec.tools ?? []), { name: 'lamproom', command: node, args: [shimEntry], env: { LAMPROOM_ASK_SOCKET: socket, ...env } }],
  };
  if (adapter === 'claude-code') out.toolPolicy = { ...spec.toolPolicy, deny: [...(spec.toolPolicy?.deny ?? []), 'AskUserQuestion'] };
  if (skills.length) {
    const plugin = join(tmp, SKILLS_PLUGIN);
    // ponytail: copied, not linked, links inside included: both CLIs and the plugin-loaded check handle links unreliably.
    // fs.cp, not cpSync: Node 24's cpSync keeps the links inside a folder even with `dereference`.
    for (const s of skills) await cp(s.path, join(plugin, 'skills', s.name), { recursive: true, dereference: true });
    out.capabilities = [...(spec.capabilities ?? []), { id: SKILLS_PLUGIN, provider: adapter, mount: { kind: 'plugin_dir', path: plugin } }];
  }
  return out;
}

export const defaultProvider = (adapter: Adapter): AgentProvider =>
  adapter === 'claude-code' ? new ClaudeCodeProvider() : new OpencodeProvider({ models: {} });

/** Local time as YYYY-MM-DDTHH-MM-SS. */
export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/** Create the log file; a name already taken gets -2, -3, … */
export function openLog(dir: string, name: string): { fd: number; path: string } {
  for (let n = 1; ; n++) {
    const path = join(dir, `${name}${n === 1 ? '' : `-${n}`}.jsonl`);
    try {
      return { fd: openSync(path, 'wx'), path };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
}

export type Log = (kind: string, body: object) => void;

/** Launches and streams one run: each event is logged, shown and handed to `onEvent`; a launch or stream failure becomes a result with `error`. */
export async function streamRun(
  launch: () => AgentRun,
  log: Log,
  show: (line: string) => void,
  onEvent?: (ev: NormalizedEvent) => void,
): Promise<{ result: RunResult; failedTools: number; last?: string }> {
  let run: AgentRun | undefined;
  let failedTools = 0;
  let lastText: string | undefined;
  let lastThinking: string | undefined;
  let usage = ZERO_USAGE; // the running totals, should the stream die before the result
  try {
    run = launch();
    for await (const ev of run.events) {
      log('event', { event: ev });
      onEvent?.(ev);
      if (ev.type === 'usage') usage = ev.usage;
      if (ev.type === 'tool_result' && !ev.ok) failedTools += 1;
      if (ev.type === 'assistant_text') lastText = ev.text;
      if (ev.type === 'thinking') lastThinking = ev.text;
      show(`${ev.type.padEnd(14)} ${JSON.stringify({ ...ev, raw: undefined }).slice(0, 160)}`); // raw is left out: JSON skips undefined
    }
    return { result: await run.result, failedTools, last: lastText ?? lastThinking };
  } catch (e) {
    // ponytail: a stream that died may never settle `result`; report it ourselves.
    run?.stop();
    return { result: { usage, exitCode: 1, error: e instanceof Error ? e.message : String(e) }, failedTools, last: lastText ?? lastThinking };
  }
}

/** `-- N tool call(s) failed` and `-- last message: …`, each only when there is something to say. */
export function summaryLines(failedTools: number, last?: string): string[] {
  return [
    ...(failedTools ? [`-- ${failedTools} tool call${failedTools === 1 ? '' : 's'} failed`] : []),
    ...(last ? [`-- last message: ${last.replace(/\s+/g, ' ').trim().slice(0, 300)}`] : []),
  ];
}

export async function runAgent(args: string[], deps: RunDeps): Promise<number> {
  // The agent chooses some of the text shown, its last message for one.
  const print = (line: string) => (deps.print ?? console.log)(printable(line));
  const printErr = (line: string) => (deps.printErr ?? console.error)(printable(line));
  const signals = deps.signals ?? process;
  const exit = deps.exit ?? process.exit;
  const now = deps.now ?? (() => new Date());

  const USAGE = 'usage: pnpm lr-run-agent <task.yaml>';
  if (asksHelp(args)) {
    print(USAGE); // --help or -h before a --, as in the other lr- commands
    return 0;
  }
  if (args.length !== 1) {
    printErr(USAGE);
    return 2;
  }
  const models = deps.dataDir !== undefined ? await prepareRun(deps.dataDir, printErr) : undefined;
  const loaded = loadConfig(args[0], deps.cwd, models);
  if (!loaded.ok) {
    loaded.errors.forEach((l) => printErr(l));
    return 2;
  }
  const { adapter, yamlPath, unrestrictedShell } = loaded.config;

  let fd: number;
  let path: string;
  try {
    const dir = join(deps.cwd, 'runs');
    mkdirSync(dir, { recursive: true });
    ({ fd, path } = openLog(dir, `${stamp(now())}-${adapter}`));
  } catch (e) {
    printErr(`${args[0]}: runs: cannot create the log: ${(e as Error).message}`);
    return 2;
  }
  const log = (kind: string, body: object) =>
    appendFileSync(fd, JSON.stringify({ kind, at: now().toISOString(), ...body }) + '\n');

  let tmp: string | undefined; // the socket and the skills plugin; made in the setup below
  let run: AgentRun | undefined;
  let firstInterrupt: number | undefined;
  const onInterrupt = () => {
    const at = now().getTime();
    if (firstInterrupt === undefined) {
      firstInterrupt = at;
      print('-- stopping');
      run?.stop();
    } else if (at - firstInterrupt > 300) {
      if (tmp) rmSync(tmp, { recursive: true, force: true }); // exit skips the finally below
      exit(130);
    }
    // ponytail: under `pnpm lr-run-agent` one Ctrl+C arrives twice (the terminal's group signal plus pnpm's
    // forward); a second press within 300 ms counts as the same one.
  };
  // Closing the terminal (SIGHUP) or a kill (SIGTERM) stops the run like Ctrl+C, so it still cleans up.
  const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const sig of STOP_SIGNALS) signals.on(sig, onInterrupt);

  // While a question is on screen, event lines wait so they do not print over the prompt.
  let asking = false;
  const held: string[] = [];
  const show = (line: string) => (asking ? held.push(line) : print(line));
  let broker: Awaited<ReturnType<typeof startBroker>> | undefined;
  try {
    let spec: RunSpec;
    try {
      tmp = runTemp('lr-');
      broker = await startBroker(askAddress(tmp), deps.answer ?? (process.stdin.isTTY ? terminalAnswerer(undefined, print) : noTerminal), {
        onQuestion: (questions, batch) => {
          asking = true; // a batch is on screen, or queued behind one
          log('question', { batch, questions });
        },
        onAnswer: (answers, batch) => log('answer', { batch, answers }),
        onWithdrawn: (batch, shown) => {
          log('withdrawn', { batch });
          show(shown ? WITHDRAWN : WITHDRAWN_QUEUED); // another question may still be on screen
        },
        onDone: () => {
          asking = false;
          held.splice(0).forEach((l) => print(l));
        },
        onInterrupt,
        onParked: () => {}, // lr-run-agent never parks: its question waits at the terminal
        onFailed: () => {},
      });
      spec = await withAsking(loaded.config, askAddress(tmp), tmp);
      // lr-run-agent runs on this machine: a local model's provider points at Ollama's own address.
      const native = adapter === 'opencode' && deps.dataDir !== undefined && opencodeConfigFor(deps.dataDir)(spec.model);
      if (native) spec.capabilities = [...(spec.capabilities ?? []), { id: 'ollama', provider: 'opencode', mount: { kind: 'native', config: native } }];
    } catch (e) {
      // Nothing launched yet; still end the log, and the output, with a result.
      const result: RunResult = { usage: ZERO_USAGE, exitCode: 1, error: `cannot set up the run: ${(e as Error).message}` };
      log('result', { result });
      print(`-- result ${JSON.stringify(result)}`);
      return 1;
    }
    log('start', { yaml: yamlPath, config: spec });
    print(`-- ${adapter} ${spec.model} in ${spec.cwd}`);
    print(`-- log ${path}`);
    if (unrestrictedShell) print(`-- warning: unrestricted shell: commands can write outside ${spec.cwd}`);
    const warning = adapter === 'opencode' && models?.warning(spec.model);
    if (warning) print(`-- warning: ${warning}`);

    // `run` is set as it launches, so Ctrl+C can stop it.
    const { result, failedTools, last } = await streamRun(() => (run = (deps.makeProvider ?? defaultProvider)(adapter).launch(spec)), log, show);
    // Withdraw any question still open before the result, so the log ends with it.
    await broker.close();
    broker = undefined;

    log('result', { result });
    // A run can finish cleanly without doing the task; these two lines make that visible.
    summaryLines(failedTools, last).forEach((l) => print(l));
    print(`-- result ${JSON.stringify(result)}`);
    if (result.error === 'stopped') return 130;
    return !result.error && result.exitCode === 0 ? 0 : 1;
  } finally {
    await broker?.close();
    for (const sig of STOP_SIGNALS) signals.off(sig, onInterrupt);
    closeSync(fd);
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}
