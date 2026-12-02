/** The projects pages' top bar: the trail back to the list, then the page's own actions. The other screens are in the side rail. */
import Link from 'next/link';
import type { ReactNode } from 'react';

/** `slug`: a project's page, and with `here` a page under it, such as its settings; `here` alone: another top-level page. */
export function Topbar({ slug, here, children }: { slug?: string; here?: string; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-card px-4 py-2.5">
      <nav aria-label="Where you are" className="font-semibold whitespace-nowrap">
        <Link href="/">lamproom</Link>
        <span className="px-[0.35em] text-input">/</span>
        {slug ? (
          <>
            <Link href="/" className="font-normal text-muted-foreground hover:text-foreground">
              projects
            </Link>
            <span className="px-[0.35em] text-input">/</span>
            {here ? (
              <>
                <Link href={`/p/${encodeURIComponent(slug)}`} className="font-normal text-muted-foreground hover:text-foreground">
                  {slug}
                </Link>
                <span className="px-[0.35em] text-input">/</span>
                <span className="font-normal">{here}</span>
              </>
            ) : (
              <span className="font-normal">{slug}</span>
            )}
          </>
        ) : (
          <span className="font-normal text-muted-foreground">{here ?? 'projects'}</span>
        )}
      </nav>
      <span className="flex-1" />
      {children}
    </header>
  );
}
