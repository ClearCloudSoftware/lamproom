'use client';
/** One project: its runs, and the way to start one in its repo or to forget it. Its settings are `project-settings.tsx`. */
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, Trash2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { LIVE, runsQuery } from '../runs/api.ts';
import type { RunStatus } from '../runs/api.ts';
import { budgetState } from '../../packages/cli/src/budget.ts';
import { PROJECT_TYPES } from '../../packages/cli/src/settings.ts';
import { inProject, newRunHref, projectsQuery, removeProject, usd } from './api.ts';
import type { ProjectView } from './api.ts';
import { Analysis } from './analysis.tsx';
import { ImportFromJira } from './import-jira.tsx';
import { ImportMarkdown } from './import-markdown.tsx';
import { Knowledge } from './knowledge.tsx';
import { Memory } from './memory.tsx';
import { Figures } from './list.tsx';
import { Topbar } from './topbar.tsx';
import { Loader } from '@/components/loader';

export const DOT: Record<RunStatus, string> = { starting: 'bg-run', running: 'bg-run', queued: 'bg-run', waiting: 'bg-wait', paused: 'bg-wait', done: 'bg-[var(--done)]', failed: 'bg-fail' };
/** `2026-11-12T13-32-04-delivery` -> `2026-11-12 13:32:04`. */
export const when = (run: string) => run.slice(0, 19).replace('T', ' ').replace(/-(\d\d)-(\d\d)$/, ':$1:$2');

/** What is wrong with the repo or the settings now, such as uncommitted changes that stop a run from starting. */
export function Problems({ p }: { p: ProjectView }) {
  if (!p.problems.length) return null;
  return (
    <div className="grid gap-2">
      {p.problems.map((line) => (
        <p key={line} className="border-l-2 border-wait bg-[var(--wait-soft)] px-2 py-1 text-xs break-all text-wait">
          {line}
        </p>
      ))}
    </div>
  );
}

function Remove({ p, live }: { p: ProjectView; live: number }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => removeProject(p.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      router.push('/');
    },
  });
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" className="hover:border-fail hover:bg-[var(--fail-soft)] hover:text-fail" disabled={live > 0} title={live ? 'A run of it is still going' : undefined}>
          <Trash2 aria-hidden /> Remove
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="font-sans">Remove {p.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Lamproom forgets the project. The repo at <code className="break-all">{p.repoPath}</code>, its <code>.lamproom.yaml</code> and its runs stay where they are; adding the repo again brings the runs back. Its memory, imported tasks and import history are forgotten.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p role="alert" className="text-xs text-fail">
            {remove.error.message}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(e) => {
              e.preventDefault(); // stay open until the server says yes, so a refusal can be read
              remove.mutate();
            }}
            disabled={remove.isPending}
          >
            Remove project
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ProjectPage() {
  const { slug } = useParams<{ slug: string }>();
  const projects = useQuery(projectsQuery);
  const runs = useQuery(runsQuery);
  const p = projects.data?.find((x) => x.slug === slug);
  const mine = p ? (runs.data ?? []).filter((r) => inProject(p.repoPath, r.folder)) : [];
  const live = mine.filter((r) => LIVE.has(r.status)).length;

  return (
    <div className="flex min-h-dvh flex-col text-[13px]">
      <Topbar slug={slug}>
        {p && (
          <>
            <Remove p={p} live={live} />
            <ImportMarkdown projectId={p.id} />
            <ImportFromJira projectId={p.id} />
            <Button size="sm" asChild>
              <Link href={newRunHref(p)}>
                <Play aria-hidden /> New run
              </Link>
            </Button>
          </>
        )}
      </Topbar>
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
                {p.defaultFlow ? `starts on ${p.defaultFlow}` : 'no default flow'}
                <span className="px-[0.45em] text-input">·</span>
                {usd(p.weekSpendUsd)} in the last 7 days
                {p.settings.budget.value.capUsd && (
                  <>
                    <span className="px-[0.45em] text-input">·</span>
                    <span className={budgetState(p.settings.budget.value, p.monthSpendUsd).alert ? 'text-wait' : undefined}>
                      {usd(p.monthSpendUsd)} of {usd(p.settings.budget.value.capUsd)} this month
                    </span>
                  </>
                )}
              </span>
            </div>
            <Problems p={p} />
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
                  No runs in this repo yet. Start one with <b className="font-medium text-foreground">New run</b>.
                </p>
              )}
              {mine.length > 0 && (
                <ul className="border border-border bg-card">
                  {mine.map((r) => (
                    <li key={r.name} className="border-b border-border last:border-b-0">
                      <Link href={`/runs?run=${encodeURIComponent(r.name)}`} className="grid grid-cols-[8px_minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-2 hover:bg-secondary">
                        <i className={`size-[7px] ${DOT[r.status]}`} aria-hidden />
                        <span className="truncate">
                          <b className="font-semibold">{r.flow || '?'}</b>
                          <span className="text-muted-foreground"> · {when(r.name)}</span>
                        </span>
                        <span className="text-xs text-muted-foreground">{r.status}</span>
                        <span className="w-16 text-right tabular-nums">{usd(r.spentUsd)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Card>
              <CardContent>
                <Analysis projectId={p.id} mode="project" />
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <Knowledge projectId={p.id} />
              </CardContent>
            </Card>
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
