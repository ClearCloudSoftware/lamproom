import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jiraCount, jiraProjects } from '../src/ticket/jira/rest-meta.ts';

test('jiraProjects maps the project search, through the gateway for an OAuth cloud id', async () => {
  let url = '';
  const fetchFn = (async (u: string) => { url = u; return new Response(JSON.stringify({ values: [{ key: 'ING', name: 'Ingest pipeline' }, { key: 'OPS', name: 'Operations' }] })); }) as typeof fetch;
  const r = await jiraProjects({ cloudId: 'cdcc7ae5-01a2-43f7-a1fa-83290443d4bb', authorization: 'Bearer x', fetchFn });
  assert.deepEqual(r, [{ key: 'ING', name: 'Ingest pipeline' }, { key: 'OPS', name: 'Operations' }]);
  assert.match(url, /^https:\/\/api\.atlassian\.com\/ex\/jira\/cdcc7ae5-.*\/rest\/api\/3\/project\/search\?maxResults=100/);
});

test('jiraCount gives the count, or Jira’s own error for a query it cannot read', async () => {
  const ok = (async () => new Response(JSON.stringify({ count: 38 }))) as typeof fetch;
  assert.deepEqual(await jiraCount({ cloudId: 'acme.atlassian.net', authorization: 'Basic x', fetchFn: ok }, 'project = ING'), { ok: true, count: 38 });
  const bad = (async () => new Response(JSON.stringify({ errorMessages: ["Field 'statsCategory' does not exist."] }), { status: 400 })) as typeof fetch;
  assert.deepEqual(await jiraCount({ cloudId: 'acme.atlassian.net', authorization: 'Basic x', fetchFn: bad }, 'statsCategory = Done'), { ok: false, error: "Field 'statsCategory' does not exist." });
});

test('jiraProjects reads every page of the project search, not just the first 100', async () => {
  const urls: string[] = [];
  const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ key: `P${from + i}`, name: `Project ${from + i}` }));
  const fetchFn = (async (u: string) => {
    urls.push(u);
    const startAt = Number(new URL(u).searchParams.get('startAt') ?? 0);
    return new Response(JSON.stringify(startAt === 0
      ? { startAt: 0, maxResults: 100, isLast: false, values: page(0, 100) }
      : { startAt, maxResults: 100, isLast: true, values: page(startAt, 30) }));
  }) as typeof fetch;
  const r = await jiraProjects({ cloudId: 'acme.atlassian.net', authorization: 'Basic x', fetchFn });
  assert.equal(r.length, 130);
  assert.equal(r[129].key, 'P129');
  assert.equal(urls.length, 2);
  assert.match(urls[1], /startAt=100/);
});
