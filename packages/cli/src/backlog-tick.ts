/**
 * What happens to a task's cards once its workspace is landed or has a pull request: the cards are done, and the box
 * of each card that came from a markdown backlog is ticked in the backlog file, so the file says what the board says.
 * The route (`app/api/workspaces/[id]/route.ts`) and `lr-workspace land` both call `afterLand`; a notes list comes
 * back for each to show. A skipped tick is a note, never a failure: the land and the pull request stand.
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { ALREADY_TICKED, hostGit, tickBoxOrWhy } from '@lamproom/adapters';
import { printableLine } from './ask/terminal.ts';
import { expandHome } from './config.ts';
import { findProject } from './isolation.ts';
import { type CommentDeps, updateJira } from './jira-comment.ts';
import { commitRepoFile, LITERAL_PATHSPECS } from './projects.ts';
import type { TaskRow } from './schema.ts';
import { finishWorkspaceTask, openDb, tasksOfWorkspace } from './storage.ts';
import type { Repo } from './workspace-git.ts';

/** The backlog file when a card has no `extras.path`. */
export const BACKLOG_FILE = 'BACKLOG.md';

/** Commits `file` (relative to the checkout) after its box was ticked; returns why it could not. */
export type Commit = (file: string, message: string) => string | undefined;

/**
 * Ticks the box of each markdown card in `cards`, in the checkout `dir` (the repo's own folder, or a task worktree) of
 * the repo at `root`, and commits each with `commit`. The file is the card's `extras.path`, or `BACKLOG.md` at the top
 * of `dir`; its real path must lie inside `dir`, and be a file git tracks, in UTF-8 (a file in another encoding would
 * be rewritten). Cards from another source (Jira) are left alone. `blocked(rel)`: why a file may not be ticked here.
 * A tick that is skipped says why in `notes`; a box that is ticked already (a re-push) is left without a word. One that cannot be committed is put back, in the file and in the index,
 * unless the file changed since. Every path goes to git as a literal pathspec: a file name can come from an agent.
 */
export function tickBacklog(cards: TaskRow[], root: string, dir: string, commit: Commit, blocked?: (rel: string) => string | undefined): string[] {
  const notes: string[] = [];
  for (const card of cards) {
    if (card.sourceId !== 'markdown') continue;
    const skip = (why: string) => notes.push(printableLine(`the backlog box for ${card.importKey} was not ticked: ${why}`));
    const from = typeof card.extras.path === 'string' && card.extras.path !== '' ? card.extras.path : BACKLOG_FILE;
    let file: string;
    let top: string;
    try {
      top = realpathSync.native(dir);
      file = realpathSync.native(isAbsolute(from) ? from : join(dir, from));
    } catch {
      skip(`${from} is not there`);
      continue;
    }
    if (!file.startsWith(top + sep)) {
      skip(`${from} is not inside ${dir}`);
      continue;
    }
    const rel = relative(top, file);
    const why = blocked?.(rel);
    if (why) {
      skip(why);
      continue;
    }
    const tracked = hostGit(root, dir, ['ls-files', '--error-unmatch', '--', rel], { env: LITERAL_PATHSPECS });
    if ('refused' in tracked || tracked.status !== 0) {
      skip(`${rel} is not tracked by git`);
      continue;
    }
    const before = readFileSync(file);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(before);
    } catch {
      skip(`${rel} is not UTF-8, and Lamproom will not rewrite it`);
      continue;
    }
    const ticked = tickBoxOrWhy(text, card.importKey, card.title);
    if ('why' in ticked) {
      if (ticked.why !== ALREADY_TICKED) skip(ticked.why); // a re-push finds it ticked: nothing to say
      continue;
    }
    const after = Buffer.from(ticked.text, 'utf8');
    writeFileSync(file, after);
    const failed = commit(rel, `backlog: tick ${card.importKey}`);
    if (failed !== undefined) {
      hostGit(root, dir, ['reset', '-q', '--', rel], { env: LITERAL_PATHSPECS }); // a failed commit can leave the tick staged
      if (readFileSync(file).equals(after)) writeFileSync(file, before); // not over a save the person made meanwhile
      skip(`${rel} could not be committed: ${failed}`);
    }
  }
  return notes;
}

/** `folder`'s project, and the cards linked to workspace `id`; nothing when the folder is no project's. */
export function workspaceCards(dataDir: string, folder: string, id: string) {
  const project = findProject(dataDir, expandHome(folder)); // the same way openRepo finds it
  if (!project) return undefined;
  const db = openDb(join(dataDir, 'lamproom.db'));
  return { db, project, cards: tasksOfWorkspace(db, project.id, id) };
}

/** The workspace's cards are done, with the pull request's address when given. A database error is logged: the land or the pull request stands. */
export function finishCards(dataDir: string, folder: string, id: string, pr?: string): void {
  try {
    const found = workspaceCards(dataDir, folder, id);
    if (found) finishWorkspaceTask(found.db, found.project.id, id, pr);
  } catch (e) {
    console.error(e);
  }
}

/**
 * After a land: the workspace's cards are done, then the box of each markdown card is ticked on the base, in the
 * repo's own checkout, one commit per card holding that file alone. A Jira card's issue moves to done and gets a
 * comment saying where the task landed, when `head` is the land's own commit (not a later tick's). Returns the notes of
 * what was skipped.
 */
export async function afterLand(dataDir: string, folder: string, id: string, repo: Repo, head?: string, jira?: CommentDeps): Promise<string[]> {
  finishCards(dataDir, folder, id);
  let found: ReturnType<typeof workspaceCards>;
  const notes: string[] = [];
  try {
    found = workspaceCards(dataDir, folder, id);
    if (!found) return [];
    notes.push(...tickBacklog(found.cards, repo.root, repo.root, (file, message) => commitRepoFile(repo.root, repo.base, file, message)));
  } catch (e) {
    console.error(e);
    notes.push(printableLine(`the backlog boxes were not ticked: ${(e as Error).message}`));
  }
  if (found && head) notes.push(...(await updateJira(dataDir, found.cards, { status: 'done', comment: { text: `Lamproom landed lr/task-${id} in ${repo.base} at ${head.slice(0, 7)}` } }, jira)));
  return notes;
}

/**
 * After a pull request opened: the workspace's cards are done, with its address, and a Jira card's issue moves to done
 * and gets a comment with it. A push to a pull request that was already open (`updated`) comments nothing. Returns the notes.
 */
export async function afterPullRequest(dataDir: string, folder: string, id: string, url: string, updated: boolean, jira?: CommentDeps): Promise<string[]> {
  finishCards(dataDir, folder, id, url);
  if (updated) return [];
  try {
    const found = workspaceCards(dataDir, folder, id);
    return found ? await updateJira(dataDir, found.cards, { status: 'done', comment: { text: 'Lamproom opened ', url } }, jira) : [];
  } catch (e) {
    console.error(e);
    return [printableLine(`the Jira comment was not made: ${(e as Error).message}`)];
  }
}
