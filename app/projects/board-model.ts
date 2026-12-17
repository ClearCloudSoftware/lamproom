/** The board's model: each task's column, cards grouped epic → story → task per column, and the filters. Pure. */
import { columnOf, isClosed, isContainer, type StatusId, type TaskType } from '../../packages/core/src/board.ts';
import type { TaskRow } from './api.ts';

/**
 * What a run starts with: the task as markdown. Source text is data, so it stays text: the New run box holds it as
 * typed characters and the run passes it on as a prompt, never as HTML. A section with nothing in it is left out.
 */
export function taskText(t: TaskRow): string {
  const list = (head: string, lines: string[]) => (lines.length > 0 ? [`## ${head}`, lines.map((l) => `- ${l}`).join('\n')] : []);
  const parts = [`# ${t.title}`, ...(t.body?.trim() ? [t.body.trim()] : []), ...list('Acceptance criteria', t.acceptance), ...list('Non-goals', t.nonGoals)];
  return `${parts.join('\n\n')}\n`;
}

/**
 * A workspace id from the import key: letters, digits, `_` and `-` only, at most 40, starting with a letter or digit
 * (the rule of `TASK_ID` in `packages/adapters`, which this client file cannot import, and short for Windows paths).
 * A key that is already such an id is the id. Any other key is cleaned and cut, and a short code of the whole key
 * goes on the end, so keys that clean or cut to the same text (`feat.login`, `feat-login`) don't share a workspace;
 * a key with nothing usable gets `task-` and the code.
 */
export function workspaceIdOf(t: Pick<TaskRow, 'importKey'>): string {
  const key = t.importKey;
  if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(key)) return key;
  let h = 5381;
  for (const c of key) h = (Math.imul(h, 33) + c.codePointAt(0)!) >>> 0;
  const code = h.toString(36); // djb2, at most 7 characters
  const clean = key.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 39 - code.length).replace(/[-_]+$/, '');
  return `${clean || 'task'}-${code}`;
}

const RUN_WORDS: Record<NonNullable<TaskRow['runStatus']>, string> = {
  starting: 'run starting',
  running: 'run running',
  queued: 'run queued',
  waiting: 'run waiting on you',
  paused: 'run paused',
  done: 'run done: land it',
  failed: 'run failed',
  dismissed: 'run dismissed',
};

/**
 * The one line a card and its sheet show for the task's run, and where it links: the run, or once the run is done
 * the Land page for its workspace. Nothing for a closed card, or a card whose run folder is gone (no `runStatus`).
 */
export function runLine(t: TaskRow, repoPath: string): { text: string; href: string } | undefined {
  if (t.run === null || t.runStatus === undefined || isClosed(t.status)) return undefined;
  const text = RUN_WORDS[t.runStatus];
  const href =
    t.runStatus === 'done' && t.workspace !== null
      ? `/workspaces/land?folder=${encodeURIComponent(repoPath)}&id=${encodeURIComponent(t.workspace)}`
      : `/runs?run=${encodeURIComponent(t.run)}`;
  return { text, href };
}

/** The pull request a card links to. It is stored data, so only an `https://` address is a link: an href never carries another scheme. */
export function prUrl(t: Pick<TaskRow, 'pr'>): string | undefined {
  if (!t.pr?.startsWith('https://')) return undefined;
  try {
    new URL(t.pr); // `URL.canParse` is missing from older browsers, and this runs on render
    return t.pr;
  } catch {
    return undefined;
  }
}

/**
 * Whether the project's tasks have a flow to run, or why not and where that's fixed: `pick` a flow or `check` (set a
 * check command), both in the project's settings, or the `designer` for the flow that fails its check.
 */
export type FlowReady = { ok: true; flow: string } | { ok: false; why: string; fix: 'pick' | 'check' | 'designer'; flow?: string };

/**
 * The project's flow is ready when the library holds it, it passes the flow check, and a flow that runs the project's
 * check command has one to run: New run would refuse any of these. While the library loads (`undefined`) the project
 * is trusted.
 */
export function flowReady(
  defaultFlow: string | null,
  library: { name: string; errors: number; needsCheckCommand: boolean }[] | undefined,
  checkCommand: string | null,
): FlowReady {
  if (!defaultFlow) return { ok: false, why: 'this project has no flow', fix: 'pick' };
  const f = library?.find((x) => x.name === defaultFlow);
  if (library !== undefined && f === undefined) return { ok: false, why: `its flow, ${defaultFlow}, isn’t in the flow library`, fix: 'pick' };
  if (f !== undefined && f.errors > 0) return { ok: false, why: `its flow, ${defaultFlow}, doesn’t pass the flow check`, fix: 'designer', flow: defaultFlow };
  if (f?.needsCheckCommand && !checkCommand) return { ok: false, why: `its flow, ${defaultFlow}, runs the project’s check command, and none is set`, fix: 'check' };
  return { ok: true, flow: defaultFlow };
}

/** Where a flow that isn't ready is fixed, and what the link says. */
export function flowFix(ready: FlowReady, slug: string): { href: string; text: string } {
  const settings = `/p/${encodeURIComponent(slug)}/settings`;
  if (ready.ok || ready.fix === 'pick') return { href: settings, text: 'Pick a flow' };
  if (ready.fix === 'check') return { href: settings, text: 'Set a check command' };
  return { href: `/flows?flow=${encodeURIComponent(ready.flow ?? '')}`, text: 'Fix in the designer' };
}

/**
 * What a card in `ready-for-agent` says, and its one fix: Start, or pick a flow. `wants` marks a card that can't go on
 * without you. Every project waits for Start until the dispatcher (stage 3 of the Ready For Agent plan) is built.
 */
/** How a ready card starts: when you press Start, by itself, or by itself once one of the project's runs ends (its cap is full). */
export type StartMode = 'wait' | 'auto' | 'full';
const START_WORDS: Record<StartMode, string> = { wait: 'Waits for Start', auto: 'Starts by itself', full: 'Starts when a run ends' };

export function readyLine(type: TaskType, ready: FlowReady, start: StartMode = 'wait', held: string | null = null): { wants: boolean; text: string; fix: 'start' | 'flow' | undefined } {
  if (type === 'story') return { wants: true, text: 'Won’t run: a story runs no flow yet. Split it into tasks', fix: undefined };
  if (type === 'epic') return { wants: true, text: 'Won’t run: an epic runs no flow', fix: undefined };
  if (!ready.ok) return { wants: true, text: `Won’t run: ${ready.why}`, fix: 'flow' };
  if (held) return { wants: true, text: `Held: ${held}`, fix: 'start' };
  return { wants: false, text: `${START_WORDS[start]} · runs ${ready.flow}`, fix: 'start' };
}

/** The dispatcher (`app/api/runs/dispatch.ts`) passes on each whole multiple of this, so the board counts down to its next pass without asking. */
export const DISPATCH_MS = 20_000;
/** A card whose start was refused (`held`) is tried again by the first pass this long after. */
export const RETRY_MS = 5 * 60_000;
/** The dispatcher's first pass after `t`. */
export const passAfter = (t: number): number => (Math.floor(t / DISPATCH_MS) + 1) * DISPATCH_MS;

/**
 * The ready-for-agent cards the dispatcher will pick up, each with the time before which it won't (0: its next pass),
 * as `dispatchPass` takes them: longest waiting first, while `free` slots last. A card that can't run gets none.
 * The card is picked up at `passAfter(Math.max(now, notBefore))`.
 */
// ponytail: a held card counts down to its retry but takes no slot here; with the cap nearly full it may wait longer than shown.
export function pickups(ready: TaskRow[], free: number, runs: (row: TaskRow) => boolean): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of ready.toSorted((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    if (!runs(row)) continue;
    if (row.held) out.set(taskId(row), Date.parse(row.updatedAt) + RETRY_MS);
    else if (free-- > 0) out.set(taskId(row), 0);
  }
  return out;
}

/**
 * What the strip above the board says, from the readiness of tasks and of bugs: the flows they run, said once when
 * they share one; or each type that can't run and why, said once when both fail for the same reason.
 */
export function readyStrip(
  task: FlowReady,
  bug: FlowReady,
): { ok: true; runs: { who: string; flow: string }[] } | { ok: false; problems: { text: string; ready: FlowReady }[] } {
  if (task.ok && bug.ok) return { ok: true, runs: task.flow === bug.flow ? [{ who: 'tasks and bugs', flow: task.flow }] : [{ who: 'tasks', flow: task.flow }, { who: 'bugs', flow: bug.flow }] };
  if (!task.ok && !bug.ok && task.why === bug.why) return { ok: false, problems: [{ text: `Nothing in ready-for-agent can run: ${task.why}`, ready: task }] };
  return {
    ok: false,
    problems: ([['Tasks', task], ['Bugs', bug]] as const).flatMap(([who, r]) => (r.ok ? [] : [{ text: `${who} won’t run: ${r.why}`, ready: r }])),
  };
}

export const taskId = (t: TaskRow): string => `${t.sourceId}:${t.importKey}`;

export interface BoardIndex {
  byId: Map<string, TaskRow>;
  kids: Map<string, TaskRow[]>;
  column: Map<string, StatusId>;
}

const byKey = (a: TaskRow, b: TaskRow): number =>
  a.importKey.localeCompare(b.importKey, undefined, { numeric: true });

/** A story sits under an epic; a task or bug under a story or an epic; an epic under nothing. */
const fits = (parent: TaskType, child: TaskType): boolean =>
  child === 'story' ? parent === 'epic' : (child === 'task' || child === 'bug') && isContainer(parent);

export function indexTasks(tasks: TaskRow[]): BoardIndex {
  const byId = new Map(tasks.map((t) => [taskId(t), t]));
  const kids = new Map<string, TaskRow[]>();
  for (const t of tasks) {
    const p = parentOf(t, byId);
    if (p === undefined) continue;
    const list = kids.get(taskId(p));
    if (list === undefined) kids.set(taskId(p), [t]);
    else list.push(t);
  }
  // Same rule as the server's `columnFor`: tasks and bugs first, then stories, then epics.
  const column = new Map<string, StatusId>();
  for (const type of ['task', 'bug', 'story', 'epic'] as const) {
    for (const t of tasks.filter((x) => x.type === type)) {
      const childColumns = (kids.get(taskId(t)) ?? []).map((k) => column.get(taskId(k))!);
      column.set(taskId(t), columnOf(t.type, t.status, childColumns));
    }
  }
  return { byId, kids, column };
}

/** The children a container's progress counts: every child that fits it, as `columnFor` does. */
export const countedKids = (head: TaskRow, ix: BoardIndex): TaskRow[] => (ix.kids.get(taskId(head)) ?? []).toSorted(byKey);

/** "stories" only when every counted child is a story, "tasks" when none is, else "items". */
export const kidsWord = (kids: TaskRow[]): string =>
  kids.every((k) => k.type === 'story') ? 'stories' : kids.some((k) => k.type === 'story') ? 'items' : 'tasks';

/** The card this one sits under, when its parent is here and of a type that holds it. */
export function parentOf(t: TaskRow, byId: Map<string, TaskRow>): TaskRow | undefined {
  const p = t.parentKey === null ? undefined : byId.get(`${t.sourceId}:${t.parentKey}`);
  return p !== undefined && fits(p.type, t.type) ? p : undefined;
}

/** The epic a card belongs to, directly or through its story. */
export function epicOf(t: TaskRow, ix: BoardIndex): string | undefined {
  const p = parentOf(t, ix.byId);
  if (p === undefined) return undefined;
  return p.type === 'epic' ? taskId(p) : epicOf(p, ix);
}

export interface Filters {
  type: TaskType | 'all';
  epic: string; // an epic's taskId; '' means all epics
}

/** A picked epic that is gone, or no longer an epic after a re-import, means all epics. */
export const effectiveFilters = (f: Filters, ix: BoardIndex): Filters =>
  f.epic !== '' && ix.byId.get(f.epic)?.type !== 'epic' ? { ...f, epic: '' } : f;

export interface Group {
  head: TaskRow;
  cards: TaskRow[];
  stories: Group[];
  folded: boolean;
  done: number;
  total: number;
}

export interface ColumnGroups {
  epics: Group[];
  stories: Group[];
  loose: TaskRow[];
  count: number;
}

/**
 * `expanded` holds `${column}:${taskId}` keys; every other group is folded.
 * Cards are filtered by type first, then grouped. A group shows only when it has visible
 * content here (a passing card, or for an epic a visible story group); a container in this
 * column with no visible content is a plain card in its epic's group, or loose.
 */
export function groupColumn(
  column: StatusId,
  ix: BoardIndex,
  filters: Filters,
  expanded: ReadonlySet<string>,
): ColumnGroups {
  const f = effectiveFilters(filters, ix);
  const kidsOf = (t: TaskRow) => countedKids(t, ix);
  const hasKids = (t: TaskRow) => (ix.kids.get(taskId(t))?.length ?? 0) > 0;
  const shown = (t: TaskRow) =>
    ix.column.get(taskId(t)) === column && (f.type === 'all' || t.type === f.type);

  // Sorts `k` into a group (when it has visible content) or a plain card.
  const place = (k: TaskRow, groups: Group[], cards: TaskRow[]) => {
    const g = hasKids(k) ? build(k) : undefined;
    if (g !== undefined) groups.push(g);
    else if (shown(k)) cards.push(k);
  };

  const build = (head: TaskRow): Group | undefined => {
    const kids = kidsOf(head);
    const stories: Group[] = [];
    const cards: TaskRow[] = [];
    for (const k of kids) place(k, stories, cards);
    if (stories.length === 0 && cards.length === 0) return undefined;
    return {
      head,
      cards,
      stories,
      folded: !expanded.has(`${column}:${taskId(head)}`),
      done: kids.filter((k) => ix.column.get(taskId(k)) === 'done').length,
      total: kids.length,
    };
  };

  const out: ColumnGroups = { epics: [], stories: [], loose: [], count: 0 };
  const tops =
    f.epic === ''
      ? [...ix.byId.values()].filter((t) => parentOf(t, ix.byId) === undefined)
      : kidsOf(ix.byId.get(f.epic)!);
  for (const t of tops.toSorted(byKey)) place(t, t.type === 'epic' ? out.epics : out.stories, out.loose);
  // Every task here that passes the filters, whether it shows as a card or as a group head.
  out.count = [...ix.byId.values()].filter((t) => shown(t) && (f.epic === '' || epicOf(t, ix) === f.epic)).length;
  return out;
}
