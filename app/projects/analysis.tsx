'use client';
/**
 * The repo analyst's proposals for one project: its stack, its check and app commands and the hosts its sandbox must reach.
 * Shared by the wizard's done screen and the project page. The commands apply as they are, unless `.lamproom.yaml` sets
 * its own (Settings → General); they run inside the project's sandbox. The hosts wait for a click: they open the sandbox
 * to more of the network, and the analyst read an untrusted repo.
 */
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { imageFor, LANGUAGE_LABEL } from '../../packages/cli/src/box-image.ts';
import { hostsAccepted } from '../../packages/cli/src/analysis.ts';
import { appSettingsQuery, projectsQuery, runHref, startAnalysis, updateProject, usd } from './api.ts';
import type { ProjectView } from './api.ts';
import { analysisPrice, imageNote } from './settings-model.ts';
import { NotCommitted, Warn } from './settings-pages.tsx';
import { FoldCard } from './fold-card.tsx';

const small = 'text-[11px] text-muted-foreground';
const head = 'text-[10px] tracking-[0.12em] text-muted-foreground uppercase';

const SandboxLink = ({ slug }: { slug: string }) => (
  <Link href={`/p/${slug}/settings/sandbox`} className="underline underline-offset-[3px]">
    Settings → Sandbox
  </Link>
);


/**
 * `wizard`: offers Later, which leaves a proposal for the project page. `auto`: the wizard's box was ticked, so the analysis starts on its
 * own after the knowledge build; only the wizard knows that, so the project page never promises it. `hold`: Analyse waits,
 * because the clone has not recorded its knowledge build yet and a click would race the automatic analysis.
 */
export function Analysis({ projectId, mode, auto, hold = false }: { projectId: string; mode: 'wizard' | 'project'; auto?: boolean; hold?: boolean }) {
  const queryClient = useQueryClient();
  // Polled fast while the analyst runs, so its proposals show as soon as it is done.
  const projects = useQuery({ ...projectsQuery, refetchInterval: (q) => (q.state.data?.find((x) => x.id === projectId)?.analysed?.status === 'running' ? 2000 : 10_000) });
  const app = useQuery(appSettingsQuery);
  const [later, setLater] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['projects'] });
  const start = useMutation({ mutationFn: () => startAnalysis(projectId), onSuccess: refresh });
  const accept = useMutation({
    mutationFn: (p: ProjectView) => updateProject(p.id, { networkHosts: [...(p.networkHosts ?? []), ...p.analysed!.proposal!.networkHosts!.map((h) => h.host)] }),
    onSuccess: refresh,
  });
  const p = projects.data?.find((x) => x.id === projectId);
  // A click during the knowledge build is refused by the folder lock (422), so the button waits it out.
  const building = p?.knowledge.status === 'building';
  // The wizard's done card points at Analyse before the projects list has the new project: the button waits, and says why.
  const unseen = p ? undefined : projects.isError ? `can't read the projects: ${projects.error.message}` : 'waiting for the projects list to show the new project';
  const again = (label: string) => (
    <>
      <Button size="sm" variant="outline" disabled={!p || start.isPending || building || hold} onClick={() => start.mutate()}>
        {start.isPending ? 'Starting…' : label}
      </Button>
      {unseen ? <span className={small}>{unseen}</span> : building && <span className={small}>after the knowledge build{auto ? '; starts on its own' : ''}</span>}
    </>
  );
  if (!p)
    return mode === 'wizard' ? (
      <section id="analysis" className="grid scroll-mt-4 gap-2" aria-label="analysis">
        <div className={head}>the analysis agent</div>
        <div className="flex flex-wrap items-center gap-3">{again('Analyse')}</div>
      </section>
    ) : null;
  const a = p.analysed;
  const errors = [start.error, accept.error].filter(Boolean).map((e) => (
    <pre key={e!.message} role="alert" className="m-0 border-l-2 border-fail bg-[var(--fail-soft)] px-3 py-2 text-xs whitespace-pre-wrap text-fail">
      {e!.message}
    </pre>
  ));
  const notCommitted = accept.data?.notCommitted;

  let body;
  if (!a) {
    const price = app.data && analysisPrice(app.data.app, p.settings.draft.value);
    body = (
      <div className="flex flex-wrap items-center gap-3">
        {again('Analyse')}
        <span className={small}>reads the repo and proposes its check command, app command and network hosts{price ? `; ${price.text}` : ''}</span>
      </div>
    );
  } else if (a.status === 'running') {
    body = (
      <p className="m-0 text-xs">
        analysing…{' '}
        <Link href={runHref(a.run, p.slug)} className="text-muted-foreground underline underline-offset-[3px]">
          its run
        </Link>
      </p>
    );
  } else if (a.status !== 'done') {
    body = (
      <div className="grid gap-2">
        <Warn>
          analysis {a.status}: {a.error}
        </Warn>
        <div className="flex items-center gap-3">
          {again('Analyse again')}
          <Link href={runHref(a.run, p.slug)} className={`${small} underline underline-offset-[3px]`}>
            its run
          </Link>
        </div>
      </div>
    );
  } else {
    const pr = a.proposal!;
    const done = hostsAccepted(p);
    const row = (key: string, title: string, value: React.ReactNode, why: React.ReactNode, side: React.ReactNode) => (
      <div key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
        <div className="grid min-w-0 gap-1">
          <b className="font-sans text-sm font-semibold">{title}</b>
          {value}
          <small className={small}>{why}</small>
        </div>
        {side}
      </div>
    );
    const generalLink = (
      <Link href={`/p/${p.slug}/settings`} className="underline underline-offset-[3px]">
        Settings → General
      </Link>
    );
    // The analysis's command runs unless .lamproom.yaml sets another, which is the override.
    const command = (key: string, title: string, proposed: string, evidence: string[], own: string | null, what: string) => {
      const overridden = !!own && own !== proposed;
      return row(
        key,
        title,
        <code className="font-mono text-xs [overflow-wrap:anywhere]">{proposed}</code>,
        overridden ? (
          <>
            from {evidence.join(', ') || 'the repo'}; {what} use <code className="font-mono">{own}</code> instead, set in {generalLink}.
          </>
        ) : (
          <>
            from {evidence.join(', ') || 'the repo'}; {what} use it. Change it in {generalLink}.
          </>
        ),
        overridden ? <span className="text-[11px] text-muted-foreground">overridden</span> : <span className="text-[11px] text-run">in use</span>,
      );
    };
    const nothing = (what: string) => (
      <div className="border-b border-border px-3 py-2.5 last:border-b-0">
        <b className="font-sans text-sm font-semibold">{what}</b>
        <small className={`block ${small}`}>nothing to go on{pr.notes ? `: ${pr.notes}` : ''}. Set one in the project settings.</small>
      </div>
    );
    const img = imageFor(pr.toolchains);
    const note = img && imageNote(p.settings.trust.value, p.image, img.image);
    const custom = pr.networkHosts?.filter((h) => h.custom) ?? [];
    body = (
      <div className="grid gap-2">
        {pr.stack && (
          <div className="flex flex-wrap gap-1.5">
            {pr.stack.map((s) => (
              <span key={s} className="border border-input px-1.5 text-xs">
                {s}
              </span>
            ))}
          </div>
        )}
        <div className="border border-border">
          {pr.checkCommand
            ? command('checkCommand', 'Check command', pr.checkCommand, pr.evidence.checkCommand, p.checkCommand, 'check steps')
            : nothing('Check command')}
          {pr.appCommand
            ? command('appCommand', 'App command', pr.appCommand, pr.evidence.appCommand, p.appCommand, 'previews and app checks')
            : nothing('App command')}
          {pr.networkHosts?.length && !later
            ? row(
                'networkHosts',
                'Network access',
                <span className="grid gap-0.5 font-mono text-xs">
                  {pr.networkHosts.map((h) => (
                    <span key={h.host} className={h.custom ? 'text-wait' : undefined}>
                      {h.custom && <TriangleAlert aria-label="custom host" className="mr-1 inline size-3" />}
                      {h.host}
                    </span>
                  ))}
                </span>,
                custom.length ? 'not a public package registry: check it before you accept' : 'the registries its lockfiles name; boxes reach only these and the AI service',
                done ? (
                  <span className="text-[11px] text-run">accepted</span>
                ) : (
                  <span className="flex gap-1.5">
                    {mode === 'wizard' && (
                      <Button size="sm" variant="ghost" onClick={() => setLater(true)}>
                        Later
                      </Button>
                    )}
                    <Button size="sm" disabled={accept.isPending} onClick={() => accept.mutate(p)}>
                      Accept
                    </Button>
                  </span>
                ),
              )
            : !pr.networkHosts?.length && nothing('Network access')}
        </div>
        {note && img && (
          <div className="grid gap-0.5">
            <small className={small}>
              {note.kind === 'host' ? (
                'Trusted: runs use this computer, not an image.'
              ) : note.kind === 'override' ? (
                <>
                  Runs use <code className="font-mono">{note.image}</code>, set in <SandboxLink slug={p.slug} />.
                </>
              ) : note.kind === 'refused' ? (
                <>
                  Untrusted runs are refused with <code className="font-mono">{note.image}</code>; set the image to lamproom:cli in <SandboxLink slug={p.slug} />, or set the project to Normal.
                </>
              ) : (
                <>
                  Runs use <code className="font-mono">{img.image}</code> ({LANGUAGE_LABEL[img.from.language]}{img.from.version ? ` ${img.from.version}` : ''}, from {img.from.evidence[0] ?? 'the repo'}). Change it in <SandboxLink slug={p.slug} />.
                </>
              )}
            </small>
            {note.kind === 'analysis' && img.others.length > 0 && (
              <small className={small}>
                Also found: {img.others.map((t) => LANGUAGE_LABEL[t.language]).join(', ')}. An image with both can be set in <SandboxLink slug={p.slug} />.
              </small>
            )}
          </div>
        )}
        {mode === 'project' && <div className="flex items-center gap-3">{again('Analyse again')}</div>}
      </div>
    );
  }
  const title = `the analysis agent${a?.status === 'done' ? ` proposes · ${usd(a.spentUsd)}${app.data?.app.internal['repo-analyst'].adapter === 'claude-code' ? ' (list price, not billed)' : ''}` : ''}`;
  if (mode === 'project') {
    const pr = a?.status === 'done' ? a.proposal : undefined;
    const img = pr && imageFor(pr.toolchains);
    const box = img && imageNote(p.settings.trust.value, p.image, img.image);
    const gist = !a
      ? 'not analysed yet'
      : a.status === 'running'
        ? 'analysing…'
        : !pr
          ? <span className="text-wait">analysis {a.status}</span>
          : [...(pr.stack ?? []), pr.checkCommand, pr.appCommand, box && (box.kind === 'host' ? 'on this computer' : box.image)].filter(Boolean).join(' · ');
    // Hosts to accept want you, so the card opens for them.
    const pending = !!pr?.networkHosts?.length && !hostsAccepted(p);
    return (
      <FoldCard id="analysis" label="analysis" head={title} gist={gist} open={pending || errors.length > 0}>
        {body}
        {errors}
        <NotCommitted reason={notCommitted} />
      </FoldCard>
    );
  }
  return (
    <section id="analysis" className="grid scroll-mt-4 gap-2" aria-label="analysis">
      <div className={head}>{title}</div>
      {body}
      {errors}
      <NotCommitted reason={notCommitted} />
    </section>
  );
}
