'use client';

import { useMemo } from 'react';
import { renderArtifact } from './artifact-render.ts';

/** An artifact's text, formatted as prose or as raw mono text. The host page imports `app/docs/docs.css`. */
export function ArtifactText({ text, raw, compact = false }: { text: string; raw: boolean; compact?: boolean }) {
  const html = useMemo(() => (raw ? '' : renderArtifact(text)), [raw, text]);
  if (raw) return <pre className="doc-raw">{text}</pre>;
  // The text was written by an agent; renderArtifact lets only markdown's own markup through (no raw HTML, no
  // images, only http(s) and mailto links).
  return <div className={compact ? 'doc compact' : 'doc'} dangerouslySetInnerHTML={{ __html: html }} />;
}
