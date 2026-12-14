/**
 * POST /api/import/jira?project=<id>
 *
 * Kicks off a Jira import for the named project and returns `{ importId }`
 * immediately (see startJiraIntake). The UI then polls
 * GET /api/imports/<id> until `state !== 'running'`.
 */

import { z } from 'zod';
import { startJiraIntake } from '../../jira/intake.ts';
import { readJiraSettings } from '../../../../packages/cli/src/jira-import.ts';
import { dataDir, refused } from '../../flows/local.ts';

const Query = z.object({ project: z.string().min(1), jql: z.string().optional() });

export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;

  const url = new URL(request.url);
  const parsed = Query.safeParse({
    project: url.searchParams.get('project'),
    jql: url.searchParams.get('jql') ?? undefined,
  });
  if (!parsed.success) {
    return Response.json({ error: 'missing ?project=<id>' }, { status: 400 });
  }

  const jql = parsed.data.jql?.trim() || readJiraSettings(dataDir()).defaultJql || '';
  const r = await startJiraIntake(parsed.data.project, jql);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  return Response.json({ importId: r.importId, reused: r.reused });
}
