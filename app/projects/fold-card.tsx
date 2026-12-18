'use client';
/**
 * A card on the Overview that folds to one line: its head and a gist of what it holds, so most visits never open it.
 * It starts folded unless `open`, and opens when the page's hash names its `id` (the Problems notice links `#analysis`).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

export function FoldCard({ id, label, head, gist, open: wants = false, children }: { id: string; label: string; head: ReactNode; gist: ReactNode; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(wants);
  // Something that wants you after the page loaded, such as hosts to accept, opens it too.
  const [wanted, setWanted] = useState(wants);
  if (wants !== wanted) {
    setWanted(wants);
    if (wants) setOpen(true);
  }
  useEffect(() => {
    const check = () => location.hash === `#${id}` && setOpen(true);
    check();
    addEventListener('hashchange', check);
    return () => removeEventListener('hashchange', check);
  }, [id]);
  return (
    <Collapsible id={id} open={open} onOpenChange={setOpen} aria-label={label} className="scroll-mt-4 border border-border bg-card">
      <CollapsibleTrigger className="group flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-secondary">
        <ChevronRight aria-hidden className="size-3 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        <span className="shrink-0 text-[10px] tracking-[0.12em] text-muted-foreground uppercase">{head}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground group-data-[state=open]:hidden">{gist}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-2 px-4 pb-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}
