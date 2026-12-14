/**
 * Start an import of a GitHub repo's open issues for a project: what the Task source page, the clone hook and the
 * scheduled sync go through, the way Jira's go through `startJiraIntake`. Signs in as the installed `gh` does: its
 * token is asked for each import and never stored. A second call while one runs (here or in a terminal) returns the
 * running one's id with `reused: true`.
 */
import { join } from 'node:path';
import { GithubTaskSource, redactToken } from '../../../packages/adapters/src/index.ts';
import { ghToken, slugOk } from '../../../packages/cli/src/github.ts';
import { startIntake } from '../../../packages/cli/src/intake.ts';
import { readProjects } from '../../../packages/cli/src/projects.ts';
import { findLiveImport, importEnded, openDb } from '../../../packages/cli/src/storage.ts';
import { dataDir } from '../flows/local.ts';

export type GithubIntakeResult = { ok: true; importId: string; reused: boolean } | { ok: false; status: 400 | 404; error: string };

export async function startGithubIntake(projectId: string, repo: string, token = ghToken): Promise<GithubIntakeResult> {
  if (!readProjects(dataDir()).some((p) => p.id === projectId)) return { ok: false, status: 404, error: `project not found: ${projectId}` };
  if (!slugOk(repo)) return { ok: false, status: 400, error: `not a GitHub repository name: ${repo}` };
  const db = openDb(join(dataDir(), 'lamproom.db'));
  const running = findLiveImport(db, projectId, 'github');
  if (running !== undefined) {
    importEnded(db, running.id).catch(() => {}); // watched, so it is failed within seconds if its process dies
    return { ok: true, importId: running.id, reused: true };
  }
  const t = await token();
  if (!t.ok) return { ok: false, status: 400, error: t.error };
  const [owner, name] = repo.split('/') as [string, string];
  const source = new GithubTaskSource({ target: { owner, repo: name }, projectId, resolver: { resolve: async () => ({ kind: 'github_pat', token: t.token }) } });
  const redact = (m: string) => redactToken(m, t.token);
  const { importId, finished, reused } = startIntake(db, { projectId, sourceId: 'github', source, input: {}, redactFn: redact });
  finished.catch((e: unknown) => console.error('[import/github] intake loop threw unexpectedly:', redact(e instanceof Error ? e.message : String(e))));
  return { ok: true, importId, reused };
}
