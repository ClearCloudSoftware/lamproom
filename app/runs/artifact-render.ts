import { Marked } from 'marked';
import { esc } from '../docs/render.ts';

/**
 * An agent-written markdown file turned into HTML that is safe as `innerHTML`: only markdown's own markup comes out.
 * Raw HTML shows as text, a link survives only to http(s) or mailto and opens outside the app, an image becomes a link
 * and is never loaded. Not `renderDoc`: that one trusts its input.
 */
const OUTSIDE = /^(?:https?|mailto):/i;

const marked = new Marked({
  // After an inline <pre>, <code>, <kbd> or <script> marked flags the text that follows as already escaped, and the
  // default text renderer then emits it as is. Clear the flag so it is escaped like all other text. (A task list's
  // `escaped` is set while rendering, after this, so checkboxes are unaffected.)
  walkTokens(t) {
    if (t.type === 'text' && t.escaped) t.escaped = false;
  },
  renderer: {
    html: ({ text }) => esc(text),
    link({ href, tokens }) {
      // An image inside a link (a README badge) shows its alt text, so the link holds no second link.
      const label = this.parser.parseInline(tokens.map((t) => (t.type === 'image' ? { type: 'text', raw: t.raw, text: t.text || t.href, escaped: false } : t)));
      return OUTSIDE.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
    },
    image: ({ href, text }) =>
      OUTSIDE.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text || href)}</a>` : esc(text || href),
  },
});

export const renderArtifact = (md: string): string => marked.parse(md, { async: false });

/** Whether an artifact opens as raw text: a shell step's output, or JSON that is an object or array. */
export function startsRaw(kind: 'ai' | 'shell' | 'manual' | undefined, text: string): boolean {
  if (kind === 'shell') return true;
  const t = text.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}
