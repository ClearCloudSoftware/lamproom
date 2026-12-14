/**
 * The task source's client-safe values: no Node, no database, so browser code (the wizard) can import them.
 * task-sources.ts re-exports them.
 */

/** A backlog larger than this is not one a person keeps by hand. */
export const MAX_BACKLOG_BYTES = 256 * 1024;

/** A Markdown file's path inside a repo: relative, no `..`, no spaces, ending `.md` or `.markdown`. */
export const MD_PATH = /^(?!.*(^|\/)\.\.(\/|$))[^/~\s][^\s]*\.(md|markdown)$/i;

/** Minutes between automatic Jira syncs. */
export type Every = 15 | 60 | 1440;
export const EVERY: Record<Every, string> = { 15: 'every 15 min', 60: 'every hour', 1440: 'once a day' };

/** Where a project's tasks come from: a Markdown backlog it imported once, or a Jira query it syncs. */
export type TaskSource =
  | { kind: 'markdown'; label: string }
  | { kind: 'jira'; label: string; jql: string; sync: 'auto' | 'manual'; everyMin: Every };
