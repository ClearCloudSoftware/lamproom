import { shown } from '../../../packages/cli/src/page-shared.ts';

/** What a Land or pull-request page offers for a branch that may need Update, from the refusals it was given (see `preflight` in `packages/cli/src/workspace-git.ts`). */
export interface UpdateOffer {
  /** The Update button: its words, and every command a person would type for the same thing (Update also takes the task off the stack, which is a second command). */
  update?: { label: string; commands: string[] };
  /** Why Update isn't offered though it would be: the workspace isn't idle and clean, or has no folder. */
  blocked?: string;
  /** A stacked task whose parent has not landed: land that one first (`id` opens its Land page). */
  landFirst?: { branch: string; id: string };
  /** A caution to print beside the button. */
  note?: string;
}

const TASK = String.raw`(lr/task-[A-Za-z0-9][\w-]*)`;
const WHERE = "<the commit above which this task's own commits start>";

/** Why Update would be refused for a workspace in this state (`updateFromBase`); undefined when it can run. */
const refusal = (state: string): string | undefined =>
  state === 'branch-only'
    ? "Update needs the workspace's folder, which was removed: start a run with this task id to bring it back"
    : state === 'running' || state === 'dirty' || state === 'broken'
      ? `Update needs the workspace idle and clean, and it is ${state === 'dirty' ? 'holding uncommitted work' : state}`
      : undefined;

/**
 * `texts`: the failing checks of a dry run, or the pull request's refusal. `on`: the task branch this one builds on.
 * `conflicts`: the dry run says landing would conflict. `state`: the workspace's state. Update is what the refusal asks for
 * ("update this branch first") or a conflict; its label and commands say what it does for this branch:
 * onto the parent while the parent is open, the branch's own commits onto the base (and off the stack) once the parent has
 * landed or is gone, and otherwise from the base. Nothing is offered for a parent that has not landed unless the branch also conflicts.
 */
export function updateOffer({ texts, on, conflicts, base, path, branch, state = 'unmerged' }: { texts: string[]; on?: string; conflicts: boolean; base: string; path: string; branch: string; state?: string }): UpdateOffer {
  const text = texts.join('; ');
  const landed = new RegExp(`${TASK} landed; update this branch first`).test(text);
  const gone = new RegExp(`${TASK} is gone; update this branch first`).test(text);
  const waits = new RegExp(`builds on ${TASK}, which hasn't landed; land it first`).exec(text)?.[1];
  const landFirst = waits ? { branch: waits, id: waits.slice('lr/task-'.length) } : undefined;
  const why = refusal(state);
  const offer = (label: string, commands: string[], note?: string): UpdateOffer =>
    why ? { blocked: why, ...(landFirst && { landFirst }) } : { update: { label, commands }, ...(landFirst && { landFirst }), ...(note && { note }) };
  const [p, b] = [shown(path), shown(branch)];
  const off = `git -C ${p} branch --unset-upstream ${b}`;
  if (landed) return offer(`Update: replay this task's own commits onto ${base}`, [`git -C ${p} rebase --onto ${shown(base)} ${WHERE}`, off]);
  if (gone) return offer(`Update: replay the branch onto ${base}`, [`git -C ${p} rebase ${shown(base)}`, off]);
  if (!conflicts) return landFirst ? { landFirst } : {};
  if (on && waits) {
    const note = `This brings in ${on}'s new commits. It does not fix a conflict that comes from ${base} moving: land ${landFirst!.id} first, then update this branch.`;
    return offer(`Update the branch onto ${on}`, [`git -C ${p} rebase --onto ${shown(on)} ${WHERE}`], note);
  }
  return offer(`Update the branch from ${base}`, [`git -C ${p} rebase ${shown(base)}`]);
}
