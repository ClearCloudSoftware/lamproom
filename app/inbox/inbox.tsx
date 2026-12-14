'use client';
/** The inbox (docs/mockups/inbox.html): one keyboard-first queue of every question and gate waiting on you, answered in place. */
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CirclePause, CircleQuestionMark, Pause, Square, SquareCheck, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Question } from '../../packages/core/src/hitl/question.ts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Loader } from '@/components/loader';
import { cn } from '@/lib/utils';
import { projectsQuery } from '../projects/api.ts';
import { ProjectNotices } from '../projects/notices.tsx';
import { Topbar } from '../projects/topbar.tsx';
import { answerRun, dismissRun, logsQuery, runQuery } from '../runs/api.ts';
import { usePush } from '../runs/push.ts';
import { DECISION, refusedHosts } from '../runs/run-view.tsx';
import { inboxQuery } from './api.ts';
import type { InboxCard, RunningStep } from './api.ts';
import { bodyShowsSummary, gateAnswers, isAnswered, keyAction, nextOpen, pick, ready, toAnswers, vanished, waited } from './model.ts';

type Values = Record<string, unknown>;
const runHref = (run: string) => `/runs?run=${encodeURIComponent(run)}`;
const label = 'text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase';
const prose = 'max-w-[64ch] font-sans text-[12.5px] text-muted-foreground';
const ICON: Record<InboxCard['kind'], LucideIcon> = { question: CircleQuestionMark, batch: CircleQuestionMark, gate: Pause, failure: X, paused: CirclePause };
const LEGEND = 'j k move · 1–9 pick · ← → in a batch · ↵ send · ⌘↵ from a field · a approve · r send back · esc leave a field';

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="border border-current/40 px-1 text-[10px] leading-4 opacity-70">{children}</kbd>;
}
const Sep = () => <span className="px-[0.45em] text-input">·</span>;
/** On a button's mousedown: keeps focus where it was, so ↵ still sends after a click. */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

export function Inbox() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const feed = useQuery(inboxQuery);
  const noted = (useQuery(projectsQuery).data ?? []).filter((p) => p.notices.length > 0);
  usePush('/api/inbox/events', () => void queryClient.invalidateQueries({ queryKey: ['inbox'] }));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Cards this page answered or dismissed: hidden from the moment the request starts, so their leaving is never
  // announced; back if it fails; forgotten once the feed no longer has them (a resumed run may reuse an id).
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const cards = (feed.data?.cards ?? []).filter((c) => !sent.has(c.key));
  const running = feed.data?.running ?? [];
  const keys = cards.map((c) => c.key);

  // Which card is open, worked out where the list changes (React's "storing information from previous renders").
  const [shown, setShown] = useState<InboxCard[]>([]);
  const [open, setOpen] = useState<string>();
  const [notice, setNotice] = useState<{ text: string }>();
  const before = shown.map((c) => c.key);
  if (keys.join('\n') !== before.join('\n')) {
    setShown(cards);
    setOpen(nextOpen(before, keys, open));
    const gone = vanished(shown, cards, sent);
    const first = shown.find((c) => c.key === gone[0]);
    if (first) setNotice({ text: gone.length === 1 ? `${first.flow} · ${first.step} is no longer waiting on you` : `${gone.length} cards are no longer waiting on you` });
  }
  const stale = feed.data ? [...sent].filter((k) => !feed.data.cards.some((c) => c.key === k)) : [];
  if (stale.length) setSent(new Set([...sent].filter((k) => !stale.includes(k))));
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  // What you typed into each card, kept while you move between them.
  const [values, setValues] = useState<Record<string, Values>>({});
  const [cursor, setCursor] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [hosts, setHosts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // ↵ in a gate's note sends it back only after `r` opened the note for that: a note typed to go with an approval must not reject.
  const [armed, setArmed] = useState<string>();

  const card = cards.find((c) => c.key === open);
  // The host a failed sandboxed step was likely refused, read from its run only while its card is open.
  const asksHost = card?.kind === 'failure' && !!card.ask?.questions.some((q) => q.id === 'allow_host');
  const detail = useQuery({ ...runQuery(card?.run ?? '', false), enabled: asksHost });
  const logs = useQuery({ ...logsQuery(card?.run ?? '', false), enabled: asksHost });
  const suggested = asksHost && detail.data && logs.data ? refusedHosts(detail.data, card.step, logs.data)[0] : undefined;
  // Never filled in for you: the agent's own output names the host, and allowing it opens the box's egress.
  const hostOf = (c: InboxCard) => hosts[c.key] ?? '';

  /** A request about `card` starts: `keys` leave the queue as sent, and the card's last error clears. */
  const sending = (card: InboxCard, keys: string[]) => {
    setErrors((m) => ({ ...m, [card.key]: '' }));
    setSent((s) => new Set([...s, ...keys]));
    return keys;
  };
  /** It failed: `keys` come back, and the card opens again with why, if the feed still has it. */
  const failed = (e: Error, card: InboxCard, keys: string[]) => {
    setSent((s) => new Set([...s].filter((k) => !keys.includes(k))));
    setErrors((m) => ({ ...m, [card.key]: e.message }));
    if (queryClient.getQueryData(inboxQuery.queryKey)?.cards.some((c) => c.key === card.key)) setOpen(card.key);
  };
  const answer = useMutation({
    mutationFn: ({ card, answers }: { card: InboxCard; answers: Record<string, unknown> }) => answerRun(card.run, card.ask!.id, answers),
    onMutate: ({ card }) => sending(card, [card.key]),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inbox'] });
      void queryClient.invalidateQueries({ queryKey: ['rail', 'runs'] });
    },
    onError: (e, { card }) => failed(e, card, [card.key]),
  });
  const dismiss = useMutation({
    mutationFn: (card: InboxCard) => dismissRun(card.run),
    // Dismissing takes the whole run out of the inbox: every paused card of it.
    onMutate: (card) => sending(card, cards.filter((c) => c.run === card.run && c.kind === 'paused').map((c) => c.key)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inbox'] });
      void queryClient.invalidateQueries({ queryKey: ['rail', 'runs'] });
    },
    onError: (e, card, keys) => failed(e, card, keys ?? [card.key]),
  });
  const lost = feed.isError && !!feed.data;
  const busy = answer.isPending || dismiss.isPending || lost;
  const send = (c: InboxCard, answers: Record<string, unknown>) => {
    if (!busy && c.ask) answer.mutate({ card: c, answers });
  };

  const questionsOf = (c: InboxCard) => (c.kind === 'question' || c.kind === 'batch' ? (c.ask?.questions ?? []) : []);
  const at = (c: InboxCard) => Math.min(cursor[c.key] ?? 0, questionsOf(c).length - 1);
  const setValue = (c: InboxCard, id: string, v: unknown) => setValues((m) => ({ ...m, [c.key]: { ...m[c.key], [id]: v } }));
  const submit = (c: InboxCard) => {
    const qs = questionsOf(c);
    if (qs.length && ready(qs, values[c.key] ?? {})) send(c, toAnswers(qs, values[c.key] ?? {}));
  };
  const decide = (c: InboxCard, decision: string) => send(c, gateAnswers(c.ask!, decision, notes[c.key] ?? '', c.kind === 'failure' ? hostOf(c) : ''));
  const offers = (c: InboxCard, decision: string) => !!c.ask?.questions[0]?.options?.some((o) => o.value === decision);

  const sections = useRef(new Map<string, HTMLElement>());
  const noteRef = useRef<HTMLInputElement>(null);
  const focusOpen = () => (open ? sections.current.get(open)?.focus({ preventScroll: true }) : undefined);
  useEffect(() => {
    const el = open ? sections.current.get(open) : undefined;
    if (!el) return;
    // Focus follows the open card only from the queue or from nowhere: your place in the rail, top bar or side panel stays.
    const a = document.activeElement;
    if (!el.contains(a) && (!a || a === document.body || a.closest('main'))) el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest' });
  }, [open]);

  const press = useEffectEvent((e: KeyboardEvent) => {
    const t = e.target instanceof HTMLElement ? e.target : null;
    if (t?.closest('[role=menu], [role=dialog]')) return; // a menu or dialog keeps its own keys
    const inOpen = !!t && !!open && !!sections.current.get(open)?.contains(t);
    const on = t && (t.isContentEditable || t.matches('input, textarea, select')) ? 'field' : t?.closest('button, a') ? (inOpen ? 'control' : 'away') : 'page';
    const action = keyAction({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, prevented: e.defaultPrevented, on });
    if (!action) return;
    if (action === 'leave') {
      if (on === 'field') t?.blur();
      focusOpen();
      return;
    }
    if (action === 'next' || action === 'prev') {
      const i = keys.indexOf(open ?? '');
      const k = keys[Math.min(keys.length - 1, Math.max(0, i + (action === 'next' ? 1 : -1)))];
      if (k) setOpen(k);
      e.preventDefault();
      return;
    }
    if (!card) return;
    const qs = questionsOf(card);
    if (typeof action === 'object') {
      const q = qs[at(card)];
      const v = q && pick(q, values[card.key]?.[q.id], action.pick);
      if (v === undefined) return;
      setValue(card, q.id, v);
    } else if (action === 'right' || action === 'left') {
      if (card.kind !== 'batch') return;
      setCursor((m) => ({ ...m, [card.key]: Math.min(qs.length - 1, Math.max(0, at(card) + (action === 'right' ? 1 : -1))) }));
    } else if (action === 'submit') {
      if (card.kind === 'paused') router.push(runHref(card.run));
      else submit(card); // a gate or a failure never takes ↵: it could spend money
    } else if (action === 'approve') {
      if (card.kind !== 'gate' || !offers(card, 'approve')) return;
      decide(card, 'approve');
    } else if (action === 'sendBack') {
      if (card.kind !== 'gate' || !offers(card, 'reject')) return;
      noteRef.current?.focus();
      setArmed(card.key);
    }
    e.preventDefault();
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => press(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (feed.isPending)
    return (
      <>
        <Topbar here="inbox" />
        <Loader label="Loading the inbox…" />
      </>
    );
  if (!feed.data)
    return (
      <>
        <Topbar here="inbox" />
        <p className="p-4 font-mono text-[13px] text-fail">{feed.error?.message}</p>
      </>
    );

  const escalated = cards.filter((c) => c.escalated).length;
  const notices = noted.reduce((n, p) => n + p.notices.length, 0);
  return (
    <div className="flex h-dvh flex-col font-mono text-[13px]">
      <Topbar here="inbox">
        {cards.length > 0 ? (
          <span className="bg-wait px-[9px] font-semibold whitespace-nowrap text-[var(--wait-ink)]">
            {cards.length} waiting · {escalated} escalated
          </span>
        ) : notices > 0 ? (
          <span className="bg-wait px-[9px] font-semibold whitespace-nowrap text-[var(--wait-ink)]">
            {notices} {notices === 1 ? 'notice' : 'notices'}
          </span>
        ) : (
          <span className="border border-run bg-[var(--run-soft)] px-[9px] font-medium text-run">all clear</span>
        )}
      </Topbar>
      {lost && (
        <div role="alert" className="border-b border-[var(--fail-edge)] bg-[var(--fail-soft)] px-4 py-2 text-fail">
          Lost the connection to Lamproom. Answers sent now won&apos;t reach the runs; retrying every 10 seconds.
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto lg:grid-cols-[minmax(0,1fr)_292px] lg:overflow-hidden">
        <main className={cn('min-w-0 px-4 pt-[14px] pb-[60px] lg:overflow-auto', lost && 'opacity-45')}>
          {noted.length > 0 && (
            <section aria-labelledby="notices-h" className="mb-[14px] grid gap-2">
              <h2 id="notices-h" className={label}>
                Notices
              </h2>
              {noted.map((p) => (
                <ProjectNotices key={p.id} project={p} where="inbox" />
              ))}
            </section>
          )}
          {cards.length === 0 && notices === 0 && <AllClear running={running.length} />}
          {cards.map((c) => {
            const isOpen = c.key === open;
            const fail = c.kind === 'failure';
            const Icon = ICON[c.kind];
            const w = waited(c.since, now);
            const err = errors[c.key] ? (
              <p role="alert" className="mt-2 text-[12px] text-fail">
                {errors[c.key]}
              </p>
            ) : null;
            return (
              <section
                key={c.key}
                tabIndex={-1}
                aria-label={`${c.flow} · ${c.step}`}
                ref={(el) => {
                  if (el) sections.current.set(c.key, el);
                  return () => {
                    sections.current.delete(c.key);
                  };
                }}
                className={cn(
                  'mb-[9px] border bg-card outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-run',
                  isOpen ? cn('border-foreground', fail ? 'shadow-[inset_3px_0_0_var(--fail)]' : 'shadow-[inset_3px_0_0_var(--foreground)]') : 'border-input',
                )}
              >
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen(c.key)} className="grid w-full grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-[11px] px-[13px] py-[10px] text-left hover:bg-muted">
                  <Icon aria-hidden className={cn('size-[15px]', fail ? 'text-fail' : 'text-wait')} />
                  <span className="truncate">
                    <b className="text-[13.5px] font-semibold">{c.flow}</b>
                    <Sep />
                    <span className="text-muted-foreground">{c.step}</span>
                    {c.project && (
                      <>
                        <Sep />
                        <span className="text-muted-foreground">{c.project}</span>
                      </>
                    )}
                  </span>
                  <span className="flex items-center gap-2 text-[11.5px] whitespace-nowrap text-muted-foreground">
                    {c.escalated && <span className="border border-wait px-[5px] text-[10px] tracking-[0.06em] text-wait uppercase">escalated</span>}
                    {c.kind === 'paused' && <span className="border border-input px-[5px] text-[10px] tracking-[0.06em] uppercase">paused</span>}
                    {w && <span>waited {w}</span>}
                  </span>
                  {!(isOpen && bodyShowsSummary(c.kind)) && <span className="col-start-2 col-end-4 mt-px truncate font-sans text-[13px] text-muted-foreground">{c.summary}</span>}
                </button>
                {isOpen && (
                  <div className={cn('border-t border-border px-[13px] pt-[2px] pb-[14px] sm:pl-[42px]', fail ? 'bg-[var(--fail-soft)]' : 'bg-[var(--wait-wash)]')}>
                    {c.kind === 'question' && c.ask && (
                      <>
                        <Body q={c.ask.questions[0]} value={values[c.key]?.[c.ask.questions[0].id]} onChange={(v) => setValue(c, c.ask!.questions[0].id, v)} />
                        <div className="mt-[13px]">
                          <Button size="sm" disabled={busy || !ready(c.ask.questions, values[c.key] ?? {})} onClick={() => submit(c)}>
                            <Kbd>↵</Kbd> Send answer
                          </Button>
                        </div>
                        {err}
                      </>
                    )}
                    {c.kind === 'batch' && c.ask && (
                      <Batch
                        questions={c.ask.questions}
                        values={values[c.key] ?? {}}
                        at={at(c)}
                        busy={busy}
                        onAt={(i) => setCursor((m) => ({ ...m, [c.key]: i }))}
                        onChange={(id, v) => setValue(c, id, v)}
                        onSubmit={() => submit(c)}
                        err={err}
                      />
                    )}
                    {(c.kind === 'gate' || c.kind === 'failure') && c.ask && (
                      <GateBody
                        card={c}
                        note={notes[c.key] ?? ''}
                        host={hostOf(c)}
                        suggested={c.key === card?.key ? suggested : undefined}
                        noteRef={noteRef}
                        busy={busy}
                        armed={armed === c.key}
                        onDisarm={() => setArmed(undefined)}
                        onNote={(v) => setNotes((m) => ({ ...m, [c.key]: v }))}
                        onHost={(v) => setHosts((m) => ({ ...m, [c.key]: v }))}
                        onDecide={(d) => decide(c, d)}
                        err={err}
                      />
                    )}
                    {c.kind === 'paused' && (
                      <>
                        <p className="mt-[10px] max-w-[64ch] font-sans text-[14px]">
                          This run stopped while <span className="font-mono">{c.step}</span> waited for {c.parked ? 'an answer' : 'a decision'}. Resume it from its run page to {c.parked ? 'answer' : 'decide'}.
                        </p>
                        <div className="mt-[11px] flex flex-wrap items-center gap-[7px]">
                          <Button size="sm" asChild>
                            <Link href={runHref(c.run)}>
                              <Kbd>↵</Kbd> Open the run
                            </Link>
                          </Button>
                          <Button variant="outline" size="sm" disabled={busy} onClick={() => dismiss.mutate(c)}>
                            Dismiss
                          </Button>
                        </div>
                        <p className={cn(prose, 'mt-[9px]')}>Dismissing takes the run out of the inbox; its run page keeps it, and a gate or question it stops at after a resume comes back.</p>
                        {err}
                      </>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </main>
        <Side running={running} />
      </div>
      <footer className="flex shrink-0 flex-wrap items-center gap-x-4 border-t border-border bg-muted px-4 py-1.5 text-[11px] text-muted-foreground">
        <span role="status" aria-live="polite" className="text-foreground/80 empty:hidden">
          {notice?.text}
        </span>
        {!notice && <span>{cards.length} open</span>}
        <span className="flex-1" />
        <span>{LEGEND}</span>
      </footer>
    </div>
  );
}

function AllClear({ running }: { running: number }) {
  return (
    <div className="border border-border bg-card px-5 py-[34px] text-center">
      <CircleCheck aria-hidden className="mx-auto size-[22px] text-run" />
      <h2 className="mt-[9px] mb-[5px] font-sans text-[19px] font-semibold">Nothing is waiting on you</h2>
      <p className="mx-auto max-w-[48ch] font-sans text-[14px] text-muted-foreground">
        {running ? `${running === 1 ? '1 step is' : `${running} steps are`} still running. This page updates the moment one asks.` : 'Nothing is running either.'}
      </p>
    </div>
  );
}

function Side({ running }: { running: RunningStep[] }) {
  return (
    <aside className="min-w-0 border-t border-input bg-card lg:overflow-auto lg:border-t-0 lg:border-l">
      <div className="sticky top-0 border-b border-input bg-secondary px-[13px] py-2">
        <span className={label}>while you&apos;re here</span>
      </div>
      <div className="px-[13px] py-[11px]">
        <span className={cn(label, 'mb-1.5 block')}>running now</span>
        {running.length === 0 && <p className="font-sans text-[12.5px] text-muted-foreground">Nothing is running.</p>}
        {running.map((r) => (
          <Link key={`${r.run}/${r.step}`} href={runHref(r.run)} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 border-b border-border py-[5px] text-[11.5px] last:border-b-0 hover:bg-muted">
            <b className="truncate text-[12px] font-medium">
              {r.flow} · {r.step}
            </b>
            <span className="text-muted-foreground">{r.model}</span>
          </Link>
        ))}
      </div>
    </aside>
  );
}

/** One question: its prompt and help, then the control for its kind. */
function Body({ q, value, onChange }: { q: Question; value: unknown; onChange: (v: unknown) => void }) {
  const options = q.kind === 'yes_no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : (q.options ?? []);
  const on = (i: number) =>
    q.kind === 'yes_no' ? value === (i === 0) : q.kind === 'multi_select' ? Array.isArray(value) && value.includes(options[i].value) : value === options[i].value;
  return (
    <>
      <p className="mt-[10px] mb-[11px] max-w-[62ch] font-sans text-[15.5px] leading-[1.4]">
        {q.prompt}
        {q.required === false && <span className="text-muted-foreground"> (optional)</span>}
      </p>
      {q.help && <p className={cn(prose, '-mt-1.5 mb-[11px]')}>{q.help}</p>}
      {q.kind === 'number' ? (
        <Input type="text" inputMode="decimal" aria-label={q.prompt} value={typeof value === 'number' ? String(value) : ((value as string | undefined) ?? '')} onChange={(e) => onChange(e.target.value)} className="w-[140px] bg-card" />
      ) : q.kind === 'text' ? (
        <Textarea aria-label={q.prompt} value={(value as string | undefined) ?? ''} onChange={(e) => onChange(e.target.value)} className="min-h-16 max-w-[62ch] bg-card font-sans text-[13.5px]" />
      ) : (
        <div role="group" aria-label={q.prompt} className="flex flex-wrap gap-[7px]">
          {options.map((o, i) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={on(i)}
              onMouseDown={keepFocus}
              onClick={() => onChange(pick(q, value, i + 1))}
              className={cn(
                'inline-flex items-center gap-2 border px-3 py-1.5 text-[13px]',
                on(i) ? 'border-wait bg-wait font-medium text-[var(--wait-ink)]' : 'border-[var(--wait-edge)] bg-card hover:border-wait',
              )}
            >
              {q.kind === 'multi_select' && (on(i) ? <SquareCheck aria-hidden className="size-3.5" /> : <Square aria-hidden className="size-3.5" />)}
              {i < 9 && <Kbd>{i + 1}</Kbd>}
              {o.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function Batch(p: { questions: Question[]; values: Values; at: number; busy: boolean; onAt: (i: number) => void; onChange: (id: string, v: unknown) => void; onSubmit: () => void; err: ReactNode }) {
  const n = p.questions.length;
  const q = p.questions[p.at];
  const answered = p.questions.filter((x) => isAnswered(x, p.values[x.id])).length;
  const all = ready(p.questions, p.values);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 pt-[10px] pb-[9px]">
        <span className={label}>
          question {p.at + 1} of {n}
        </span>
        <span className="flex gap-[5px]">
          {p.questions.map((x, i) => {
            const done = isAnswered(x, p.values[x.id]);
            return (
              <button
                key={x.id}
                type="button"
                aria-label={`Question ${i + 1}, ${done ? 'answered' : 'not answered'}`}
                aria-current={i === p.at ? 'step' : undefined}
                onMouseDown={keepFocus}
                onClick={() => p.onAt(i)}
                className={cn('size-[9px] border border-wait p-0', done && 'bg-wait', i === p.at && 'shadow-[0_0_0_2px_var(--wait-wash),0_0_0_3px_var(--wait)]')}
              />
            );
          })}
        </span>
        <span className="text-[11.5px] text-muted-foreground">
          {answered} of {n} answered
        </span>
      </div>
      <Body q={q} value={p.values[q.id]} onChange={(v) => p.onChange(q.id, v)} />
      <div className="mt-[13px] flex flex-wrap items-center gap-[7px] border-t border-[var(--wait-edge)] pt-[11px]">
        <Button variant="outline" size="sm" disabled={p.at === 0} onMouseDown={keepFocus} onClick={() => p.onAt(p.at - 1)}>
          ← Prev
        </Button>
        <Button variant="outline" size="sm" disabled={p.at === n - 1} onMouseDown={keepFocus} onClick={() => p.onAt(p.at + 1)}>
          Next →
        </Button>
        <Button size="sm" disabled={p.busy || !all} onClick={p.onSubmit}>
          <Kbd>↵</Kbd> Submit all {n}
        </Button>
      </div>
      {p.err}
      <p className={cn(prose, 'mt-[9px]')}>
        {all
          ? 'All answered. Submitting sends them as one batch: the step picks up where it stopped, with every answer in hand.'
          : 'The agent asked these together and waits for all of them. Answering one at a time would restart the wait each time.'}
      </p>
    </>
  );
}

function GateBody({ noteRef, ...p }: {
  card: InboxCard;
  note: string;
  host: string;
  /** The host the step's output says it was refused: offered, never filled in, since the agent wrote that output. */
  suggested?: string;
  noteRef: RefObject<HTMLInputElement | null>;
  busy: boolean;
  /** `r` opened the note: ↵ in it sends back. */
  armed: boolean;
  onDisarm: () => void;
  onNote: (v: string) => void;
  onHost: (v: string) => void;
  onDecide: (decision: string) => void;
  err: ReactNode;
}) {
  const { card } = p;
  const ask = card.ask!;
  const failure = card.kind === 'failure';
  const options = ask.questions[0]?.options ?? [];
  const noteQ = ask.questions.find((q) => q.id === 'note');
  const hostQ = failure ? ask.questions.find((q) => q.id === 'allow_host') : undefined;
  const sendsBack = options.some((o) => o.value === 'reject');
  const evidence = card.gate?.evidence ?? [];
  return (
    <>
      <p className="mt-[10px] max-w-[64ch] font-sans text-[14px]">{card.summary}</p>
      {!failure && evidence.length > 0 && <p className="mt-1 text-[11.5px] text-muted-foreground">reads {evidence.join(', ')}</p>}
      {hostQ && (
        <Input value={p.host} onChange={(e) => p.onHost(e.target.value)} placeholder="Host to allow, like registry.npmjs.org" aria-label={hostQ.prompt} spellCheck={false} className="mt-[9px] max-w-[40ch] bg-card" />
      )}
      {hostQ && p.suggested && !p.host.trim() && (
        <p className={cn(prose, 'mt-1.5 flex flex-wrap items-center gap-x-1.5')}>
          <span>
            The step&apos;s output says it couldn&apos;t reach <span className="font-mono text-foreground">{p.suggested}</span>. The agent wrote that output: allow it only if you expect the step to need it.
          </span>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => p.onHost(p.suggested!)}>
            Use {p.suggested}
          </Button>
        </p>
      )}
      {noteQ && (
        <form
          className="mt-[9px] flex max-w-[62ch]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!failure && sendsBack && p.armed && p.note.trim()) p.onDecide('reject');
          }}
        >
          <Input
            ref={noteRef}
            value={p.note}
            onChange={(e) => p.onNote(e.target.value)}
            onBlur={p.onDisarm}
            placeholder={failure ? 'A note for the next run' : 'Why it goes back, or a note for the next run'}
            aria-label={noteQ.prompt}
            className="bg-card"
          />
        </form>
      )}
      <div className="mt-[11px] flex flex-wrap items-center gap-[7px]">
        {options.map((o) => {
          const d = DECISION[o.value];
          const retry = o.value === 'retry';
          return (
            <Button
              key={o.value}
              size="sm"
              variant={o.value === 'approve' || (failure && retry) ? 'default' : o.value === 'fail' ? 'destructive' : 'outline'}
              disabled={p.busy || (o.value === 'reject' && !p.note.trim())}
              onClick={() => p.onDecide(o.value)}
            >
              {!failure && d?.key && <Kbd>{d.key}</Kbd>}
              {retry && hostQ && p.host.trim() ? 'Allow host & retry' : (d?.label ?? o.label)}
            </Button>
          );
        })}
        <Button variant="link" size="sm" asChild>
          <Link href={runHref(card.run)}>Open the run</Link>
        </Button>
      </div>
      {p.err}
      <p className={cn(prose, 'mt-[9px]')}>
        {failure
          ? 'The failed attempts are already spent. Retrying spends again.'
          : `Approving costs nothing.${sendsBack ? ' Sending back runs the work again with your reason; what the redone steps spent counts as wasted.' : ''}`}
      </p>
    </>
  );
}
