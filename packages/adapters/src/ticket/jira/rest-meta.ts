/**
 * Two small Jira REST reads the wizard and the settings page need besides the
 * issue search: the site's projects, and how many issues a JQL query matches.
 */

import { jiraBase, type RestTransportOptions } from './rest-transport.ts';

function headers(o: RestTransportOptions): Record<string, string> {
  return { Authorization: o.authorization, 'Content-Type': 'application/json', Accept: 'application/json' };
}

export async function jiraProjects(o: RestTransportOptions): Promise<{ key: string; name: string }[]> {
  const res = await (o.fetchFn ?? fetch)(`${jiraBase(o.cloudId)}/rest/api/3/project/search?maxResults=100&orderBy=name`, {
    headers: headers(o),
  });
  if (!res.ok) throw new Error(`jira project search returned ${res.status}`);
  const body = (await res.json()) as { values?: { key: string; name: string }[] };
  return (body.values ?? []).map((p) => ({ key: p.key, name: p.name }));
}

export async function jiraCount(
  o: RestTransportOptions,
  jql: string,
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const res = await (o.fetchFn ?? fetch)(`${jiraBase(o.cloudId)}/rest/api/3/search/approximate-count`, {
    method: 'POST',
    headers: headers(o),
    body: JSON.stringify({ jql }),
  });
  if (res.status === 400) {
    const body = (await res.json().catch(() => ({}))) as { errorMessages?: string[] };
    return { ok: false, error: body.errorMessages?.[0] ?? 'Jira can’t read this query' };
  }
  if (!res.ok) throw new Error(`jira count returned ${res.status}`);
  const body = (await res.json()) as { count: number };
  return { ok: true, count: body.count };
}
