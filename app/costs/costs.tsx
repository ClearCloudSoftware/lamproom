'use client';
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { Loader } from '@/components/loader';
import { PlanUsage } from '@/components/plan-usage';
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { usd } from '../../packages/cli/src/budget.ts';
import type { CostView, CostWindow, WasteKind, WastedRun } from '../../packages/cli/src/costs.ts';
import { call } from '../flows/api.ts';
import { Topbar } from '../projects/topbar.tsx';

const WINDOWS = [7, 30, 90] as const satisfies readonly CostWindow[]; // costs.ts has Node imports: COST_WINDOWS stays on the server
const ALL = '*'; // never a slug
const config = { keptUsd: { label: 'kept', color: 'var(--done)' }, wastedUsd: { label: 'wasted', color: 'var(--fail)' } } satisfies ChartConfig;
const WHY: Record<WasteKind, string> = {
  failed: 'An infra or setup failure ended it.',
  interrupted: 'Stopped, or cut off by a crash, before it ended.',
  redone: 'A rework, an escalation or a Retry at a verdict gate discarded it.',
};

const costsQuery = (days: CostWindow, project: string | null) => {
  const url = `/api/costs?days=${days}${project ? `&project=${encodeURIComponent(project)}` : ''}`;
  return queryOptions({ queryKey: ['costs', days, project], queryFn: () => call<CostView>(url), refetchInterval: 10_000, placeholderData: keepPreviousData });
};

const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' });
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const money = 'font-mono tabular-nums';

/** The Cost page: the window and project come from the URL, so a link keeps them. */
export function Costs() {
  const params = useSearchParams();
  const router = useRouter();
  const asked = Number(params.get('days'));
  const days: CostWindow = WINDOWS.find((w) => w === asked) ?? 30;
  const project = params.get('project');
  const go = (d: CostWindow, p: string | null) => {
    const q = new URLSearchParams();
    if (d !== 30) q.set('days', String(d));
    if (p) q.set('project', p);
    router.replace(q.size ? `/costs?${q}` : '/costs');
  };
  const { data, error, isPending } = useQuery(costsQuery(days, project));

  return (
    <div className="flex min-h-dvh flex-col text-[13px]">
      <Topbar here="cost">
        <Select value={project ?? ALL} onValueChange={(v) => go(days, v === ALL ? null : v)}>
          <SelectTrigger size="sm" aria-label="Project" className="min-w-40 font-mono text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="font-mono">
            <SelectItem value={ALL}>All runs</SelectItem>
            {/* a stale ?project= still shows its slug, so the 404 below reads against it */}
            {[...(data?.projects ?? []), ...(project && !data?.projects.includes(project) ? [project] : [])].map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup type="single" size="sm" variant="outline" spacing={0} aria-label="Window" value={String(days)} onValueChange={(v) => v && go(Number(v) as CostWindow, project)}>
          {WINDOWS.map((w) => (
            <ToggleGroupItem key={w} value={String(w)} className="text-xs">
              {w} days
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Topbar>
      <main className="mx-auto grid w-full max-w-6xl content-start gap-6 px-4 py-6">
        <div>
          <h1 className="m-0 font-sans text-lg font-semibold">Cost</h1>
          <p className="m-0 font-sans text-xs text-muted-foreground">What your runs spent, what is burning now, and what was thrown away.</p>
        </div>
        <div id="claude-plan" className="scroll-mt-4 empty:hidden">
          <PlanUsage refresh />
        </div>
        {error ? <p className="m-0 text-fail">{error.message}</p> : isPending || !data ? <Loader label="Adding up the runs…" /> : <View v={data} days={days} />}
      </main>
    </div>
  );
}

function Figure({ label, value, title, children }: { label: string; value: string; title?: string; children?: ReactNode }) {
  return (
    <div className="grid content-start gap-0.5 border-border p-3 not-last:border-r max-sm:nth-[2]:border-r-0 max-sm:nth-[-n+2]:border-b" title={title}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={`${money} text-lg`}>{value}</span>
      {children && <span className="text-xs text-muted-foreground">{children}</span>}
    </div>
  );
}

function View({ v, days }: { v: CostView; days: CostWindow }) {
  const today = v.days.at(-1)!;
  const spent = v.days.reduce((n, d) => n + d.keptUsd + d.wastedUsd, 0);
  const wasted = v.days.reduce((n, d) => n + d.wastedUsd, 0);
  const { burn } = v;
  return (
    <>
      <section className="grid grid-cols-2 border border-border sm:grid-cols-4">
        <Figure label="Burn now" value={`${usd(burn.usdPerHour)}/hr`} title="What the running agents spent in the last 10 minutes, per hour.">
          {burn.running ? plural(burn.running, 'agent running', 'agents running') : 'Nothing running'}
          {burn.unpriced > 0 && ` · ${burn.unpriced} without a live price`}
        </Figure>
        <Figure label="Today" value={usd(today.keptUsd + today.wastedUsd)} />
        <Figure label={`Last ${days} days`} value={usd(spent)} />
        <Figure label="Wasted" value={usd(wasted)}>
          {spent > 0 && `${Math.round((wasted / spent) * 100)}% of spend`}
        </Figure>
      </section>
      {v.claudeUsd > 0 && <p className="m-0 text-xs text-muted-foreground">{`Claude at list price: ${usd(v.claudeUsd)}, not billed`}</p>}

      <section className="grid gap-2">
        <h2 className="m-0 font-sans text-sm font-semibold">Spend per day</h2>
        <ChartContainer config={config} className="aspect-auto h-60 w-full" aria-label={`Spend per day over the last ${days} days, kept and wasted`} role="img">
          <BarChart data={v.days} margin={{ left: 4, right: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="day" tickLine={false} axisLine={false} tickFormatter={dayLabel} minTickGap={16} />
            <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(n: number) => usd(n)} />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  className="shadow-none"
                  labelFormatter={(_, p) => dayLabel(String(p[0]?.payload?.day ?? ''))}
                  formatter={(value, name) => (
                    <>
                      <span className="size-2.5 shrink-0 self-center" style={{ background: `var(--color-${name})` }} />
                      <span className="text-muted-foreground">{config[name as keyof typeof config]?.label}</span>
                      <span className={`${money} ml-auto`}>{usd(Number(value))}</span>
                    </>
                  )}
                />
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar dataKey="keptUsd" stackId="spend" fill="var(--color-keptUsd)" isAnimationActive={false} />
            <Bar dataKey="wastedUsd" stackId="spend" fill="var(--color-wastedUsd)" isAnimationActive={false} />
          </BarChart>
        </ChartContainer>
        {v.unpriced > 0 && (
          <p className="m-0 text-xs text-muted-foreground">
            {plural(v.unpriced, 'step run', 'step runs')} reported no cost (stopped before their result) and count as $0.
          </p>
        )}
      </section>

      <section className="grid min-w-0 gap-2">
        <h2 className="m-0 font-sans text-sm font-semibold">Wasted runs</h2>
        {v.wasted.length ? <Wasted rows={v.wasted} more={v.wastedMore} /> : <p className="m-0 text-xs text-muted-foreground">Nothing wasted in the last {days} days.</p>}
      </section>
    </>
  );
}

function Wasted({ rows, more }: { rows: WastedRun[]; more: number }) {
  return (
    <>
      <div className="min-w-0 border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Project</TableHead>
              <TableHead>Run</TableHead>
              <TableHead>Step</TableHead>
              <TableHead>Why</TableHead>
              <TableHead className="text-right">Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((w) => (
              <TableRow key={`${w.run}/${w.id}`}>
                <TableCell className={money}>{new Date(w.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</TableCell>
                <TableCell className="font-mono">{w.project ? <Link href={`/p/${encodeURIComponent(w.project)}`}>{w.project}</Link> : '—'}</TableCell>
                <TableCell className="font-mono">
                  <Link href={`/runs?run=${encodeURIComponent(w.run)}`}>{w.flow}</Link>
                </TableCell>
                <TableCell className="font-mono">
                  {w.step} · #{w.attempt}
                  {w.retry ? ` · retry ${w.retry}` : ''}
                </TableCell>
                <TableCell className="min-w-48 whitespace-normal [overflow-wrap:anywhere]" title={WHY[w.kind]}>
                  {w.kind === 'failed' ? `failed: ${w.error}` : w.kind}
                </TableCell>
                <TableCell className={`${money} text-right`}>{usd(w.costUsd)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {more > 0 && <p className="m-0 text-xs text-muted-foreground">{more} more not shown</p>}
    </>
  );
}
