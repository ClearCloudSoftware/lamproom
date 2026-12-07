'use client';
/**
 * The Library page (docs/mockups/capability-library.html, without kinds, packs, providers and agents): the plugins
 * installed in the app-wide skills store, searchable, and the picked one in full: its skills, what it ships besides
 * them, and which flow steps use it.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpCircle, ChevronRight, ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { checkUpdates, pluginsQuery, removePlugin } from './api.ts';
import type { PluginView } from './api.ts';
import { InstallDialog, Marks, SkillHead } from './install.tsx';
import { dot, matches, short } from './model.ts';
import type { Dot } from './model.ts';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const DOT: Record<Dot, { title: string; className: string }> = {
  update: { title: 'update available', className: 'bg-wait' },
  used: { title: 'in use', className: 'bg-ink' },
  unused: { title: 'used by nothing', className: 'border border-[var(--ink-3)]' },
};
const section = 'mt-6 grid gap-2';
const lbl = 'text-[10px] font-medium tracking-[0.12em] text-[var(--ink-3)] uppercase';

export function Library() {
  const queryClient = useQueryClient();
  const lib = useQuery(pluginsQuery);
  const [query, setQuery] = useState('');
  // The plugin picked in the rail; until one is, the first.
  const [picked, setPicked] = useState<string>();
  // Why a plugin's remote couldn't be read, from the last check for updates.
  const [checkErrors, setCheckErrors] = useState<Record<string, string>>({});
  // The install dialog, opened empty (+ Install from git) or on a plugin's URL (Update to …).
  const [install, setInstall] = useState<{ url?: string }>();

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['library'] });
  const check = useMutation({ mutationFn: checkUpdates, onSuccess: (r) => setCheckErrors(r.errors), onSettled: refresh });
  const remove = useMutation({
    mutationFn: removePlugin,
    onSuccess: () => setPicked(undefined),
    onSettled: refresh,
  });

  const plugins = lib.data?.plugins ?? [];
  const hits = plugins.filter((p) => matches(p, query));
  const sel = plugins.find((p) => p.name === (picked ?? plugins[0]?.name));
  const skills = plugins.reduce((n, p) => n + p.skills.length, 0);
  const updates = plugins.filter((p) => dot(p) === 'update').length;
  const unused = plugins.filter((p) => dot(p) === 'unused').length;
  const openInstall = () => setInstall({});

  return (
    <div className="fd">
      <header className="topbar">
        <div className="brand">
          lamproom<em>/</em>
          <span>library</span>
        </div>
        {lib.data && (
          <span className="lbl">
            {plural(plugins.length, 'plugin')} · {plural(skills, 'skill')}
          </span>
        )}
        <span className="sp" />
        <button type="button" className="act" disabled={check.isPending || !lib.data} onClick={() => check.mutate()}>
          <RefreshCw aria-hidden size={13} className={check.isPending ? 'animate-spin' : undefined} />
          Check for updates
        </button>
        <button type="button" className="act primary" onClick={openInstall}>
          <Plus aria-hidden size={13} />
          Install from git
        </button>
      </header>
      {check.isError && <div className="notice">Couldn&apos;t check for updates: {check.error.message}</div>}

      <div className="body">
        {/* `rn-list`: the runs screen's two-column body (rail, then detail); the rows are the flow library's. */}
        <aside className="pane rn-list">
          <div className="ph">
            <span className="lbl">plugins</span>
            <span className="sp" />
            <span className="lbl">{hits.length}</span>
          </div>
          <div className="fl-search">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search plugins and skills…" aria-label="Search plugins and skills" autoComplete="off" />
          </div>
          <div className="fl-list">
            {lib.isPending &&
              [0, 1, 2].map((i) => (
                <div key={i} className="grid gap-1.5 border-b border-line px-3 py-2.5">
                  <Skeleton className="h-3.5 w-2/5" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              ))}
            {lib.isError && (
              <div className="in-empty">
                <p className="mb-3">{lib.error.message}</p>
                <button type="button" className="act" onClick={() => void lib.refetch()}>
                  Try again
                </button>
              </div>
            )}
            {lib.data && plugins.length === 0 && (
              <div className="in-empty">
                <p className="mb-3">No plugins yet. Install one from a git URL: https://, ssh://, git@host:path or file:///.</p>
                <button type="button" className="act primary" onClick={openInstall}>
                  <Plus aria-hidden size={13} />
                  Install from git
                </button>
              </div>
            )}
            {plugins.length > 0 && hits.length === 0 && <div className="in-empty">Nothing matches. Clear the search.</div>}
            {hits.map((p) => {
              const d = DOT[dot(p)];
              return (
                <button
                  key={p.name}
                  type="button"
                  className={`fl-gh${p === sel ? ' on' : ''}`}
                  style={{ gridTemplateColumns: '7px 1fr' }}
                  aria-current={p === sel || undefined}
                  onClick={() => {
                    setPicked(p.name);
                    remove.reset(); // a refused remove is about the plugin it was on
                  }}
                >
                  <i title={d.title} aria-label={d.title} role="img" className={`size-[7px] ${d.className}`} />
                  <span className="fl-nm">
                    <b>{p.name}</b>
                    <span>{p.url}</span>
                  </span>
                  <span className="fl-stats">
                    {plural(p.skills.length, 'skill')}
                    <span className="sep">·</span>
                    {plural(p.usedBy.length, 'use')}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <main className="pane">
          {sel ? (
            <Detail
              key={sel.name}
              p={sel}
              checkError={checkErrors[sel.name]}
              onUpdate={() => setInstall({ url: sel.url })}
              onRemove={() => remove.mutate(sel.name)}
              removing={remove.isPending}
              removeError={remove.error?.message}
            />
          ) : (
            lib.data && plugins.length > 0 && <div className="in-empty">Select a plugin.</div>
          )}
        </main>
      </div>

      <footer className="statusbar">
        {lib.data && (
          <span>
            <b>{plugins.length}</b> {plugins.length === 1 ? 'plugin' : 'plugins'}
            <span className="sep">·</span>
            <b style={updates ? { color: 'var(--wait)' } : undefined}>{updates}</b> {updates === 1 ? 'update' : 'updates'} available
            <span className="sep">·</span>
            <b>{unused}</b> used by nothing
            <span className="sep">·</span>
            store <b>{lib.data.dir}</b>
          </span>
        )}
      </footer>

      <InstallDialog
        open={!!install}
        onOpenChange={(open) => !open && setInstall(undefined)}
        url={install?.url}
        onInstalled={(name) => {
          setPicked(name);
          setCheckErrors((e) => ({ ...e, [name]: '' })); // its last check's error is about the commit it replaced
        }}
      />
    </div>
  );
}

function Detail({ p, checkError, onUpdate, onRemove, removing, removeError }: {
  p: PluginView;
  checkError: string | undefined;
  onUpdate: () => void;
  onRemove: () => void;
  removing: boolean;
  removeError: string | undefined;
}) {
  const uses = p.usedBy.length;
  return (
    <div className="max-w-[820px] px-[18px] pt-4 pb-12">
      <h1 className="font-mono text-[21px] font-semibold tracking-[-0.01em] break-all">{p.name}</h1>
      <div className="mt-1 grid gap-0.5 text-[12.5px] text-[var(--ink-2)]">
        {p.url.startsWith('https://') ? (
          <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 break-all hover:underline">
            {p.url}
            <ExternalLink aria-hidden className="size-3 shrink-0" />
          </a>
        ) : (
          <span className="break-all">{p.url}</span>
        )}
        <span className="text-[var(--ink-3)]">
          commit {short(p.commit)} · installed {p.installedAt.slice(0, 10)}
        </span>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {dot(p) === 'update' && p.latest && (
          <button type="button" className="act wait" onClick={onUpdate}>
            <ArrowUpCircle aria-hidden size={13} />
            Update to {short(p.latest)}
          </button>
        )}
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button type="button" className="act danger" disabled={uses > 0 || removing}>
              <Trash2 aria-hidden size={13} />
              Remove
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="font-sans">Remove {p.name}?</AlertDialogTitle>
              <AlertDialogDescription>Its skills leave the library. A step that names one fails its check until you install it again.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={onRemove}>
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {uses > 0 && <span className="text-[11.5px] text-[var(--ink-3)]">used by {plural(uses, 'step')}</span>}
      </div>

      {[checkError && `Couldn't check: ${checkError}`, p.problem, removeError].map(
        (e) =>
          e && (
            <p key={e} className="mt-3 border-l-[3px] border-fail bg-[var(--fail-soft)] px-3 py-2 font-sans text-[13px] text-fail">
              {e}
            </p>
          ),
      )}
      <div className="mt-3 grid gap-2">
        <Marks hooks={p.hooks} mcp={p.mcp} />
      </div>

      <section className={section}>
        <span className={lbl}>{plural(p.skills.length, 'skill')}</span>
        {p.skills.map((s) => (
          <div key={s.slug} className="grid gap-2 border border-line bg-surface px-3 py-2.5">
            <SkillHead plugin={p.name} skill={s} />
            <Collapsible>
              <CollapsibleTrigger className="group flex items-center gap-1">
                <ChevronRight aria-hidden className="size-3 text-[var(--ink-3)] transition-transform group-data-[state=open]:rotate-90" />
                <span className="text-[11px] text-[var(--ink-3)]">SKILL.md</span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <pre className="mt-1.5 overflow-x-auto border border-line bg-[var(--surface-2)] px-3 py-2 text-[12px] leading-relaxed whitespace-pre-wrap">{s.manifest}</pre>
              </CollapsibleContent>
            </Collapsible>
          </div>
        ))}
      </section>

      <section className={section}>
        <span className={lbl}>Used by</span>
        {uses ? (
          <ul className="grid">
            {p.usedBy.map((u) => (
              <li key={`${u.flow}/${u.step}`} className="flex gap-3 border-b border-line py-1.5 text-[12.5px] last:border-b-0">
                <span>
                  <b className="font-medium">{u.flow}</b> · {u.step}
                </span>
                <span className="ml-auto text-[11.5px] text-[var(--ink-3)]">
                  /{p.name}:{u.skill}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="font-sans text-[13px] text-[var(--ink-3)]">Nothing uses this. No step names it, so removing it is safe.</p>
        )}
      </section>
    </div>
  );
}
