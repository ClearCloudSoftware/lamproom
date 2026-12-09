/**
 * A comment on the Jira issue of each Jira card of a task, when its workspace lands or its pull request opens. The
 * comment is a courtesy: whatever goes wrong (no connection, no right to comment, a timeout) comes back as a note
 * and never throws, so the land or the pull request stands. A note holds no token and no response body.
 */
import { redactJiraTokens, type McpTransport } from '@lamproom/adapters';
import { printableLine } from './ask/terminal.ts';
import { buildJiraTransport, collectJiraTokens, ensureFreshCredential, readJiraSettings } from './jira-import.ts';
import type { JiraCredential } from './jira.ts';
import type { TaskRow } from './schema.ts';

/** Tests give their own transport and timeout: they never reach Jira. */
export interface CommentDeps {
  transport?: (cred: JiraCredential) => McpTransport;
  timeoutMs?: number;
}

/** The Jira issue keys of `cards`: only a card imported from Jira has one. */
const issueKeys = (cards: TaskRow[]): string[] => [...new Set(cards.flatMap((c) => (typeof c.extras.issueKey === 'string' && c.extras.issueKey !== '' ? [c.extras.issueKey] : [])))];

/** Adds `text` (then `url`, as a link, when given) as a comment on each Jira issue of `cards`; the notes of the comments that could not be made. */
export async function commentOnJira(dataDir: string, cards: TaskRow[], text: string, url?: string, deps: CommentDeps = {}): Promise<string[]> {
  const keys = issueKeys(cards);
  if (keys.length === 0) return [];
  const settings = readJiraSettings(dataDir);
  const secrets: Array<string | undefined> = [settings.oauthClientSecret, ...(settings.credential ? collectJiraTokens(settings.credential) : [])];
  const note = (key: string, why: string) => printableLine(`Jira ${key} was not commented on: ${redactJiraTokens(why, ...secrets).slice(0, 200)}`);
  if (settings.credential === undefined) return keys.map((k) => note(k, 'Jira is not connected'));

  const signal = AbortSignal.timeout(deps.timeoutMs ?? 10_000);
  const timedOut = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('Jira did not answer in time')), { once: true }));
  const transport = (async () => {
    const { cred } = await ensureFreshCredential(dataDir, settings);
    secrets.push(...collectJiraTokens(cred));
    return (deps.transport ?? buildJiraTransport)(cred);
  })();
  transport.catch(() => {}); // each key below reports it; this stops it counting as unhandled when the timeout wins
  const notes = await Promise.all(
    keys.map(async (key) => {
      try {
        await Promise.race([timedOut, transport.then((t) => t.callTool('addCommentToJiraIssue', { issueKey: key, text, ...(url !== undefined && { url }) }, signal))]);
        return undefined;
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 401 || status === 403) return note(key, `Jira refused (${status}). Connect Jira again to allow comments (OAuth), or check that the Jira user may comment (API token)`);
        return note(key, (e as Error).message);
      }
    }),
  );
  return notes.filter((n): n is string => n !== undefined);
}
