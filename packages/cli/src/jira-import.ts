/**
 * The Jira helpers the app's routes (/api/jira/preview, /api/import/jira) and `lr-import jira` share: which transport
 * to use (REST today), which fields of a credential are secrets to redact, and how to refresh an OAuth credential and
 * save the result to `jira.json` in `dataDir`.
 */
import { ATLASSIAN_CLIENT_ID, JiraTaskSource, McpClient, redactJiraTokens, refreshIfNeeded, restTransport, type McpTransport } from '@lamproom/adapters';
import { jiraSiteUrl, readJira, writeJira, type JiraCredential, type JiraSettings } from './jira.ts';

export function buildJiraTransport(cred: JiraCredential): McpTransport {
  if (cred.kind === 'atlassian_oauth') {
    return restTransport({ cloudId: cred.cloudId, authorization: `Bearer ${cred.accessToken}` });
  }
  // The token is sent to this address, so a saved one that is not https://<site>.atlassian.net is refused, not used.
  const site = jiraSiteUrl(cred.baseUrl);
  if (site === undefined) throw new Error('the saved Jira address is not https://<site>.atlassian.net; save the credentials again');
  const basic = Buffer.from(`${cred.email}:${cred.token}`).toString('base64');
  return restTransport({ cloudId: site, authorization: `Basic ${basic}` });
}

/**
 * Pre-flight OAuth refresh. The adapter's own `maybeRefresh` runs INSIDE `fetch()`, but by then the REST transport has
 * already been built with the (possibly stale) bearer baked in. So we refresh here, before the transport goes out, and
 * save the result to `jira.json` for next time. API-token credentials are returned unchanged (no refresh story).
 */
export async function ensureFreshCredential(dataDir: string, settings: JiraSettings): Promise<{ cred: JiraCredential; settings: JiraSettings }> {
  const cred = settings.credential;
  if (cred === undefined) throw new Error('ensureFreshCredential: no credential configured');
  if (cred.kind !== 'atlassian_oauth') return { cred, settings };
  const refreshed = await refreshIfNeeded(cred, ATLASSIAN_CLIENT_ID, new Date(), fetch, resolveClientSecret(settings));
  if (refreshed === cred) return { cred, settings };
  const nextSettings = { ...settings, credential: refreshed };
  writeJira(dataDir, nextSettings);
  return { cred: refreshed, settings: nextSettings };
}

export function collectJiraTokens(cred: JiraCredential): Array<string | undefined> {
  if (cred.kind === 'atlassian_oauth') return [cred.accessToken, cred.refreshToken];
  return [cred.token];
}

export function makeRefreshOAuthFn(dataDir: string, settings: JiraSettings) {
  return async (c: Extract<JiraCredential, { kind: 'atlassian_oauth' }>) => {
    const refreshed = await refreshIfNeeded(c, ATLASSIAN_CLIENT_ID, new Date(), fetch, resolveClientSecret(settings));
    writeJira(dataDir, { ...settings, credential: refreshed });
    return refreshed;
  };
}

/** Secret stored in jira.json wins; `.env.local` is the legacy fallback. */
function resolveClientSecret(settings: JiraSettings): string | undefined {
  const stored = settings.oauthClientSecret;
  if (stored !== undefined && stored.trim() !== '') return stored.trim();
  const env = process.env['ATLASSIAN_CLIENT_SECRET'];
  if (env !== undefined && env.trim() !== '') return env.trim();
  return undefined;
}

/** A `SourceCredentialResolver` that always returns the stored credential. */
export function staticResolver(cred: JiraCredential) {
  return { resolve: async () => cred };
}

export function readJiraSettings(dataDir: string): JiraSettings {
  return readJira(dataDir);
}

/**
 * What an import needs from a fresh credential: the task source, and a redactor for error text (Jira's own errors can
 * quote a token). `transport` is for tests: they never reach Jira.
 */
export function jiraImportSource(dataDir: string, fresh: { cred: JiraCredential; settings: JiraSettings }, jql: string, transport?: (cred: JiraCredential) => McpTransport) {
  const source = new JiraTaskSource({
    resolver: staticResolver(fresh.cred),
    defaultJql: jql,
    mcpClient: new McpClient((transport ?? buildJiraTransport)(fresh.cred)),
    refreshOAuthFn: makeRefreshOAuthFn(dataDir, fresh.settings),
  });
  const tokens = collectJiraTokens(fresh.cred);
  return { source, redact: (message: string) => redactJiraTokens(message, ...tokens) };
}
