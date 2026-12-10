/**
 * The commands the Land page prints for a person to run by hand. Every path and name goes through `shown`, the CLI's own
 * quoting: a file name is chosen by the task's agent, so a name like `$(…)` must not run when it is pasted.
 */
import { shown } from '../../../packages/cli/src/page-shared.ts';
import type { Review } from '../api.ts';

type Where = Pick<Review, 'repo'> & { row: Pick<Review['row'], 'branch' | 'on'> };

/** The command that shows one file's diff, in a commit (`sha`) or on the whole branch, as the page prints it. */
export const fileCommand = (r: Where, sha: string | undefined, path: string) =>
  `$ git -C ${shown(r.repo.root)} ${sha ? `show ${shown(sha)}` : `diff ${shown(r.repo.base)}...${shown(r.row.branch)}`} -- ${shown(path)}`;

/**
 * Where a pull request for this task goes: the base, and for a stacked task also its parent's branch, which it goes into
 * while the parent's own pull request is open (only GitHub can say whether it is, so the page names both).
 */
export const prTarget = (r: Where) => (r.row.on ? `${r.row.on} while its pull request is open, otherwise ${r.repo.base}` : r.repo.base);

/** The two commands `openPullRequest` runs, as a person would type them. `<owner/repo>` is the project's GitHub repo. */
export const prCommands = (r: Where) => {
  const branch = shown(r.row.branch);
  return [
    `git -C ${shown(r.repo.root)} push --no-verify --no-recurse-submodules --force-with-lease --force-if-includes origin refs/heads/${branch}:refs/heads/${branch}`,
    `gh pr create --repo <owner/repo> --base ${r.row.on ? `<${shown(r.row.on)} while its pull request is open, otherwise ${shown(r.repo.base)}>` : shown(r.repo.base)} --head ${branch} --title <title> --body-file <body> --draft`,
  ];
};

/** The command that deletes a branch Clean up kept because it holds commits the base lacks; from any folder. */
export const deleteBranchCommand = (root: string, branch: string) => `git -C ${shown(root)} branch -D ${shown(branch)}`;
