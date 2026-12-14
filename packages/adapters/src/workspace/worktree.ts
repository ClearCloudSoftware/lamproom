import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { TaskRef, Workspace } from '@lamproom/core';
import { hostGit, repoGitDirs } from './host-git.ts';

/** A task id that is safe as a folder name and in a branch name. */
export const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** git in `cwd`, in the repo at `repo`, through `hostGit`; a refusal is a failure with its reason. */
function git(repo: string, cwd: string, ...args: string[]): { ok: boolean; out: string; err: string } {
  const r = hostGit(repo, cwd, args);
  if ('refused' in r) return { ok: false, out: '', err: r.refused };
  return { ok: !r.error && r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr || r.error?.message || '').trim() };
}

/**
 * Adds `.lamproom/` to the local exclude file of the repo at `repo`, so `git add -A` leaves Lamproom's folder
 * alone. Linked worktrees share the repository's exclude file, so one line covers them all.
 */
export function excludeLamproom(repo: string): void {
  const dirs = repoGitDirs(repo, repo);
  if ('error' in dirs) return;
  const file = join(dirs.gitDir, 'info', 'exclude');
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // no exclude file yet
  }
  if (text.split('\n').some((l) => l.trim() === '.lamproom/')) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}.lamproom/\n`);
  } catch {
    // best effort: lr-run-flow's uncommitted-changes check leaves .lamproom/ out anyway
  }
}

/**
 * One git worktree per task: `<repo>/.lamproom/worktrees/task-<id>` on branch `lr/task-<id>`, cut from the
 * repo's current HEAD, or another task's branch with `create`'s `from`. `repo` is the repository's top folder. See docs/Lamproom/Workspaces/Workspace Naming.md.
 * `making` is told the worktree's path just before git makes the branch and the worktree, which can take a while; never for one picked up as it is.
 */
export function worktreeWorkspace(repo: string, making?: (path: string) => void): Workspace {
  const at = (task: TaskRef) => {
    if (!TASK_ID.test(task.id)) throw new Error(`task id ${JSON.stringify(task.id)}: use letters, digits, - and _, starting with a letter or digit`);
    return { path: join(repo, '.lamproom', 'worktrees', `task-${task.id}`), branch: `lr/task-${task.id}` };
  };
  const hasBranch = (branch: string) => git(repo, repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).ok;
  return {
    id: 'worktree',
    async create(task, opts) {
      const { path, branch } = at(task);
      if (opts?.from === task.id) throw new Error(`task ${task.id} cannot build on itself`); // even when the workspace exists
      const folder = existsSync(path);
      const reused = !folder && hasBranch(branch); // removed before, branch kept: pick the task's work up again
      // A new branch may start at another task's branch (stacked), checked before anything is written. A workspace that exists keeps its own start.
      const from = folder || reused ? undefined : opts?.from;
      if (from !== undefined) {
        if (!TASK_ID.test(from)) throw new Error(`--from ${JSON.stringify(from)}: use letters, digits, - and _, starting with a letter or digit`);
        if (!git(repo, repo, 'show-ref', '--verify', '--quiet', `refs/heads/lr/task-${from}`).ok) throw new Error(`task ${from} has no branch lr/task-${from} to build on`);
      }
      excludeLamproom(repo); // before the folder appears, so the repo's `git status` never lists it
      if (folder) {
        // A plain folder inside the repo would answer for the repo itself: it must be a worktree git made here.
        const dirs = repoGitDirs(repo, path);
        if ('error' in dirs) throw new Error(dirs.noRepo ? `${path} exists but is not a git worktree; move it away` : dirs.error);
        if (dirs.workTree !== realpathSync(path)) throw new Error(`${path} exists but is not a git worktree; move it away`);
        const head = git(repo, path, 'rev-parse', '--abbrev-ref', 'HEAD').out;
        if (head !== branch) throw new Error(`${path} is on ${head || 'no branch'}, not ${branch}; switch it back`);
        // `git worktree add` writes <gitdir>/locked until its checkout is done: a retry while a given-up start's git still
        // checks out must not run in a half-made folder. Only that the file is there: git writes its text in the user's language.
        if (existsSync(join(dirs.gitDir, 'locked'))) throw new Error(`${path} is locked: git may still be making it, or someone ran git worktree lock on it; wait for that git to finish, or run git worktree unlock ${path}`);
        return { path, branch, reused: true };
      }
      git(repo, repo, 'worktree', 'prune'); // a worktree folder deleted by hand stays registered until pruned
      making?.(path);
      if (!reused) {
        // The branch first, on its own and writing no config, so a failed cut made nothing: a branch there by now is another create's, and this one deletes nothing.
        // The other task's branch by its full name: a tag called lr/task-<from> makes the short one ambiguous.
        const cut = git(repo, repo, 'branch', '--no-track', branch, ...(from === undefined ? [] : [`refs/heads/lr/task-${from}`]));
        if (!cut.ok) throw new Error(`git branch: ${cut.err}`);
      }
      // The other task's branch is the upstream, which is where the stack lives; then the worktree.
      const up = from === undefined ? undefined : git(repo, repo, 'branch', `--set-upstream-to=refs/heads/lr/task-${from}`, branch);
      const add = up?.ok === false ? undefined : git(repo, repo, 'worktree', 'add', '--quiet', path, branch);
      if (!add?.ok) {
        // Only a branch this call made: a retry would take it for the task's earlier work.
        if (!reused) git(repo, repo, 'branch', '-D', branch);
        throw new Error(add ? `git worktree add: ${add.err}` : `git branch --set-upstream-to: ${up!.err}`);
      }
      return { path, branch, reused };
    },
    async destroy(task, opts) {
      const { path, branch } = at(task);
      const folder = existsSync(path);
      if (!folder && !hasBranch(branch)) throw new Error(`task ${task.id} has no workspace`);
      if (folder) {
        // git checks the worktree's .git points back before it removes it, and refuses one holding submodules.
        const rm = git(repo, repo, 'worktree', 'remove', ...(opts?.force ? ['--force'] : []), path);
        if (!rm.ok) throw new Error(`git worktree remove: ${rm.err}${opts?.force ? '' : '; commit the changes, or pass --force to throw them away'}`);
      }
      // `-d`, never `-D`: a branch with commits not merged into HEAD is the task's work, and stays.
      if (hasBranch(branch) && !git(repo, repo, 'branch', '-d', branch).ok) return { branchKept: branch };
      return {};
    },
  };
}
