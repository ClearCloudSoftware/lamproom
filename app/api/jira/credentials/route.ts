/**
 * POST /api/jira/credentials
 *
 * Save the API-token credential (the Basic-auth path). The rules (the site must be
 * https://<site>.atlassian.net, a valid email, a token) live in `saveApiToken`, shared with
 * `lr-import jira-login`. Returns the same shape as /api/jira/auth/status.
 */

import { saveApiToken } from '../../../../packages/cli/src/jira.ts';
import { body, dataDir, refused } from '../../flows/local.ts';

export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;
  const saved = saveApiToken(dataDir(), await body(request));
  if (!saved.ok) return Response.json({ error: saved.error }, { status: saved.status });
  return Response.json(saved.value);
}
