import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restTransport } from '../src/ticket/jira/rest-transport.ts';

const CLOUD = '11111111-2222-3333-4444-555555555555';
const PR = 'https://github.com/o/r/pull/7';

function stub(status = 201) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(status < 300 ? '{}' : '{"errorMessages":["secret-body"]}', { status });
  }) as unknown as typeof fetch;
  return { calls, t: restTransport({ cloudId: CLOUD, authorization: 'Bearer tok', fetchFn }) };
}

test('addCommentToJiraIssue posts an ADF paragraph with the pull request as a link', async () => {
  const { calls, t } = stub();
  await t.callTool('addCommentToJiraIssue', { issueKey: 'ABC-1', text: 'Lamproom opened ', url: PR });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, `https://api.atlassian.com/ex/jira/${CLOUD}/rest/api/3/issue/ABC-1/comment`);
  assert.equal(calls[0]!.init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string), {
    body: {
      version: 1,
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Lamproom opened ' }, { type: 'text', text: PR, marks: [{ type: 'link', attrs: { href: PR } }] }] }],
    },
  });
});

test('a url that is not a GitHub pull request is plain text, never a link', async () => {
  const { calls, t } = stub();
  await t.callTool('addCommentToJiraIssue', { issueKey: 'ABC-1', text: 'x ', url: 'javascript:alert(1)' });
  assert.ok(!(calls[0]!.init.body as string).includes('"marks"'));
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string).body.content[0].content, [{ type: 'text', text: 'x ' }, { type: 'text', text: 'javascript:alert(1)' }]);
});

test('a 403 throws with the status, and no response body in the message', async () => {
  const { t } = stub(403);
  await assert.rejects(
    t.callTool('addCommentToJiraIssue', { issueKey: 'ABC-1', text: 'x' }),
    (e: Error & { status?: number }) => e.status === 403 && !e.message.includes('secret-body'),
  );
});

test('an issue key cannot change the path: a bad one is refused before any request', async () => {
  const { calls, t } = stub();
  for (const issueKey of ['ABC-1/../../x', 'ABC-1?x=1', '../ABC-1', 'ABC-1\n']) {
    await assert.rejects(t.callTool('addCommentToJiraIssue', { issueKey, text: 'x' }), /not a Jira issue key/);
  }
  assert.equal(calls.length, 0);
});

/** A Jira whose issue is in `now` and can move to `targets`; `post` is the transition's answer. */
function jira(now: string, targets: string[], post = 204) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? 'GET', ...(init.body !== undefined && { body: init.body as string }) });
    if (url.endsWith('/transitions') && init.method === 'POST') return new Response(null, { status: post });
    if (url.endsWith('/transitions')) return Response.json({ transitions: targets.map((name, i) => ({ id: String(10 + i), name: `to ${name}`, to: { name } })) });
    return Response.json({ fields: { status: { name: now } } });
  }) as unknown as typeof fetch;
  const t = restTransport({ cloudId: CLOUD, authorization: 'Bearer tok', fetchFn });
  const move = async (status: string) => JSON.parse(((await t.callTool('moveJiraIssueToStatus', { issueKey: 'ABC-1', status })) as { content: Array<{ text: string }> }).content[0]!.text);
  return { calls, move };
}

test('moveJiraIssueToStatus takes the transition to the status of the same name, case ignored', async () => {
  const { calls, move } = jira('Backlog', ['In Progress', 'Ready-For-Human']);
  assert.deepEqual(await move('ready-for-human'), { moved: true });
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'POST']);
  assert.deepEqual(JSON.parse(calls[1]!.body!), { transition: { id: '11' } });
});

test('a status with no transition is no move: already there, or where the issue can go instead', async () => {
  assert.deepEqual(await jira('Done', ['Backlog']).move('done'), { moved: false, already: true });
  assert.deepEqual(await jira('Backlog', ['In Progress', 'Closed']).move('done'), { moved: false, targets: ['In Progress', 'Closed'] });
});

test('a refused transition throws with the status', async () => {
  await assert.rejects(jira('Backlog', ['Done'], 403).move('done'), (e: Error & { status?: number }) => e.status === 403);
});
