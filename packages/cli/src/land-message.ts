/** The default commit message for landing a task: no Node imports, so the land page (a client component) can use it too. */
import type { Review } from './workspace-git.ts';

export function landMessage(r: Pick<Review, 'commits'> & { row: Pick<Review['row'], 'id'> }): string {
  return [`Land ${r.row.id}`, '', ...[...r.commits].reverse().map((c) => `- ${c.subject}`), '', `Lamproom-Task: ${r.row.id}`].join('\n');
}

/** The route's limit for a pull request's description. */
export const BODY_MAX = 60_000;
/** The most of the review a pull request body takes, of the route's BODY_MAX. */
const REVIEW_MAX = 50_000;
const CUT = '(the description is cut here)';
/** The most commits a pull request body lists; a longer branch ends the list with "and N more". */
const COMMITS_MAX = 200;

/**
 * The default text for a pull request: its first line is the title (the first commit's subject), the rest is the body:
 * the commits, the run's `review` artifact if it has one (plain text, as the agent wrote it), then the task trailer.
 */
export function prMessage(r: Pick<Review, 'commits'> & { row: Pick<Review['row'], 'id'> }, review?: { text: string; cut: boolean }): string {
  const text = review?.text.trim();
  const subjects = [...r.commits].reverse().map((c) => `- ${c.subject}`);
  const trailer = `Lamproom-Task: ${r.row.id}`;
  let body = [
    ...subjects.slice(0, COMMITS_MAX),
    ...(subjects.length > COMMITS_MAX ? [`- and ${subjects.length - COMMITS_MAX} more`] : []),
    ...(text ? ['', text.slice(0, REVIEW_MAX), ...(review?.cut || text.length > REVIEW_MAX ? ['(the review is cut here)'] : [])] : []),
    '',
    trailer,
  ].join('\n');
  // Long commit subjects can still pass the limit: cut the text, and keep the trailer.
  if (body.length > BODY_MAX) body = `${body.slice(0, BODY_MAX - CUT.length - trailer.length - 3)}\n${CUT}\n\n${trailer}`;
  return `${r.commits.at(-1)?.subject ?? r.row.id}\n\n${body}`;
}
