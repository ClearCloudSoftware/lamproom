/** The Library page's pure rules: which dot a plugin gets, what an update changes, what the search finds. */
import type { PluginView } from './api.ts';

/** Tools that reach outside the workspace: the page marks them amber. */
export const NET_TOOLS = ['Bash', 'WebFetch', 'WebSearch'];

/** The tools among `tools` that are network tools, a rule like `Bash(git status:*)` included. */
export const netTools = (tools: string[]) => tools.filter((t) => NET_TOOLS.includes(t.split('(')[0]));

export type Dot = 'update' | 'used' | 'unused';

/** An available update outranks use: it's the thing to act on. */
export function dot(p: Pick<PluginView, 'commit' | 'latest' | 'usedBy'>): Dot {
  if (p.latest && p.latest !== p.commit) return 'update';
  return p.usedBy.length ? 'used' : 'unused';
}

export function skillChanges(installed: string[], next: string[]) {
  return { added: next.filter((s) => !installed.includes(s)), removed: installed.filter((s) => !next.includes(s)) };
}

/** The rail's search: a plugin's name, URL, and its skills' names and descriptions, in any case. */
export function matches(p: PluginView, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [p.name, p.url, ...p.skills.flatMap((s) => [s.slug, s.description])].some((x) => x.toLowerCase().includes(q));
}

export const short = (commit: string) => commit.slice(0, 7);
