/**
 * What Lamproom writes back to the Jira issue of each Jira card: its new status, when the card changes status (moved
 * on the board, started, its run ended, landed), and a comment when its workspace lands or its pull request opens.
 * Both are a courtesy: whatever goes wrong (no connection, no right to write, a status Jira lacks, a timeout) comes
 * back as a note and never throws, so the move, the land or the pull request stands. A note holds no token and no response body: a failed
 * token refresh is reported by a fixed text, whatever Atlassian answered.
 */
import { type JiraMoveResult, redactJiraTokens, type McpTransport } from '@lamproom/adapters';
import type { StatusId } from '@lamproom/core';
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

/** One thing done on each issue: `verb` names it in a note ("commented on"); `call` returns why it was not done, or nothing when it was. */
interface JiraOp {
  verb: string;
  /** What a 403 on an API token says the Jira user must be allowed to do, and what an OAuth reconnect allows. */
  may: string;
  allow: string;
  call: (t: McpTransport, key: string, signal: AbortSignal) => Promise<string | undefined>;
}

const commentOp = (text: string, url?: string): JiraOp => ({
  verb: 'commented on',
  may: 'comment on this issue',
  allow: 'comments',
  call: async (t, key, signal) => {
    await t.callTool('addCommentToJiraIssue', { issueKey: key, text, ...(url !== undefined && { url }) }, signal);
    return undefined;
  },
});

const moveOp = (status: StatusId): JiraOp => ({
  verb: `moved to ${status}`,
  may: 'move this issue',
  allow: 'status changes',
  call: async (t, key, signal) => {
    const r = await t.callTool('moveJiraIssueToStatus', { issueKey: key, status }, signal);
    const text = (r as { content?: Array<{ text?: string }> }).content?.[0]?.text;
    const answer = (text ? JSON.parse(text) : { moved: true }) as JiraMoveResult;
    if ('targets' in answer) {
      // Jira owns its workflow: a Jira admin adds each board status there by hand, with the same name (Task Types And Statuses).
      return `its workflow has no move to a status named ${status}${answer.targets.length ? ` (it can move to ${answer.targets.join(', ')})` : ''}; a Jira admin adds the board's statuses in Jira`;
    }
    return undefined;
  },
});

/**
 * What a card's status change or its work's end does to its Jira issue: moves it to the status of the same name, then
 * comments `comment` on it. Returns the notes of what was not done; never throws. A card imported from another Jira
 * site than the current connection's is skipped: the same key there is another issue. A card imported before sites
 * were recorded has none, and is updated.
 */
export async function updateJira(dataDir: string, cards: TaskRow[], what: { status?: StatusId; comment?: { text: string; url?: string } }, deps: CommentDeps = {}): Promise<string[]> {
  const ops = [...(what.status !== undefined ? [moveOp(what.status)] : []), ...(what.comment ? [commentOp(what.comment.text, what.comment.url)] : [])];
  const found = targets(cards);
  if (found.length === 0 || ops.length === 0) return [];
  const settings = readJiraSettings(dataDir);
  const secrets: Array<string | undefined> = [resolveClientSecret(settings), ...(settings.credential ? collectJiraTokens(settings.credential) : [])];
  const note = (key: string, verb: string, why: string, may = false) => printableLine(`Jira ${key} ${may ? 'may not have been' : 'was not'} ${verb}: ${redactJiraTokens(why, ...secrets).slice(0, 300)}`);
  const all = ops.map((o) => o.verb).join(' or ');
  if (settings.credential === undefined) return found.map((t) => note(t.key, all, 'Jira is not connected'));

  const here = siteOf(settings.credential);
  const notes: string[] = [];
  const send = found.filter((t) => {
    if (t.site === undefined || t.site === here) return true;
    notes.push(note(t.key, all, 'it was imported from another Jira site'));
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
      const status = /refresh failed with status (\d+)/.exec((e as Error).message)?.[1];
      const code = (e as NodeJS.ErrnoException).code;
      const hint = oauthSecretMissing(settings) ? "; the OAuth client secret is not saved: save it on the app's Jira page" : '';
      const why =
        status !== undefined ? `the Jira sign-in could not be refreshed (status ${status}); connect Jira again${hint}`
        : typeof code === 'string' ? `the refreshed Jira sign-in could not be saved (${code}); check that Lamproom may write jira.json in its data folder`
        : `the Jira sign-in could not be refreshed: ${(e as Error).message}`; // no answer came, so nothing of Atlassian's is quoted
      throw Object.assign(new Error(why), { refresh: true });
    }
    secrets.push(...collectJiraTokens(fresh.cred));
    return (deps.transport ?? buildJiraTransport)(fresh.cred);
  })();
  transport.catch(() => {}); // each key below reports it; this stops it counting as unhandled when the timeout wins
  const sent = await Promise.all(
    send.map(async ({ key }) => {
      const out: string[] = [];
      for (const op of ops) {
        try {
          const why = await Promise.race([timedOut, transport.then((t) => op.call(t, key, signal))]);
          if (why !== undefined) out.push(note(key, op.verb, why));
        } catch (e) {
          if (e === late) {
            out.push(note(key, op.verb, late.message, true)); // it may have reached Jira
            continue;
          }
          if ((e as { refresh?: true }).refresh) return [note(key, all, (e as Error).message)]; // one note: nothing was sent
          const status = (e as { status?: number }).status;
          if (status === 401 || status === 403) {
            if (kind === 'atlassian_oauth') out.push(note(key, op.verb, `Jira refused (${status}). Connect Jira again to allow ${op.allow}; Lamproom's Atlassian app must allow write:jira-work`));
            else out.push(note(key, op.verb, status === 401 ? 'Jira refused (401): the API token is wrong or revoked; save the API token again' : `Jira refused (403): check that the Jira user may ${op.may}`));
          } else out.push(note(key, op.verb, (e as Error).message));
        }
      }
      return out;
    }),
  );
  return [...notes, ...sent.flat()];
}

/** Adds `text` (then `url`, as a link, when given) as a comment on each Jira issue of `cards`; the notes of the comments that could not be made. */
export const commentOnJira = (dataDir: string, cards: TaskRow[], text: string, url?: string, deps: CommentDeps = {}) => updateJira(dataDir, cards, { comment: { text, url } }, deps);
