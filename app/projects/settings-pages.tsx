'use client';
/**
 * The settings pages, one per setting, shared by the wizard, the project page and the app settings page. Each shows
 * what it inherits and from where, with an override switch; `mode: 'app'` is the app's own values, so no switch.
 */
import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import type { SettingKey } from '../../packages/cli/src/settings.ts';
import { SlackNote } from '../settings/slack.tsx';
import { DRAFT_MODEL, FREE_WARNING, MODELS_PAGE, TRUST } from '../../packages/cli/src/settings.ts';
import {
  type Ctx,
  describe,
  type Draft,
  type Field,
  fromLabel,
  KNOWLEDGE,
  limitsText,
  type Mode,
  note,
  offersImage,
  ON_LIMIT,
  type PageId,
  problems,
  REBUILD,
  SETTING_PAGES,
  summary,
  toggle,
  type Values,
} from './settings-model.ts';

interface PageProps { draft: Draft; onChange: (d: Draft) => void; ctx: Ctx; mode: Mode }

export const lbl = 'text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase';
const desc = 'm-0 font-sans text-xs text-muted-foreground';

export function Warn({ children }: { children: ReactNode }) {
  return <p className="m-0 border-l-[3px] border-wait bg-[var(--wait-soft)] px-2.5 py-1.5 text-xs text-wait">{children}</p>;
}

/** Said after a save whose `.lamproom.yaml` git would not commit: why, and that the file is written. */
export function NotCommitted({ reason }: { reason?: string }) {
  return reason ? (
    <Warn>
      Saved, but git would not commit .lamproom.yaml, so runs in a task worktree will not see it yet: {reason}
    </Warn>
  ) : null;
}

/** A row of choices, one pressed. */
function Seg<T extends string>({ value, options, onPick, label }: { value: T; options: Record<T, string>; onPick: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex w-fit flex-wrap border border-input bg-card">
      {(Object.entries(options) as [T, string][]).map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onPick(v)}
          className="border-r border-input px-2.5 py-1 text-xs transition-colors last:border-r-0 hover:bg-secondary aria-checked:bg-foreground aria-checked:text-background"
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function NumField({ field, label, p, ...rest }: { field: Field; label: string; p: PageProps } & React.ComponentProps<typeof Input>) {
  const error = problems(p.draft, p.ctx, p.mode).errors[field];
  return (
    <label className="grid gap-1 text-[11px] text-muted-foreground">
      {label}
      <Input
        value={p.draft.v[field]}
        onChange={(e) => p.onChange({ ...p.draft, v: { ...p.draft.v, [field]: field === 'channel' ? e.target.value.toLowerCase() : e.target.value } })}
        aria-invalid={error ? true : undefined}
        autoComplete="off"
        spellCheck={false}
        className="h-8 w-[150px] font-mono text-[13px] text-foreground"
        {...rest}
      />
    </label>
  );
}

const Errors = ({ p, fields }: { p: PageProps; fields: Field[] }) => {
  const e = problems(p.draft, p.ctx, p.mode).errors;
  return (
    <>
      {fields.flatMap((f) => (e[f] ? [<em key={f} className="text-[11px] text-fail not-italic">{e[f]}</em>] : []))}
    </>
  );
};

/** One setting: what it inherits and from where, an Override switch, and its controls once overridden. */
function Setting({ k, title, p, children, footnote }: { k: SettingKey; title: string; p: PageProps; children: ReactNode; footnote?: ReactNode }) {
  const own = p.mode === 'app' || p.draft.ov[k];
  const from = p.mode === 'app' ? 'app settings' : own ? 'this project' : fromLabel(p.ctx.base[k].from, p.ctx.typeName);
  return (
    <section className={`grid gap-2 border-b border-border px-3.5 py-3 last:border-b-0 ${own && p.mode !== 'app' ? 'bg-card shadow-[inset_3px_0_0_var(--run)]' : ''}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <b className="font-sans text-sm font-semibold">{title}</b>
        <span className={`border px-1.5 text-[11px] ${own && p.mode !== 'app' ? 'border-run text-run' : 'border-border text-muted-foreground'}`}>{from}</span>
        <span className="flex-1" />
        {p.mode === 'project' && (
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ink-2)]">
            <input type="checkbox" className="m-0 accent-[var(--run)]" checked={p.draft.ov[k]} onChange={(e) => p.onChange(toggle(p.draft, k, e.target.checked, p.ctx.base))} />
            override
          </label>
        )}
      </div>
      {own ? children : <div className="text-[var(--ink-2)]">{describe(k, p.ctx.base[k].value)}</div>}
      {footnote && <p className={desc}>{footnote}</p>}
    </section>
  );
}

const Sets = ({ children }: { children: ReactNode }) => <div className="border border-border">{children}</div>;
const set = (p: PageProps, v: Partial<Values>) => p.onChange({ ...p.draft, v: { ...p.draft.v, ...v } });
const onOff = { false: 'Off', true: 'On' } as const;

function Warnings({ p, page }: { p: PageProps; page: PageId }) {
  const w = problems(p.draft, p.ctx, p.mode).warns.filter((x) => x.page === page);
  return w.length ? <div className="mt-3 grid gap-2">{w.map((x) => <Warn key={x.text}>{x.text}</Warn>)}</div> : null;
}

const PAGES: Record<Exclude<PageId, 'overview'>, (p: PageProps) => ReactNode> = {
  sandbox: (p) => (
    <>
      <Sets>
        <Setting k="trust" title="Isolation" p={p}>
          <Seg label="Isolation" value={p.draft.v.trust} options={{ trusted: `${TRUST.trusted.label} · ${TRUST.trusted.tier}`, normal: `${TRUST.normal.label} · ${TRUST.normal.tier}`, untrusted: `${TRUST.untrusted.label} · ${TRUST.untrusted.tier}` }} onPick={(trust) => set(p, { trust })} />
          <p className={desc}>{TRUST[p.draft.v.trust].text}</p>
        </Setting>
        {p.mode === 'project' && (
          <section className={`grid gap-2 px-3.5 py-3 ${offersImage(p.ctx, p.mode) ? 'border-b border-border' : ''}`}>
            <div className="flex flex-wrap items-center gap-2.5">
              <b className="font-sans text-sm font-semibold">Resource limits</b>
              <span className="border border-border px-1.5 text-[11px] text-muted-foreground">{limitsText(p.draft.v) ? 'this repo' : 'Docker’s defaults'}</span>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <NumField field="memMb" label="memory, MB" p={p} placeholder="a quarter of Docker’s" inputMode="numeric" />
              <NumField field="cpus" label="CPUs" p={p} placeholder="any" inputMode="decimal" />
            </div>
            <Errors p={p} fields={['memMb', 'cpus']} />
            <p className={desc}>Per container, for every sandboxed step. Kept in the repo&apos;s .lamproom.yaml, so they travel with the code.</p>
          </section>
        )}
        {offersImage(p.ctx, p.mode) && (
          <section className="grid gap-2 px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <b className="font-sans text-sm font-semibold">Box image</b>
              <span className="border border-border px-1.5 text-[11px] text-muted-foreground">{p.draft.v.image.trim() ? 'this repo' : p.ctx.autoImage ? 'chosen by the analysis' : 'Lamproom’s default'}</span>
            </div>
            <NumField field="image" label="image" p={p} placeholder={p.ctx.autoImage ?? 'lamproom:cli'} className="h-8 w-full max-w-[420px] font-mono text-[13px] text-foreground" />
            <Errors p={p} fields={['image']} />
            <p className={desc}>Every sandboxed step runs in this image, with Lamproom&apos;s tools added. Empty: Lamproom picks it from the repo analysis. Trusted projects run on this computer and ignore it.</p>
          </section>
        )}
      </Sets>
      <Warnings p={p} page="sandbox" />
      {p.mode === 'project' && p.ctx.os === 'win32' && <p className={`${desc} mt-3`}>New projects start Trusted here because Windows has no sandbox yet.</p>}
    </>
  ),
  network: () => (
    <Sets>
      <section className="grid gap-2 border-b border-border px-3.5 py-3">
        <b className="font-sans text-sm font-semibold">Always</b>
        <div className="text-[var(--ink-2)]">the AI service the agents use</div>
      </section>
      <section className="grid gap-2 px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <b className="font-sans text-sm font-semibold">Package registries</b>
          <span className="border border-border px-1.5 text-[11px] text-muted-foreground">after cloning</span>
        </div>
        <div className="text-[var(--ink-2)]">proposed by the analysis agent from the repo&apos;s lockfiles; you confirm them. Boxes reach only these and the AI service, through Lamproom&apos;s proxy.</div>
        <p className={desc}>Never the git remote: Lamproom does every fetch and push itself, outside the sandbox.</p>
      </section>
    </Sets>
  ),
  budget: (p) => (
    <Sets>
      <Setting k="budget" title="Monthly cap" p={p} footnote="Everything the project’s runs cost in a calendar month counts. Each flow’s own budget still applies inside it.">
        <div className="flex flex-wrap items-end gap-3">
          <NumField field="cap" label="$ per month" p={p} inputMode="decimal" placeholder={p.mode === 'app' ? 'no cap' : undefined} />
          <NumField field="alertAt" label="alert at, %" p={p} inputMode="numeric" />
          <span className="grid gap-1 text-[11px] text-muted-foreground">
            when it is spent
            <Seg label="When it is spent" value={p.draft.v.onLimit} options={ON_LIMIT} onPick={(onLimit) => set(p, { onLimit })} />
          </span>
        </div>
        <Errors p={p} fields={['cap', 'alertAt']} />
      </Setting>
    </Sets>
  ),
  escalation: (p) => (
    <Sets>
      <Setting k="escalation" title="Chat" p={p} footnote={<SlackNote />}>
        <div className="flex flex-wrap items-end gap-3">
          <NumField field="channel" label="Slack channel" p={p} />
          <NumField field="nudge" label="after, minutes" p={p} inputMode="numeric" />
        </div>
        <Errors p={p} fields={['channel', 'nudge']} />
      </Setting>
    </Sets>
  ),
  memory: (p) => (
    <Sets>
      <Setting k="memory" title="Project memory" p={p} footnote="After a run of the project ends done, Lamproom keeps facts from its summary and review artifacts, the choices you made and the notes you wrote at manual steps, and hands the matching ones to later runs as background. See and forget them on the project page.">
        <Seg label="Project memory" value={String(p.draft.v.memory) as 'true' | 'false'} options={onOff} onPick={(v) => set(p, { memory: v === 'true' })} />
      </Setting>
    </Sets>
  ),
  knowledge: (p) => {
    const kn = p.draft.v.knowledge;
    const r = p.ctx.repo;
    const asset = (id: 'serena' | 'graphify') => (
      <div key={id} className="flex flex-wrap items-center justify-between gap-3.5 border-t border-border py-2 first:border-t-0 first:pt-0">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <b>{KNOWLEDGE[id].name}</b>
          <small className="font-sans text-xs text-muted-foreground">{KNOWLEDGE[id].what}</small>
          <small className="font-sans text-xs text-muted-foreground">
            {KNOWLEDGE[id].cost} · {KNOWLEDGE[id].via}
          </small>
        </div>
        <Seg label={KNOWLEDGE[id].name} value={String(kn[id]) as 'true' | 'false'} options={{ true: 'On', false: 'Off' }} onPick={(v) => set(p, { knowledge: { ...kn, [id]: v === 'true' } })} />
      </div>
    );
    return (
      <>
        <Sets>
          <Setting k="knowledge" title="Knowledge assets" p={p} footnote="Kept in .lamproom/knowledge/ in the repo, out of commits. Built in the project’s sandbox, first right after cloning, then as set here or with Rebuild on the project page. Neither map calls an AI service.">
            {asset('serena')}
            {asset('graphify')}
            <div className="flex flex-wrap items-center justify-between gap-3.5 border-t border-border py-2">
              <div className="grid min-w-0 flex-1 gap-0.5">
                <b>Rebuild</b>
                <small className="font-sans text-xs text-muted-foreground">each build is stamped with the commit it mapped; agents are told the map may be older than the code</small>
              </div>
              <Seg label="Rebuild" value={kn.rebuild} options={{ ...REBUILD, push: r?.branch ? `on ${r.branch} moving` : REBUILD.push }} onPick={(rebuild) => set(p, { knowledge: { ...kn, rebuild } })} />
            </div>
          </Setting>
        </Sets>
        <Warnings p={p} page="knowledge" />
      </>
    );
  },
  draft: (p) => (
    <Sets>
      <Setting k="draft" title="Draft mode" p={p} footnote={`Approve ${DRAFT_MODEL} in ${MODELS_PAGE} first. It is ${FREE_WARNING}.`}>
        <Seg label="Draft mode" value={String(p.draft.v.draft) as 'true' | 'false'} options={onOff} onPick={(v) => set(p, { draft: v === 'true' })} />
      </Setting>
    </Sets>
  ),
};

/** Each page's state for its mark: an error on it, a warning worth a look, or overridden. */
export function pageState(p: PageProps, id: PageId): 'bad' | 'caution' | 'own' | '' {
  const def = SETTING_PAGES.find((x) => x.id === id)!;
  const pr = problems(p.draft, p.ctx, p.mode);
  if ((def.errs ?? []).some((f) => pr.errors[f])) return 'bad';
  if (pr.warns.some((w) => w.caution && w.page === id)) return 'caution';
  return def.key && p.mode === 'project' && p.draft.ov[def.key] ? 'own' : '';
}
export const MARK = { bad: 'border-fail bg-fail', caution: 'border-wait bg-wait', own: 'border-run bg-run', '': 'border-input bg-card' };

/** The overview: the facts the caller knows (the repo's, in the wizard), then every setting as a row to open. */
function Overview({ p, facts, onPage }: { p: PageProps; facts?: ReactNode; onPage: (id: PageId) => void }) {
  const s = summary(p.draft, p.ctx, p.mode);
  return (
    <>
      {facts}
      <div className="border border-border">
        {SETTING_PAGES.slice(1)
          .filter((x) => p.mode === 'project' || x.id !== 'network')
          .map((x) => {
            const state = pageState(p, x.id);
            const own = x.key && p.draft.ov[x.key] && p.mode === 'project';
            const value = x.id === 'network' ? 'the AI service; registries after cloning' : s[x.key!];
            const from = x.id === 'network' ? 'after cloning' : p.mode === 'app' ? 'app settings' : own ? 'this project' : fromLabel(p.ctx.base[x.key!].from, p.ctx.typeName);
            return (
              <button
                key={x.id}
                type="button"
                onClick={() => onPage(x.id)}
                className="grid w-full grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1 border-b border-border px-3.5 py-2.5 text-left transition-colors last:border-b-0 hover:bg-secondary sm:grid-cols-[120px_minmax(0,1fr)_auto]"
              >
                <b className={`font-sans font-semibold ${state === 'bad' ? 'text-fail' : state === 'caution' ? 'text-wait' : ''}`}>{x.title}</b>
                <span className="col-span-full row-start-2 text-xs [overflow-wrap:anywhere] text-[var(--ink-2)] sm:col-span-1 sm:row-start-auto">{value}</span>
                <span className={`border px-1.5 text-[11px] ${own ? 'border-run text-run' : 'border-border text-muted-foreground'}`}>{from}</span>
              </button>
            );
          })}
      </div>
    </>
  );
}

/** One page's body. `facts`: what the overview shows above the settings. */
export function SettingPage({ page, facts, onPage, ...p }: PageProps & { page: PageId; facts?: ReactNode; onPage: (id: PageId) => void }) {
  return page === 'overview' ? <Overview p={p} facts={facts} onPage={onPage} /> : <>{PAGES[page](p)}</>;
}

/** The pages listed beside the page shown, for the project page and the app settings page. */
export function SettingsPanel({ page, onPage, ...p }: PageProps & { page: PageId; onPage: (id: PageId) => void }) {
  const def = SETTING_PAGES.find((x) => x.id === page)!;
  const pages = SETTING_PAGES.filter((x) => p.mode === 'project' || x.id !== 'network');
  return (
    <div className="grid gap-4 md:grid-cols-[180px_minmax(0,1fr)]">
      <nav aria-label="Settings" className="flex flex-wrap gap-0.5 md:grid md:content-start">
        {pages.map((x) => {
          const here = x.id === page;
          return (
            <button
              key={x.id}
              type="button"
              aria-current={here ? 'page' : undefined}
              onClick={() => onPage(x.id)}
              className={`grid grid-cols-[7px_minmax(0,1fr)_auto] items-center gap-2 border-l-[3px] px-2.5 py-1 text-left text-xs whitespace-nowrap ${here ? 'border-run bg-card font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              <i aria-hidden className={`size-[7px] border ${MARK[pageState(p, x.id)]}`} />
              <span className="truncate">{x.title}</span>
              <small className="max-w-[70px] truncate text-[10px] text-run">{p.mode === 'project' ? note(p.draft, x.key) : ''}</small>
            </button>
          );
        })}
      </nav>
      <div className="grid min-w-0 content-start gap-2">
        <div>
          <h3 className="m-0 font-sans text-[15px] font-semibold">{def.title}</h3>
          <p className="m-0 font-sans text-xs text-[var(--ink-2)]">{p.mode === 'app' ? (def.appIntro ?? def.intro) : def.intro}</p>
        </div>
        <SettingPage page={page} onPage={onPage} {...p} />
      </div>
    </div>
  );
}
