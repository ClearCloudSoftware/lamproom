/**
 * GET /api/jira/preview?jql=...&limit=10
 *
 * Constructs a JiraTaskSource, calls fetch() for one page, returns the
 * normalized tasks for the UI preview table. Nothing writes to disk except
 * a refreshed OAuth token (when refresh fires).
 *
 * The caller may pass `?jql=` to override the saved default JQL; omit it
 * to use the operator's stored default.
 */

import {
  JiraCredentialMissingError,
  JiraTaskSource,
  McpClient,
  redactJiraTokens,
} from '../../../../packages/adapters/src/index.ts';
import { buildJiraTransport, collectJiraTokens, ensureFreshCredential, makeRefreshOAuthFn, readJiraSettings, refreshFailure, resolveClientSecret, staticResolver } from '../../../../packages/cli/src/jira-import.ts';
import { dataDir, refused } from '../../flows/local.ts';

export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;

  const settings = readJiraSettings(dataDir());
  if (settings.credential === undefined) {
    return Response.json({ error: 'no credentials configured' }, { status: 400 });
  }

  const url = new URL(request.url);
  const jql = (url.searchParams.get('jql') ?? '').trim();
  const limitRaw = url.searchParams.get('limit');
  const pageSize = limitRaw !== null ? Math.max(1, Math.min(50, Number(limitRaw) || 10)) : 10;
  const defaultJql = jql !== '' ? jql : settings.defaultJql ?? '';
  if (defaultJql === '') {
    return Response.json({ error: 'no JQL provided and no default saved' }, { status: 400 });
  }

  // Refresh OAuth BEFORE building the transport — the REST transport bakes
  // the bearer at construction, so a stale access token would 401 even
  // though the source itself has a working refresh function.
  let cred: typeof settings.credential;
  let currentSettings = settings;
  try {
    const r = await ensureFreshCredential(dataDir(), settings);
    cred = r.cred;
    currentSettings = r.settings;
  } catch (err) {
    return Response.json({ error: refreshFailure(err, settings) }, { status: 401 }); // a fixed text: Atlassian's answer can echo the client secret
  }
  if (cred === undefined) {
    return Response.json({ error: 'no credentials configured' }, { status: 400 });
  }
  // A saved address or site id the transport refuses is the request's problem, as on the import route: 400, nothing sent.
  let transport: ReturnType<typeof buildJiraTransport>;
  try {
    transport = buildJiraTransport(cred);
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
  try {
    const mcpClient = new McpClient(transport);
    const src = new JiraTaskSource({
      resolver: staticResolver(cred),
      defaultJql,
      mcpClient,
      refreshOAuthFn: makeRefreshOAuthFn(dataDir(), currentSettings),
    });
    const result = await src.fetch({ pageSize });
    return Response.json({ tasks: result.tasks, nextCursor: result.nextCursor, usage: result.usage });
  } catch (err) {
    if (err instanceof JiraCredentialMissingError) {
      return Response.json({ error: 'credentials missing' }, { status: 401 });
    }
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: redactJiraTokens(message, ...collectJiraTokens(cred), resolveClientSecret(currentSettings)) }, { status: 502 });
  }
}
