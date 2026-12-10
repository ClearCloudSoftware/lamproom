/** What the app's pages and the `lr-` commands both need, with no Node imports so a client page can load it. */
import { q } from './knowledge.ts';

/** A path or name as a printed command shows it: quoted only when the shell would split or expand it. */
export const shown = (s: string) => (/^[\w./-]+$/.test(s) ? s : q(s));

/** The command that deletes a branch Clean up kept because it holds commits the base lacks; from any folder. */
export const deleteBranchCommand = (root: string, branch: string) => `git -C ${shown(root)} branch -D ${shown(branch)}`;

/** Where `diffOf` cuts one file's patch, in lines; the page says "cut at N lines" from the same number. */
export const CUT = 3000;
