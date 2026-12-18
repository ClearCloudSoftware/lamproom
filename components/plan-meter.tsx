'use client';
/**
 * The plan meter in the rail footer: per agent its 5-hour and week windows and one last line (the alert, else when it
 * was read), or two vertical bars when the rail is collapsed, with every window in a card on hover. It opens the Claude
 * plan section of /costs. It keeps its own query key, as the rail's other counts do (hydration); nothing here names an agent.
 */
import { queryOptions, useQuery } from '@tanstack/react-query';
import { Clock3 } from 'lucide-react';
import Link from 'next/link';
import { Progress } from '@/components/ui/progress';
import { useSidebar } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from 'cn';
import { useNow } from '../app/use-now.ts';
import type { AgentPlan } from '../packages/cli/src/plan-usage.ts';
import { BAR, planUsageQuery, USED } from './plan-usage.tsx';
import { type Level, orderWindows, railLine, resetsText, shortReset, usedText, windowLabel, windowLevel } from './plan-usage-format.ts';

const rail = queryOptions({ queryKey: ['rail', 'plan-usage'], queryFn: planUsageQuery.queryFn, refetchInterval: 60_000 });
const TONE = { ok: 'text-muted-foreground', warn: 'font-medium text-wait', crit: 'font-medium text-fail' };
const WINDOWS = [
  ['five_hour', '5h', '5h'],
  ['seven_day', 'week', 'wk'],
] as const;

/** The collapsed link's name: `Claude plan: 5-hour 42 %, week 63 %`. */
const nameOf = (a: AgentPlan) =>
  `${a.name} plan: ${WINDOWS.flatMap(([id, , short]) => { const w = a.windows.find((x) => x.id === id); return w ? [`${short === '5h' ? '5-hour' : 'week'} ${Math.round(w.usedPct ?? 0)} %`] : []; }).join(', ')}`;

function Bars({ agent, now }: { agent: AgentPlan; now: number }) {
  const line = railLine(agent, now);
  return (
    <div className={cn('grid gap-1 px-2 py-1.5', line.limited && 'bg-fail/7 outline outline-fail/30')}>
      <span className="truncate text-[11px] font-medium">
        {agent.name} plan
        {agent.plan && <span className="font-normal text-muted-foreground capitalize"> · {agent.plan}</span>}
      </span>
      {WINDOWS.map(([id, name]) => {
        const w = agent.windows.find((x) => x.id === id);
        if (!w) return null;
        const level = windowLevel(w, agent.levels, now);
        return (
          <span key={id} className="grid h-[18px] grid-cols-[2.1rem_minmax(0,1fr)_2.25rem_3.6rem] items-center gap-x-1.5 text-[11px]">
            <span className="text-muted-foreground">{name}</span>
            <Progress value={level === 'past' ? 0 : Math.min(100, w.usedPct ?? 0)} aria-label={windowLabel(w)} className={cn('h-1.5 rounded-none', BAR[level])} />
            <span className={cn('text-right text-xs', USED[level])}>{level === 'past' || w.usedPct === null ? '—' : `${Math.round(w.usedPct)}%`}</span>
            {id === 'seven_day' && level !== 'past' && w.resetsAt ? (
              // The week's reset is days away and too long for the column: it sits behind an icon.
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="flex h-full items-center justify-center text-muted-foreground">
                    <Clock3 className="size-3" aria-hidden />
                    <span className="sr-only">{resetsText(w, level, now)}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="right">{resetsText(w, level, now)}</TooltipContent>
              </Tooltip>
            ) : (
              <span className="truncate text-right text-muted-foreground">{level === 'past' ? 'reset' : w.resetsAt ? shortReset(Date.parse(w.resetsAt), now) : ''}</span>
            )}
          </span>
        );
      })}
      {line.text && <span className={cn('text-[11px] leading-snug', TONE[line.tone])}>{line.text}</span>}
    </div>
  );
}

function Mini({ agent, now }: { agent: AgentPlan; now: number }) {
  return (
    <span className="flex justify-center gap-1.5">
      {WINDOWS.map(([id, , short]) => {
        const w = agent.windows.find((x) => x.id === id);
        const level: Level = w ? windowLevel(w, agent.levels, now) : 'past';
        return (
          <span key={id} className="grid justify-items-center gap-0.5 text-[9px] text-muted-foreground">
            <span className={cn('relative h-8 w-1.5 overflow-hidden bg-muted', BAR[level])}>
              {level !== 'past' && <span data-slot="progress-indicator" className="absolute inset-x-0 bottom-0" style={{ height: `${Math.min(100, w?.usedPct ?? 0)}%` }} />}
            </span>
            {short}
          </span>
        );
      })}
    </span>
  );
}

function Card({ agent, now }: { agent: AgentPlan; now: number }) {
  const line = railLine(agent, now);
  return (
    <div className="grid w-64 gap-1.5">
      <b>
        {agent.name} plan{agent.plan && <span className="font-normal capitalize"> · {agent.plan}</span>}
      </b>
      {orderWindows(agent.windows).map((w) => {
        const level = windowLevel(w, agent.levels, now);
        return (
          <span key={w.id} className="grid">
            <span>{windowLabel(w)}</span>
            <span className="opacity-70">{[usedText(w, level), resetsText(w, level, now)].filter(Boolean).join(' · ')}</span>
          </span>
        );
      })}
      {line.text && <span className="opacity-70">{line.text}</span>}
    </div>
  );
}

export function PlanMeter() {
  const { data } = useQuery(rail);
  const agents = data?.agents ?? [];
  // The clock starts only once there is data: the root layout is prerendered, and reading Date.now there is refused.
  return agents.length ? <Meter agents={agents} /> : null;
}

function Meter({ agents }: { agents: AgentPlan[] }) {
  const { state, isMobile } = useSidebar();
  const now = useNow(30_000, true);
  const collapsed = state === 'collapsed' && !isMobile;
  const link = (
    <Link href="/costs#claude-plan" aria-label={collapsed ? agents.map(nameOf).join('; ') : undefined} className={cn('grid gap-2 border border-transparent hover:border-border hover:bg-muted', collapsed ? 'justify-center py-1.5' : 'divide-y divide-border *:not-first:pt-2')}>
      {agents.map((a) => (collapsed ? <Mini key={a.id} agent={a} now={now} /> : <Bars key={a.id} agent={a} now={now} />))}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" className="block py-2">
        <div className="grid gap-3">
          {agents.map((a) => (
            <Card key={a.id} agent={a} now={now} />
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
