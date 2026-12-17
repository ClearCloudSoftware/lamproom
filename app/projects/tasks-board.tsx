'use client';
/**
 * The kanban board for one project.
 *
 * Reads tasks from `/api/projects/<id>/tasks` (TanStack Query, 10s poll) and lays them out in
 * Lamproom's own status columns (`STATUSES`), each holding epic groups, then story groups, then
 * loose cards (`groupColumn` in `board-model.ts`). The agents' columns stay hidden until asked
 * for. A card moves by dragging it to another column, or from its sheet's "Move to" row.
 *
 * Trust boundary carries forward: a card renders title, labels, body, etc.
 * from source data. We show it as content inside <b>, <p>, <span> — never
 * execute it as HTML, never auto-fetch any URL the title mentions. The one
 * place its text goes into a prompt is Start: `taskText` becomes New run's
 * task, which the person sees and can edit before the run starts.
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bug, CircleAlert, CircleHelp, CircleDashed, Clock, ExternalLink, GitMerge, GitPullRequest, Hand, Layers, Lock, type LucideIcon, Pause, Play, SquareCheck, TriangleAlert, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Loader } from '@/components/loader';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { canMove, canStart, flowFor, STATUSES, TASK_TYPES, type StatusDef, type StatusId, type TaskType } from '../../packages/core/src/board.ts';
import { libraryQuery } from '../flows/api.ts';
import { moveTaskMutation, projectsQuery, projectTasksQuery, type TaskRow } from './api.ts';
import type { ReadyStart } from '../../packages/cli/src/ready-starts.ts';
import { countedKids, DISPATCH_MS, effectiveFilters, flowFix, flowReady, groupColumn, indexTasks, kidsWord, passAfter, pickups, prUrl, readyLine, readyStrip, RETRY_MS, runLine, taskId, taskText, workspaceIdOf, type BoardIndex, type StartMode, type Filters, type FlowReady } from './board-model.ts';
import { GroupBox, KidBar, TypeTag } from './board-group.tsx';
import { NewRun } from '../runs/new-run.tsx';
import { useNow } from '../use-now.ts';
import { ProjectNotices } from './notices.tsx';
import { shownKey, sourceBadge, statusName, TaskSheet } from './task-sheet.tsx';

const ALL_EPICS = 'all'; // a Select item can't have an empty value
const byKey = (a: TaskRow, b: TaskRow) => a.importKey.localeCompare(b.importKey, undefined, { numeric: true });

export function TasksBoard() {
  const { slug } = useParams<{ slug: string }>();
  const projects = useQuery(projectsQuery);
  const p = projects.data?.find((x) => x.slug === slug);
  const tasks = useQuery({ ...projectTasksQuery(p?.id ?? ''), enabled: p !== undefined });
  const [open, setOpen] = useState<TaskRow | undefined>(undefined);
  const [starting, setStarting] = useState<TaskRow | undefined>(undefined);
  const queryClient = useQueryClient();
  // Per visit, not saved.
  const [filters, setFilters] = useState<Filters>({ type: 'all', epic: '' });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [agents, setAgents] = useState(false);
  const library = useQuery(libraryQuery);
  // Each card runs its type's flow, else the project's default; whether that flow can run is worked out per type.
  const running = tasks.data?.tasks.filter((t) => t.status === 'in progress').length ?? 0;
  const start: StartMode = !p?.readyStart.auto ? 'wait' : running >= p.readyStart.cap ? 'full' : 'auto';
  const readyOf = (type: TaskType) => flowReady(flowFor(type, p?.typeFlows ?? {}, p?.defaultFlow ?? null), library.data?.flows, p?.checkUsed ?? null);
  // A drop moves the card as its sheet's Move to does; the sheet keeps its own mutation for its own error.
  const move = useMutation(moveTaskMutation(p?.id ?? '', queryClient));
  const [drag, setDrag] = useState<{ row: TaskRow; over?: StatusId } | undefined>(undefined);

  const ix = useMemo(() => indexTasks(tasks.data?.tasks ?? []), [tasks.data]);
  // The cards the dispatcher picks up next, each counting down on its card.
  const pickup =
    start === 'auto' && p
      ? pickups(tasks.data?.tasks.filter((t) => t.status === 'ready-for-agent') ?? [], p.readyStart.cap - running, (t) => canStart(t.type, t.status) && readyOf(t.type).ok)
      : new Map<string, number>();
  const epics = useMemo(() => [...ix.byId.values()].filter((t) => t.type === 'epic').toSorted(byKey), [ix]);
  const epic = effectiveFilters(filters, ix).epic;
  // A vanished epic must not filter again if it comes back.
  if (epic !== filters.epic) setFilters((f) => ({ ...f, epic: '' }));
  const fold = (key: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  // The sheet follows the task through a refetch; a task gone since keeps its last copy.
  const openRow = open && (ix.byId.get(taskId(open)) ?? open);

  return (
    <div className="flex min-h-dvh flex-col text-[13px]">
      <main className="flex w-full flex-col gap-4 px-4 py-6">
        {projects.isPending && <Loader />}
        {projects.data && !p && (
          <p>
            No project has the slug <code>{slug}</code>.{' '}
            <Link href="/" className="text-run underline underline-offset-4">
              Back to projects
            </Link>
          </p>
        )}
        {p && (
          <>
            <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h1 className="font-sans text-lg font-semibold">{p.name}</h1>
                <span className="text-muted-foreground">tasks</span>
                {tasks.data && (
                  <span className="text-xs text-muted-foreground tabular-nums">{tasks.data.tasks.length}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {tasks.data && tasks.data.tasks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={epic === '' ? ALL_EPICS : epic} onValueChange={(v) => setFilters((f) => ({ ...f, epic: v === ALL_EPICS ? '' : v }))}>
                      <SelectTrigger size="sm" className="max-w-64 text-xs" aria-label="Epic">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_EPICS}>All epics</SelectItem>
                        {epics.map((e) => (
                          <SelectItem key={taskId(e)} value={taskId(e)}>
                            {shownKey(e)} {e.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <ToggleGroup
                      type="single"
                      size="sm"
                      variant="outline"
                      spacing={0}
                      aria-label="Type"
                      value={filters.type}
                      onValueChange={(v) => { if (v !== '') setFilters((f) => ({ ...f, type: v as TaskType | 'all' })); }}
                    >
                      {(['all', ...TASK_TYPES] as const).map((t) => (
                        <ToggleGroupItem key={t} value={t} className="text-xs">
                          {t}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                    <Toggle size="sm" variant="outline" className="text-xs" pressed={agents} onPressedChange={setAgents}>
                      Show agent statuses
                    </Toggle>
                  </div>
                )}
                <Link href={`/p/${encodeURIComponent(p.slug)}`} className="text-xs text-muted-foreground underline underline-offset-4">
                  Back to overview
                </Link>
              </div>
            </header>
            <ProjectNotices project={p} where="project" />
            {tasks.data && tasks.data.tasks.length > 0 && <ReadyStrip slug={p.slug} task={readyOf('task')} bug={readyOf('bug')} start={p.readyStart} running={running} />}
            {move.isError && (
              <p role="alert" className="m-0 border-l-2 border-fail bg-[var(--fail-soft)] px-3 py-2 text-xs text-fail">
                {move.error.message}
              </p>
            )}
            {move.data?.notes.map((n) => (
              <p key={n} role="status" className="m-0 border-l-2 border-wait bg-[var(--wait-soft)] px-3 py-2 text-xs text-[var(--ink-2)]">
                {n}
              </p>
            ))}

            {tasks.isPending && <Loader />}
            {tasks.isError && (
              <p role="alert" className="border-l-2 border-fail bg-[var(--fail-soft)] px-3 py-2 text-fail">
                {tasks.error.message}
              </p>
            )}
            {tasks.data && tasks.data.tasks.length === 0 && <EmptyState slug={slug} />}
            {tasks.data && tasks.data.tasks.length > 0 && (
              <div className="flex min-h-[60dvh] overflow-x-auto border-y border-border">
                {STATUSES.filter((s) => agents || s.owner !== 'agent').map((s) => (
                  <BoardColumn
                    key={s.id}
                    status={s}
                    repoPath={p.repoPath}
                    ix={ix}
                    filters={filters}
                    expanded={expanded}
                    onFold={fold}
                    onOpen={setOpen}
                    card={{ slug: p.slug, readyOf, start, pickup, mixed: new Set(tasks.data?.tasks.map((t) => t.sourceId)).size > 1, onStart: setStarting, onDrag: (row) => setDrag(row && { row }) }}
                    drop={
                      drag && {
                        over: drag.over === s.id,
                        allowed: canMove(drag.row.type, ix.column.get(taskId(drag.row)) ?? drag.row.status, s.id) === '',
                        onOver: () => { if (drag.over !== s.id) setDrag({ ...drag, over: s.id }); },
                        onDrop: () => {
                          setDrag(undefined);
                          move.mutate({ sourceId: drag.row.sourceId, importKey: drag.row.importKey, to: s.id });
                        },
                      }
                    }
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>
      {p && (
        <TaskSheet
          projectId={p.id}
          repoPath={p.repoPath}
          slug={p.slug}
          ready={readyOf(openRow?.type ?? 'task')}
          start={start}
          row={openRow}
          ix={ix}
          onStart={(t) => {
            setOpen(undefined);
            setStarting(t);
          }}
          onClose={() => setOpen(undefined)}
        />
      )}
      {p && starting && (
        // New run's styles live under `.fd`; this wrapper takes no room, and the sheet itself opens in the top layer.
        <div className="fd" style={{ height: 0 }}>
          <NewRun
            flow={flowFor(starting.type, p.typeFlows, p.defaultFlow) ?? undefined}
            folder={p.repoPath}
            workspace={starting.workspace ?? workspaceIdOf(starting)}
            task={taskText(starting)}
            link={{ project: p.id, source: starting.sourceId, key: starting.importKey }}
            onStarted={() => {
              void queryClient.invalidateQueries({ queryKey: ['project-tasks', p.id] });
              void queryClient.invalidateQueries({ queryKey: ['projects'] });
            }}
            onClose={() => setStarting(undefined)}
          />
        </div>
      )}
    </div>
  );
}

function BoardColumn({
  status,
  repoPath,
  ix,
  filters,
  expanded,
  onFold,
  onOpen,
  card: cardProps,
  drop,
}: {
  status: StatusDef;
  repoPath: string;
  ix: BoardIndex;
  filters: Filters;
  expanded: ReadonlySet<string>;
  onFold: (key: string) => void;
  onOpen: (t: TaskRow) => void;
  card: CardExtras;
  /** Set while a card is dragged: whether it may land here, and what to do when it does. */
  drop: { over: boolean; allowed: boolean; onOver: () => void; onDrop: () => void } | undefined;
}) {
  const g = groupColumn(status.id, ix, filters, expanded);
  const agent = status.owner === 'agent';
  const card = (t: TaskRow) => <TaskCard key={taskId(t)} row={t} repoPath={repoPath} ix={ix} onOpen={onOpen} {...cardProps} />;
  const group = { column: status.id, ix, onFold, onOpen };
  const empty = g.epics.length + g.stories.length + g.loose.length === 0;
  return (
    <section
      aria-label={status.id}
      // canMove decides the targets: a column that refuses the card never calls preventDefault, so the browser shows no drop.
      onDragOver={(e) => {
        if (!drop?.allowed) return;
        e.preventDefault();
        drop.onOver();
      }}
      onDrop={(e) => {
        if (!drop?.allowed) return;
        e.preventDefault();
        drop.onDrop();
      }}
      className={`flex min-w-[176px] max-w-[360px] flex-[1_1_176px] flex-col border-r border-border transition-colors ${drop?.over ? 'bg-[var(--run-soft)]' : agent ? 'bg-[var(--surface-2)]' : ''}`}
    >
      <header className="border-b border-border px-3 pt-3 pb-2">
        <h2 className="m-0 flex items-center gap-1.5 text-[12.5px] font-semibold">
          {agent && <Lock aria-hidden className="size-3 text-muted-foreground" />}
          {status.owner === 'tasks' && <Layers aria-hidden className="size-3 text-muted-foreground" />}
          {status.id} <span className="font-normal text-muted-foreground tabular-nums">{g.count}</span>
          {/* who and means vary in length, so they live in a tooltip and every header stays one line high. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label={`About ${status.id}`} className="ml-auto text-muted-foreground hover:text-foreground">
                <CircleHelp aria-hidden className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              <p className="m-0 font-semibold">{status.who}</p>
              <p className="m-0 mt-0.5">{status.means}</p>
            </TooltipContent>
          </Tooltip>
        </h2>
      </header>
      <div className="flex flex-col gap-[7px] p-2 pb-10">
        {g.epics.map((e) => (
          <GroupBox key={taskId(e.head)} group={e} {...group}>
            {e.stories.map((s) => (
              <GroupBox key={taskId(s.head)} group={s} {...group}>
                {s.cards.map(card)}
              </GroupBox>
            ))}
            {e.cards.map(card)}
          </GroupBox>
        ))}
        {g.stories.map((s) => (
          <GroupBox key={taskId(s.head)} group={s} {...group}>
            {s.cards.map(card)}
          </GroupBox>
        ))}
        {effectiveFilters(filters, ix).epic === '' && g.epics.length + g.stories.length > 0 && g.loose.length > 0 && (
          <p className="m-0 border-t border-border pt-1 text-[10.5px] tracking-[0.06em] text-muted-foreground">no epic or story</p>
        )}
        {g.loose.map(card)}
        {empty && (
          <p className="m-0 border border-dashed border-input px-1 py-2.5 text-center text-[11px] text-muted-foreground">nothing here</p>
        )}
      </div>
    </section>
  );
}

/** The run line's icon: Play only for a run that is going; a run held up shows why. */
const RUN_ICONS: Record<NonNullable<TaskRow['runStatus']>, LucideIcon> = {
  starting: Play,
  running: Play,
  queued: Clock,
  waiting: Hand,
  paused: Pause,
  done: GitMerge,
  failed: CircleAlert,
  dismissed: CircleAlert,
};

/** What every card needs from the board beyond its row: the project's flow, Start, and drag. */
interface CardExtras {
  slug: string;
  readyOf: (type: TaskType) => FlowReady;
  /** How the project's ready-for-agent cards start; by themselves, Start reads Start now. */
  start: StartMode;
  /** The cards the dispatcher will pick up, each with the time before which it won't (`pickups`). */
  pickup: Map<string, number>;
  /** Tasks come from more than one source: only then does a card say which. */
  mixed: boolean;
  onStart: (t: TaskRow) => void;
  onDrag: (t: TaskRow | undefined) => void;
}

function TaskCard({ row, repoPath, ix, onOpen, slug, readyOf, start, pickup, mixed, onStart, onDrag }: { row: TaskRow; repoPath: string; ix: BoardIndex; onOpen: (t: TaskRow) => void } & CardExtras) {
  const column = ix.column.get(taskId(row)) ?? row.status;
  // A run owns an in-progress card, and a container in tasks moves with its children: neither drags.
  const draggable = column !== 'in progress' && column !== 'in tasks';
  const ready = readyOf(row.type);
  // Out of ready-for-agent a card can still be held: triage turned it away, or a restart cut its start off.
  const line = column === 'ready-for-agent' ? readyLine(row.type, ready, start, row.held) : row.held ? { wants: true, text: row.held, fix: undefined } : undefined;
  const status = statusName(row);
  const labels = row.labels.slice(0, 3);
  const extraLabels = row.labels.length - labels.length;
  const kids = row.type === 'story' || row.type === 'epic' ? countedKids(row, ix) : [];
  const done = kids.filter((k) => ix.column.get(taskId(k)) === 'done').length;
  const look =
    row.type === 'epic'
      ? 'border-l-[3px] border-l-[var(--ink)] bg-[var(--surface-3)]'
      : row.type === 'story'
        ? 'border-l-[3px] border-l-[var(--ink-3)] bg-[var(--surface-2)]'
        : 'bg-[var(--surface)]';
  const run = runLine(row, repoPath);
  const RunIcon = row.runStatus ? RUN_ICONS[row.runStatus] : Play;
  const pr = prUrl(row);
  const key = shownKey(row);
  const title = <span className="font-sans text-[13px] leading-[1.3] font-medium text-foreground [overflow-wrap:anywhere]">{row.title}</span>;
  const notBefore = column === 'ready-for-agent' ? pickup.get(taskId(row)) : undefined;
  // The run line is a link, and a link cannot sit inside the card's button: the box is a div, the button fills it, the line sits below.
  return (
    <div
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', taskId(row));
        e.dataTransfer.effectAllowed = 'move';
        onDrag(row);
      }}
      onDragEnd={() => onDrag(undefined)}
      className={`border border-border hover:border-[var(--line-2)] ${draggable ? 'cursor-grab active:cursor-grabbing' : ''} ${line?.wants ? 'border-l-[3px] border-l-wait' : ''} ${look}`}
    >
      <button type="button" onClick={() => onOpen(row)} className="grid w-full grid-cols-[minmax(0,1fr)] gap-[5px] px-2.5 pt-2 pb-[9px] text-left">
        {/* The source badge (shown when sources are mixed) floats so a title wraps under it only when it runs out of room. With no key worth showing (a title slug), the title sits beside the type icon. */}
        <span className="block text-[11px] text-muted-foreground">
          {mixed && <span className="float-right ml-1.5 border border-dashed border-input px-1">{sourceBadge(row.sourceId)}</span>}
          <span className="mr-1.5 inline-block align-[-2px]">
            {row.type === 'story' || row.type === 'epic' ? (
              <TypeTag type={row.type} />
            ) : (
              <span title={row.type}>
                {row.type === 'bug' ? <Bug aria-label="bug" className="size-3.5" /> : <SquareCheck aria-label="task" className="size-3.5" />}
              </span>
            )}
          </span>
          {key ? <span className="font-mono">{key}</span> : title}
        </span>
        {key && <span className="block">{title}</span>}
        {kids.length > 0 && (
          <>
            <KidBar kids={kids} ix={ix} />
            <span className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
              <Layers aria-hidden className="size-3" />
              {done} of {kids.length} {kidsWord(kids)} done
            </span>
          </>
        )}
        {row.type === 'story' && kids.length === 0 && (
          <span className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
            <Layers aria-hidden className="size-3" />
            not split yet
          </span>
        )}
        {(labels.length > 0 || row.assignees.length > 0 || status !== undefined) && (
          <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            {status !== undefined && <span className="border border-border px-1.5">{status}</span>}
            {labels.map((l) => (
              <span key={l} className="border border-border px-1.5">
                {l}
              </span>
            ))}
            {extraLabels > 0 && <span className="text-muted-foreground">+{extraLabels}</span>}
            {row.assignees.length > 0 && (
              <span className="ml-auto inline-flex items-center gap-1">
                <Users aria-hidden className="size-3" />
                {row.assignees.length}
              </span>
            )}
          </span>
        )}
      </button>
      {line && (
        <div className={`flex flex-wrap items-center gap-1.5 px-2.5 pb-2 text-[11px] ${line.wants ? 'text-wait' : 'text-[var(--ink-2)]'}`}>
          {line.wants ? <TriangleAlert aria-hidden className="size-3" /> : <CircleDashed aria-hidden className="size-3" />}
          {/* Wide enough to read as a line: in a narrow column the button wraps below it. */}
          <span className="min-w-0 flex-[1_1_8rem]">{line.text}</span>
          {line.fix === 'start' && canStart(row.type, column) && (
            <Button size="xs" variant="outline" onClick={() => onStart(row)}>
              <Play aria-hidden />
              {start === 'wait' ? 'Start' : 'Start now'}
            </Button>
          )}
          {line.fix === 'flow' && (
            <Link href={flowFix(ready, slug).href} className="underline underline-offset-4">
              {flowFix(ready, slug).text}
            </Link>
          )}
        </div>
      )}
      {run && (
        <Link href={run.href} className="flex items-center gap-1.5 px-2.5 pb-2 text-[11px] text-[var(--ink-2)] underline-offset-4 hover:underline">
          <RunIcon aria-hidden className="size-3" />
          {run.text}
        </Link>
      )}
      {pr && (
        <a href={pr} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 px-2.5 pb-2 text-[11px] text-[var(--ink-2)] underline-offset-4 hover:underline">
          <GitPullRequest aria-hidden className="size-3" />
          pull request
        </a>
      )}
      {notBefore !== undefined && <Pickup notBefore={notBefore} />}
    </div>
  );
}

/** The card's countdown to the dispatcher's pass that picks it up: the bar fills as it nears, then the seconds left. */
function Pickup({ notBefore }: { notBefore: number }) {
  const now = useNow(1000, true);
  const at = passAfter(Math.max(now, notBefore));
  // A held card's bar spans its whole wait for the retry; any other card's, one pass.
  const from = notBefore ? notBefore - RETRY_MS : at - DISPATCH_MS;
  const left = Math.ceil((at - now) / 1000);
  // Shortly after the pass, look again rather than wait for the board's 10s poll: the card has likely moved on.
  const queryClient = useQueryClient();
  useEffect(() => {
    const t = setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['project-tasks'] }), at - Date.now() + 3000);
    return () => clearTimeout(t);
  }, [at, queryClient]);
  return (
    <div className="flex items-center gap-2 px-2.5 pb-2 text-[11px] text-[var(--ink-2)]" title="The agent picks this card up on the dispatcher's next pass">
      <Progress value={(100 * (now - from)) / (at - from)} aria-label={`Picked up in ${left} seconds`} className="h-1 rounded-none" />
      <span className="shrink-0 font-mono tabular-nums">{left}s</span>
    </div>
  );
}

/**
 * What `ready-for-agent` does in this project, above the board. Quiet when tasks and bugs have flows that can run; an
 * ochre bar with each type that can't, why, and its one fix (`readyStrip`).
 */
function ReadyStrip({ slug, task, bug, start, running }: { slug: string; task: FlowReady; bug: FlowReady; start: ReadyStart; running: number }) {
  const settings = `/p/${encodeURIComponent(slug)}/settings`;
  const s = readyStrip(task, bug);
  if (!s.ok)
    return (
      <div role="status" className="grid gap-1 bg-wait px-3 py-2 text-[var(--wait-ink)]">
        {s.problems.map(({ text, ready }) => (
          <div key={text} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <TriangleAlert aria-hidden className="size-4" />
            <p className="m-0 min-w-0 flex-1 font-sans text-[13px] font-semibold">{text}.</p>
            <Button asChild size="sm" variant="outline" className="border-[var(--wait-ink)] bg-transparent text-[var(--wait-ink)] hover:bg-[var(--wait-ink)] hover:text-wait">
              <Link href={flowFix(ready, slug).href}>{flowFix(ready, slug).text}</Link>
            </Button>
          </div>
        ))}
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-border px-3 py-1.5 text-xs text-[var(--ink-2)]">
      <span className="text-[10px] tracking-[0.12em] text-muted-foreground uppercase">ready-for-agent</span>
      <span>
        {s.runs.map(({ who, flow }, i) => (
          <span key={who}>
            {i > 0 && <span className="px-[0.45em] text-input">·</span>}
            {who} run <b className="text-foreground">{flow}</b>
          </span>
        ))}
        <span className="px-[0.45em] text-input">·</span>
        {start.auto ? (
          <>
            cards start by themselves, <b className="text-foreground">{start.cap}</b> at a time ({running} in progress)
          </>
        ) : (
          <>
            each card waits for you to press <b className="text-foreground">Start</b>
          </>
        )}
      </span>
      <span className="flex-1" />
      <Link href={settings} className="underline underline-offset-4">
        Change
      </Link>
    </div>
  );
}

function EmptyState({ slug }: { slug: string }) {
  return (
    <div className="grid gap-2 border border-dashed border-input px-5 py-10 text-center text-muted-foreground">
      <p className="m-0 font-sans text-base font-semibold text-foreground">No tasks yet</p>
      <p className="m-0 text-xs">
        Choose where they come from, a backlog file or Jira, in the project’s{' '}
        <Link href={`/p/${encodeURIComponent(slug)}/settings/tasks`} className="text-run underline underline-offset-4">
          Settings → Task source
        </Link>
        .
      </p>
      <p className="m-0 text-xs">
        <Link href="../" className="text-run underline underline-offset-4 inline-flex items-center gap-1">
          Back to overview <ExternalLink aria-hidden className="size-3" />
        </Link>
      </p>
    </div>
  );
}
