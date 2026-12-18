/**
 * The flow designer's view of lr-run-flow's run folders: `runs/<stamp>-<flow>/`, each with its pinned `flow.json`,
 * its `state.json`, and one `<NNN>-<step>.jsonl` log per step run, a line per event as the adapter emitted it.
 */
import { closeSync, constants, fstatSync, lstatSync, lutimesSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import type { FlowState, Gate, RunRecord } from '../../core/src/flow/engine.ts';
import type { Question } from '../../core/src/hitl/question.ts';
import { hostGit } from '@lamproom/adapters';
import { z } from 'zod';
import { type PageAsk, QuestionsSchema } from './ask/page.ts';
import { costTime, dayOf, startOf } from './budget.ts';
import { isDir, isFile, readPlain } from './config.ts';
import type { FlowConfig } from './flow-config.ts';
import { findProject } from './isolation.ts';
import { linkRefusal } from './lock.ts';

/**
 * `running`: its host is alive. `queued`: alive, with every run waiting for a free slot on this machine (Runs at once).
 * `waiting`: alive, and asking the page. `paused`: no host, not ended, so
 * `--resume` continues it (stopped, paused at a gate, over budget, or crashed). `starting`: no state yet.
 */
export type RunStatus = 'starting' | 'running' | 'queued' | 'waiting' | 'paused' | 'done' | 'failed';
/** The recipe version a run started on: its file's path and the version number (flow-versions.ts); absent when none was recorded. */
export interface RunRecipe { path: string; version: number }
/** `folder`: where the run works; `spentUsd`: what its step runs cost so far; `spentByDay`: the same by the local day each cost was spent on (`'2026-12-06'`), positive sums only (`costTime`, `budget.ts`); `inbox`: the cards the run puts in the inbox (`inboxOf`); `claudeUsd`, `claudeByDay`: the part of both that Claude step runs cost at list price (the subscription does not bill it), absent when none; `appPid`: in `liveRuns` only, the desktop app whose quit stops the run, absent when no app started it. */
export interface RunSummary { name: string; flow: string; status: RunStatus; folder: string; spentUsd: number; spentByDay: Record<string, number>; inbox: number; recipe?: RunRecipe; appPid?: number; claudeUsd?: number; claudeByDay?: Record<string, number> }

/** The steps a pin runs on Claude: no API key reaches them, so they run on the subscription and their dollars are list price, not billed. Draft mode moves a step to OpenCode in the pin itself, so the pin names the adapter that ran. */
export const planSteps = (pin: unknown): Set<string> =>
  new Set(Object.entries((pin as { config?: { steps?: Record<string, { run?: { adapter?: unknown } }> } } | undefined)?.config?.steps ?? {}).filter(([, s]) => s?.run?.adapter === 'claude-code').map(([name]) => name));

/** `recipe` of a run's pin, read for the pages; undefined for a run from before versions, or one whose database failed. */
function recipeOf(pin: { config?: { yamlPath?: string }; recipe?: { version?: unknown } } | undefined): RunRecipe | undefined {
  const version = pin?.recipe?.version;
  const path = pin?.config?.yamlPath;
  return typeof path === 'string' && typeof version === 'number' && Number.isInteger(version) && version > 0 ? { path, version } : undefined;
}
/** One step run's log: `lines` are its JSONL lines parsed, the unreadable ones left out. */
export interface StepLog { run: number; step: string; lines: Record<string, unknown>[] }

const RUN = /^[\w.-]+$/;
export const ARTIFACT_MAX_BYTES = 4 * 1024 * 1024;
const LOG = /^(\d{3,})-([a-z0-9][a-z0-9_-]*)\.jsonl$/;
export const json = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
};

/** A run's cost counts only when it is a positive finite number: a box can write `state.json`, so a negative or odd cost must not lower or break a spend. */
export const countedCost = (c: unknown): number => (typeof c === 'number' && Number.isFinite(c) && c > 0 ? c : 0);

/** The run folders in `runsDir`, newest first (their names start with the time they started). */
export function listRuns(runsDir: string): RunSummary[] {
  if (!isDir(runsDir)) return [];
  return readdirSync(runsDir)
    .filter((n) => RUN.test(n) && isFile(join(runsDir, n, 'flow.json')))
    .sort()
    .reverse()
    .map((name) => {
      const pin = json(join(runsDir, name, 'flow.json')) as { config?: { name?: string; folder?: string; yamlPath?: string }; recipe?: { version?: unknown } } | undefined;
      const state = json(join(runsDir, name, 'state.json')) as { runs?: { step?: unknown; costUsd?: unknown; costAt?: unknown }[] } | undefined;
      const start = startOf(name);
      const plan = planSteps(pin);
      let spentUsd = 0;
      let claudeUsd = 0;
      const spentByDay: Record<string, number> = {};
      const claudeByDay: Record<string, number> = {};
      for (const r of Array.isArray(state?.runs) ? state.runs : []) { // a box can write state.json: any shape
        const cost = countedCost(r?.costUsd);
        const day = cost > 0 ? dayOf(costTime(r?.costAt, start)) : '';
        spentUsd += cost;
        if (day) spentByDay[day] = (spentByDay[day] ?? 0) + cost; // no day (a folder name with no time, no costAt) stays out of every day, as it stays out of every month
        if (typeof r?.step === 'string' && plan.has(r.step)) {
          claudeUsd += cost;
          if (day) claudeByDay[day] = (claudeByDay[day] ?? 0) + cost;
        }
      }
      const status = statusOf(join(runsDir, name));
      // A dismissed paused run counts 0 either way: it is not read again on every poll.
      const waiting = status === 'waiting' || (status === 'paused' && !isDismissed(join(runsDir, name))) ? inboxOf(runsDir, name) : undefined;
      const inbox = waiting ? waiting.asks.length + waiting.steps.length : 0;
      return { name, flow: pin?.config?.name ?? '', status, folder: pin?.config?.folder ?? '', spentUsd, spentByDay, inbox, ...(claudeUsd > 0 && { claudeUsd, claudeByDay }), ...(recipeOf(pin) && { recipe: recipeOf(pin) }) };
    });
}

const mtime = (path: string) => (isFile(path) ? statSync(path).mtimeMs : NaN);
/** The paused run in `dir` was dismissed from the inbox since its state last changed: resuming it writes state.json, so a gate it stops at again comes back. */
export const isDismissed = (dir: string): boolean => mtime(join(dir, 'dismissed')) >= mtime(join(dir, 'state.json'));
/** Takes the paused run `name` out of the inbox (its run page still has it); false when there is no such run or it isn't paused. */
export function dismissRun(runsDir: string, name: string): boolean {
  const dir = join(runsDir, name);
  if (!RUN.test(name) || name.startsWith('.') || !isFile(join(dir, 'flow.json')) || statusOf(dir) !== 'paused') return false;
  writeFresh(join(dir, 'dismissed'), ''); // a new file each time, so a second dismissal is newer too
  return true;
}

/**
 * Writes `data` as a new file at `path`, in a folder a run's agents may have written: what is there goes first (a link
 * itself, never what it points to; rmSync leaves a dangling link in place and refuses one to a folder), and `wx` refuses a
 * link planted in between.
 */
function writeFresh(path: string, data: string | Buffer) {
  try {
    unlinkSync(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  writeFileSync(path, data, { flag: 'wx' });
}

/**
 * A run's status as a task card reads it: `statusOf`'s, `'dismissed'` while the run stays dismissed from the inbox (its status
 * stays `paused`; `isDismissed` is what ends it for a card, and a resume that writes state.json again makes it live), undefined
 * when there is no such run folder.
 */
export function runStatus(runsDir: string, name: string): RunStatus | 'dismissed' | undefined {
  const dir = join(runsDir, name);
  if (!RUN.test(name) || name.startsWith('.') || !isFile(join(dir, 'flow.json'))) return undefined;
  if (isDismissed(dir)) return 'dismissed';
  return statusOf(dir);
}

/**
 * The step a failed run never got past, when it ran no other: a flow's first step (feature's triage, bugfix's
 * reproduce) turned the task away. Undefined for any other run, or one that ran nothing.
 */
export function turnedAwayAt(runsDir: string, name: string): string | undefined {
  if (!RUN.test(name) || name.startsWith('.')) return undefined;
  const state = json(join(runsDir, name, 'state.json')) as { status?: string; runs?: { step: string }[] } | undefined;
  const steps = new Set(state?.runs?.map((r) => r.step));
  return state?.status === 'failed' && steps.size === 1 ? [...steps][0] : undefined;
}

/** Every step log of the run `name`, in run order; undefined when there is no such run. */
export function readLogs(runsDir: string, name: string): StepLog[] | undefined {
  const dir = join(runsDir, name);
  if (!RUN.test(name) || name.startsWith('.') || !isDir(dir)) return undefined;
  return readdirSync(dir)
    .map((f) => LOG.exec(f))
    .filter((m) => m !== null)
    .map((m) => ({
      run: Number(m[1]),
      step: m[2],
      // ponytail: re-reads whole files on every poll; read from an offset if logs grow past a few MB
      lines: readFileSync(join(dir, m[0]), 'utf8')
        .split('\n')
        .flatMap((l) => {
          try {
            return l ? [JSON.parse(l) as Record<string, unknown>] : [];
          } catch {
            return []; // a line still being written
          }
        }),
    }))
    .sort((a, b) => a.run - b.run);
}

const alive = (pid: unknown) => {
  if (typeof pid !== 'number' || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};
/**
 * An ask as lr-run-flow writes it. The run folder is Lamproom's, but an agent on this machine (Trusted) can write
 * there, so a file is checked before the page or Slack renders it; one that does not pass is left out.
 */
const AskSchema = z.object({
  id: z.string().regex(/^[\w-]+$/),
  heading: z.string(),
  at: z.string().default(''), // missing: never escalates (Date.parse('') is NaN)
  questions: QuestionsSchema,
});
const asksOf = (dir: string): PageAsk[] =>
  isDir(join(dir, 'asks'))
    ? readdirSync(join(dir, 'asks'))
        .filter((f) => f.endsWith('.json'))
        .sort()
        .flatMap((f) => {
          const a = AskSchema.safeParse(json(join(dir, 'asks', f)));
          return a.success ? [a.data] : [];
        })
    : [];
const hostOf = (dir: string) => json(join(dir, 'host.json')) as { pid?: number; page?: boolean; pausing?: boolean; queued?: boolean; appPid?: unknown } | undefined;

function statusOf(dir: string): RunStatus {
  const state = json(join(dir, 'state.json')) as { status?: string } | undefined;
  // No state and no live host: it died before its first state.json, and `--resume` refuses it, so it has failed. A
  // state.json there but unreadable (a box wrote it) stays paused, as before.
  if (!state) return alive(hostOf(dir)?.pid) ? 'starting' : isFile(join(dir, 'state.json')) ? 'paused' : 'failed';
  if (state.status === 'done' || state.status === 'failed') return state.status;
  if (!alive(hostOf(dir)?.pid)) return 'paused';
  if (asksOf(dir).length) return 'waiting';
  return hostOf(dir)?.queued ? 'queued' : 'running';
}

export interface StepView {
  name: string;
  kind: 'ai' | 'shell' | 'manual';
  adapter?: string;
  model?: string;
  effort?: string;
  /** The class the step asked for and the profile that picked its model, as the run started. */
  class?: string;
  profile?: string;
  command?: string;
  /** A shell step that is the project's app check: the flow said `app: true`, which loads as a shell step. The run page calls it `app`. */
  app?: true;
  /** A manual step: what the person does. */
  instructions?: string;
  state: string;
  attempts: number;
  maxAttempts: number;
  outcome?: string;
  gate?: Gate;
  /** Its agent's question waits for a person: its run parked, unanswered, and nothing runs meanwhile. */
  parked?: true;
  /** The parked run's questions, when they pass the checks an ask's do (a box can write state.json). */
  parkedAsks?: Question[];
}
export interface RunView extends RunRecord { startedAt?: string; endedAt?: string }
/** `by`: the step that makes it, `kind` that step's kind; `modifiedAt`: the file's mtime in ms, its version. */
export interface ArtifactView { type: string; file: string; bytes: number; by?: string; kind?: 'ai' | 'shell' | 'manual'; modifiedAt: number }
export interface RunArtifact extends ArtifactView { run: string; flow: string; status: RunStatus }
/** What the inbox reads of a run, from flow.json, state.json, host.json and asks/ only: never its logs, artifacts or patch. */
export interface RunBrief {
  name: string;
  flow: string;
  status: RunStatus;
  /** The host takes decisions from the page (`--page`). */
  page: boolean;
  /** The host was asked to pause: the runs going finish and nothing new starts. */
  pausing: boolean;
  folder: string;
  /** The recipe version the run started on. */
  recipe?: RunRecipe;
  steps: StepView[];
  asks: PageAsk[];
}
export interface RunDetail extends RunBrief {
  budgetUsd: number;
  sandbox: string;
  runs: RunView[];
  spentUsd: number;
  wastedUsd: number;
  artifacts: ArtifactView[];
  /** The slug of the project that owns the run's folder; none when no project does. */
  projectSlug?: string;
  /** `changes.patch` (an OpenSandbox run's edits), cut at PATCH_MAX bytes. */
  patch?: { text: string; cut: boolean };
  /** Time gates have waited on a person, in ms: from each gate opening to its decision, or to now if still open. */
  waitingMs: number;
}

/** A `flow.jsonl` line as `waitingOf` reads it. The file is the run's own, but an agent can write there: nothing here is checked. */
export interface FlowLine { at?: string; event?: { type: string; step?: string }; commands?: { type: string; step?: string }[] }

/** Gate waits from `flow.jsonl`: a gate opens with its command (a resume asking it again keeps it open) and closes on its decide. */
export function waitingOf(lines: FlowLine[], now = Date.now()): number {
  const open = new Map<string | undefined, number>();
  let ms = 0;
  for (const l of lines) {
    const at = Date.parse(l.at as string);
    if (l.event?.type === 'decide' && open.has(l.event.step)) {
      ms += at - open.get(l.event.step)!;
      open.delete(l.event.step);
    }
    for (const c of l.commands ?? []) if (c.type === 'gate' && !open.has(c.step)) open.set(c.step, at);
    if (l.commands?.some((c) => c.type === 'end')) open.clear();
  }
  for (const at of open.values()) ms += now - at;
  return ms;
}

export const jsonl = (path: string): Record<string, unknown>[] =>
  isFile(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((l) => {
          try {
            const v = l ? JSON.parse(l) : undefined;
            return v && typeof v === 'object' ? [v] : []; // an agent can write the run folder: a line that isn't an object is skipped
          } catch {
            return [];
          }
        })
    : [];

const PATCH_MAX = 300_000;
/** A run with a host still at it: the one list of live statuses, for the runs page, the inbox and a project's removal. */
export const LIVE: ReadonlySet<RunStatus> = new Set(['starting', 'running', 'queued', 'waiting']);

/**
 * The runs with a host going right now, each with `appPid` when the desktop app started it: quitting that app stops it.
 * A run started from a terminal or by another server has none, and keeps going.
 */
export const liveRuns = (runsDir: string): RunSummary[] =>
  listRuns(runsDir)
    .filter((r) => LIVE.has(r.status))
    .map((r) => {
      const appPid = hostOf(join(runsDir, r.name))?.appPid; // an agent can write host.json: only a pid counts
      return typeof appPid === 'number' && Number.isSafeInteger(appPid) && appPid > 0 ? { ...r, appPid } : r;
    });

type Pin = { config: FlowConfig; artifactsDir: string; recipe?: { version?: unknown } };

/** The pinned flow of run `name`; undefined unless it is a real run folder. The path-traversal guard for every reader of a run. */
function pinOf(runsDir: string, name: string): Pin | undefined {
  const dir = join(runsDir, name);
  if (!RUN.test(name) || name.startsWith('.') || !isFile(join(dir, 'flow.json'))) return undefined;
  const pin = json(join(dir, 'flow.json')) as Pin | undefined;
  // A pin without its flow, steps or artifacts folder is not one a reader can use: a 404, not a throw.
  const ok = Array.isArray(pin?.config?.flow?.steps) && typeof pin?.config?.steps === 'object' && !!pin.config.steps && typeof pin.artifactsDir === 'string';
  return ok ? pin : undefined;
}

/** The top-level regular `*.md` files of `dir`, never a link (the page would show its target); undefined when `dir` is missing. */
function artifactFiles(dir: string): { name: string; file: string; at: Stats }[] | undefined {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return undefined; // missing, or deleted while we read
  }
  return names
    .filter((f) => f.endsWith('.md'))
    .flatMap((name) => {
      const file = join(dir, name);
      const at = lstatSync(file, { throwIfNoEntry: false });
      return at?.isFile() ? [{ name, file, at }] : [];
    });
}

/**
 * Copies a run's artifacts into `<runDir>/artifacts/`, overwriting, so cleaning up its workspace doesn't delete the only
 * copy. The same files the page lists: an agent wrote them, so a link is skipped, never followed. Nothing is written through
 * a link either: a linked `<runDir>/artifacts` is refused (a throw), and a link in it is replaced.
 */
export function keepArtifacts(artifactsDir: string, runDir: string, stamp: typeof lutimesSync = lutimesSync): void {
  const files = artifactFiles(artifactsDir);
  if (!files?.length) return;
  const kept = join(runDir, 'artifacts');
  const link = linkRefusal(kept);
  if (link) throw new Error(link);
  mkdirSync(kept, { recursive: true });
  // ponytail: no size limit, so a big artifacts folder is copied whole; cap it here if one ever is.
  // ponytail: `kept` is checked once, so a link swapped in for it during the copies is followed; no box sees the run folder,
  // so only a process on this machine could. Write through a folder fd if one ever does.
  for (const f of files) {
    let fd: number;
    try {
      // As listed, never through a link: an agent may have swapped one in since.
      fd = openSync(f.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
      continue; // gone, or now a link
    }
    try {
      const at = fstatSync(fd);
      if (!at.isFile()) continue; // now a FIFO or a folder
      const copy = join(kept, f.name);
      writeFresh(copy, readFileSync(fd));
      try {
        stamp(copy, at.atime, at.mtime); // the Artifacts page sorts on the time it was changed, not on when it was kept
      } catch {
        /* a time is cosmetic: a filesystem that refuses it (EPERM, ENOSYS) never stops the copies */
      }
    } finally {
      closeSync(fd);
    }
  }
  // A file the agent deleted since an earlier keep is not kept either: the page would show it back once the worktree is gone.
  const now = new Set(files.map((f) => f.name));
  for (const name of readdirSync(kept)) {
    if (!name.endsWith('.md') || now.has(name)) continue;
    try {
      unlinkSync(join(kept, name)); // a link is removed, never followed
    } catch {
      /* gone already, or not ours to remove: the copy is only a convenience */
    }
  }
}

/** A run's artifacts in step order (those no step makes last, then by type): its live folder, else the copy in its run folder; undefined when both are gone. */
function artifactsOf(pin: Pin, runDir: string): ArtifactView[] | undefined {
  const live = artifactFiles(pin.artifactsDir);
  const files = live?.length ? live : (artifactFiles(join(runDir, 'artifacts')) ?? live); // a live folder with nothing in it (a cleaned worktree) is not the answer
  if (!files) return undefined;
  const { flow, steps } = pin.config;
  const order = (a: ArtifactView) => (a.by ? flow.steps.findIndex((s) => s.id === a.by) : flow.steps.length);
  return files
    .map(({ name, file, at }): ArtifactView => {
      const type = name.slice(0, -3);
      const by = flow.steps.find((s) => s.produces?.includes(type))?.id;
      return { type, file, bytes: at.size, by, kind: by ? steps[by]?.kind : undefined, modifiedAt: at.mtimeMs };
    })
    .sort((a, b) => order(a) - order(b) || a.type.localeCompare(b.type));
}

/** The run's pin, state and brief, each file read once; undefined when there is no such run. */
function headOf(runsDir: string, name: string): { dir: string; pin: Pin; state: FlowState | undefined; brief: RunBrief } | undefined {
  const dir = join(runsDir, name);
  const pin = pinOf(runsDir, name);
  if (!pin) return undefined;
  const { config } = pin;
  // A box can write state.json: `runs` not an array reads as none, `steps` not an object as none, a record that isn't an object is dropped.
  const raw = json(join(dir, 'state.json')) as FlowState | null | undefined;
  const isObj = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
  const state: FlowState | undefined = isObj(raw)
    ? { ...raw!, runs: Array.isArray(raw!.runs) ? raw!.runs.filter(isObj) : [], steps: isObj(raw!.steps) ? raw!.steps : {} }
    : undefined;
  const steps = config.flow.steps.map((def): StepView => {
    const step = config.steps[def.id];
    const at = state?.steps[def.id];
    const last = state?.runs.findLast((r) => r.step === def.id);
    const asked = at?.state === 'running' && last?.parked && !last.answers ? QuestionsSchema.safeParse(last.parked.questions) : undefined;
    return {
      name: def.id,
      kind: step.kind,
      ...(step.kind === 'ai' ? { adapter: step.run.adapter, model: step.run.spec.model, ...(step.run.spec.effort && { effort: step.run.spec.effort }), ...step.resolved } : step.kind === 'manual' ? { instructions: step.instructions } : { command: step.command, ...(step.app && { app: true as const }) }),
      state: at?.state ?? 'pending',
      attempts: at?.attempts ?? 0,
      maxAttempts: def.maxAttempts,
      ...(at?.outcome && { outcome: at.outcome }),
      ...(at?.gate && { gate: at.gate }),
      ...(asked && { parked: true as const }),
      ...(asked?.success && asked.data.length > 0 && { parkedAsks: asked.data }),
    };
  });
  const host = hostOf(dir);
  const brief = {
    name,
    flow: config.name,
    status: statusOf(dir),
    page: !!host?.page && alive(host?.pid),
    pausing: !!host?.pausing && alive(host?.pid),
    folder: config.folder,
    ...(recipeOf(pin) && { recipe: recipeOf(pin) }),
    steps,
    asks: asksOf(dir),
  };
  return { dir, pin, state, brief };
}

/** What the inbox reads of one run (see RunBrief); undefined when there is no such run. */
export const readBrief = (runsDir: string, name: string): RunBrief | undefined => headOf(runsDir, name)?.brief;

/**
 * What in run `name` waits on you: the one rule behind both the rail's Inbox count and the inbox's cards. While the run
 * waits: its asks that have questions, if its host takes the page's answers. While it is paused and not dismissed: its
 * steps awaiting approval with a gate, and its parked steps with questions. Undefined, so nothing shows or counts, when
 * its flow.json isn't a pin the inbox can read.
 */
export function inboxOf(runsDir: string, name: string): { run: RunBrief; asks: PageAsk[]; steps: StepView[] } | undefined {
  try {
    const run = readBrief(runsDir, name);
    if (!run) return undefined;
    const asks = run.status === 'waiting' && run.page ? run.asks.filter((a) => a.questions.length) : []; // an ask with nothing to answer has no card
    const paused = run.status === 'paused' && !isDismissed(join(runsDir, name));
    const steps = paused ? run.steps.filter((s) => (s.state === 'awaiting_approval' && s.gate) || s.parkedAsks?.length) : [];
    return { run, asks, steps };
  } catch {
    return undefined; // a pin from an older Lamproom, or one an agent wrote, that reading trips on
  }
}

/** What the run page shows of one run; undefined when there is no such run. */
export function readRun(runsDir: string, name: string): RunDetail | undefined {
  const head = headOf(runsDir, name);
  if (!head) return undefined;
  const { dir, pin, state, brief } = head;
  const { config } = pin;
  const logs = readLogs(runsDir, name) ?? [];
  const times = new Map(logs.map((l) => [l.run, { startedAt: l.lines[0]?.at as string | undefined, endedAt: l.lines.findLast((x) => x.kind === 'result')?.at as string | undefined }]));
  const runs = (state?.runs ?? []).map((r) => ({ ...r, ...times.get(r.id) }));
  const cost = (rs: RunRecord[]) => rs.reduce((n, r) => n + countedCost(r.costUsd), 0);
  const patchFile = join(dir, 'changes.patch');
  let patch: RunDetail['patch'];
  if (isFile(patchFile)) {
    const text = readFileSync(patchFile, 'utf8');
    patch = { text: text.slice(0, PATCH_MAX), cut: text.length > PATCH_MAX };
  }
  const sandbox = !config.sandbox
    ? 'none · runs on this machine'
    : config.sandbox.runtime === 'opensandbox'
      ? `opensandbox · egress ${config.sandbox.egress?.length ? `allows ${config.sandbox.egress.join(', ')}` : 'default-deny'}`
      : `docker · ${config.sandbox.image}`;
  return {
    ...brief,
    budgetUsd: config.budgetUsd,
    sandbox,
    runs,
    spentUsd: cost(runs),
    wastedUsd: cost(runs.filter((r) => r.wasted)),
    artifacts: artifactsOf(pin, dir) ?? [],
    ...(patch && { patch }),
    waitingMs: waitingOf(jsonl(join(dir, 'flow.jsonl')) as FlowLine[]),
  };
}

/** The artifact `type` of run `name`, read for the page, `cut` when the file is over `ARTIFACT_MAX_BYTES`; undefined unless the run pinned an artifact of that type. */
export function readArtifact(runsDir: string, name: string, type: string): { text: string; cut: boolean } | undefined {
  const pin = pinOf(runsDir, name);
  const a = pin && artifactsOf(pin, join(runsDir, name))?.find((x) => x.type === type);
  if (!a) return undefined;
  const text = readPlain(a.file, ARTIFACT_MAX_BYTES);
  // The size on disk, not the text's: a byte that isn't UTF-8 reads as a 3-byte U+FFFD.
  return text === undefined ? undefined : { text, cut: (lstatSync(a.file, { throwIfNoEntry: false })?.size ?? 0) > ARTIFACT_MAX_BYTES };
}

/**
 * The artifacts of every run `owned` accepts (by the folder it worked in), newest run first. `gone` counts those
 * runs whose artifacts folder was cleaned up.
 */
export function listArtifacts(runsDir: string, owned: (folder: string) => boolean): { artifacts: RunArtifact[]; gone: number } {
  const artifacts: RunArtifact[] = [];
  let gone = 0;
  for (const r of listRuns(runsDir)) {
    if (!owned(r.folder)) continue;
    const pin = pinOf(runsDir, r.name);
    if (!pin) continue; // not a pin the page can read: skipped, not "gone"
    const found = artifactsOf(pin, join(runsDir, r.name));
    if (!found) {
      if (!LIVE.has(r.status)) gone++; // a live run's folder can be missing for a moment (not made yet, or reset): not lost
    }
    else artifacts.push(...found.map((a) => ({ ...a, run: r.name, flow: r.flow, status: r.status })));
  }
  return { artifacts, gone };
}

/**
 * Writes the page's answer to the open ask `id` of run `name`, once each answer fits its question: a select's
 * value is one of its options, a required question is answered. Returns why not, or undefined when written; a second
 * answer before the host reads the first is `'already answered'`.
 */
export function answerAsk(runsDir: string, name: string, id: string, answers: Record<string, unknown>): string | undefined {
  const run = readBrief(runsDir, name);
  if (!run) return `no run ${name}`;
  if (!run.page) return 'this run does not take answers from the page; start it with --page';
  const ask = run.asks.find((a) => a.id === id);
  if (!ask) return 'that question is no longer open';
  // Blank: nothing given, text that is empty once trimmed, or no picks.
  const blank = (v: unknown) => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
  for (const q of ask.questions) {
    const v = answers[q.id];
    if (blank(v)) {
      if (q.required !== false) return `${q.prompt}: needs an answer`;
      continue;
    }
    const values = q.options?.map((o) => o.value);
    if (q.kind === 'single_select' && !values?.includes(v as string)) return `${q.prompt}: not one of its options`;
    if (q.kind === 'multi_select' && !(Array.isArray(v) && v.every((x) => values?.includes(x)))) return `${q.prompt}: not among its options`;
    if (q.kind === 'yes_no' && typeof v !== 'boolean') return `${q.prompt}: yes or no`;
    if (q.kind === 'number' && !(typeof v === 'number' && Number.isFinite(v))) return `${q.prompt}: a number`;
    if (q.kind === 'text' && typeof v !== 'string') return `${q.prompt}: text`;
  }
  const picked = Object.fromEntries(ask.questions.map((q) => [q.id, blank(answers[q.id]) ? null : answers[q.id]]));
  try {
    // Exclusive: the first answer wins, whether from the page or from Slack, until the host takes it away.
    writeFileSync(join(runsDir, name, 'answers', `${id}.json`), JSON.stringify(picked), { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return 'already answered';
    throw e;
  }
  return undefined;
}

/** Asks the host of run `name` to stop, as one Ctrl+C would, or just its run number `stepRun`; why not, or undefined when asked. */
export function stopRun(runsDir: string, name: string, stepRun?: number): string | undefined {
  const head = headOf(runsDir, name);
  if (!head) return `no run ${name}`;
  const { status } = head.brief;
  if (status !== 'running' && status !== 'waiting' && status !== 'starting' && status !== 'queued') return `the run is ${status}; nothing to stop`;
  if (stepRun !== undefined) {
    if (!head.state?.runs.some((r) => r.id === stepRun && r.live)) return `run ${stepRun} is not going; nothing to stop`;
    mkdirSync(join(runsDir, name, 'stops'), { recursive: true });
    writeFileSync(join(runsDir, name, 'stops', String(stepRun)), '');
    return undefined;
  }
  writeFileSync(join(runsDir, name, 'stop'), '');
  return undefined;
}

/** Asks the host of run `name` to pause: the runs going finish, nothing new starts, and `--resume` continues it. Why not, or undefined when asked. */
export function pauseRun(runsDir: string, name: string): string | undefined {
  const run = readBrief(runsDir, name);
  if (!run) return `no run ${name}`;
  if (run.status !== 'running' && run.status !== 'waiting' && run.status !== 'starting' && run.status !== 'queued') return `the run is ${run.status}; nothing to pause`;
  writeFileSync(join(runsDir, name, 'pause'), '');
  return undefined;
}

/**
 * What the run built, as a diff: its `changes.patch` (an OpenSandbox run never touches the folder), else the
 * folder's uncommitted changes against HEAD, `.lamproom/` left out, in the repo of its project in `dataDir`. `from`
 * says which; `error`, why git was not run in the folder.
 */
export function builtOf(runsDir: string, name: string, dataDir: string): { from: 'patch' | 'folder' | 'none'; text: string; cut: boolean } | { error: string } | undefined {
  const run = readRun(runsDir, name);
  if (!run) return undefined;
  if (run.patch) return { from: 'patch', ...run.patch };
  const project = findProject(dataDir, run.folder);
  if (!project) return { from: 'none', text: '', cut: false };
  const git = hostGit(project.repoPath, run.folder, ['diff', '--no-color', 'HEAD', '--', '.', ':(exclude).lamproom'], { maxBuffer: 16 * PATCH_MAX });
  if ('refused' in git) return { error: git.refused };
  if (git.status !== 0 || !git.stdout) return { from: 'none', text: '', cut: false };
  return { from: 'folder', text: git.stdout.slice(0, PATCH_MAX), cut: git.stdout.length > PATCH_MAX };
}

/** The run's plan, to set beside what it built: the `plan` artifact, else the first step's first artifact. */
export function planOf(run: RunDetail): string | undefined {
  return run.artifacts.find((a) => a.type === 'plan')?.type ?? run.artifacts.find((a) => a.by === run.steps[0]?.name)?.type;
}
