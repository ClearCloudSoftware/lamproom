/**
 * A comment on the Jira issue of each Jira card of a task, when its workspace lands or its pull request opens. The
 * comment is a courtesy: whatever goes wrong (no connection, no right to comment, a timeout) comes back as a note
 * and never throws, so the land or the pull request stands. A note holds no token and no response body: a failed
 * token refresh is reported by a fixed text, whatever Atlassian answered.
 */
import { redactJiraTokens, type McpTransport } from '@lamproom/adapters';
import { printableLine } from './ask/terminal.ts';
import { buildJiraTransport, collectJiraTokens, ensureFreshCredential, oauthSecretMissing, readJiraSettings, resolveClientSecret } from './jira-import.ts';
import type { JiraCredential } from './jira.ts';
import type { TaskRow } from './schema.ts';

/** Tests give their own transport and timeout: they never reach Jira. */
export interface CommentDeps {
  transport?: (cred: JiraCredential) => McpTransport;
  timeoutMs?: number;
}

/** The site a connection reaches: an OAuth connection's cloud id, an API token's address. A card records it when it is imported. */
export const siteOf = (cred: JiraCredential): string => (cred.kind === 'atlassian_oauth' ? cred.cloudId : cred.baseUrl);

/** The Jira issues of `cards` (only a card imported from Jira has a key), each once, with the site it was imported from when it recorded one. */
function targets(cards: TaskRow[]): Array<{ key: string; site?: string }> {
  const seen = new Map<string, { key: string; site?: string }>();
  for (const c of cards) {
    const key = c.extras.issueKey;
    if (typeof key !== 'string' || key === '') continue;
    const site = typeof c.extras.site === 'string' && c.extras.site !== '' ? c.extras.site : undefined;
    seen.set(`${key}\n${site ?? ''}`, { key, ...(site !== undefined && { site }) });
  }
  return [...seen.values()];
}

/**
 * Adds `text` (then `url`, as a link, when given) as a comment on each Jira issue of `cards`; the notes of the
 * comments that could not be made. A card imported from another Jira site than the current connection's is skipped:
 * the same key there is another issue. A card imported before sites were recorded has none, and is commented on.
 */
export async function commentOnJira(dataDir: string, cards: TaskRow[], text: string, url?: string, deps: CommentDeps = {}): Promise<string[]> {
  const found = targets(cards);
  if (found.length === 0) return [];
  const settings = readJiraSettings(dataDir);
  const secrets: Array<string | undefined> = [resolveClientSecret(settings), ...(settings.credential ? collectJiraTokens(settings.credential) : [])];
  const note = (key: string, why: string, may = false) => printableLine(`Jira ${key} ${may ? 'may not have been' : 'was not'} commented on: ${redactJiraTokens(why, ...secrets).slice(0, 200)}`);
  if (settings.credential === undefined) return found.map((t) => note(t.key, 'Jira is not connected'));

  const here = siteOf(settings.credential);
  const notes: string[] = [];
  const send = found.filter((t) => {
    if (t.site === undefined || t.site === here) return true;
    notes.push(note(t.key, 'it was imported from another Jira site'));
    return false;
  });
  if (send.length === 0) return notes;

  const kind = settings.credential.kind;
  const signal = AbortSignal.timeout(deps.timeoutMs ?? 10_000);
  const late = new Error('Jira did not answer in time');
  const timedOut = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(late), { once: true }));
  // ponytail: the token refresh does not get the signal. The race above bounds the wait, and a refresh that Atlassian
  // already answered must finish and be saved, or the rotated refresh token is lost. So a hung token endpoint can keep
  // a terminal command alive until the HTTP client's own timeout; abort it too only if that ever matters.
  const transport = (async () => {
    let fresh;
    try {
      fresh = await ensureFreshCredential(dataDir, settings);
    } catch (e) {
      // Atlassian's answer is never quoted: it can echo what was sent, the client secret included.
      const status = /status (\d+)/.exec((e as Error).message)?.[1];
      const hint = oauthSecretMissing(settings) ? "; the OAuth client secret is not saved: save it on the app's Jira page" : '';
      throw new Error(`the Jira sign-in could not be refreshed${status ? ` (status ${status})` : ''}; connect Jira again${hint}`);
    }
    secrets.push(...collectJiraTokens(fresh.cred));
    return (deps.transport ?? buildJiraTransport)(fresh.cred);
  })();
  transport.catch(() => {}); // each key below reports it; this stops it counting as unhandled when the timeout wins
  const sent = await Promise.all(
    send.map(async ({ key }) => {
      try {
        await Promise.race([timedOut, transport.then((t) => t.callTool('addCommentToJiraIssue', { issueKey: key, text, ...(url !== undefined && { url }) }, signal))]);
        return undefined;
      } catch (e) {
        if (e === late) return note(key, late.message, true); // the comment may have reached Jira
        const status = (e as { status?: number }).status;
        if (status === 401 || status === 403) {
          if (kind === 'atlassian_oauth') return note(key, `Jira refused (${status}). Connect Jira again to allow comments; Lamproom's Atlassian app must allow write:jira-work`);
          return note(key, status === 401 ? 'Jira refused (401): the API token is wrong or revoked; save the API token again' : 'Jira refused (403): check that the Jira user may comment on this issue');
        }
        return note(key, (e as Error).message);
      }
    }),
  );
  return [...notes, ...sent.filter((n): n is string => n !== undefined)];
}
