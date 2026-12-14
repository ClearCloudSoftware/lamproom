/**
 * The task source's client-safe values: no Node, no database, so browser code (the wizard) can import them.
 * task-sources.ts re-exports them.
 */
import { z } from 'zod';

/** A backlog larger than this is not one a person keeps by hand. */
export const MAX_BACKLOG_BYTES = 256 * 1024;

/** A Markdown file's path inside a repo: relative, no `..`, no spaces, ending `.md` or `.markdown`. `\` separates too, as on Windows. */
export const MD_PATH = /^(?!.*(^|[\\/])\.\.([\\/]|$))[^/\\~\s][^\s]*\.(md|markdown)$/i;

/** Minutes between automatic Jira syncs. */
export type Every = 15 | 60 | 1440;
export const EVERY: Record<Every, string> = { 15: 'every 15 min', 60: 'every hour', 1440: 'once a day' };

/** Where a project's tasks come from: a Markdown backlog it imported once, a Jira query it syncs, or its GitHub repo's open issues, synced. */
export type TaskSource =
  | { kind: 'markdown'; label: string; fromMachine?: true }
  | { kind: 'jira'; label: string; jql: string; sync: 'auto' | 'manual'; everyMin: Every }
  | { kind: 'github'; label: string; sync: 'auto' | 'manual'; everyMin: Every };

/** A source that syncs: which issues, and when. */
export type Synced = Extract<TaskSource, { kind: 'jira' | 'github' }>;

/** What the wizard sends for the new project's tasks: nothing yet, a Markdown backlog (in the repo or from this machine), Jira, or the repo's GitHub issues. */
export type TaskChoice =
  | { kind: 'later' }
  | { kind: 'markdown'; path: string }
  | { kind: 'markdown'; fileName: string; content: string }
  | { kind: 'jira'; jiraProject: string; jql: string; sync: 'auto' | 'manual'; everyMin: Every; importNow: boolean }
  | { kind: 'github'; sync: 'auto' | 'manual'; everyMin: Every; importNow: boolean };

const EVERY_SCHEMA = z.union([z.literal(15), z.literal(60), z.literal(1440)]);

export const TaskChoiceSchema = z.union([
  z.object({ kind: z.literal('later') }),
  z.object({ kind: z.literal('markdown'), path: z.string().regex(MD_PATH, 'a Markdown file in the repo: relative, no .., ending .md') }),
  z.object({
    kind: z.literal('markdown'),
    fileName: z.string().min(1),
    content: z.string().refine((c) => new TextEncoder().encode(c).length <= MAX_BACKLOG_BYTES, `the backlog is larger than ${MAX_BACKLOG_BYTES / 1024} KB`),
  }),
  z.object({
    kind: z.literal('jira'),
    jiraProject: z.string().min(1),
    jql: z.string().trim().min(1, 'a JQL query'),
    sync: z.enum(['auto', 'manual']),
    everyMin: EVERY_SCHEMA,
    importNow: z.boolean(),
  }),
  // The repo is the project's own: the choice never names one.
  z.object({ kind: z.literal('github'), sync: z.enum(['auto', 'manual']), everyMin: EVERY_SCHEMA, importNow: z.boolean() }),
]) satisfies z.ZodType<TaskChoice>;

/** How a synced source syncs, as one phrase. */
export const syncText = (s: { sync: 'auto' | 'manual'; everyMin: Every }) => (s.sync === 'auto' ? `synced ${EVERY[s.everyMin]}` : 'synced by hand');

/** The choice as the clone's log says it. */
export function describeChoice(c: TaskChoice): string {
  if (c.kind === 'later') return 'defined later; tasks by hand until then';
  if (c.kind === 'markdown') return 'path' in c ? `Markdown backlog · ${c.path} · imported once` : `Markdown file · ${c.fileName} from this machine · imported once`;
  if (c.kind === 'github') return `GitHub Issues · the repo's open issues · ${syncText(c)}`;
  return `Jira · ${c.jiraProject} · ${c.jql} · ${syncText(c)}`;
}
