/**
 * Jira REST transport — implements McpTransport but calls the Jira Cloud REST
 * API instead of Atlassian's Rovo MCP server.
 *
 * Rovo MCP currently refuses third-party OAuth apps with
 * "We couldn't verify your access. Reconnecting and signing in again may
 * resolve this issue."  That channel is reserved for approved Rovo partner
 * apps. For now (personal Atlassian sites, Lamproom's own dev builds),
 * direct REST is the working path.
 *
 * The shape this transport serves is the SAME envelope Rovo would return:
 *   { content: [{ type: 'text', text: '<JSON string of search result>' }] }
 * so `JiraTaskSource` + `normalize.ts` see no difference. When Rovo opens up
 * to third parties, swap `restTransport` for `httpTransport`; search needs
 * nothing else.
 *
 * Three tools are implemented: `searchJiraIssuesUsingJql`, `addCommentToJiraIssue` and `moveJiraIssueToStatus`. Other
 * tools throw. The comment tool takes Lamproom's own arguments (`{ issueKey, text, url? }`, which this transport turns
 * into the ADF body), not those of Rovo's tool of the same name: `jira-comment.ts` (cli) would need to change with a
 * swap. `moveJiraIssueToStatus` (`{ issueKey, status }`) is Lamproom's own; Rovo has no such tool.
 */

import type { McpTransport, McpToolDescriptor } from '../../mcp/client.ts';

export interface RestTransportOptions {
  /** `cdcc7ae5-01a2-43f7-a1fa-83290443d4bb` style UUID for OAuth; or hostname/URL for API-token. */
  cloudId: string;
  /** Authorization header value — `Bearer <oauth>` or `Basic <base64(email:token)>`. */
  authorization: string;
  /** Fetch impl for tests. */
  fetchFn?: typeof fetch;
}

interface JiraSearchArgs {
  cloudId?: string;
  jql: string;
  maxResults?: number;
  nextPageToken?: string;
  fields?: string[];
}

/** A Jira issue key: the project's key, a dash, a number. Nothing in it can change the URL path. */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/i;
/** The only address the comment's link mark may point at: a GitHub pull request. */
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

interface JiraCommentArgs {
  issueKey: string;
  text: string;
  /** Appended to `text` as a link, when it is a GitHub pull request's address; plain text otherwise. */
  url?: string;
}

/**
 * When the operator stored a hostname (API-token path), hit the hostname directly.
 * When they stored a UUID (OAuth path), use Atlassian's gateway.
 */
/** What `moveJiraIssueToStatus` answers: moved; already there; or no transition to it, with where the issue can go. */
export type JiraMoveResult = { moved: true } | { moved: false; already: true } | { moved: false; targets: string[] };

/** A request's failure, with its status and no response body in the message: Jira's own errors can echo what was sent. */
function refused(what: string, status: number): Error {
  return Object.assign(new Error(`jira REST ${what} returned ${status}`), { status });
}

export function jiraBase(cloudId: string): string {
  return isUuid(cloudId)
    ? `https://api.atlassian.com/ex/jira/${cloudId}`
    : `https://${cloudId.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
}

export function restTransport(opts: RestTransportOptions): McpTransport {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = jiraBase(opts.cloudId);

  return {
    async callTool(name, args, signal) {
      if (name === 'addCommentToJiraIssue') {
        const c = args as unknown as JiraCommentArgs;
        if (typeof c.issueKey !== 'string' || !ISSUE_KEY.test(c.issueKey)) throw new Error('jira REST comment: not a Jira issue key');
        const link: AdfNode[] = c.url === undefined ? [] : [PR_URL.test(c.url) ? { type: 'text', text: c.url, marks: [{ type: 'link', attrs: { href: c.url } }] } : { type: 'text', text: c.url }];
        const adf = { version: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: c.text }, ...link] }] };
        const response = await fetchFn(`${base}/rest/api/3/issue/${encodeURIComponent(c.issueKey)}/comment`, {
          method: 'POST',
          headers: { Authorization: opts.authorization, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ body: adf }),
          ...(signal !== undefined ? { signal } : {}),
        });
        if (!response.ok) {
          // No body in the message: Jira's own errors can echo what was sent.
          const err = new Error(`jira REST comment returned ${response.status}`);
          (err as Error & { status?: number }).status = response.status;
          throw err;
        }
        return { content: [{ type: 'text', text: '{"ok":true}' }] };
      }
      if (name === 'moveJiraIssueToStatus') {
        const { issueKey, status } = args as { issueKey?: unknown; status?: unknown };
        if (typeof issueKey !== 'string' || !ISSUE_KEY.test(issueKey)) throw new Error('jira REST move: not a Jira issue key');
        if (typeof status !== 'string' || status === '') throw new Error('jira REST move: no status');
        const headers = { Authorization: opts.authorization, 'Content-Type': 'application/json', Accept: 'application/json' };
        const issue = `${base}/rest/api/3/issue/${encodeURIComponent(issueKey)}`;
        const at = signal !== undefined ? { signal } : {};
        const answer = (r: JiraMoveResult) => ({ content: [{ type: 'text' as const, text: JSON.stringify(r) }] });
        // Jira has no "set status": the issue's workflow lists the transitions open from where it is, each landing on one status.
        const list = await fetchFn(`${issue}/transitions`, { headers, ...at });
        if (!list.ok) throw refused('transitions', list.status);
        const { transitions = [] } = (await list.json()) as { transitions?: Array<{ id: string; to?: { name?: string } }> };
        const same = (n?: string) => n?.toLowerCase() === status.toLowerCase(); // 1:1 by name, case ignored: no mapping
        const hit = transitions.find((t) => same(t.to?.name));
        if (hit) {
          const post = await fetchFn(`${issue}/transitions`, { method: 'POST', headers, body: JSON.stringify({ transition: { id: hit.id } }), ...at });
          if (!post.ok) throw refused('transition', post.status);
          return answer({ moved: true });
        }
        // A workflow rarely offers a transition to where the issue already is, so no hit may mean it is there.
        const now = await fetchFn(`${issue}?fields=status`, { headers, ...at });
        if (!now.ok) throw refused('issue', now.status);
        const { fields } = (await now.json()) as { fields?: { status?: { name?: string } } };
        return answer(same(fields?.status?.name) ? { moved: false, already: true } : { moved: false, targets: transitions.map((t) => t.to?.name ?? '?') });
      }
      if (name !== 'searchJiraIssuesUsingJql') {
        throw new Error(`jira REST transport: tool '${name}' not supported; only searchJiraIssuesUsingJql, addCommentToJiraIssue and moveJiraIssueToStatus`);
      }
      const a = args as unknown as JiraSearchArgs;
      const body = {
        jql: a.jql,
        maxResults: a.maxResults ?? 50,
        ...(a.nextPageToken !== undefined ? { nextPageToken: a.nextPageToken } : {}),
        ...(a.fields !== undefined ? { fields: a.fields } : {}),
      };
      const response = await fetchFn(`${base}/rest/api/3/search/jql`, {
        method: 'POST',
        headers: {
          Authorization: opts.authorization,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        ...(signal !== undefined ? { signal } : {}),
      });
      if (!response.ok) {
        const text = (await response.text().catch(() => '')).slice(0, 500);
        const err = new Error(`jira REST search returned ${response.status}: ${text}`);
        (err as Error & { status?: number }).status = response.status;
        throw err;
      }
      const result = (await response.json()) as JiraRestSearchResult;
      // Normalise REST shape into what normalize.ts expects:
      //  - description: ADF object → plain-text string (lossy but sufficient
      //    for ticket bodies; a later plan can wire a proper ADF->markdown
      //    converter)
      //  - parent: absent → null
      //  - nextPageToken naming preserved
      const normalisedIssues = (result.issues ?? []).map((issue) => ({
        key: issue.key,
        fields: {
          ...issue.fields,
          description: adfToText(issue.fields?.description) ?? null,
          parent: issue.fields?.parent ?? null,
          assignee: issue.fields?.assignee ?? null,
        },
      }));
      const envelopePayload = {
        issues: normalisedIssues,
        ...(result.nextPageToken !== undefined ? { nextPageToken: result.nextPageToken } : {}),
      };
      return { content: [{ type: 'text', text: JSON.stringify(envelopePayload) }] };
    },
    async listTools(): Promise<McpToolDescriptor[]> {
      return [
        { name: 'searchJiraIssuesUsingJql', description: 'Search Jira issues via REST (REST fallback)' },
        { name: 'addCommentToJiraIssue', description: 'Add a comment to a Jira issue via REST' },
        { name: 'moveJiraIssueToStatus', description: 'Move a Jira issue to the status of the same name via REST' },
      ];
    },
    async close() {
      // No persistent connection to close.
    },
  };
}

function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

interface JiraRestSearchResult {
  issues?: Array<{
    key: string;
    fields?: Record<string, unknown> & { description?: unknown; parent?: unknown; assignee?: unknown };
  }>;
  nextPageToken?: string;
}

/** Minimal ADF-to-text. Walks `content[]`, concatenates text leaves, joins paragraphs with blank lines. */
function adfToText(adf: unknown): string | null {
  if (adf === null || adf === undefined) return null;
  if (typeof adf === 'string') return adf;
  if (typeof adf !== 'object') return String(adf);
  const paragraphs: string[] = [];
  walk(adf as AdfNode, paragraphs, []);
  const out = paragraphs.join('\n\n').trim();
  return out === '' ? null : out;
}

interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
  marks?: Array<{ type: string; attrs: { href: string } }>;
}

function walk(node: AdfNode, paragraphs: string[], buffer: string[]): void {
  if (node.type === 'text' && typeof node.text === 'string') {
    buffer.push(node.text);
    return;
  }
  if (node.type === 'hardBreak') {
    buffer.push('\n');
    return;
  }
  if (!Array.isArray(node.content)) return;
  const blockTypes = new Set(['paragraph', 'heading', 'blockquote', 'listItem', 'codeBlock']);
  if (node.type !== undefined && blockTypes.has(node.type)) {
    const local: string[] = [];
    for (const child of node.content) walk(child, paragraphs, local);
    const joined = local.join('').trim();
    if (joined !== '') paragraphs.push(joined);
    return;
  }
  for (const child of node.content) walk(child, paragraphs, buffer);
}
