'use client';
/**
 * The "Pull request" way on the Land page: push the task branch with the person's own git login and open a draft pull
 * request with their gh login, instead of landing here. The host does it (`openPullRequest`); a refusal comes back as text.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, GitPullRequest } from 'lucide-react';
import { useState } from 'react';
import { artifactQuery } from '../../runs/api.ts';
import { prMessage } from '../../../packages/cli/src/land-message.ts';
import { openPr, updateFromBase } from '../api.ts';
import type { ActResult, PrResult, Review } from '../api.ts';
import { BODY_MAX, TITLE_MAX, consented } from './pr-consent.ts';
import { updateOffer } from './stack-update.ts';

/** The two commands `openPullRequest` runs, as a person would type them. `<owner/repo>` is the project's GitHub repo. */
export const prCommands = (r: Review) => [
  `git -C ${r.repo.root} push --no-verify --no-recurse-submodules --force-with-lease --force-if-includes origin refs/heads/${r.row.branch}:refs/heads/${r.row.branch}`,
  `gh pr create --repo <owner/repo> --base ${r.repo.base} --head ${r.row.branch} --title <title> --body-file <body> --draft`,
];

export function PullRequest({ r, folder, onOpened, onUpdated, onNext }: { r: Review; folder: string; onOpened: (url: string, updated: boolean, notes: string[]) => void; onUpdated: () => void; onNext: () => void }) {
  // The run's review, when it wrote one: asked for once, and its absence is no error (the page just leaves it out).
  const run = r.row.lastRun?.name ?? '';
  const review = useQuery({ ...artifactQuery(run, 'review'), enabled: run !== '', retry: false });
  const [edited, setEdited] = useState<string | undefined>();
  // The `.github/` tick belongs to the answer it was given on (see `consented`): the next answer takes it away.
  const [ticked, setTicked] = useState<PrResult | undefined>();
  const text = edited ?? prMessage(r, review.data);
  const [title = '', ...rest] = text.split('\n');
  const body = rest.join('\n').trim();
  const open = useMutation({
    mutationFn: (allow: boolean): Promise<PrResult> => openPr(folder, r.row.id, { title: title.trim(), body, ...(allow && { allowGithubChanges: true }) }),
    onSuccess: (res) => {
      if (res.ok) onOpened(res.url, res.updated, res.notes ?? []);
    },
  });
  // A stale stacked task is refused until it is updated: Update, then the refusal is gone and Push is tried again by hand.
  const update = useMutation({
    mutationFn: (): Promise<ActResult> => updateFromBase(folder, r.row.id),
    onSuccess: (done) => {
      if (!done.ok) return;
      open.reset();
      onUpdated();
    },
  });
  const res = open.data;
  const refusal = res && !res.ok ? res : undefined;
  const files = refusal?.githubFiles;
  const offer = refusal ? updateOffer({ texts: [refusal.error], on: r.row.on, conflicts: false, base: r.repo.base, path: r.row.path, branch: r.row.branch, state: r.row.state }) : undefined;
  const updateFailed = update.data && !update.data.ok ? update.data : undefined;
  const allow = consented(res, ticked);
  const push = () => {
    update.reset();
    open.mutate(allow);
  };
  const bodyTooLong = body.length > BODY_MAX;
  const tooLong = title.trim().length > TITLE_MAX;
  const noTitle = title.trim() === '';
  return (
    <>
      <section className="ln-sec">
        <h2>
          Title and description <span className="lbl plain">the first line is the title; plain text, GitHub shows the rest as Markdown</span>
        </h2>
        <textarea className="ln-msg sans" rows={12} value={text} onChange={(e) => setEdited(e.target.value)} />
        {(noTitle || tooLong || bodyTooLong) && (
          <p className="ws-problem">
            <b>
              {noTitle
                ? 'The first line is the title: write one.'
                : tooLong
                  ? `The title is over ${TITLE_MAX} characters: shorten the first line.`
                  : `The description is too long (${body.length.toLocaleString('en-US')} of ${BODY_MAX.toLocaleString('en-US')} characters): shorten it.`}
            </b>
          </p>
        )}
        {run && review.isPending && <p className="lbl plain">reading the run&apos;s review…</p>}
        {run && review.isSuccess && <p className="lbl plain">the run&apos;s review is in the description</p>}
      </section>
      <div className="ln-ask">
        <div className="ln-ask-h">
          <AlertTriangle size={13} aria-hidden /> wants you · Push {r.row.branch} and open a draft pull request against {r.repo.base}?
        </div>
        <div className="ln-ask-b">
          <p className="sans">
            It pushes this branch only, with your own git login, and opens a draft with your gh login. The commits are unsigned. {r.repo.base} is not touched.
          </p>
          {refusal && (
            <div className="ws-problem">
              <b>{refusal.error}</b>
              {files?.length ? (
                <>
                  <ul className="ln-checks">
                    {files.map((f) => (
                      <li key={f}>
                        <code>{f}</code>
                      </li>
                    ))}
                  </ul>
                  <label className="sans">
                    <input type="checkbox" checked={allow} onChange={(e) => setTicked(e.target.checked ? res : undefined)} /> Push these workflow changes too. GitHub runs them with this repo&apos;s secrets.
                  </label>
                </>
              ) : null}
              {offer?.update && (
                <div className="ws-acts">
                  <button type="button" className="act" disabled={update.isPending} onClick={() => update.mutate()}>
                    {update.isPending ? 'Replaying…' : offer.update.label}
                  </button>
                  {offer.update.commands.map((c) => (
                    <code key={c} className="ws-cmd">
                      $ {c}
                    </code>
                  ))}
                </div>
              )}
              {offer?.blocked && <p className="sans">{offer.blocked}.</p>}
            </div>
          )}
          {updateFailed && (
            <div className="ws-problem">
              <b>{updateFailed.error}</b>
              {updateFailed.conflicts?.length ? <span>conflicts in {updateFailed.conflicts.join(', ')}; resolve them in the workspace, or send the task back to the flow</span> : null}
            </div>
          )}
          {res?.ok && (
            <p className="ln-ok">
              <GitPullRequest size={13} aria-hidden /> {res.updated ? 'Updated the pull request that was already open: ' : 'Opened a draft pull request: '}
              <a href={res.url} target="_blank" rel="noreferrer">
                {res.url} <ExternalLink size={11} aria-hidden />
              </a>
            </p>
          )}
          <div className="ws-acts">
            <button type="button" className="act primary" disabled={open.isPending || update.isPending || noTitle || tooLong || bodyTooLong || (!!files?.length && !allow)} onClick={push}>
              <GitPullRequest size={13} aria-hidden />
              {open.isPending ? 'Pushing…' : res?.ok ? 'Push again' : 'Push and open a pull request'}
            </button>
            {res?.ok && (
              <button type="button" className="act" onClick={onNext}>
                Next: the workspace
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
