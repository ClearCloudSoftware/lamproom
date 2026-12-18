'use client';
/** The runs screen: every lr-run-flow run, newest first, and the picked one in full. Under `/p/<slug>/runs`, only that project's runs. */
import { useQuery } from '@tanstack/react-query';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { projectsQuery } from '../projects/api.ts';
import { LIVE, runQuery, runsQuery } from './api.ts';
import type { RunStatus } from './api.ts';
import { useState } from 'react';
import { Loader } from '@/components/loader';
import { NewRun } from './new-run.tsx';
import { RunActions, RunView } from './run-view.tsx';

const PILL: Record<RunStatus, string> = {
  starting: '● starting',
  running: '● running',
  queued: '… queued',
  waiting: '‖ waiting on you',
  paused: '‖ paused',
  done: '✓ done',
  failed: '✕ failed',
};
const tone = (s: RunStatus) => (s === 'waiting' || s === 'paused' ? 'wait' : s === 'failed' ? 'bad' : LIVE.has(s) ? 'live' : 'done');

export function Runs() {
  const { slug } = useParams<{ slug?: string }>();
  const runs = useQuery(runsQuery);
  const projects = useQuery({ ...projectsQuery, enabled: !!slug });
  const project = slug ? projects.data?.find((x) => x.slug === slug) : undefined;
  // Under a project the list waits for the projects list, so it never flashes other projects' runs.
  const list = slug ? (project ? runs.data?.filter((r) => r.project === project.id) : undefined) : runs.data;
  const base = slug ? `/p/${encodeURIComponent(slug)}/runs` : '/runs';
  const params = useSearchParams();
  const router = useRouter();
  const picked = list?.find((r) => r.name === params.get('run')) ?? list?.[0];
  const run = useQuery({ ...runQuery(picked?.name ?? ''), enabled: !!picked });
  // `?new=<flow>` (the designer's Run button) opens the New run sheet on that flow; `&folder=` fills the folder.
  const [creating, setCreating] = useState<string | boolean>(() => params.get('new') ?? false);
  const show = (name: string) => router.replace(`${base}?run=${encodeURIComponent(name)}`);
  const closeSheet = () => {
    setCreating(false);
    if (params.has('new')) router.replace(base);
  };

  const chip = picked && (
    <span className="vchip">
      <b>
        {picked.flow || picked.name}
        {picked.recipe && ` v${picked.recipe.version}`}
      </b>
      <span className="lbl ident">runs/{picked.name}</span>
      <span className={`rv-pill ${tone(run.data?.status ?? picked.status)}`}>{PILL[run.data?.status ?? picked.status]}</span>
    </span>
  );
  const actions = run.data && <RunActions run={run.data} />;

  return (
    <div className="fd">
      {/* A project's pages have no top bar: there the run's chip and actions head its pane, and runs start from the board. */}
      {!slug && (
        <header className="topbar">
          <div className="brand">
            lamproom<em>/</em>
            <span>runs</span>
          </div>
          {chip}
          <span className="sp" />
          {actions}
          <button type="button" className="act primary" onClick={() => setCreating(true)}>
            + New run
          </button>
        </header>
      )}
      <div className="body">
        <aside className="pane rn-list">
          <div className="ph">
            <span className="lbl">runs</span>
            <span className="sp" />
            <span className="lbl">{list?.length ?? 0}</span>
          </div>
          {(runs.isPending || (!!slug && projects.isPending)) && <Loader label="Loading runs…" />}
          {runs.isError && <div className="in-empty">{runs.error.message}</div>}
          {list?.length === 0 && <div className="in-empty">{slug ? 'No runs yet. Start one from a card on the board.' : 'No runs yet. Start one with + New run.'}</div>}
          {list?.map((r) => (
            <button key={r.name} type="button" className="rn-row" aria-current={r.name === picked?.name} onClick={() => show(r.name)}>
              <i className={`lg-dot ${tone(r.status)}`} />
              <b>
                {r.flow || '?'}
                {r.recipe && ` v${r.recipe.version}`}
              </b>
              <small>
                {r.name.slice(0, 19).replace('T', ' ').replace(/-(\d\d)-(\d\d)$/, ':$1:$2')} · {r.status}
              </small>
            </button>
          ))}
        </aside>
        <main className="pane rn-main">
          {slug && picked && (
            <div className="ph">
              {chip}
              <span className="sp" />
              {actions}
            </div>
          )}
          {picked && <RunView key={picked.name} name={picked.name} />}
        </main>
      </div>
      {creating !== false && (
        <NewRun
          flow={typeof creating === 'string' && creating !== '1' ? creating : undefined}
          workspace={params.get('workspace') ?? undefined}
          folder={params.get('folder') ?? undefined}
          onStarted={show}
          onClose={closeSheet}
        />
      )}
    </div>
  );
}
