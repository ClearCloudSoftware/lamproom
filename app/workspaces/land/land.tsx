'use client';
/**
 * Landing a task (docs/mockups/land-workspace.html): review its branch against the base, commit by commit; land it in
 * the repo's own checkout after a dry run; then clean up. The host does all of it; agents never touch the base.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Check, ExternalLink, GitBranch, GitCommitHorizontal, GitMerge, GitPullRequest, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent, useState } from 'react';
import { cleanUp, cli, diffQuery, dryRun, landBranch, reviewQuery, updateFromBase } from '../api.ts';
import type { ActResult, Commit, DryRun, OpenedPr, Review, Strategy } from '../api.ts';
import { Diff } from '../diff.tsx';
import { deleteBranchCommand, fileCommand, prCommands } from './commands.ts';
import { PullRequest } from './pull-request.tsx';
import { updateOffer } from './stack-update.ts';
import { Loader } from '@/components/loader';
import { landMessage } from '../../../packages/cli/src/land-message.ts';
import { shown } from '../../../packages/cli/src/page-shared.ts';

const STRATS: Record<Strategy, { name: string; says: (base: string) => string; cmd: (root: string, base: string, branch: string, path: string) => string }> = {
  merge: {
    name: 'Merge commit',
    says: (base) => `One new commit on ${base} joins the branch in; its commits keep their history. Clean up can delete the branch afterwards: git sees it as merged.`,
    cmd: (root, _b, branch) => `git -C ${shown(root)} merge --no-ff -m <message> ${shown(branch)}`,
  },
  squash: {
    name: 'Squash',
    says: (base) => `The whole branch becomes one commit on ${base}. git cannot tell the branch was merged, so clean up keeps it and tells you how to delete it.`,
    cmd: (root, _b, branch) => `git -C ${shown(root)} merge --squash ${shown(branch)} && git -C ${shown(root)} commit -m <message>`,
  },
  ff: {
    name: 'Rebase, then fast-forward',
    says: (base) => `The commits are replayed on top of ${base} in the workspace, then ${base} moves forward to them. No commit of its own, so the message is not used.`,
    cmd: (root, base, branch, path) => `git -C ${shown(path)} rebase ${shown(base)} && git -C ${shown(root)} merge --ff-only ${shown(branch)}`,
  },
};

type Stage = 1 | 2 | 3;

export function Land() {
  const params = useSearchParams();
  const folder = params.get('folder') ?? '';
  const id = params.get('id') ?? '';
  // Keyed on the task, so a link to another task's Land page starts that page on Review, with none of this one's choices.
  return <LandTask key={`${folder}\n${id}`} folder={folder} id={id} />;
}

function LandTask({ folder, id }: { folder: string; id: string }) {
  const queryClient = useQueryClient();
  const rv = useQuery(reviewQuery(folder, id));
  const [stage, setStage] = useState<Stage>(1);
  const [skipped, setSkipped] = useState(false);
  const [landed, setLanded] = useState<{ head: string; strategy: Strategy; note?: string; notes: string[] } | undefined>();
  const [opened, setOpened] = useState<OpenedPr | undefined>();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['workspace', folder, id] }).then(() => queryClient.invalidateQueries({ queryKey: ['workspace-diff', folder, id] }));

  // An effect event reads the latest state, so the listener is added once rather than on every render.
  const keys = useEffectEvent((e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '1' || (e.key === '2' && !skipped) || (e.key === '3' && (landed || opened || skipped))) setStage(Number(e.key) as Stage);
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const r = rv.data;
  const stages: Array<[Stage, string, boolean]> = [
    [1, 'Review', true],
    [2, 'Land', !skipped],
    [3, 'Clean up', !!landed || !!opened || skipped],
  ];
  return (
    <div className="fd">
      <header className="topbar">
        <Link className="act" href={`/workspaces?folder=${encodeURIComponent(folder)}&id=${encodeURIComponent(id)}`}>
          <ArrowLeft size={13} aria-hidden />
          Workspaces
        </Link>
        <div className="brand">
          {id}
          <em>/</em>
          <span>land</span>
        </div>
        {r && (
          <span className="lbl plain">
            <GitBranch size={12} aria-hidden /> {r.row.branch} → {r.repo.base} @ {r.repo.head}
          </span>
        )}
        <span className="sp" />
        <nav className="ln-steps" aria-label="Stages">
          {stages.map(([n, name, can]) => (
            <button key={n} type="button" aria-current={stage === n} disabled={!can} onClick={() => setStage(n)}>
              {n} {name}
            </button>
          ))}
        </nav>
      </header>
      <main className="ln-body">
        {rv.isError && <div className="in-empty">{rv.error.message}</div>}
        {rv.isPending && folder && <div className="in-empty"><Loader label={`Reading ${id}…`} /></div>}
        {r && stage === 1 && (
          <ReviewStage
            r={r}
            folder={folder}
            onLand={() => setStage(2)}
            onSkip={() => {
              setSkipped(true);
              setStage(3);
            }}
          />
        )}
        {r && stage === 2 && (
          <LandStage
            r={r}
            folder={folder}
            onLanded={(head, strategy, note, notes) => {
              setLanded({ head, strategy, notes, ...(note && { note }) });
              void refresh();
              setStage(3);
            }}
            onUpdated={() => void refresh()}
            onOpened={setOpened}
            onNext={() => setStage(3)}
          />
        )}
        {r && stage === 3 && <CleanStage r={r} folder={folder} landed={landed} opened={opened} />}
      </main>
      <footer className="ws-keys lbl plain">1 2 3 stages · [ ] commits · e expand all · every command below runs on this machine, never in an agent</footer>
    </div>
  );
}

/* ── 1 Review ────────────────────────────────────────────── */

function ReviewStage({ r, folder, onLand, onSkip }: { r: Review; folder: string; onLand: () => void; onSkip: () => void }) {
  const [view, setView] = useState(''); // '' = the whole branch
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const diff = useQuery(diffQuery(folder, r.row.id, view));
  const order = ['', ...r.commits.map((c) => c.sha)];
  const pick = (sha: string) => {
    setView(sha);
    document.getElementById('files')?.scrollIntoView({ block: 'start' });
  };
  const step = (by: number) => {
    const k = Math.max(0, order.indexOf(view));
    pick(order[Math.max(0, Math.min(order.length - 1, k + by))]);
  };
  const files = diff.data ?? [];
  const key = (path: string) => `${view}|${path}`;
  // a commit is small: open its files; the whole branch starts folded
  const isOpen = (path: string) => open[key(path)] ?? view !== '';
  const allOpen = files.length > 0 && files.every((f) => isOpen(f.path));
  const expandAll = () => setOpen((o) => ({ ...o, ...Object.fromEntries(files.map((f) => [key(f.path), !allOpen])) }));
  const keys = useEffectEvent((e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '[' || e.key === ']') step(e.key === '[' ? -1 : 1);
    else if (e.key === 'e') expandAll();
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const picked = [...r.commits, ...r.baseCommits].find((c) => c.sha === view);
  const onBase = !!picked && r.baseCommits.includes(picked);
  const add = files.reduce((s, f) => s + f.a, 0);
  const del = files.reduce((s, f) => s + f.d, 0);
  const commitRow = (c: Commit) => (
    <button key={c.sha} type="button" className="ln-cm" aria-pressed={view === c.sha} onClick={() => pick(view === c.sha ? '' : c.sha)}>
      <GitCommitHorizontal size={14} aria-hidden />
      <span className="sha">{c.sha}</span>
      <span className="sans msg">{c.subject}</span>
      <span className="who">
        {c.author} · {c.when}
      </span>
      <span className="st">
        <span className="pa">+{c.a}</span> <span className="pd">−{c.d}</span>
      </span>
    </button>
  );
  return (
    <>
      <section className="ln-sec">
        <h2>
          The branch <span className="lbl plain">what landing would bring into {r.repo.base}</span>
        </h2>
        <p className="ln-cmp">
          {r.row.branch} is {r.commits.length} commit{r.commits.length === 1 ? '' : 's'} ahead of {r.repo.base} · cut from {r.cut}
        </p>
        <div className="ln-list">{r.commits.map(commitRow)}</div>
        {r.commits.length === 0 && <p className="in-empty">Nothing to land: the branch has no commits {r.repo.base} lacks.</p>}
        <p className="lbl plain">pick a commit to see only what it changed</p>
        <code className="ws-cmd">$ git -C {shown(r.repo.root)} log --oneline {shown(r.repo.base)}..{shown(r.row.branch)}</code>
        {r.baseCommits.length > 0 && (
          <div className="ln-moved">
            <p className="sans">
              <b>
                {r.repo.base} moved {r.baseCommits.length} commit{r.baseCommits.length === 1 ? '' : 's'} since this branch was cut.
              </b>{' '}
              {r.overlap.length ? (
                <>
                  Both sides changed <code>{r.overlap.join(', ')}</code>, so landing may conflict. The dry run in the next stage tells you for sure.
                </>
              ) : (
                'No file changed on both sides.'
              )}
            </p>
            <div className="ln-list">{r.baseCommits.map(commitRow)}</div>
          </div>
        )}
      </section>

      <section className="ln-sec" id="files">
        <h2>
          Files <span className="lbl plain">{picked ? `changed in ${picked.sha}` : 'changed on the branch'}</span>
          <span className="sp" />
          <button type="button" className="ln-link" onClick={expandAll}>
            {allOpen ? 'collapse all' : 'expand all'}
          </button>
        </h2>
        <div className="ln-scope">
          {picked ? (
            <>
              <b>{picked.sha}</b>
              <span className="sans">{picked.subject}</span>
              <span className="lbl plain">
                {picked.author} · {picked.when}
              </span>
              {onBase && <span className="ln-tag">on {r.repo.base}, not in this branch</span>}
            </>
          ) : (
            <>
              <span>All changes</span>
              <span className="lbl plain">
                {r.repo.base}...{r.row.branch} · {r.commits.length} commit{r.commits.length === 1 ? '' : 's'}
              </span>
            </>
          )}
          <span className="sp" />
          <span className="lbl plain">
            {files.length} file{files.length === 1 ? '' : 's'} <span className="pa">+{add}</span> <span className="pd">−{del}</span>
          </span>
          {!onBase && (
            <span className="ln-nav">
              <button type="button" disabled={order.indexOf(view) <= 0} onClick={() => step(-1)} aria-label="Previous commit">
                ‹ [
              </button>
              <button type="button" disabled={order.indexOf(view) === order.length - 1} onClick={() => step(1)} aria-label="Next commit">
                ] ›
              </button>
            </span>
          )}
          {picked && (
            <button type="button" className="ln-link" onClick={() => setView('')}>
              all changes
            </button>
          )}
        </div>
        {diff.isError && <p className="in-empty">{diff.error.message}</p>}
        {files.map((f) => {
          const cut = f.path.lastIndexOf('/') + 1;
          const o = isOpen(f.path);
          return (
            <div key={f.path} className={`ln-file ${o ? 'open' : ''}`}>
              <button type="button" className="ln-fh" aria-expanded={o} onClick={() => setOpen((s) => ({ ...s, [key(f.path)]: !o }))}>
                <span className="chev">›</span>
                <span className="p">
                  {f.path.slice(0, cut)}
                  <b>{f.path.slice(cut)}</b>
                </span>
                {!picked && r.overlap.includes(f.path) && <span className="ln-tag">also changed on {r.repo.base}</span>}
                <span className="pa">+{f.a}</span>
                <span className="pd">−{f.d}</span>
              </button>
              {o && (
                <Diff
                  patch={f.patch}
                  binary={f.binary}
                  command={fileCommand(r, picked?.sha, f.path)}
                />
              )}
            </div>
          );
        })}
        <code className="ws-cmd">$ {picked ? `git -C ${shown(r.repo.root)} show --stat ${shown(picked.sha)}` : `git -C ${shown(r.repo.root)} diff --stat ${shown(r.repo.base)}...${shown(r.row.branch)}`}</code>
      </section>

      {r.row.lastRun && (
        <section className="ln-sec">
          <h2>
            The run <span className="lbl plain">its check and review are in the run&apos;s log</span>
          </h2>
          <p>
            <Link href={`/runs?run=${encodeURIComponent(r.row.lastRun.name)}`}>{r.row.lastRun.flow}</Link> · {r.row.lastRun.status} · runs/{r.row.lastRun.name}
          </p>
        </section>
      )}

      <div className="ln-ask">
        <div className="ln-ask-h">
          <AlertTriangle size={13} aria-hidden /> wants you · Does this branch do what the task asked?
        </div>
        <div className="ln-ask-b">
          <p className="sans">Read the commits and the diff above. Landing is a host action you trigger: the flow cannot merge, push, or touch {r.repo.base} on its own.</p>
          <div className="ws-acts">
            <button type="button" className="act primary" disabled={!r.commits.length} onClick={onLand}>
              <GitMerge size={13} aria-hidden />
              Looks right: go to Land
            </button>
            <button type="button" className="act" onClick={onSkip}>
              <Trash2 size={13} aria-hidden />
              Clean up without landing
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

/* ── 2 Land ──────────────────────────────────────────────── */

function LandStage({ r, folder, onLanded, onUpdated, onOpened, onNext }: { r: Review; folder: string; onLanded: (head: string, s: Strategy, note: string | undefined, notes: string[]) => void; onUpdated: () => void; onOpened: (opened: OpenedPr) => void; onNext: () => void }) {
  const [way, setWay] = useState<Strategy | 'pr'>('merge');
  // Follows the review as it is refetched (after Update the task's own commits are fewer) until the person edits it.
  const [edited, setEdited] = useState<string | undefined>();
  const message = edited ?? landMessage(r);
  // The pull request's text lives here, not in its form, so switching the way away and back keeps it.
  const [prEdited, setPrEdited] = useState<string | undefined>();
  const [dry, setDry] = useState<DryRun | undefined>();
  const [busy, setBusy] = useState<'' | 'dry' | 'update' | 'land'>('');
  const [result, setResult] = useState<ActResult | undefined>();
  const run = async () => {
    setBusy('dry');
    setResult(undefined);
    setDry(await dryRun(folder, r.row.id));
    setBusy('');
  };
  const update = async () => {
    setBusy('update');
    const res = await updateFromBase(folder, r.row.id);
    setResult(res);
    setBusy('');
    if (res.ok) {
      onUpdated();
      await run();
    }
  };
  const land = async () => {
    if (way === 'pr') return;
    setBusy('land');
    const res = await landBranch(folder, r.row.id, way, message);
    setBusy('');
    if (res.ok) onLanded(res.head ?? '', way, res.note, res.notes ?? []);
    else setResult(res);
  };
  const blocked = dry?.checks?.filter((c) => !c.ok) ?? [];
  const clean = dry?.ok && blocked.length === 0;
  const conflicts = !!dry && !dry.ok && !!dry.conflicts?.length;
  const offer = updateOffer({ texts: blocked.map((c) => c.text), on: r.row.on, conflicts, base: r.repo.base, path: r.row.path, branch: r.row.branch, state: r.row.state });
  // Update's own button: `update()` re-runs the dry run after it, so the checks above are read again.
  const updateButton = (offer.update || offer.blocked) && (
    <>
      {offer.update && (
        <button type="button" className="act" disabled={!!busy} onClick={() => void update()}>
          {busy === 'update' ? 'Replaying…' : offer.update.label}
        </button>
      )}
      {offer.update?.commands.map((c) => (
        <code key={c} className="ws-cmd">
          $ {c}
        </code>
      ))}
      {offer.note && <p className="sans">{offer.note}</p>}
      {offer.blocked && <p className="sans">{offer.blocked}.</p>}
    </>
  );
  return (
    <>
      <section className="ln-sec">
        <h2>How it lands</h2>
        <div className="ln-strats" role="radiogroup">
          {(Object.keys(STRATS) as Strategy[]).map((k) => (
            <label key={k} className="ln-strat" aria-checked={way === k}>
              <input type="radio" name="strategy" checked={way === k} onChange={() => setWay(k)} />
              <b>{STRATS[k].name}</b>
              <span className="sans">{STRATS[k].says(r.repo.base)}</span>
            </label>
          ))}
          <label className="ln-strat" aria-checked={way === 'pr'}>
            <input type="radio" name="strategy" checked={way === 'pr'} onChange={() => setWay('pr')} />
            <b>Pull request</b>
            <span className="sans">
              Nothing lands here. The branch is pushed to GitHub with your own login and a draft pull request opens, so others review it there. Needs a GitHub origin and gh signed in.
            </span>
          </label>
        </div>
        {way === 'pr' ? prCommands(r).map((c) => <code key={c} className="ws-cmd">$ {c}</code>) : <code className="ws-cmd">$ {STRATS[way].cmd(r.repo.root, r.repo.base, r.row.branch, r.row.path)}</code>}
      </section>
      {way === 'pr' && <PullRequest r={r} folder={folder} edited={prEdited} setEdited={setPrEdited} onOpened={onOpened} onUpdated={onUpdated} onNext={onNext} />}
      {way !== 'pr' && way !== 'ff' && (
        <section className="ln-sec">
          <h2>
            Commit message <span className="lbl plain">for the commit on {r.repo.base}</span>
          </h2>
          <textarea className="ln-msg sans" rows={8} value={message} onChange={(e) => setEdited(e.target.value)} />
        </section>
      )}
      {way !== 'pr' && (
        <>
          <section className="ln-sec">
            <h2>
              Dry run <span className="lbl plain">a merge in memory: no checkout is touched</span>
            </h2>
            <div className="ws-acts">
              <button type="button" className="act" disabled={!!busy} onClick={() => void run()}>
                {busy === 'dry' ? 'Merging in memory…' : dry ? 'Run it again' : 'Dry run'}
              </button>
            </div>
            <code className="ws-cmd">
              $ git -C {shown(r.repo.root)} merge-tree --write-tree --name-only {shown(r.repo.base)} {shown(r.row.branch)}
            </code>
            {dry?.checks && (
              <ul className="ln-checks">
                {dry.checks.map((c) => (
                  <li key={c.text} className={c.ok ? '' : 'bad'}>
                    {c.ok ? <Check size={12} aria-hidden /> : <AlertTriangle size={12} aria-hidden />} {c.text}
                  </li>
                ))}
              </ul>
            )}
            {offer.landFirst && (
              <p className="sans">
                Land {offer.landFirst.id} first.{' '}
                <Link href={`/workspaces/land?${new URLSearchParams({ folder, id: offer.landFirst.id })}`}>Open its Land page</Link>
              </p>
            )}
            {!conflicts && updateButton && <div className="ws-acts">{updateButton}</div>}
            {dry && !dry.ok && (
              <div className="ws-problem">
                <b>
                  {dry.error}
                  {dry.conflicts?.length ? ` in ${dry.conflicts.join(', ')}` : ''}
                </b>
                {dry.conflicts?.length ? (
                  <div className="ws-acts">
                    {updateButton}
                    <Link className="act" href={`/runs?${new URLSearchParams({ new: r.row.lastRun?.flow ?? '1', workspace: r.row.id, folder })}`}>
                      Send back to the flow
                    </Link>
                  </div>
                ) : null}
              </div>
            )}
            {result && !result.ok && (
              <div className="ws-problem">
                <b>{result.error}</b>
                {result.conflicts?.length ? <span>conflicts in {result.conflicts.join(', ')}; resolve them in the workspace, or send the task back to the flow</span> : null}
              </div>
            )}
            {result?.ok && <p className="ln-ok">The branch now sits on {r.repo.base}&apos;s tip ({result.head}).</p>}
          </section>
          <div className="ln-ask">
            <div className="ln-ask-h">
              <AlertTriangle size={13} aria-hidden /> wants you · Land {r.commits.length} commit{r.commits.length === 1 ? '' : 's'} into {r.repo.base}?
            </div>
            <div className="ln-ask-b">
              <p className="sans">
                {clean
                  ? 'The dry run is clean and every check holds.'
                  : !dry
                    ? 'Run the dry run first; Land waits until it is clean.'
                    : blocked.length
                      ? 'A check above does not hold; Land waits until every one does.'
                      : 'The dry run found a conflict. Update the branch, or send the task back to the flow, then run it again.'}
              </p>
              <div className="ws-acts">
                <button type="button" className="act primary" disabled={!clean || !!busy} onClick={() => void land()}>
                  <GitMerge size={13} aria-hidden />
                  {busy === 'land' ? 'Landing…' : `Land into ${r.repo.base}`}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/* ── 3 Clean up ──────────────────────────────────────────── */

/** The backlog ticks a land or a pull request skipped, one plain line each; nothing when there are none. */
function BacklogNotes({ notes }: { notes: string[] }) {
  return notes.map((n, i) => (
    <p key={i} className="sans">
      {n}
    </p>
  ));
}

function CleanStage({ r, folder, landed, opened }: { r: Review; folder: string; landed?: { head: string; strategy: Strategy; note?: string; notes: string[] }; opened?: OpenedPr }) {
  const [res, setRes] = useState<ActResult | undefined>();
  const [busy, setBusy] = useState(false);
  // landed here, or already in the base before this page opened (nothing left to land)
  const merged = landed ? landed.strategy !== 'squash' : r.commits.length === 0;
  const go = async (force: boolean) => {
    setBusy(true);
    setRes(await cleanUp(folder, r.row.id, force));
    setBusy(false);
  };
  const refusedDirty = res && !res.ok && /uncommitted|modified or untracked/.test(res.error);
  // A pull request is still open for review: its branch must stay, and the workspace with it, until GitHub merges it.
  const keep = !!opened && !landed;
  return (
    <>
      {opened && (
        <section className="ln-sec">
          <p className="ln-ok">
            <GitPullRequest size={13} aria-hidden /> {opened.updated ? 'Updated the pull request: ' : `Opened a draft pull request${opened.base ? ` into ${opened.base}` : ''}: `}
            <a href={opened.url} target="_blank" rel="noreferrer">
              {opened.url} <ExternalLink size={11} aria-hidden />
            </a>
          </p>
          <BacklogNotes notes={opened.notes ?? []} />
          {keep && (
            <>
              <p className="sans">
                Keep this workspace until the pull request merges. If reviewers ask for changes, make them in this workspace and push again from the Land page: the same pull request updates. After it merges, bring {r.repo.base} up to date, then clean up from the Workspaces page.
              </p>
              <div className="ws-acts">
                <Link className="act" href={`/workspaces?folder=${encodeURIComponent(folder)}`}>
                  Back to workspaces
                </Link>
              </div>
            </>
          )}
        </section>
      )}
      {landed && (
        <section className="ln-sec">
          <p className="ln-ok">
            <Check size={13} aria-hidden /> Landed: {r.repo.base} is now at {landed.head}. {landed.note}
          </p>
          <BacklogNotes notes={landed.notes} />
        </section>
      )}
      {!keep && (
        <>
          {!res?.ok && (
            <section className="ln-sec">
              <h2>What clean up does</h2>
              <div className="ln-ledger">
                <div>
                  <span className="lbl">goes</span>
                  <p>
                    <b>{r.row.path}</b> the folder, with the artifacts in its .lamproom/ (brief, plan, review); they were never committed; the run keeps a copy of its artifacts in runs/
                  </p>
                  <p>
                    <b>{r.row.branch}</b>{' '}
                    {merged ? 'the branch: it is merged now' : `only if merged; ${landed ? 'a squash is not a merge to git, so it stays' : `its ${r.commits.length} commit(s) are not, so it stays`}`}
                  </p>
                </div>
                <div>
                  <span className="lbl">stays</span>
                  <p>the run logs in runs/</p>
                  {landed && <p>the commits on {r.repo.base}</p>}
                </div>
              </div>
            </section>
          )}
          {!res?.ok && (
            <div className="ln-ask">
              <div className="ln-ask-h">
                <AlertTriangle size={13} aria-hidden /> wants you · Remove the workspace of {r.row.id}?
              </div>
              <div className="ln-ask-b">
                {res && !res.ok && <div className="ws-problem"><b>{res.error}</b></div>}
                <div className="ws-acts">
                  {refusedDirty ? (
                    <button type="button" className="act danger" disabled={busy} onClick={() => void go(true)}>
                      <Trash2 size={13} aria-hidden />
                      Throw the uncommitted files away and clean up
                    </button>
                  ) : (
                    <button type="button" className="act primary" disabled={busy} onClick={() => void go(false)}>
                      <Trash2 size={13} aria-hidden />
                      Clean up
                    </button>
                  )}
                  <Link className="act" href={`/workspaces?folder=${encodeURIComponent(folder)}`}>
                    Keep the workspace
                  </Link>
                </div>
                <code className="ws-cmd">$ {cli.clean(folder, r.row.id, !!refusedDirty)}</code>
              </div>
            </div>
          )}
          {res?.ok && (
            <section className="ln-sec">
              <p className="ln-ok">
                <Check size={13} aria-hidden /> Removed the workspace of {r.row.id}.
              </p>
              {res.branchKept && (
                <p className="ws-problem">
                  <b>
                    Kept branch {res.branchKept}: it has commits not merged into {r.repo.base}. The work survives there; a run with task id {r.row.id} picks it up again. Delete it
                    with {deleteBranchCommand(r.repo.root, res.branchKept)}
                  </b>
                </p>
              )}
              <div className="ws-acts">
                <Link className="act" href={`/workspaces?folder=${encodeURIComponent(folder)}`}>
                  Back to workspaces
                </Link>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
