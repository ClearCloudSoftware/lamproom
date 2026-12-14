'use client';
/**
 * The New run sheet: a flow from the library, the folder it works in (the repo folder itself, or a task's own
 * workspace in it), the task, and an optional budget. Opened from a board card it comes filled in (`task`, `workspace`)
 * with `link` naming the card, which a successful start moves to in progress; a refusal of the card shows in the sheet.
 */
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ApiError, flowQuery, libraryQuery } from '../flows/api.ts';
import { FOLDER_KEY, previewQuery, rememberedFolder as remembered, landedWorkspacesQuery } from '../workspaces/api.ts';
import type { Preview } from '../workspaces/api.ts';
import { startRun } from './api.ts';
import { buildsOn } from './builds-on.ts';
import { singleFlight } from './single-flight.ts';
import { shown } from '../../packages/cli/src/page-shared.ts';

/** A task id from the task's first words: `Make the Stripe webhook idempotent` → `make-the-stripe-webhook`. */
const slug = (task: string) =>
  task.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 4).join('-');
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function NewRun({ flow: initial = '', workspace: initialWs, folder: initialFolder, task: initialTask = '', link, onStarted, onClose }: { flow?: string; workspace?: string; folder?: string; task?: string; link?: { project: string; source: string; key: string }; onStarted: (name: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const library = useQuery(libraryQuery);
  const [flow, setFlow] = useState(initial);
  const [folder, setFolder] = useState(() => initialFolder || remembered());
  const [mode, setMode] = useState<'folder' | 'workspace'>(initialWs ? 'workspace' : 'folder');
  const [wsId, setWsId] = useState(initialWs ?? '');
  const [task, setTask] = useState(initialTask);
  const [budget, setBudget] = useState('');
  const [allowDirty, setAllowDirty] = useState(false);
  const [builds, setBuilds] = useState('');
  const id = mode === 'workspace' ? wsId.trim() : '';
  const [asked] = useDebouncedValue(`${folder.trim()}\n${id}`, { wait: 250 });
  const [askedFolder, askedId] = asked.split('\n');
  const preview = useQuery({ ...previewQuery(askedFolder, askedId), enabled: askedFolder !== '' && (mode === 'folder' || askedId !== '') });
  const existing = useQuery({ ...landedWorkspacesQuery(askedFolder), enabled: askedFolder !== '' && mode === 'workspace' });
  // The task to build on: only for a new workspace, so what the select would send is worked out from the typed id and the workspaces there.
  const stack = buildsOn(existing.data?.rows ?? [], id, builds);
  const from = mode === 'workspace' ? stack.from : '';
  const pv = asked === `${folder.trim()}\n${id}` ? preview.data : undefined;
  useEffect(() => ref.current?.showModal(), []);
  const flows = library.data?.flows ?? [];
  const picked = flows.find((f) => f.name === flow) ?? flows.find((f) => f.errors === 0) ?? flows[0];
  // A flow that fails the check can be picked, to see why; the list carries only the count, the file the lines.
  const broken = !!picked && picked.errors > 0;
  const checked = useQuery({ ...flowQuery(picked?.name ?? ''), enabled: broken });
  // `over`: Start anyway, past an ask-me-first project's monthly cap.
  const flight = useRef(singleFlight());
  const start = useMutation({
    mutationFn: (over: boolean) =>
      startRun({ flow: picked!.name, folder: folder.trim(), task, ...(budget !== '' && { budgetUsd: Number(budget) }), ...(allowDirty && { allowDirty }), ...(id && { workspace: id }), ...(from && { from }), ...(link && { link }), ...(over && { overProjectBudget: true }) }),
    onSuccess: ({ name, linked }) => {
      try {
        localStorage.setItem(FOLDER_KEY, folder.trim());
      } catch {
        // a per-browser convenience only
      }
      void queryClient.invalidateQueries({ queryKey: ['runs'] });
      void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      onStarted(name);
      // The run is going either way; a card deleted meanwhile is the one thing worth reading before the sheet goes.
      if (link && linked === false) return;
      ref.current?.close();
    },
    onError: () => {
      flight.current.leave(); // refused: the person may fix it and start again; a started run never leaves
      // A card's start can be refused because the card changed (moved, deleted): the board shows it as it is now.
      if (link) void queryClient.invalidateQueries({ queryKey: ['project-tasks', link.project] });
    },
  });
  // The latch answers a double click before React has rendered the mutation as pending.
  const go = (over: boolean) => {
    if (flight.current.enter()) start.mutate(over);
  };
  // Start waits on what the preview refuses; lr-run-flow checks the same things again when it starts.
  const blocked = pv?.refused ?? (mode === 'workspace' && !ID.test(id) ? 'name the task workspace' : pv?.outcome === 'dirty' && !allowDirty ? 'tick “run even with uncommitted changes” to keep working on them' : undefined);
  const ready = !!picked && picked.errors === 0 && folder.trim() !== '' && task.trim() !== '' && (budget === '' || Number(budget) >= 0) && !blocked;
  const command = `pnpm lr-run-flow --folder ${folder.trim() ? shown(folder.trim()) : '<dir>'} --task <file>${id ? ` --workspace ${shown(id)}` : ''}${from ? ` --from ${shown(from)}` : ''}${allowDirty ? ' --allow-dirty' : ''}${budget !== '' ? ` --budget-usd ${budget}` : ''} ${picked ? `flows/${picked.name}.yaml` : '<flow.yaml>'}`;
  return (
    <dialog ref={ref} className="pe nr" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) go(false);
        }}
      >
        <div className="ph">
          <span className="lbl">new run</span>
          <span className="sp" />
          <span className="lbl hint">lr-run-flow --page, in the background</span>
        </div>
        <div className="nr-b in-f">
          <label htmlFor="nr-flow">Flow</label>
          <span className="in-v">
            <select id="nr-flow" value={picked?.name ?? ''} onChange={(e) => setFlow(e.target.value)}>
              {flows.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.name} · {f.steps.length} steps{f.budgetUsd ? ` · $${f.budgetUsd} ceiling` : ''}
                  {f.errors > 0 ? ' · does not pass the check' : ''}
                </option>
              ))}
            </select>
            {picked?.description && <em className="lbl hint">{picked.description}</em>}
          </span>
          <label htmlFor="nr-folder">Folder</label>
          <span className="in-v">
            <input id="nr-folder" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="~/code/my-repo" spellCheck={false} autoComplete="off" />
            <em className="lbl hint">a git repository</em>
          </span>
          <label htmlFor="nr-ws">Work in</label>
          <span className="in-v">
            <span className="nr-mode" role="radiogroup" aria-label="Where the run works">
              <label aria-checked={mode === 'folder'}>
                <input type="radio" name="nr-mode" checked={mode === 'folder'} onChange={() => setMode('folder')} /> the repo folder
                <em>one run at a time</em>
              </label>
              <label aria-checked={mode === 'workspace'}>
                <input type="radio" name="nr-mode" checked={mode === 'workspace'} onChange={() => setMode('workspace')} /> a task workspace
                <em>its own worktree and branch</em>
              </label>
            </span>
            {mode === 'workspace' && (
              <span className="nr-ws">
                <input
                  id="nr-ws"
                  aria-label="Task id"
                  value={wsId}
                  onChange={(e) => setWsId(e.target.value)}
                  placeholder={slug(task) || 'stripe-webhook-idempotency'}
                  list="nr-ws-ids"
                  spellCheck={false}
                  autoComplete="off"
                />
                {!wsId && slug(task) && (
                  <button type="button" className="act" onClick={() => setWsId(slug(task))}>
                    use {slug(task)}
                  </button>
                )}
                <datalist id="nr-ws-ids">
                  {existing.data?.rows.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.state}
                    </option>
                  ))}
                </datalist>
              </span>
            )}
            <WorkspacePreview pv={pv} mode={mode} from={from} />
          </span>
          {mode === 'workspace' && (
            <>
              <label htmlFor="nr-from">Builds on</label>
              <span className="in-v">
                <select id="nr-from" value={from} disabled={!!stack.locked} onChange={(e) => setBuilds(e.target.value)}>
                  <option value="">None: start from {existing.data?.repo.base ?? 'the base'}</option>
                  {stack.options.map((o) => (
                    <option key={o.id} value={o.id} disabled={!!o.disabled}>
                      {o.label}
                      {o.disabled ? ` · ${o.disabled}` : ''}
                    </option>
                  ))}
                </select>
                <em className="lbl hint">{stack.locked ?? 'another task whose work has not landed yet'}</em>
              </span>
            </>
          )}
          <label htmlFor="nr-task">Task</label>
          <span className="in-v">
            <textarea id="nr-task" rows={8} value={task} onChange={(e) => setTask(e.target.value)} placeholder="What the flow should do. It starts every agent step's prompt." />
          </span>
          <label htmlFor="nr-budget">Budget</label>
          <span className="in-v">
            <input id="nr-budget" type="number" min={0} step={0.1} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder={picked?.budgetUsd ? `${picked.budgetUsd} (the flow's)` : "the flow's"} />
          </span>
          <span />
          <label className="check">
            <input type="checkbox" checked={allowDirty} onChange={(e) => setAllowDirty(e.target.checked)} /> run even with uncommitted changes in the folder
          </label>
          <span />
          <code className="nr-cmd">$ {command}</code>
        </div>
        {broken && (
          <div className="nr-err" role="alert">
            {checked.data?.check.errors.join('\n') ?? `${picked.name} does not pass the check`}
            {'\n'}
            <Link href={`/flows?flow=${encodeURIComponent(picked.name)}`}>Fix in the designer</Link>
          </div>
        )}
        {link && start.data?.linked === false && (
          <p className="nr-pv" style={{ margin: '0 14px 10px' }}>
            The run started, but the card was not linked: it was deleted from the board meanwhile.
          </p>
        )}
        {start.error && (
          <pre className="nr-err">
            {start.error.message}
            {(start.error as ApiError).askOver && (
              <>
                {'\n'}
                <button type="button" className="act" disabled={start.isPending} onClick={() => go(true)}>
                  Start anyway
                </button>
              </>
            )}
          </pre>
        )}
        <div className="pe-f">
          <span className="sp" />
          <button type="button" className="act" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          {blocked && <em className="lbl plain nr-why">{blocked}</em>}
          <button type="submit" className="act primary" disabled={!ready || start.isPending || start.isSuccess}>
            {start.isPending ? 'Starting…' : 'Start run'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** What Start would do with the folder or workspace as typed; quiet when all is well, brick when it would refuse. */
function WorkspacePreview({ pv, mode, from }: { pv?: Preview; mode: 'folder' | 'workspace'; from: string }) {
  if (!pv) return null;
  if (pv.refused) return <span className="nr-pv bad">{pv.refused}</span>;
  if (mode === 'folder') return <span className="nr-pv">every step works in {pv.folder}</span>;
  const ahead = pv.ahead ? `${pv.ahead} commit${pv.ahead === 1 ? '' : 's'} ahead` : 'nothing committed yet';
  const said = {
    new: from ? `new: ${pv.branch}, builds on lr/task-${from}` : `new: ${pv.branch}, cut from ${pv.from}`,
    reused: `picked up again: ${ahead}${pv.lastCommit ? ` · last ${pv.lastCommit.sha} ${pv.lastCommit.subject}` : ''}`,
    'branch-only': `the folder was removed; ${pv.branch} (${ahead}) is checked out again`,
    dirty: `picked up again with ${pv.uncommitted} uncommitted file${pv.uncommitted === 1 ? '' : 's'} from an earlier run`,
  }[pv.outcome ?? 'new'];
  return (
    <span className={`nr-pv ${pv.outcome === 'dirty' ? 'wait' : ''}`}>
      {said}
      <br />
      steps work in {pv.folder}
    </span>
  );
}
