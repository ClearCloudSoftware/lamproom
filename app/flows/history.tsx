'use client';
/**
 * A recipe's History: every saved text, newest first. View shows one read-only; Restore loads it into the designer as
 * an edit, so Save makes it the newest version (the older ones stay).
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { usd } from '../../packages/cli/src/budget.ts';
import { versionQuery, versionsQuery } from './api.ts';
import type { VersionRow } from './api.ts';

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** `onRestore` gets the old text; it says why not (a text the designer cannot draw) by returning a message. */
export function History({ name, own, dirty, open, onClose, onRestore }: {
  name: string;
  /** The version the open file is, if it is one. */
  own: number | undefined;
  /** The designer holds an unsaved edit, which a Restore drops: the one question about it is asked here. */
  dirty: boolean;
  open: boolean;
  onClose: () => void;
  onRestore: (version: number, text: string) => string | undefined;
}) {
  const queryClient = useQueryClient();
  const list = useQuery({ ...versionsQuery(name), enabled: open, staleTime: 0 });
  const [viewing, setViewing] = useState<number>();
  const [problem, setProblem] = useState<string>();
  const shown = useQuery({ ...versionQuery(name, viewing ?? 0), enabled: open && viewing !== undefined });

  const restore = async (v: number) => {
    if (!window.confirm(`Load v${v} as an edit?${dirty ? ' Your unsaved changes are dropped.' : ''} Save makes it the newest version.`)) return;
    try {
      const old = await queryClient.fetchQuery(versionQuery(name, v));
      const why = onRestore(v, old.text);
      setProblem(why);
      if (!why) onClose();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent side="right" className="w-full font-sans sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>History of {name}.yaml</SheetTitle>
          <SheetDescription>Every text saved here, and every hand edit a save or a run found.</SheetDescription>
        </SheetHeader>
        <div className="grid gap-3 overflow-y-auto px-4 pb-4 text-[13px]">
          {list.isPending && <p className="text-muted-foreground">Loading…</p>}
          {list.isError && <p role="alert">{list.error.message}</p>}
          {list.data?.versions.length === 0 && <p className="text-muted-foreground">Nothing saved yet.</p>}
          {problem && <p role="alert" className="text-destructive">{problem}</p>}
          {list.data?.versions.map((v: VersionRow) => (
            <div key={v.version} className="grid gap-2 border border-border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  <b>v{v.version}</b> · {when(v.savedAt)} · {v.by} · {v.runs} {v.runs === 1 ? 'run' : 'runs'} · {usd(v.spentUsd)}
                </span>
                <span className="flex-1" />
                <Button type="button" variant="outline" size="sm" aria-pressed={viewing === v.version} onClick={() => setViewing(viewing === v.version ? undefined : v.version)}>
                  <Eye aria-hidden />
                  View
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={v.version === own} title={v.version === own ? 'This is the file as it is' : undefined} onClick={() => void restore(v.version)}>
                  <RotateCcw aria-hidden />
                  Restore
                </Button>
              </div>
              {viewing === v.version && (
                <pre className="max-h-96 overflow-auto bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{shown.data?.text ?? (shown.isError ? shown.error.message : 'Loading…')}</pre>
              )}
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
