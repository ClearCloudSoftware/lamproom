/** GET /api/jira/projects — the connected Jira site's projects, for the project picker. */

import { jiraProjects, redactJiraTokens } from '../../../../packages/adapters/src/index.ts';
import { collectJiraTokens, ensureFreshCredential, readJiraSettings, resolveClientSecret, restOptionsOf } from '../../../../packages/cli/src/jira-import.ts';
import { dataDir, refused } from '../../flows/local.ts';

export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;

  const settings = readJiraSettings(dataDir());
  if (settings.credential === undefined) {
    return Response.json({ error: 'Jira is not connected' }, { status: 400 });
  }
  let cred = settings.credential;
  try {
    cred = (await ensureFreshCredential(dataDir(), settings)).cred;
    return Response.json({ projects: await jiraProjects(restOptionsOf(cred)) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: redactJiraTokens(message, ...collectJiraTokens(cred), resolveClientSecret(settings)) }, { status: 502 });
  }
}
