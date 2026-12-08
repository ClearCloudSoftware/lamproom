'use client';
/**
 * A project's Artifacts page: every file its runs wrote, newest run first, opened rendered, alone or two side by side.
 *
 * The list is `projectArtifactsQuery` (10s poll), already in its final order. What is open is in the URL (`?a=` and
 * `?b=`, each `<run>/<type>`), so a reload or a shared link keeps it. The text is agent-written: `ArtifactText`
 * renders it safely.
 */
import Link from 'next/link';
import { useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Columns2, FileText, X } from 'lucide-react';
import { Loader } from '@/components/loader';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { artifactQuery, projectArtifactsQuery, type RunArtifact } from '../runs/api.ts';
import { startsRaw } from '../runs/artifact-render.ts';
import { ArtifactText } from '../runs/artifact-text.tsx';
import { projectsQuery } from './api.ts';
import { DOT, when } from './project.tsx';
import { Topbar } from './topbar.tsx';

const keyOf = (a: RunArtifact) => `${a.run}/${a.type}`;
const sizeOf = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const ACCENT = 'shadow-[inset_2px_0_0_var(--run)]';

export function ArtifactsPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const sp = useSearchParams();
  const projects = useQuery(projectsQuery);
  const p = projects.data?.find((x) => x.slug === slug);
  const list = useQuery({ ...projectArtifactsQuery(p?.id ?? ''), enabled: !!p });
  // `?b=` alone is read as the one open artifact, and `?b=` the same as `?a=` as one open.
  const a = sp.get('a') ?? sp.get('b') ?? undefined;
  const b = sp.get('a') && sp.get('b') !== a ? (sp.get('b') ?? undefined) : undefined;
  const go = (next: { a?: string; b?: string }) => {
    const q = new URLSearchParams();
    if (next.a) q.set('a', next.a);
    if (next.b) q.set('b', next.b);
    const s = q.toString();
    router.replace(`/p/${encodeURIComponent(slug)}/artifacts${s ? `?${s}` : ''}`);
  };

  const items = list.data?.artifacts ?? [];
  const groups: { run: string; flow: string; status: RunArtifact['status']; rows: RunArtifact[] }[] = [];
  for (const it of items) {
    const last = groups.at(-1);
    if (last?.run === it.run) last.rows.push(it);
    else groups.push({ run: it.run, flow: it.flow, status: it.status, rows: [it] });
  }
  const gone = list.data?.gone ?? 0;
  const pane = (key: string, close: () => void) => (
    <Pane key={key} id={key} item={items.find((it) => keyOf(it) === key)} loaded={!!list.data} listError={list.data ? undefined : list.error?.message} onClose={close} />
  );

  return (
    <div className="flex h-dvh flex-col text-[13px]">
      <Topbar slug={slug} here="artifacts" />
      {projects.isPending && <Loader />}
      {projects.isError && (
        <p role="alert" className="m-4 border-l-2 border-fail bg-[var(--fail-soft)] px-3 py-2 text-fail">
          {projects.error.message}
        </p>
      )}
      {projects.data && !p && (
        <p className="p-4">
          No project has the slug <code>{slug}</code>.{' '}
          <Link href="/" className="text-run underline underline-offset-4">
            Back to projects
          </Link>
        </p>
      )}
      {p && (
        <div className="grid min-h-0 flex-1 grid-cols-[320px_minmax(0,1fr)]">
          <nav aria-label="Artifacts" className="overflow-y-auto border-r border-border bg-card">
            {list.isPending && <Loader inline className="m-4" />}
            {list.isError && (
              <p role="alert" className="m-4 border-l-2 border-fail bg-[var(--fail-soft)] px-3 py-2 text-fail">
                {list.error.message}
              </p>
            )}
            {groups.map((g) => (
              <section key={g.run} className="border-b border-border">
                <header className="flex items-center gap-2 px-3 py-2">
                  <i className={`size-[7px] shrink-0 ${DOT[g.status]}`} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    <b className="font-semibold">{g.flow}</b>
                    <span className="text-muted-foreground"> · <span className="font-mono">{when(g.run)}</span></span>
                  </span>
                  <Link href={`/runs?run=${encodeURIComponent(g.run)}`} aria-label="Open the run" title="Open the run" className="text-muted-foreground hover:text-foreground">
                    <ArrowUpRight className="size-4" aria-hidden />
                  </Link>
                </header>
                <ul>
                  {g.rows.map((it) => {
                    const key = keyOf(it);
                    const isOpen = key === a || key === b;
                    return (
                      <li key={key} className={`flex items-stretch ${isOpen ? `bg-secondary ${ACCENT}` : ''}`}>
                        <Button
                          variant="ghost"
                          aria-current={isOpen ? 'true' : undefined}
                          onClick={() => go({ a: key })}
                          className="h-auto min-w-0 flex-1 justify-start gap-2 px-3 py-1.5 text-left text-[13px] font-normal hover:bg-secondary"
                        >
                          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className="truncate font-mono">{it.type}</span>
                          <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground">
                            {it.by ?? '?'} · {sizeOf(it.bytes)}
                          </span>
                        </Button>
                        {a && !isOpen && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Compare ${it.type} beside the open one`}
                            title={`Compare ${it.type} beside the open one`}
                            onClick={() => go({ a, b: key })}
                            className="h-auto w-8 text-muted-foreground hover:bg-secondary"
                          >
                            <Columns2 className="size-4" aria-hidden />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {list.data && items.length === 0 && (
              <p className="p-3 text-muted-foreground">No artifacts yet. Each step writes its own as it finishes.</p>
            )}
            {gone > 0 && (
              <p className="p-3 text-xs text-muted-foreground">
                {gone} {gone === 1 ? 'run' : 'runs'} in this repo lost {gone === 1 ? 'its' : 'their'} artifacts: cleaning up a workspace deletes its runs&apos; artifacts.
              </p>
            )}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-col">
            {!a ? (
              <p className="p-5 text-muted-foreground">Pick an artifact to read it. Compare puts a second one beside it.</p>
            ) : (
              <div className={`grid min-h-0 flex-1 ${b ? 'grid-cols-2 divide-x divide-border' : 'grid-cols-1'}`}>
                {pane(a, () => go({ a: b }))}
                {b && pane(b, () => go({ a }))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** One open artifact: its header, the formatted/raw choice, and its text. `item` is undefined once its run is gone. */
function Pane({ id, item, loaded, listError, onClose }: { id: string; item?: RunArtifact; loaded: boolean; listError?: string; onClose: () => void }) {
  // A rework bumps `modifiedAt`; keep the old text on screen until the new one arrives.
  const q = useQuery({ ...artifactQuery(item?.run ?? '', item?.type ?? '', item?.modifiedAt), enabled: !!item, placeholderData: keepPreviousData });
  const [mode, setMode] = useState<'formatted' | 'raw' | undefined>(undefined);
  const text = q.data?.text;
  const raw = mode ? mode === 'raw' : text !== undefined && startsRaw(item?.kind, text);
  return (
    <section className="flex min-h-0 min-w-0 flex-col">
      <header className="flex items-center gap-3 border-b border-border px-5 py-2">
        <span className="min-w-0 flex-1 truncate">
          <b className="font-mono font-semibold">{item?.type ?? id}</b>
          {item && (
            <span className="text-muted-foreground">
              {' '}· {item.by ?? '?'} · {item.flow} · <span className="font-mono">{when(item.run)}</span>
            </span>
          )}
        </span>
        {item && (
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            spacing={0}
            aria-label="Show as"
            value={raw ? 'raw' : 'formatted'}
            onValueChange={(v) => { if (v === 'raw' || v === 'formatted') setMode(v); }}
          >
            <ToggleGroupItem value="formatted" className="text-xs">formatted</ToggleGroupItem>
            <ToggleGroupItem value="raw" className="text-xs">raw</ToggleGroupItem>
          </ToggleGroup>
        )}
        <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close" onClick={onClose} className="text-muted-foreground">
          <X className="size-4" aria-hidden />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {!item ? (
          listError ? (
            <p role="alert" className="text-fail">{listError}</p>
          ) : loaded ? (
            <p className="text-muted-foreground">This artifact is gone from the project&apos;s runs.</p>
          ) : (
            <Loader inline />
          )
        ) : text !== undefined ? (
          <ArtifactText text={text} raw={raw} cut={q.data?.cut} />
        ) : q.isError ? (
          <p role="alert" className="text-fail">{q.error.message}</p>
        ) : (
          <Loader inline />
        )}
      </div>
    </section>
  );
}
