import type { PrResult } from '../api.ts';

/** The route's limits for a pull request's title and description. */
export const TITLE_MAX = 256;
export const BODY_MAX = 60_000;

/**
 * Whether the `.github/` tick counts for the next push. It counts for the one answer it was given on: `ticked` is that
 * answer (the refusal that listed the files), and any later answer, success or refusal, is a different object, so the
 * tick is gone and a push that changes `.github/` is refused and asked about again.
 */
export const consented = (answer: PrResult | undefined, ticked: PrResult | undefined): boolean => !!answer && !answer.ok && !!answer.githubFiles?.length && ticked === answer;
