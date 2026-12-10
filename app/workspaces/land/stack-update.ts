/** What a Land or pull-request page offers for a branch that may need Update, from the refusals it was given (see `preflight` in `packages/cli/src/workspace-git.ts`). */
export interface UpdateOffer {
  /** The Update button: its words, and the command a person would type for the same thing. */
  update?: { label: string; command: string };
  /** A stacked task whose parent has not landed: land that one first (`id` opens its Land page). */
  landFirst?: { branch: string; id: string };
}

const TASK = String.raw`(lr/task-[A-Za-z0-9][\w-]*)`;
const WHERE = '<the commit above which this task\'s own commits start>';

/**
 * `texts`: the failing checks of a dry run, or the pull request's refusal. `on`: the task branch this one builds on.
 * `conflicts`: the dry run says landing would conflict. Update is what the refusal asks for ("update this branch first")
 * or a conflict; its label and command say what it does for this branch:
 * onto the parent while the parent is open, the branch's own commits onto the base once the parent has landed or is gone,
 * and otherwise from the base. Nothing is offered for a parent that has not landed unless the branch also conflicts.
 */
export function updateOffer({ texts, on, conflicts, base, path }: { texts: string[]; on?: string; conflicts: boolean; base: string; path: string }): UpdateOffer {
  const text = texts.join('; ');
  const landed = new RegExp(`${TASK} landed; update this branch first`).test(text);
  const gone = new RegExp(`${TASK} is gone; update this branch first`).test(text);
  const waits = new RegExp(`builds on ${TASK}, which hasn't landed; land it first`).exec(text)?.[1];
  const landFirst = waits ? { branch: waits, id: waits.slice('lr/task-'.length) } : undefined;
  const offer = (label: string, command: string): UpdateOffer => ({ update: { label, command }, ...(landFirst && { landFirst }) });
  if (landed) return offer(`Update: replay this task's own commits onto ${base}`, `git -C ${path} rebase --onto ${base} ${WHERE}`);
  if (gone) return offer(`Update: replay the branch onto ${base}`, `git -C ${path} rebase ${base}`);
  if (!conflicts) return landFirst ? { landFirst } : {};
  if (on && waits) return offer(`Update the branch onto ${on}`, `git -C ${path} rebase --onto ${on} ${WHERE}`);
  return offer(`Update the branch from ${base}`, `git -C ${path} rebase ${base}`);
}
