import { join } from 'node:path';
import { findProject } from '../../../packages/cli/src/isolation.ts';
import { proposalOf } from '../../../packages/cli/src/analysis-run.ts';
import { baseProjectFile, projectSettings, withAnalysis } from '../../../packages/cli/src/project.ts';
import { previewOf, previewView } from '../../../packages/cli/src/preview.ts';
import { listWorkspaces, openRepo } from '../../../packages/cli/src/workspace-git.ts';
import { dataDir, refused, runsDir } from '../flows/local.ts';

/** Every task workspace in the repo `?folder=` is in, and the repo itself: its top folder, base branch and tip. `?landed=1` also marks the ones whose work is in the base, which costs git calls a row: New run asks once, the Workspaces page's poll never does. A row has its `preview` when the task has one; `appCommand` is the base branch's `app.command`, else the analysis's (null: none, so a preview cannot start unless the workspace's own `.lamproom.yaml` sets one). */
export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;
  const params = new URL(request.url).searchParams;
  const repo = openRepo(params.get('folder') ?? '', dataDir());
  if ('error' in repo) return Response.json({ error: repo.error }, { status: 422 });
  const project = findProject(dataDir(), repo.root);
  const file = project && baseProjectFile(repo.root, project.baseBranch, repo.sub);
  const base = project && file && !('error' in file) ? withAnalysis(projectSettings(join(repo.root, repo.sub), file.file), proposalOf(runsDir(), project)) : undefined;
  const rows = listWorkspaces(repo, runsDir(), { landed: params.get('landed') === '1' }).map((r) => {
    const preview = project && previewOf(dataDir(), project.id, r.id);
    return preview ? { ...r, preview: previewView(preview) } : r;
  });
  return Response.json({ repo, rows, appCommand: (base?.ok && base.settings.app?.command) || null });
}
