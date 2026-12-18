'use client';
/** One run: its summary, flow bar, what waits on you, its log, and the side panel. */
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { askStep, isGateAsk } from '../../packages/core/src/hitl/question.ts';
import Link from 'next/link';
import { ArrowUpRight, Pause, Square } from 'lucide-react';
import { INFRA_RETRIES } from '../../packages/core/src/flow/engine.ts';
import type { Question } from '../../packages/core/src/hitl/question.ts';
import type { PageAsk } from '../../packages/cli/src/ask/page.ts';
import { answerRun, artifactQuery, builtQuery, LIVE, logsQuery, pauseRun, resumeRun, runQuery, stopRun, timesOf } from './api.ts';
import type { RunDetail, StepLog } from './api.ts';
import type { ApiError } from '../flows/api.ts';
import { claudeNote } from '../../packages/cli/src/budget.ts';
import { entriesOf, estimateUsd, LIST_PRICE, PLAN_ADAPTER, splitSpend, tokensOf, totalsOf, usd as dollars } from './log-lines.ts';
import type { Entry, Filter, ToolEntry } from './log-lines.ts';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader } from '@/components/loader';
import { startsRaw } from './artifact-render.ts';
import { ArtifactText } from './artifact-text.tsx';
import { gateAnswers } from '../inbox/model.ts';
import { usePush } from './push.ts';
import { useNow } from '../use-now.ts';

const usd = (n: number | null | undefined) => (typeof n === 'number' ? dollars(n) : '—');
const span = (from: string | undefined, to: string | undefined, now: number) => {
  if (!from) return '—';
  const s = Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};
const kTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));
/** A step whose agent parked on a question: nothing runs until a person answers it. */
const PARKED = 'waits for your answer';
/** A step's cell, from its engine state. */
const CELL: Record<string, string> = { pending: 'pending', running: 'running', awaiting_approval: 'gate', done: 'done', failed: 'fail', skipped: 'pending' };

export function RunView({ name }: { name: string }) {
  const queryClient = useQueryClient();
  // Refetches the run whenever its folder changes (server-sent events).
  const pushLost = usePush(`/api/runs/${encodeURIComponent(name)}/events`, () => {
    void queryClient.invalidateQueries({ queryKey: ['run', name] });
    void queryClient.invalidateQueries({ queryKey: ['logs', name] });
  });
  const runs = useQuery(runQuery(name));
  const run = runs.data;
  const live = !!run && LIVE.has(run.status);
  const now = useNow(1000, live);
  const logs = useQuery({ ...logsQuery(name), enabled: !!run });
  const [tab, setTab] = useState<number>();
  const [comparing, setComparing] = useState(false);
  const shown = logs.data?.find((l) => l.run === tab) ?? logs.data?.at(-1);
  const pick = (step: string) => {
    const last = logs.data?.findLast((l) => l.step === step);
    if (last) setTab(last.run);
  };

  if (runs.isPending) return <div className="in-empty"><Loader /></div>;
  if (!run) return <div className="in-empty">{runs.error?.message ?? 'No such run.'}</div>;
  const asks = run.asks;
  const gates = asks.filter(isGateAsk);
  const questions = asks.filter((a) => !isGateAsk(a));
  const lost = runs.isError || logs.isError || (pushLost && live);
  const waitingOnYou = run.steps.filter((s) => s.state === 'awaiting_approval');
  const parked = run.steps.filter((s) => s.parked);

  return (
    <div className="rv">
      <Summary run={run} logs={logs.data ?? []} now={now} />
      <nav className="rv-bar" aria-label="Steps">
        {run.steps.map((s) => {
          const runsOf = run.runs.filter((r) => r.step === s.name);
          const last = runsOf.at(-1);
          const cost = runsOf.reduce((n, r) => n + (r.costUsd ?? 0), 0);
          // A Claude step is on the subscription: its tokens stand where a money step shows dollars, its list price in the tooltip.
          const plan = s.adapter === PLAN_ADAPTER;
          const spent = plan ? `${kTokens(tokensOf(logs.data ?? [], s.name))} tokens` : usd(cost);
          const tip = [s.parked ? PARKED : s.state.replace('_', ' '), last && span(last.startedAt, last.endedAt, now), last && (plan ? `${spent} · ${usd(cost)} ${LIST_PRICE}` : spent), s.gate?.reason].filter(Boolean).join(' · ');
          return (
            <button key={s.name} type="button" className={`rv-cell ${s.parked ? 'gate' : (CELL[s.state] ?? 'pending')}${shown?.step === s.name ? ' sel' : ''}`} title={tip} onClick={() => pick(s.name)}>
              {s.name}
              {s.attempts > 1 && <span className="n">×{s.attempts}</span>}
              <small>{s.kind === 'ai' ? s.model : s.app ? 'app' : s.kind}{s.parked ? ` · ${PARKED}` : last ? ` · ${span(last.startedAt, last.endedAt, now)} · ${spent}` : ` · ${s.state === 'pending' ? 'pending' : s.state.replace('_', ' ')}`}{last?.retry ? ` · retry ${last.retry} of ${INFRA_RETRIES}` : ''}</small>
            </button>
          );
        })}
      </nav>
      {lost && <div className="rv-banner lost">⋯ lost the connection to the run; retrying, and the log catches up when it is back</div>}
      {run.status === 'queued' && <div className="rv-banner">Waiting for a free run slot on this machine. Settings → General → Runs at once sets how many run together.</div>}
      {run.pausing && <div className="rv-banner">Pausing: the runs going now finish, and nothing new starts.</div>}
      {gates.map((a, i) => (
        <Gate key={a.id} run={run} ask={a} logs={logs.data} keys={i === 0} onCompare={() => setComparing(true)} />
      ))}
      {!run.page && waitingOnYou.length > 0 && run.status !== 'paused' && (
        <div className="rv-banner">
          <b>{waitingOnYou.map((s) => s.name).join(', ')}</b> needs a decision; this run takes them in its terminal only. Start runs with <code>--page</code> to decide here.
        </div>
      )}
      {run.status === 'paused' && waitingOnYou.length > 0 && (
        <div className="rv-banner">
          <b>{waitingOnYou.map((s) => s.name).join(', ')}</b> waits for a decision; resume the run to take it.
        </div>
      )}
      {run.status === 'paused' && parked.length > 0 && (
        <div className="rv-banner">
          <b>{parked.map((s) => s.name).join(', ')}</b> waits for your answer; resume the run to give it.
        </div>
      )}
      <div className="rv-body">
        <Log run={run} logs={logs.data} shown={shown} setTab={setTab} questions={questions} now={now} />
        <Side run={run} logs={logs.data ?? []} onCompare={() => setComparing(true)} />
      </div>
      {comparing && <Compare run={run} onClose={() => setComparing(false)} />}
    </div>
  );
}

function Summary({ run, logs, now }: { run: RunDetail; logs: StepLog[]; now: number }) {
  const { agentMs, waitingMs } = timesOf(run, now);
  // Money is what the run's non-Claude steps cost; Claude's list price is in the tooltip, and in the budget, which still counts it.
  const { moneyUsd, listUsd } = splitSpend(run);
  const redone = splitSpend(run, true);
  const listTip = listUsd > 0 ? `${usd(listUsd)} Claude ${LIST_PRICE}` : undefined;
  const retries = run.runs.filter((r) => r.attempt > 1).length;
  const started = logs[0]?.lines[0]?.at as string | undefined;
  return (
    <section className="rv-sum">
      <div>
        <span className="lbl">bill</span>
        <b title={listTip}>{usd(moneyUsd)}</b>
      </div>
      <div>
        <span className="lbl">agent time</span>
        <b>{span(new Date(0).toISOString(), new Date(agentMs).toISOString(), now)}</b>
      </div>
      <div>
        <span className="lbl">started</span>
        <b>{started ? new Date(started).toLocaleTimeString() : '—'}</b>
      </div>
      <div>
        <span className="lbl">waiting on you</span>
        <b>{span(new Date(0).toISOString(), new Date(waitingMs).toISOString(), now)}</b>
      </div>
      <div>
        <span className="lbl">retries</span>
        <b>{retries}</b>
      </div>
      <div>
        <span className="lbl">burned on redone work</span>
        <b className={redone.moneyUsd ? 'wasted' : ''} title={redone.listUsd > 0 ? `${usd(redone.listUsd)} Claude ${LIST_PRICE}` : undefined}>
          {usd(redone.moneyUsd)}
        </b>
      </div>
      <div className="rv-budget">
        <span className="lbl">budget</span>
        <b>{run.budgetUsd > 0 ? `${usd(run.spentUsd)}${claudeNote(listUsd)} of ${usd(run.budgetUsd)}` : 'no ceiling'}</b>
        {run.budgetUsd > 0 && (
          <i className="rv-meter">
            <i style={{ width: `${Math.min(100, (run.spentUsd / run.budgetUsd) * 100)}%` }} />
          </i>
        )}
      </div>
    </section>
  );
}

/** Answers a question batch through the page: the run's host picks the answer up. */
function useAnswer(run: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, answers }: { id: string; answers: Record<string, unknown> }) => answerRun(run, id, answers),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['run', run] }),
  });
}

export const DECISION: Record<string, { label: string; tone: string; key?: string }> = {
  approve: { label: 'Approve', tone: 'pri', key: 'a' },
  reject: { label: 'Send back', tone: 'wait', key: 'r' },
  retry: { label: 'Retry', tone: '' },
  fail: { label: 'Fail', tone: 'danger' },
};

/** Host names in a failed run's error and failed tool output that its sandbox does not allow yet: the likely refusal. */
export function refusedHosts(run: RunDetail, step: string | undefined, logs: StepLog[] | undefined): string[] {
  const r = run.runs.findLast((x) => x.step === step);
  const log = logs?.find((l) => l.run === r?.id);
  const failedOutput = (log?.lines ?? []).flatMap((l) => {
    const e = (l.event ?? {}) as { type?: string; ok?: boolean; output?: unknown; message?: string };
    return e.type === 'tool_result' && !e.ok ? [JSON.stringify(e.output)] : e.type === 'error' ? [String(e.message)] : [];
  });
  const text = [r?.error ?? '', ...failedOutput].join(' ').toLowerCase();
  const found = text.match(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/g) ?? [];
  return [...new Set(found)].filter((h) => !/\.(ts|js|md|json|tsx|py|txt|log|yaml|lock)$/.test(h) && !run.sandbox.includes(h));
}

function Gate({ run, ask, logs, keys, onCompare }: { run: RunDetail; ask: PageAsk; logs?: StepLog[]; keys: boolean; onCompare: () => void }) {
  const [note, setNote] = useState('');
  const answer = useAnswer(run.name);
  const decision = ask.questions[0];
  const noteQ = ask.questions.find((q) => q.id === 'note');
  const hostQ = ask.questions.find((q) => q.id === 'allow_host');
  const step = askStep(ask);
  const [host, setHost] = useState('');
  // Offered, never filled in: the agent wrote the output that names it, and allowing it opens the box's egress.
  const suggested = hostQ ? refusedHosts(run, step, logs)[0] : undefined;
  const instance = run.steps.find((s) => s.name === step);
  const kind = instance?.gate?.kind;
  const evidence = instance?.gate?.evidence ?? [];
  const decide = (value: string) =>
    answer.mutate({ id: ask.id, answers: gateAnswers(ask, value, note, host) });
  // An effect event reads the latest note and host, so the listener is added once rather than on every render.
  const press = useEffectEvent((e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey) return;
    const hit = decision.options?.find((o) => DECISION[o.value]?.key === e.key);
    if (hit) decide(hit.value);
  });
  useEffect(() => {
    if (!keys) return; // with several gates open, only the first takes keys: one press decides one gate
    const onKey = (e: KeyboardEvent) => press(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys]);
  return (
    <div className={`rv-banner${kind === 'run_failed' || kind === 'escalation' ? ' bad' : ''}`}>
      <b>{step}</b>
      <span>{decision.prompt.replace(/^\S+: /, '')}</span>
      {evidence.length > 0 && <span className="lbl">reads {evidence.join(', ')}</span>}
      <button type="button" className="act" onClick={onCompare}>
        Compare plan vs built
      </button>
      <span className="sp" />
      {hostQ && (
        <input className="rv-note" value={host} onChange={(e) => setHost(e.target.value)} placeholder="host to allow, like registry.npmjs.org" aria-label={hostQ.prompt} spellCheck={false} />
      )}
      {suggested && !host.trim() && (
        <button type="button" className="act" title="The step's output says it couldn't reach this host. The agent wrote that output: allow it only if you expect the step to need it." onClick={() => setHost(suggested)}>
          Use {suggested}
        </button>
      )}
      {noteQ && <input className="rv-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'verdict' ? 'reason, for the next run' : 'note for the next run'} aria-label={noteQ.prompt} />}
      {decision.options?.map((o) => (
        <button key={o.value} type="button" className={`act ${DECISION[o.value]?.tone ?? ''}`} disabled={answer.isPending} onClick={() => decide(o.value)}>
          {o.value === 'retry' && hostQ && host.trim() ? 'Allow host & retry' : (DECISION[o.value]?.label ?? o.label)}
          {keys && DECISION[o.value]?.key && <span className="kbd">{DECISION[o.value]!.key}</span>}
        </button>
      ))}
      {answer.error && <em className="in-err">{answer.error.message}</em>}
    </div>
  );
}

const FILTERS: { key: Filter | 'tools' | 'raw'; label: string }[] = [
  { key: 'said', label: 'said' },
  { key: 'tools', label: 'tools' },
  { key: 'thinking', label: 'thinking' },
  { key: 'errors', label: 'errors' },
  { key: 'raw', label: 'raw' },
];

function Log({ run, logs, shown, setTab, questions, now }: { run: RunDetail; logs?: StepLog[]; shown?: StepLog; setTab: (n: number) => void; questions: PageAsk[]; now: number }) {
  const [follow, setFollow] = useState(true);
  const [on, setOn] = useState<Set<string>>(new Set(['said', 'tools', 'errors', 'other']));
  const body = useRef<HTMLDivElement>(null);
  const tab = shown ? String(shown.run) : ''; // '' with no logs: the empty body still sits in a panel
  const lines = shown?.lines ?? [];
  const entries = entriesOf(lines);
  const step = run.steps.find((s) => s.name === shown?.step);
  const record = run.runs.find((r) => r.id === shown?.run);
  const totals = totalsOf(lines);
  const estimate = step?.kind === 'ai' ? estimateUsd(step.model, totals) : undefined;
  // A Claude step has no cost to show: its tokens are enough, and its list price is the tokens' tooltip.
  const plan = step?.adapter === PLAN_ADAPTER;
  const listUsd = totals.costUsd ?? record?.costUsd ?? estimate;
  const mine = questions.filter((q) => askStep(q) === shown?.step);
  const queryClient = useQueryClient();
  const stopOne = useMutation({ mutationFn: (id: number) => stopRun(run.name, id), onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['run', run.name] }) });
  const toggle = (k: string) => setOn((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])));
  const visible = (e: Entry) => (e.kind === 'line' ? on.has(e.filter) || (e.filter === 'other' && !on.has('raw')) : on.has('tools') || (e.kind === 'tool' && e.ok === false && on.has('errors')));

  useEffect(() => {
    if (follow && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [follow, lines.length, shown?.run, mine.length]);

  return (
    <Tabs asChild value={tab} onValueChange={(v) => setTab(Number(v))} className="gap-0">
      <section className="lg open rv-log" aria-label="Agent logs">
        <div className="lg-h">
          <TabsList className="lg-tabs h-auto! w-auto items-stretch justify-start gap-0 rounded-none bg-transparent p-0 text-foreground">
            {logs?.map((l) => (
              <TabsTrigger key={l.run} value={String(l.run)} className="h-auto flex-none rounded-none text-xs leading-[inherit] font-normal shadow-none group-data-[variant=default]/tabs-list:data-[state=active]:shadow-none">
                <i className={`lg-dot ${dot(l, run)}`} />
                {l.step}
                {logs.filter((x) => x.step === l.step).length > 1 && <small>#{l.run}</small>}
              </TabsTrigger>
            ))}
          </TabsList>
          {record?.live && (
            <button
              type="button"
              className="act danger"
              disabled={stopOne.isPending}
              onClick={() => window.confirm(`Stop ${record.step} #${record.attempt}? It waits for you to Retry or Fail.`) && stopOne.mutate(record.id)}
            >
              <Square size={14} /> Stop this run
            </button>
          )}
          {stopOne.error && <em className="in-err">{stopOne.error.message}</em>}
          <span className="sp" />
          <span className="rv-filters">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" aria-pressed={on.has(f.key)} onClick={() => toggle(f.key)}>
                {f.label}
              </button>
            ))}
          </span>
          <label className="check lg-f">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> follow
          </label>
        </div>
        {step && (
          <div className="rv-chips">
            <span className="chip">{step.kind === 'shell' ? `${step.app ? 'app' : 'shell'} · ${step.command}` : step.kind === 'manual' ? `manual · ${step.instructions}` : [step.adapter, step.model, step.effort].filter(Boolean).join(' · ')}</span>
            {step.class && <span className="chip">{step.class} in {step.profile}</span>}
            {record && <span className="chip">attempt {record.attempt} of {step.maxAttempts}</span>}
            {record?.outcome && <span className={`chip ${record.outcome === 'fail' ? 'bad' : 'out'}`}>{record.outcome}</span>}
            {record?.wasted && <span className="chip bad">wasted</span>}
            {record?.error && <span className="chip bad">{record.error}</span>}
            {step.gate?.note && <span className="chip back">← {step.gate.note}</span>}
          </div>
        )}
        <TabsContent value={tab} className="contents text-[length:inherit]">
          <div className="lg-b" ref={body} onWheel={(e) => e.deltaY < 0 && setFollow(false)}>
            {!shown ? (
              <div className="in-empty">{logs ? 'This run has no step logs yet.' : <Loader />}</div>
            ) : on.has('raw') ? (
              <pre className="rv-raw">{lines.map((l) => JSON.stringify(l)).join('\n')}</pre>
            ) : (
              entries.filter(visible).map((e, i) => <EntryView key={i} e={e} folder={run.folder} />)
            )}
            {mine.map((q) => (
              <Ask key={q.id} run={run.name} ask={q} />
            ))}
          </div>
        </TabsContent>
        <div className="rv-foot">
          <span>
            <span className="lbl">elapsed</span> <b>{span(totals.startedAt, totals.endedAt, now)}</b>
          </span>
          <span>
            <span className="lbl">turns</span> <b>{totals.turns}</b>
          </span>
          <span>
            <span className="lbl">tokens</span>{' '}
            <b title={plan && listUsd ? `${usd(listUsd)} ${LIST_PRICE}` : undefined}>
              {kTokens(totals.input)} in · {kTokens(totals.output)} out
            </b>
          </span>
          {!plan && (
            <span>
              <span className="lbl">cost</span>{' '}
              {totals.costUsd !== undefined || totals.endedAt || !estimate ? (
                <b>{usd(totals.costUsd ?? record?.costUsd)}</b>
              ) : (
                <>
                  <b>≈ {usd(estimate)}</b>
                  <span className="lbl"> estimated from tokens until the result</span>
                </>
              )}
            </span>
          )}
        </div>
      </section>
    </Tabs>
  );
}

function dot(l: StepLog, run: RunDetail) {
  const r = run.runs.find((x) => x.id === l.run);
  if (r?.error || r?.outcome === 'fail') return 'bad';
  if (!l.lines.some((x) => x.kind === 'result')) return run.steps.find((s) => s.name === l.step)?.state === 'awaiting_approval' ? 'wait' : 'live';
  return 'done';
}

function EntryView({ e, folder }: { e: Entry; folder: string }) {
  const [open, setOpen] = useState(false);
  if (e.kind === 'line')
    return (
      <div className={`lg-l ${e.line.tone ?? ''} ${e.filter}`} title={e.line.title}>
        <span>{e.line.at}</span>
        <span>{e.line.type}</span>
        <span>{e.line.text}</span>
      </div>
    );
  if (e.kind === 'fold')
    return open ? (
      <>
        <button type="button" className="rv-fold" onClick={() => setOpen(false)}>
          ▾ {e.tools.length} tool calls
        </button>
        {e.tools.map((t, i) => (
          <Tool key={i} t={t} folder={folder} />
        ))}
      </>
    ) : (
      <button type="button" className="rv-fold" onClick={() => setOpen(true)}>
        ▸ {e.tools.length} tool calls — {[...new Set(e.tools.map((t) => t.name))].join(', ')}
        {e.tools.some((t) => t.ok === false) && <span className="bad"> · {e.tools.filter((t) => t.ok === false).length} failed</span>}
      </button>
    );
  return <Tool t={e} folder={folder} />;
}

const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));

/** Paths in the run's folder, shown relative to it: the folder is in the side panel once. */
const inFolder = (text: string, folder: string) => (folder ? text.split(`${folder}/`).join('') : text);

/** What a tool call acted on: its path, pattern or command from the input, whole; else the adapter's summary. */
const detailOf = (t: ToolEntry) => {
  const i = (t.input ?? {}) as Record<string, unknown>;
  const v = [i.filePath, i.file_path, i.path, i.pattern, i.command, i.url].find((x) => typeof x === 'string');
  return typeof v === 'string' ? v : t.summary.replace(new RegExp(`^${t.name}:?\\s*`), '');
};

function Tool({ t, folder }: { t: ToolEntry; folder: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`rv-tool${t.ok === false ? ' bad' : ''}`}>
      <button type="button" className="h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="t">{t.at}</span>
        {open ? '▾' : '▸'} <b>{t.name}</b>
        <span className="s" title={t.summary}>
          {inFolder(detailOf(t), folder)}
        </span>
        <span className="r">{t.ok === undefined ? '⋯' : t.ok ? '✓' : '✗'}</span>
      </button>
      {open && (
        <>
          <div className="sub">input</div>
          <pre>{text(t.input)}</pre>
          {t.output !== undefined && (
            <>
              <div className="sub">result</div>
              <pre>{text(t.output)}</pre>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** A question an agent asked: answered here, or in the run's terminal, whichever comes first. */
function Ask({ run, ask }: { run: string; ask: PageAsk }) {
  const answer = useAnswer(run);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const set = (q: Question, v: unknown) => setValues((s) => ({ ...s, [q.id]: v }));
  return (
    <form
      className="rv-ask"
      onSubmit={(e) => {
        e.preventDefault();
        answer.mutate({ id: ask.id, answers: values });
      }}
    >
      <div className="h">
        <b>asked you</b> · {new Date(ask.at).toLocaleTimeString()} · the step&rsquo;s clock waits while it does
      </div>
      {ask.questions.map((q) => (
        <fieldset key={q.id}>
          <legend>{q.prompt}</legend>
          {q.help && <p className="lbl">{q.help}</p>}
          {q.kind === 'single_select' || q.kind === 'multi_select' ? (
            <div className="opts">
              {q.options?.map((o, i) => {
                const v = values[q.id];
                const on = q.kind === 'multi_select' ? Array.isArray(v) && v.includes(o.value) : v === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    className={`act${on ? ' pri' : ''}`}
                    onClick={() => set(q, q.kind === 'multi_select' ? (on ? (v as string[]).filter((x) => x !== o.value) : [...((v as string[]) ?? []), o.value]) : o.value)}
                  >
                    {i + 1} · {o.label}
                  </button>
                );
              })}
            </div>
          ) : q.kind === 'yes_no' ? (
            <div className="opts">
              {[true, false].map((b) => (
                <button key={String(b)} type="button" className={`act${values[q.id] === b ? ' pri' : ''}`} onClick={() => set(q, b)}>
                  {b ? 'yes' : 'no'}
                </button>
              ))}
            </div>
          ) : (
            <input type={q.kind === 'number' ? 'number' : 'text'} onChange={(e) => set(q, q.kind === 'number' ? Number(e.target.value) : e.target.value)} />
          )}
        </fieldset>
      ))}
      <div className="opts">
        <button type="submit" className="act pri" disabled={answer.isPending}>
          Answer
        </button>
        {answer.error && <em className="in-err">{answer.error.message}</em>}
      </div>
    </form>
  );
}

/** On a rework only: keep the old text while the new version loads, never another artifact's under this one's name. Key: ['artifact', run, type, version]. */
const sameArtifact = (run: string, type: string) => <T,>(prev: T | undefined, q?: { queryKey: readonly unknown[] }) => (q && q.queryKey[1] === run && q.queryKey[2] === type ? prev : undefined);

function Side({ run, logs, onCompare }: { run: RunDetail; logs: StepLog[]; onCompare: () => void }) {
  const [open, setOpen] = useState<string>();
  const art = run.artifacts.find((a) => a.type === open);
  const artifact = useQuery({ ...artifactQuery(run.name, open ?? '', art?.modifiedAt), enabled: !!open && open !== 'patch', placeholderData: sameArtifact(run.name, open ?? '') });
  const launched = run.runs.filter((r) => r.error !== 'not launched'); // a Pause's unstarted run did nothing, as the terminal's count says
  const byStep = run.steps.map((s) => ({ s, cost: launched.filter((r) => r.step === s.name).reduce((n, r) => n + (r.costUsd ?? 0), 0), n: launched.filter((r) => r.step === s.name).length })).filter((x) => x.n);
  const failed = run.runs.filter((r) => r.error && r.error !== 'superseded' && r.error !== 'not launched');
  const { moneyUsd, listUsd } = splitSpend(run);
  const redone = splitSpend(run, true);
  return (
    <aside className="rv-side">
      <div className="rv-sec">
        <h3>artifacts</h3>
        {run.artifacts.length === 0 && !run.patch && <p className="lbl">none yet</p>}
        {run.artifacts.map((a) => (
          <div key={a.type} className="flex items-baseline">
            <button type="button" className="rv-art" aria-expanded={open === a.type} onClick={() => setOpen(open === a.type ? undefined : a.type)}>
              <span className="ty">{a.type}</span>
              <small>
                {a.by ?? '?'} · {a.bytes < 1024 ? `${a.bytes} B` : `${(a.bytes / 1024).toFixed(1)} kB`}
              </small>
            </button>
            {run.projectSlug && (
              <Link href={`/p/${encodeURIComponent(run.projectSlug)}/artifacts?a=${encodeURIComponent(`${run.name}/${a.type}`)}`} className="shrink-0 pl-2 text-muted-foreground" aria-label={`Open ${a.type} on the project's Artifacts page`} title="Open on the project's Artifacts page">
                <ArrowUpRight className="size-3.5" aria-hidden />
              </Link>
            )}
          </div>
        ))}
        {run.patch && (
          <button type="button" className="rv-art" aria-expanded={open === 'patch'} onClick={() => setOpen(open === 'patch' ? undefined : 'patch')}>
            <span className="ty">changes.patch</span>
            <small>{patchCounts(run.patch.text)}</small>
          </button>
        )}
        {open === 'patch' && run.patch && <Diff text={run.patch.text} cut={run.patch.cut} />}
        {open && open !== 'patch' && (
          <div className="rv-file">
            {artifact.data ? <ArtifactText text={artifact.data.text} raw={startsRaw(art?.kind, artifact.data.text)} cut={artifact.data.cut} compact /> : artifact.isError ? artifact.error.message : <Loader inline />}
          </div>
        )}
      </div>
      <div className="rv-sec">
        <h3>spend</h3>
        <div className="rv-kv">
          <span>this run, so far</span>
          <span title={listUsd > 0 ? `${usd(listUsd)} Claude ${LIST_PRICE}` : undefined}>{usd(moneyUsd)}</span>
          {byStep.map(({ s, cost, n }) => (
            <span key={s.name} style={{ display: 'contents' }}>
              <span>
                {s.name}
                {n > 1 ? ` · ${n} runs` : ''}
              </span>
              {s.adapter === PLAN_ADAPTER ? <span title={`${usd(cost)} ${LIST_PRICE}`}>{kTokens(tokensOf(logs, s.name))} tokens</span> : <span>{usd(cost)}</span>}
            </span>
          ))}
          <span>burned on redone work</span>
          <span className={redone.moneyUsd ? 'w' : ''} title={redone.listUsd > 0 ? `${usd(redone.listUsd)} Claude ${LIST_PRICE}` : undefined}>
            {usd(redone.moneyUsd)}
          </span>
          <span>ceiling</span>
          <span>{run.budgetUsd > 0 ? usd(run.budgetUsd) : 'none'}</span>
        </div>
      </div>
      {failed.length > 0 && (
        <div className="rv-sec">
          <h3>failures</h3>
          {failed.map((r) => (
            <div key={r.id} className="rv-deny">
              <b>
                ✕ {r.step} #{r.attempt}
              </b>{' '}
              {r.error}
            </div>
          ))}
        </div>
      )}
      <div className="rv-sec">
        <h3>sandbox</h3>
        <p className="rv-post">{run.sandbox}</p>
      </div>
      <div className="rv-sec">
        <h3>run</h3>
        <div className="rv-kv wide">
          <span>folder</span>
          <span title={run.folder}>{run.folder.replace(/^\/Users\/[^/]+/, '~')}</span>
          <span>flow</span>
          <span>
            {run.flow}
            {run.recipe && ` v${run.recipe.version}`} · pinned copy
          </span>
          <span>decisions</span>
          <span>{run.page ? 'here and in its terminal' : 'its terminal only'}</span>
        </div>
        <div className="rv-btns">
          <button type="button" className="act" onClick={onCompare}>
            Compare plan vs built
          </button>
          <a className="act" href="/flows">
            Open the flow
          </a>
          <a className="act" href={`/api/runs/${encodeURIComponent(run.name)}/logs`} download={`${run.name}-events.json`}>
            ↓ events
          </a>
        </div>
      </div>
    </aside>
  );
}

const patchCounts = (text: string) => {
  const lines = text.split('\n');
  const add = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length;
  const del = lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
  return `+${add} −${del}`;
};

function Diff({ text, cut }: { text: string; cut: boolean }) {
  return (
    <pre className="rv-diff">
      {text.split('\n').map((l, i) => (
        <span key={i} className={l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') ? 'f' : l.startsWith('@@') ? 'h' : l.startsWith('+') ? 'a' : l.startsWith('-') ? 'd' : ''}>
          {l || ' '}
          {'\n'}
        </span>
      ))}
      {cut && <span className="h">… the patch is longer; see changes.patch in the run folder</span>}
    </pre>
  );
}

/** The top bar's run actions: stop a live run, resume a paused one (optionally with a bigger budget). */
export function RunActions({ run }: { run: RunDetail }) {
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['run', run.name] });
  const stop = useMutation({ mutationFn: () => stopRun(run.name), onSuccess: refresh });
  const pause = useMutation({ mutationFn: () => pauseRun(run.name), onSuccess: refresh });
  // `over`: Resume anyway, past an ask-me-first project's monthly cap.
  const resume = useMutation({ mutationFn: ({ budget, over }: { budget?: number; over?: boolean }) => resumeRun(run.name, budget, over), onSuccess: refresh });
  const error = stop.error?.message ?? pause.error?.message ?? resume.error?.message;
  const askOver = (resume.error as ApiError | null)?.askOver;
  return (
    <>
      {error && <em className="in-err">{error}</em>}
      {run.status === 'paused' && (
        <>
          {askOver && (
            <button type="button" className="act" disabled={resume.isPending} onClick={() => resume.mutate({ ...resume.variables, over: true })}>
              Resume anyway
            </button>
          )}
          <button type="button" className="act" disabled={resume.isPending} onClick={() => resume.mutate({})}>
            Resume
          </button>
          <button
            type="button"
            className="act"
            disabled={resume.isPending}
            onClick={() => {
              const v = window.prompt(`New budget for the whole run, in dollars (spent so far: ${usd(run.spentUsd)}${claudeNote(splitSpend(run).listUsd)}; 0 for no ceiling)`, String(Math.max(run.budgetUsd, run.spentUsd) * 2 || 5));
              if (v !== null && Number.isFinite(Number(v)) && Number(v) >= 0) resume.mutate({ budget: Number(v) });
            }}
          >
            Resume with more budget…
          </button>
        </>
      )}
      {LIVE.has(run.status) && !run.pausing && (
        <button type="button" className="act" disabled={pause.isPending} onClick={() => pause.mutate()}>
          <Pause size={14} /> Pause
        </button>
      )}
      {LIVE.has(run.status) && (
        <button type="button" className="act danger" disabled={stop.isPending} onClick={() => window.confirm('Stop this run? --resume or Resume continues it.') && stop.mutate()}>
          Stop run
        </button>
      )}
    </>
  );
}

/** The run's plan beside what it built (task-detail's "Compare plan vs built"), in a modal sheet. */
export function Compare({ run, onClose }: { run: RunDetail; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const planArt = run.artifacts.find((a) => a.type === 'plan') ?? run.artifacts.find((a) => a.by === run.steps[0]?.name);
  const plan = planArt?.type;
  const planText = useQuery({ ...artifactQuery(run.name, plan ?? '', planArt?.modifiedAt), enabled: !!plan, placeholderData: sameArtifact(run.name, plan ?? '') });
  const built = useQuery(builtQuery(run.name));
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="pe rv-cmp" onClose={onClose}>
      <div className="ph">
        <span className="lbl">plan vs built</span>
        <span className="sp" />
        <button type="button" className="act" onClick={() => ref.current?.close()}>
          Close
        </button>
      </div>
      <div className="rv-cmp-b">
        <section>
          <h3>plan{plan ? ` · ${plan}` : ''}</h3>
          <div className="rv-file">
            {!plan ? 'This run has no plan artifact.' : planText.data ? <ArtifactText text={planText.data.text} raw={startsRaw(planArt?.kind, planText.data.text)} cut={planText.data.cut} /> : planText.isError ? planText.error.message : <Loader inline />}
          </div>
        </section>
        <section>
          <h3>built · {built.data?.from === 'patch' ? 'changes.patch' : built.data?.from === 'folder' ? `${run.folder} against its last commit` : 'no changes'}</h3>
          {built.data?.text ? <Diff text={built.data.text} cut={built.data.cut} /> : <pre className="rv-file">{built.isPending ? <Loader inline /> : built.error?.message ?? 'Nothing changed.'}</pre>}
        </section>
      </div>
    </dialog>
  );
}
