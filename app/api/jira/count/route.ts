/** GET /api/jira/count?jql=... — how many issues a JQL query matches. */

import { jiraCount, redactJiraTokens } from '../../../../packages/adapters/src/index.ts';
import { collectJiraTokens, ensureFreshCredential, readJiraSettings, resolveClientSecret, restOptionsOf } from '../../../../packages/cli/src/jira-import.ts';
import { dataDir, refused } from '../../flows/local.ts';

export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;

  const settings = readJiraSettings(dataDir());
  if (settings.credential === undefined) {
    return Response.json({ error: 'Jira is not connected' }, { status: 400 });
  }
  const jql = (new URL(request.url).searchParams.get('jql') ?? '').trim();
  if (jql === '') return Response.json({ error: 'no JQL provided' }, { status: 400 });

  let cred = settings.credential;
  try {
    cred = (await ensureFreshCredential(dataDir(), settings)).cred;
    const r = await jiraCount(restOptionsOf(cred), jql);
    return r.ok ? Response.json({ count: r.count }) : Response.json({ error: r.error }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: redactJiraTokens(message, ...collectJiraTokens(cred), resolveClientSecret(settings)) }, { status: 502 });
  }
}
