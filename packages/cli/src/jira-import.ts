/**
 * The Jira helpers the app's routes (/api/jira/*, /api/import/jira) and `lr-import jira` share: which transport
 * to use (REST today), which fields of a credential are secrets to redact, and how to refresh an OAuth credential and
 * save the result to `jira.json` in `dataDir`.
 */
import { ATLASSIAN_CLIENT_ID, JiraTaskSource, McpClient, redactJiraTokens, refreshIfNeeded, restTransport, type McpTransport, type RestTransportOptions } from '@lamproom/adapters';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { jiraSiteUrl, readJira, writeJira, type JiraCredential, type JiraSettings } from './jira.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where a credential's requests go and how they sign in; a saved address that is not Atlassian's is refused, never used. */
export function restOptionsOf(cred: JiraCredential): RestTransportOptions {
  if (cred.kind === 'atlassian_oauth') {
    // restTransport takes a cloudId that is not a UUID for a host, so a hand-edited jira.json could send the bearer there.
    if (!UUID.test(cred.cloudId)) throw new Error('the saved Jira cloud id is not an Atlassian site id; connect Jira again');
    return { cloudId: cred.cloudId, authorization: `Bearer ${cred.accessToken}` };
  }
  // The token is sent to this address, so a saved one that is not https://<site>.atlassian.net is refused, not used.
  const site = jiraSiteUrl(cred.baseUrl);
  if (site === undefined) throw new Error('the saved Jira address is not https://<site>.atlassian.net; save the credentials again');
  const basic = Buffer.from(`${cred.email}:${cred.token}`).toString('base64');
  return { cloudId: site, authorization: `Basic ${basic}` };
}

export function buildJiraTransport(cred: JiraCredential): McpTransport {
  return restTransport(restOptionsOf(cred));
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
  saveRefreshed(dataDir, cred, refreshed);
  return { cred: refreshed, settings: nextSettings };
}

/**
 * Saves a refreshed credential, unless the file no longer holds the one that was refreshed (same site, same OAuth refresh token):
 * a `jira-login`, or a save on the app's Jira page, made while the refresh ran stays. The file is read again here, so its
 * other settings are the current ones too. This import carries on with what it refreshed either way.
 */
function saveRefreshed(dataDir: string, old: Extract<JiraCredential, { kind: 'atlassian_oauth' }>, refreshed: JiraCredential): void {
  const now = readJira(dataDir);
  if (now.credential?.kind !== 'atlassian_oauth' || now.credential.cloudId !== old.cloudId || now.credential.refreshToken !== old.refreshToken) return;
  writeJira(dataDir, { ...now, credential: refreshed });
}

export function collectJiraTokens(cred: JiraCredential): Array<string | undefined> {
  if (cred.kind === 'atlassian_oauth') return [cred.accessToken, cred.refreshToken];
  return [cred.token];
}

export function makeRefreshOAuthFn(dataDir: string, settings: JiraSettings) {
  return async (c: Extract<JiraCredential, { kind: 'atlassian_oauth' }>) => {
    const refreshed = await refreshIfNeeded(c, ATLASSIAN_CLIENT_ID, new Date(), fetch, resolveClientSecret(settings));
    saveRefreshed(dataDir, c, refreshed);
    return refreshed;
  };
}

/** The `.env.local` a terminal command reads the client secret from (`secretFromEnvLocal`); the app's own server has it in its environment. */
let envLocal: string | undefined;

/**
 * Has `resolveClientSecret` fall back to `ATLASSIAN_CLIENT_SECRET` in the `.env.local` at `file`, where the app reads it,
 * so a terminal command refreshes an OAuth sign-in as the app does. The file is read only when a refresh asks, and only
 * that variable; it never goes into the environment, so no child process inherits it. `undefined` turns it off.
 */
export function secretFromEnvLocal(file: string | undefined): void {
  envLocal = file;
}

function envLocalSecret(): string | undefined {
  if (envLocal === undefined) return undefined;
  try {
    return parseEnv(readFileSync(envLocal, 'utf8')).ATLASSIAN_CLIENT_SECRET?.trim() || undefined;
  } catch {
    return undefined; // missing or unreadable: no secret
  }
}

/** Secret stored in jira.json wins, then `ATLASSIAN_CLIENT_SECRET` in the environment, then a terminal's `.env.local`. */
export function resolveClientSecret(settings: JiraSettings): string | undefined {
  const stored = settings.oauthClientSecret;
  if (stored !== undefined && stored.trim() !== '') return stored.trim();
  const env = process.env['ATLASSIAN_CLIENT_SECRET'];
  if (env !== undefined && env.trim() !== '') return env.trim();
  return envLocalSecret();
}

/**
 * Why `ensureFreshCredential` failed, as one line that quotes nothing Atlassian sent: its answer can echo what was
 * sent, the client secret included. Atlassian refused (its status), the refreshed sign-in could not be saved (the
 * file error's code), or Atlassian was not reached.
 */
export function refreshFailure(e: unknown, settings: JiraSettings): string {
  const message = e instanceof Error ? e.message : String(e);
  const status = /refresh failed with status (\d+)/.exec(message)?.[1];
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (status !== undefined) {
    const hint = oauthSecretMissing(settings) ? "; the OAuth client secret is not saved: save it on the app's Jira page" : '';
    return `the Jira sign-in could not be refreshed (status ${status}); connect Jira again${hint}`;
  }
  if (typeof code === 'string') return `the refreshed Jira sign-in could not be saved (${code}); check that Lamproom may write jira.json in its data folder`;
  // `fetch failed` carries no answer; anything else (an answer that isn't JSON, say) may quote one, so it isn't shown.
  return message === 'fetch failed' ? 'the Jira sign-in could not be refreshed: fetch failed' : 'the Jira sign-in could not be refreshed; connect Jira again';
}

/** True when an OAuth credential has no client secret to refresh with: none saved, and none in ATLASSIAN_CLIENT_SECRET. */
export const oauthSecretMissing = (settings: JiraSettings): boolean => settings.credential?.kind === 'atlassian_oauth' && resolveClientSecret(settings) === undefined;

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
