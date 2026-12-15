/**
 * The wizard's Tasks step, without React: the draft of what is picked, the rules Continue waits on, and the choice
 * the clone sends. The server checks the same choice again (`TaskChoiceSchema`).
 */
import { type Every, MD_PATH, type TaskChoice, type TaskSource } from '../../../packages/cli/src/task-source-rules.ts';
import { slugify } from '../../../packages/cli/src/slug.ts';

/** How a synced source syncs, and whether a by-hand one imports right after the clone. */
type Sync = { sync: 'auto' | 'manual'; everyMin: Every; importNow: boolean };

export interface TaskDraft {
  kind?: 'jira' | 'github' | 'markdown' | 'later';
  jira: { key: string; jql: string } & Sync;
  /** The repo's own open issues: only how they sync is picked. */
  github: Sync;
  md: { where: 'repo' | 'machine'; path: string; file?: { name: string; content: string; tasks: number; titles: string[] } };
}

export const freshTaskDraft = (): TaskDraft => ({
  kind: undefined,
  jira: { key: '', jql: '', sync: 'auto', everyMin: 15, importNow: true },
  github: { sync: 'auto', everyMin: 15, importNow: true },
  md: { where: 'repo', path: 'BACKLOG.md' },
});

/** The project's saved source back as a draft, for its settings' Task source page; null: none yet, so Define later. */
export function taskDraftOf(s: TaskSource | null): TaskDraft {
  const d = freshTaskDraft();
  if (s?.kind === 'jira') return { ...d, kind: 'jira', jira: { key: s.label, jql: s.jql, sync: s.sync, everyMin: s.everyMin, importNow: false } };
  if (s?.kind === 'github') return { ...d, kind: 'github', github: { sync: s.sync, everyMin: s.everyMin, importNow: false } };
  // A file from this machine can't be read again from here: the page asks for it, and its line names it.
  if (s?.kind === 'markdown') return { ...d, kind: 'markdown', md: s.fromMachine ? { ...d.md, where: 'machine' } : { where: 'repo', path: s.label } };
  return { ...d, kind: 'later' };
}

export const defaultJql = (key: string) => `project = ${key} AND statusCategory != Done`;

/** The Jira project named like the repo, if there is one. */
export const jiraGuess = (projects: { key: string; name: string }[], repoName: string) =>
  projects.find((p) => slugify(p.name) === slugify(repoName));

export const mdPathProblem = (path: string) => (MD_PATH.test(path) ? '' : 'a path inside the repo ending in .md, like BACKLOG.md or docs/backlog.md');

/** What Jira said of the query: `empty` matches no issues, which is allowed. */
export type JqlState = 'ok' | 'checking' | 'bad' | 'empty';

/** Whether the repo's GitHub issues can be read: `ok`, gh is not logged in (`signed-out`), or the repo is not on GitHub (`local`). */
export type GithubState = 'ok' | 'signed-out' | 'local';

/**
 * Why Continue waits (the footer hint), or `''` when it may go. `repoFiles` undefined: the repo's file list is still
 * loading, or failed (`repoFilesFailed`); `repoFilesPartial`: GitHub cut it short, so a path not in it may still be there.
 */
export function tasksProblem(
  d: TaskDraft,
  x: { jiraConnected: boolean; repoFiles?: string[]; repoFilesFailed?: boolean; repoFilesPartial?: boolean; jql: JqlState; github?: GithubState },
): string {
  if (!d.kind) return 'pick one';
  if (d.kind === 'github' && x.github !== 'ok') return x.github === 'local' ? 'this repo is not on GitHub' : 'the GitHub CLI is not logged in';
  if (d.kind === 'jira') {
    if (!x.jiraConnected) return 'Jira is not connected any more';
    if (!d.jira.key) return 'pick a Jira project';
    if (x.jql === 'checking') return 'asking Jira…';
    if (x.jql === 'bad' || !d.jira.jql.trim()) return 'fix the query';
  }
  if (d.kind === 'markdown') {
    if (d.md.where === 'repo') {
      if (mdPathProblem(d.md.path)) return 'pick a file that is in the repo';
      if (!x.repoFiles) return x.repoFilesFailed ? 'the repo’s files could not be listed: pick a file on this machine' : 'listing the repo’s files…';
      if (!x.repoFiles.includes(d.md.path) && !x.repoFilesPartial) return 'pick a file that is in the repo';
    } else if (!d.md.file) return 'choose a file';
  }
  return '';
}

/** The draft as the clone takes it; call it once `tasksProblem` is `''`. */
export function toChoice(d: TaskDraft): TaskChoice {
  if (d.kind === 'jira') return { kind: 'jira', jiraProject: d.jira.key, jql: d.jira.jql, sync: d.jira.sync, everyMin: d.jira.everyMin, importNow: d.jira.importNow };
  if (d.kind === 'github') return { kind: 'github', ...d.github };
  if (d.kind === 'markdown') return d.md.where === 'repo' || !d.md.file ? { kind: 'markdown', path: d.md.path } : { kind: 'markdown', fileName: d.md.file.name, content: d.md.file.content };
  return { kind: 'later' };
}

/** The pick, as the wizard's rail shows it. */
export const railText = (d: TaskDraft) => (d.kind === 'jira' ? `Jira · ${d.jira.key}` : d.kind === 'github' ? 'GitHub Issues' : d.kind === 'markdown' ? (d.md.where === 'repo' ? d.md.path : (d.md.file?.name ?? '')) : 'later');
