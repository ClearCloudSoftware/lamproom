'use client';
/** A workspace row's preview controls: Preview, the state it is in, Stop, and the app's log. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Play, Square } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { previewLogQuery, startPreview, stopPreview } from './api.ts';
import type { PreviewRow } from './api.ts';

/** The state's square: it blinks while starting (globals.css `animate-busy`), petrol when ready, red when failed. */
const SQUARE = { starting: 'bg-run motion-safe:animate-busy', ready: 'bg-run', failed: 'bg-fail' } as const;
const lastLine = (log?: string) => log?.split('\n').filter((l) => l.trim()).pop() ?? '';

export function PreviewCell({ r, folder, appCommand, settingsHref }: { r: PreviewRow; folder: string; appCommand: string | null; settingsHref: string }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [showLog, setShowLog] = useState(false);
  const state = r.preview?.state;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['workspaces', folder] });
  const start = useMutation({ mutationFn: () => startPreview(folder, r.id), onMutate: () => setNote(''), onError: (e) => setNote(e.message), onSettled: refresh });
  const stop = useMutation({
    mutationFn: () => stopPreview(folder, r.id),
    onMutate: () => setNote(''),
    onSuccess: (res) =>
      setNote(res.running ? 'the preview did not stop within 10 seconds; try again' : res.leftFiles ? `the preview left ${res.leftFiles} file${res.leftFiles === 1 ? '' : 's'} Git sees` : ''),
    onError: (e) => setNote(e.message),
    onSettled: refresh,
  });
  const log = useQuery({ ...previewLogQuery(folder, r.id, state === 'starting'), enabled: state === 'starting' || showLog });

  // A live preview keeps its Stop: its app can still write the worktree, its .git file too.
  if ((r.state === 'branch-only' || r.state === 'broken') && !state) return <div className="ws-pv" />; // empty, to keep the column
  const idle = !state;
  const blocked = r.state === 'running' ? 'a run is using this workspace' : !appCommand ? 'no app command' : '';
  return (
    <div className="ws-pv">
      {state && (
        <>
          <i className={`ws-pv-sq ${SQUARE[state]}`} />
          {state === 'starting' && <span className="ws-pv-t">starting…{lastLine(log.data?.log) && <em> {lastLine(log.data?.log)}</em>}</span>}
          {state === 'ready' && <span className="ws-pv-t">ready</span>}
          {state === 'failed' && <span className="ws-pv-t bad">failed: {r.preview?.error ?? 'unknown'}</span>}
        </>
      )}
      {note && <span className={`ws-pv-t ${stop.isError || start.isError || stop.data?.running ? 'bad' : ''}`}>{note}</span>}
      {(idle || state === 'failed') && blocked && (
        <span className="ws-pv-t">
          {blocked === 'no app command' ? <Link href={settingsHref}>Set the app command in Settings → General</Link> : blocked}
        </span>
      )}
      {(state === 'starting' || state === 'ready') && (
        <button type="button" className="act" aria-label={`Stop preview of ${r.id}`} disabled={stop.isPending} onClick={() => stop.mutate()}>
          <Square size={13} aria-hidden />
          Stop
        </button>
      )}
      {/* Last, where Preview was: a second click on that spot opens the app instead of stopping it. Never cut short. */}
      {state === 'ready' && r.preview?.url && (
        <a className="act primary" href={r.preview.url} target="_blank" rel="noreferrer" title={r.preview.url} aria-label={`Open the preview of ${r.id}, ${r.preview.url}`}>
          <ExternalLink size={13} aria-hidden />
          Open
        </a>
      )}
      {state === 'failed' && (
        <button type="button" className="act" aria-label={`Log of ${r.id}`} onClick={() => setShowLog(true)}>
          Log
        </button>
      )}
      {(idle || state === 'failed') && (
        <button type="button" className="act" aria-label={idle ? `Preview ${r.id}` : `Preview ${r.id} again`} disabled={start.isPending || !!blocked} onClick={() => start.mutate()}>
          <Play size={13} aria-hidden />
          {idle ? 'Preview' : 'Preview again'}
        </button>
      )}
      <Dialog open={showLog} onOpenChange={setShowLog}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Preview log · {r.id}</DialogTitle>
            <DialogDescription>The last lines of the app’s output.</DialogDescription>
          </DialogHeader>
          <pre className="ws-pv-log">{log.isError ? log.error.message : (log.data?.log.trimEnd() || (log.isPending ? 'loading…' : '(empty)'))}</pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
