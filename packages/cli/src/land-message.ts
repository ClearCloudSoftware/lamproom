/** The default commit message for landing a task: no Node imports, so the land page (a client component) can use it too. */
import type { Review } from './workspace-git.ts';

export function landMessage(r: Pick<Review, 'commits'> & { row: Pick<Review['row'], 'id'> }): string {
  return [`Land ${r.row.id}`, '', ...[...r.commits].reverse().map((c) => `- ${c.subject}`), '', `Lamproom-Task: ${r.row.id}`].join('\n');
}
