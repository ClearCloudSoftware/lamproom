'use client';
/** One project: its runs, analysis, knowledge and memory. Its settings, and removing it, are `project-settings.tsx`. */
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { runsQuery } from '../runs/api.ts';
import type { RunRow, RunStatus } from '../runs/api.ts';
import { analysisPending } from '../../packages/cli/src/analysis.ts';
import { budgetState, claudeNote, moneyUsd } from '../../packages/cli/src/budget.ts';
import { PROJECT_TYPES } from '../../packages/cli/src/settings.ts';
import { foldRuns, projectsQuery, runHref, usd } from './api.ts';
import type { ProjectView } from './api.ts';
import { Analysis } from './analysis.tsx';
import { Knowledge } from './knowledge.tsx';
import { Memory } from './memory.tsx';
import { ProjectNotices } from './notices.tsx';
import { Figures } from './list.tsx';
import { Loader } from '@/components/loader';

// A busy run's square blinks (globals.css --animate-busy): petrol alone read as done.
export const DOT: Record<RunStatus, string> = { starting: 'bg-run motion-safe:animate-busy', running: 'bg-run motion-safe:animate-busy', queued: 'bg-run motion-safe:animate-busy', waiting: 'bg-wait', paused: 'bg-wait', done: 'bg-[var(--done)]', failed: 'bg-fail' };
/** `2026-11-12T13-32-04-delivery` -> `2026-11-12 13:32:04`. */
export const when = (run: string) => run.slice(0, 19).replace('T', ' ').replace(/-(\d\d)-(\d\d)$/, ':$1:$2');

/**
 * What is wrong with the repo or the settings now, such as uncommitted changes that stop a run from starting, and what
 * network access the analysis proposes that is not accepted yet: it is accepted on the Overview only, so other pages link there.
 */
export function Problems({ p, overview = false }: { p: ProjectView; overview?: boolean }) {
  const pending = analysisPending(p);
  const offers = [
    pending.hosts.length > 0 && <span key="hosts">network access to {pending.hosts.length === 1 ? pending.hosts[0] : `${pending.hosts.length} hosts`}</span>,
  ].filter(Boolean);
  if (!p.problems.length && !offers.length) return null;
  return (
    <div className="grid gap-2">
      {p.problems.map((line) => (
        <p key={line} className="border-l-2 border-wait bg-[var(--wait-soft)] px-2 py-1 text-xs break-all text-wait">
          {line}
        </p>
      ))}
      {offers.length > 0 && (
        <p className="border-l-2 border-run bg-[var(--run-soft)] px-2 py-1 text-xs text-foreground">
          The analysis agent proposes{' '}
          {offers.map((o, i) => (
            <Fragment key={i}>
              {i > 0 && (i === offers.length - 1 ? ' and ' : ', ')}
              {o}
            </Fragment>
          ))}
          : accept {offers.length > 1 ? 'them' : 'it'}{' '}
          {overview ? (
            <a href="#analysis" className="font-medium text-run underline underline-offset-2">
              in its card below
            </a>
          ) : (
            <Link href={`/p/${p.slug}#analysis`} className="font-medium text-run underline underline-offset-2">
              on the Overview
            </Link>
          )}
          .
        </p>
      )}
    </div>
  );
}

const RunItem = ({ r, slug }: { r: RunRow; slug: string }) => (
  <li className="border-b border-border last:border-b-0">
    <Link href={runHref(r.name, slug)} className="grid grid-cols-[8px_minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-2 hover:bg-secondary">
      <i className={`size-[7px] ${DOT[r.status]}`} aria-hidden />
      <span className="truncate">
        <b className="font-semibold">{r.flow || '?'}</b>
        <span className="text-muted-foreground"> · {when(r.name)}</span>
      </span>
      <span className="text-xs text-muted-foreground">{r.status}</span>
      <span className="w-16 text-right tabular-nums" title={r.claudeUsd ? `${usd(r.claudeUsd)} more: Claude at list price, not billed` : undefined}>
        {usd(moneyUsd(r))}
      </span>
    </Link>
  </li>
);

/**
 * The repo's runs, newest first: a row each for the newest and for any run that is going or waits on you (`foldRuns`); the
 * rest fold into one row with their dates, outcomes and cost, so the cost column still adds up. Folded on every visit.
 */
function RunList({ runs, slug }: { runs: RunRow[]; slug: string }) {
  const { shown, older } = foldRuns(runs);
  const n = older.length;
  const done = older.filter((r) => r.status === 'done').length;
  const failed = n - done; // the rest: only finished runs fold
  return (
    <ul className="border border-border bg-card">
      {shown.map((r) => (
        <RunItem key={r.name} r={r} slug={slug} />
      ))}
      {n > 0 && (
        <Collapsible asChild>
          <li className="-mt-px border-t border-input">
            {/* Open, the row stays at the top of the window while you scroll its runs, so folding is one click. */}
            <CollapsibleTrigger className="group grid w-full grid-cols-[8px_minmax(0,1fr)_auto_auto] items-center gap-3 bg-secondary px-3 py-2 text-left hover:bg-accent data-[state=open]:sticky data-[state=open]:top-0 data-[state=open]:z-10 data-[state=open]:border-b data-[state=open]:border-input">
              <ChevronRight aria-hidden className="-ml-0.5 size-3 transition-transform group-data-[state=open]:rotate-90" />
              <span className="truncate">
                <b className="font-semibold">
                  {n} older run{n === 1 ? '' : 's'}
                </b>
                <span className="text-muted-foreground">
                  {' '}
                  · {older[n - 1].name.slice(0, 10)} – {older[0].name.slice(0, 10)}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {done > 0 && `${done} done`}
                {done > 0 && failed > 0 && ' · '}
                {failed > 0 && <span className="text-fail">{failed} failed</span>}
              </span>
              <span className="w-16 text-right text-muted-foreground tabular-nums">{usd(older.reduce((s, r) => s + moneyUsd(r), 0))}</span>
            </CollapsibleTrigger>
            <CollapsibleContent asChild>
              <ul>
                {older.map((r) => (
                  <RunItem key={r.name} r={r} slug={slug} />
                ))}
              </ul>
            </CollapsibleContent>
          </li>
        </Collapsible>
      )}
    </ul>
  );
}

export function ProjectPage() {
  const { slug } = useParams<{ slug: string }>();
  const projects = useQuery(projectsQuery);
  const runs = useQuery(runsQuery);
  const p = projects.data?.find((x) => x.slug === slug);
  const mine = p ? (runs.data ?? []).filter((r) => r.project === p.id) : [];

  return (
    <div className="flex min-h-dvh flex-col text-[13px]">
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6">
        {projects.isPending && <Loader />}
        {projects.isError && (
          <p role="alert" className="text-fail">
            {projects.error.message}
          </p>
        )}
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
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h1 className="font-sans text-lg font-semibold">{p.name}</h1>
              <span className="text-muted-foreground">
                {PROJECT_TYPES[p.type]?.name ?? p.type}
                {p.source.kind === 'github' && <> · github.com/{p.source.repo}</>}
                <span className="px-[0.45em] text-input">·</span>
                {p.defaultFlow ? (
                  `starts on ${p.defaultFlow}`
                ) : (
                  <Link href={`/p/${encodeURIComponent(p.slug)}/settings`} className="text-wait underline underline-offset-4">
                    no flow: its tasks can’t run
                  </Link>
                )}
                <span className="px-[0.45em] text-input">·</span>
                {usd(p.weekSpendUsd)} in the last 7 days
                {p.settings.budget.value.capUsd && (
                  <>
                    <span className="px-[0.45em] text-input">·</span>
                    <span className={budgetState(p.settings.budget.value, p.monthSpendUsd).alert ? 'text-wait' : undefined}>
                      {usd(p.monthSpendUsd)}{claudeNote(p.monthClaudeUsd)} of {usd(p.settings.budget.value.capUsd)} this month
                    </span>
                  </>
                )}
              </span>
            </div>
            <ProjectNotices project={p} where="project" />
            <Problems p={p} overview />
            <section className="flex min-w-0 flex-col gap-3" aria-labelledby="runs-h">
              <Figures runs={p.runs} />
              <div className="flex items-baseline gap-2">
                <h2 id="runs-h" className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                  runs in this repo
                </h2>
                <span className="text-xs text-muted-foreground">{mine.length}</span>
              </div>
              {runs.isError && <p className="text-fail">{runs.error.message}</p>}
              {runs.data && mine.length === 0 && (
                <p className="border border-dashed border-input px-4 py-6 text-muted-foreground">
                  No runs in this repo yet.
                </p>
              )}
              {mine.length > 0 && <RunList runs={mine} slug={p.slug} />}
            </section>
            <Analysis projectId={p.id} mode="project" />
            <Knowledge projectId={p.id} />
            <Card>
              <CardContent>
                <Memory p={p} />
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
