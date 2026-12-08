'use client';

import { useMemo } from 'react';
import { renderArtifact } from './artifact-render.ts';

/** An artifact's text, formatted as prose or as raw mono text; `cut` adds the notice that the file goes on. The host page imports `app/docs/docs.css`. */
export function ArtifactText({ text, raw, cut = false, compact = false }: { text: string; raw: boolean; cut?: boolean; compact?: boolean }) {
  const html = useMemo(() => (raw ? '' : renderArtifact(text)), [raw, text]);
  // The text was written by an agent; renderArtifact lets only markdown's own markup through (no raw HTML, no
  // images, only http(s) and mailto links).
  return (
    <>
      {raw ? <pre className="doc-raw">{text}</pre> : <div className={compact ? 'doc compact' : 'doc'} dangerouslySetInnerHTML={{ __html: html }} />}
      {cut && <p className="mt-2 text-xs text-muted-foreground">Only the first 4 MB is shown; the whole file is in the run folder.</p>}
    </>
  );
}
