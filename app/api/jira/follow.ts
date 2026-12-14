/**
 * A card's status change, written back to its Jira issue without holding up the request that made it: Start run,
 * a run that ended. Its notes (a status Jira lacks, no connection) go to the server's log. A move by hand on the board
 * waits instead, so the card can say what Jira did (the task PATCH route).
 */
import type { StatusId } from '../../../packages/core/src/board.ts';
import { updateJira } from '../../../packages/cli/src/jira-comment.ts';
import type { TaskRow } from '../../../packages/cli/src/schema.ts';
import { dataDir } from '../flows/local.ts';

export function followOnJira(cards: TaskRow[], status: StatusId): void {
  if (!cards.some((c) => c.sourceId === 'jira')) return;
  updateJira(dataDir(), cards, { status })
    .then((notes) => notes.forEach((n) => console.log(`-- jira: ${n}`)))
    .catch((e: unknown) => console.error(`-- jira: ${(e as Error).message}`));
}
