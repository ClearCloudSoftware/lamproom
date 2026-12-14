import type { PrResult } from '../api.ts';

/** The route's limits for a pull request's title and description. */
export const TITLE_MAX = 256;
export { BODY_MAX } from '../../../packages/cli/src/land-message.ts';

/**
 * The server's `.github/` refusal ends with the files it lists (the command line prints that sentence whole); the page
 * lists them under it, so it drops them here. Left as it is when its list is not the end of the sentence.
 */
export function withoutFiles(error: string, files: string[] | undefined): string {
  const list = files?.join(', ');
  const at = list ? error.lastIndexOf(`: ${list}`) : -1;
  if (!files || at < 0) return error;
  const more = error.slice(at + 2 + list!.length); // ", and N more" when the server listed only the first 20
  return `${error.slice(0, at)}:${more ? ` the first ${files.length} are listed below${more}` : ''}`;
}

/**
 * Whether the `.github/` tick counts for the next push. It counts for the one answer it was given on: `ticked` is that
 * answer (the refusal that listed the files), and any later answer, success or refusal, is a different object, so the
 * tick is gone and a push that changes `.github/` is refused and asked about again.
 */
export const consented = (answer: PrResult | undefined, ticked: PrResult | undefined): boolean => !!answer && !answer.ok && !!answer.githubFiles?.length && ticked === answer;
