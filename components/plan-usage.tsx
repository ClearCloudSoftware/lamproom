'use client';
/**
 * The subscription plan windows of each installed agent CLI that reports them (`/api/plan-usage`): one group per agent,
 * a row per window. Nothing here names an agent; the route does. `agent` shows one agent's rows, `compact` is for a card.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from 'cn';
import { call } from '../app/flows/api.ts';
import { useNow } from '../app/use-now.ts';
import type { AgentPlan } from '../packages/cli/src/plan-usage.ts';
import { HARNESSES, type Harness } from '../packages/cli/src/settings.ts';
import { asOf, type Level, orderWindows, resetsText, usedText, windowLabel, windowLevel } from './plan-usage-format.ts';

const KEY = ['plan-usage'];
const API = '/api/plan-usage';
type View = { agents: AgentPlan[] };

/** One key for /costs and Settings; the sidebar meter keeps its own. The route never probes more than once in five minutes. */
export const planUsageQuery = queryOptions({ queryKey: KEY, queryFn: () => call<View>(API), refetchInterval: 60_000 });

const STRIPES = '[&_[data-slot=progress-indicator]]:bg-[repeating-linear-gradient(45deg,var(--fail)_0_2px,#d86a62_2px_5px)]';
export const BAR: Record<Level, string> = {
  ok: '[&_[data-slot=progress-indicator]]:bg-muted-foreground',
  warn: '[&_[data-slot=progress-indicator]]:bg-wait',
  crit: '[&_[data-slot=progress-indicator]]:bg-fail',
  lim: STRIPES,
  past: 'bg-transparent ring-1 ring-inset ring-border',
};
export const USED: Partial<Record<Level, string>> = { warn: 'font-semibold text-wait', crit: 'font-semibold text-fail', lim: 'font-semibold text-fail' };

function Row({ w, agent, compact, now }: { w: AgentPlan['windows'][number]; agent: AgentPlan; compact: boolean; now: number }) {
  const level = windowLevel(w, agent.levels, now);
  const used = usedText(w, level);
  const col = compact && 'col-start-2';
  return (
    <div className={cn('grid items-center gap-x-4 gap-y-1 border-border px-3.5 py-2.5 not-last:border-b', compact ? 'grid-cols-[8rem_minmax(0,1fr)]' : 'sm:grid-cols-[11rem_minmax(0,1fr)_10rem_14rem]')}>
      <span className="font-medium">{windowLabel(w)}</span>
      <Progress value={level === 'past' ? 0 : Math.min(100, w.usedPct ?? 0)} aria-label={windowLabel(w)} className={cn('h-2 rounded-none', BAR[level])} />
      <span className={cn('text-xs', USED[level], col, level === 'past' && 'text-muted-foreground')}>{used}</span>
      <span className={cn('grid text-xs text-[var(--ink-2)] sm:justify-items-end', col, !compact && 'sm:text-right')}>
        {resetsText(w, level, now)}
        <Tooltip>
          <TooltipTrigger asChild>
            <small className="text-[11px] text-muted-foreground">{asOf(w, agent.name)}</small>
          </TooltipTrigger>
          <TooltipContent>{w.source === 'run' ? 'Read from a rate-limit report a run received.' : `Asked of ${agent.name} directly.`}</TooltipContent>
        </Tooltip>
      </span>
    </div>
  );
}

function Group({ agent, compact, now, refresh }: { agent: AgentPlan; compact: boolean; now: number; refresh?: { run: () => void; pending: boolean } }) {
  const none = agent.windows.length === 0;
  const login = HARNESSES[agent.id].bin;
  return (
    <section aria-label={`${agent.name} plan`} className={cn(!compact && 'border border-border bg-card')}>
      {!compact && (
        <header className="flex items-center gap-2.5 border-b border-border px-3.5 py-2">
          <h2 className="m-0 font-sans text-sm font-semibold">
            {agent.name} plan{agent.plan && <span className="capitalize"> · {agent.plan}</span>}
          </h2>
          <span className="flex-1" />
          {refresh && (
            <Button size="sm" variant="outline" disabled={refresh.pending} onClick={refresh.run}>
              <RefreshCw className={cn('size-3', refresh.pending && 'animate-spin')} aria-hidden /> Refresh
            </Button>
          )}
        </header>
      )}
      {orderWindows(agent.windows).map((w) => (
        <Row key={w.id} w={w} agent={agent} compact={compact} now={now} />
      ))}
      {none && agent.probe?.unavailable && (
        <p className="m-0 px-3.5 py-2.5 text-xs text-muted-foreground">
          Plan usage needs a <code>{login} /login</code> on this machine; runs on a setup-token report it while they run.
        </p>
      )}
      {agent.probe?.error && !compact && <p className="m-0 border-t border-border px-3.5 py-2 text-xs text-muted-foreground">Could not ask {agent.name} just now: {agent.probe.error}</p>}
    </section>
  );
}

export function PlanUsage({ agent, compact = false, refresh = false }: { agent?: Harness; compact?: boolean; refresh?: boolean }) {
  const queryClient = useQueryClient();
  const { data } = useQuery(planUsageQuery);
  const ask = useMutation({ mutationFn: () => call<View>(`${API}?refresh=1`), onSuccess: (v) => queryClient.setQueryData(KEY, v) });
  const agents = (data?.agents ?? []).filter((a) => !agent || a.id === agent);
  if (!agents.length) return null;
  // The clock starts only once there is data, so a prerender never reads Date.now.
  return <Groups agents={agents} compact={compact} refresh={refresh ? { run: () => ask.mutate(), pending: ask.isPending } : undefined} />;
}

function Groups({ agents, compact, refresh }: { agents: AgentPlan[]; compact: boolean; refresh?: { run: () => void; pending: boolean } }) {
  const now = useNow(30_000, true);
  return (
    <div className="grid gap-3 text-[13px]">
      {agents.map((a, i) => (
        <Group key={a.id} agent={a} compact={compact} now={now} refresh={i === 0 ? refresh : undefined} />
      ))}
    </div>
  );
}
