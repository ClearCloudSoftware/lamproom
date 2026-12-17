/** The top-level pages' top bar: the trail back to the projects list, then the page's own actions. A project's pages have none: the side rail is their way around. */
import Link from 'next/link';
import type { ReactNode } from 'react';

/** `here`: the page's name; none: the projects list. */
export function Topbar({ here, children }: { here?: string; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-card px-4 py-2.5">
      <nav aria-label="Where you are" className="font-semibold whitespace-nowrap">
        <Link href="/">lamproom</Link>
        <span className="px-[0.35em] text-input">/</span>
        <span className="font-normal text-muted-foreground">{here ?? 'projects'}</span>
      </nav>
      <span className="flex-1" />
      {children}
    </header>
  );
}
