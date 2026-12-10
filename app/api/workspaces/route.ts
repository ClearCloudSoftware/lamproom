import { listWorkspaces, openRepo } from '../../../packages/cli/src/workspace-git.ts';
import { dataDir, refused, runsDir } from '../flows/local.ts';

/** Every task workspace in the repo `?folder=` is in, and the repo itself: its top folder, base branch and tip. `?landed=1` also marks the ones whose work is in the base, which costs git calls a row: New run asks once, the Workspaces page's poll never does. */
export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;
  const params = new URL(request.url).searchParams;
  const repo = openRepo(params.get('folder') ?? '', dataDir());
  if ('error' in repo) return Response.json({ error: repo.error }, { status: 422 });
  return Response.json({ repo, rows: listWorkspaces(repo, runsDir(), { landed: params.get('landed') === '1' }) });
}
