'use client';
/**
 * The "Pull request" way on the Land page: push the task branch with the person's own git login and open a draft pull
 * request with their gh login, instead of landing here. The host does it (`openPullRequest`); a refusal comes back as text.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, GitPullRequest } from 'lucide-react';
import { useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { optionalArtifactQuery } from '../../runs/api.ts';
import { prMessage } from '../../../packages/cli/src/land-message.ts';
import { openPr, updateFromBase } from '../api.ts';
import type { ActResult, OpenedPr, PrResult, Review } from '../api.ts';
import { prTarget } from './commands.ts';
import { BODY_MAX, TITLE_MAX, consented, withoutFiles } from './pr-consent.ts';
import { updateOffer } from './stack-update.ts';

/**
 * `edited`: the text as the person changed it, kept by the Land stage so a switch to another way and back keeps it;
 * undefined follows the default.
 */
export function PullRequest({ r, folder, edited, setEdited, onOpened, onUpdated, onNext }: { r: Review; folder: string; edited: string | undefined; setEdited: (text: string) => void; onOpened: (opened: OpenedPr) => void; onUpdated: () => void; onNext: () => void }) {
  // The run's review, when it wrote one: asked for once, and its absence is no error (the page just leaves it out).
  const run = r.row.lastRun?.name ?? '';
  const review = useQuery({ ...optionalArtifactQuery(run, 'review'), enabled: run !== '', retry: false });
  // The text can't be typed in while the review loads, so nothing typed then loses the review.
  const loading = run !== '' && review.isPending;
  // The `.github/` tick belongs to the answer it was given on (see `consented`): the next answer takes it away.
  const [ticked, setTicked] = useState<PrResult | undefined>();
  const text = edited ?? prMessage(r, review.data ?? undefined);
  const [title = '', ...rest] = text.split('\n');
  const body = rest.join('\n').trim();
  const open = useMutation({
    mutationFn: (allow: boolean): Promise<PrResult> => openPr(folder, r.row.id, { title: title.trim(), body, ...(allow && { allowGithubChanges: true }) }),
    onSuccess: (res) => {
      if (res.ok) onOpened(res);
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
        <textarea className="ln-msg sans" rows={12} value={text} readOnly={loading} aria-busy={loading} onChange={(e) => setEdited(e.target.value)} />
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
        {loading && <p className="lbl plain">reading the run&apos;s review…</p>}
        {run && review.data && <p className="lbl plain">the run&apos;s review is in the description</p>}
      </section>
      <div className="ln-ask">
        <div className="ln-ask-h">
          <AlertTriangle size={13} aria-hidden /> wants you · Push {r.row.branch} and open a draft pull request against {prTarget(r)}?
        </div>
        <div className="ln-ask-b">
          <p className="sans">
            It pushes this branch only, with your own git login, and opens a draft with your gh login. The commits are unsigned. {r.repo.base} is not touched.
          </p>
          {refusal && (
            <div className="ws-problem">
              <b>{withoutFiles(refusal.error, files)}</b>
              {files?.length ? (
                <>
                  <ul className="ln-checks">
                    {files.map((f) => (
                      <li key={f}>
                        <code>{f}</code>
                      </li>
                    ))}
                  </ul>
                  <label className="sans flex items-center gap-2">
                    <Checkbox checked={allow} onCheckedChange={(on) => setTicked(on === true ? res : undefined)} /> Push these workflow changes too. GitHub runs them with this repo&apos;s secrets.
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
              <GitPullRequest size={13} aria-hidden /> {res.updated ? 'Updated the pull request that was already open: ' : `Opened a draft pull request${res.base ? ` into ${res.base}` : ''}: `}
              <a href={res.url} target="_blank" rel="noreferrer">
                {res.url} <ExternalLink size={11} aria-hidden />
              </a>
            </p>
          )}
          <div className="ws-acts">
            <button type="button" className="act primary" disabled={open.isPending || update.isPending || loading || noTitle || tooLong || bodyTooLong || (!!files?.length && !allow)} onClick={push}>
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
