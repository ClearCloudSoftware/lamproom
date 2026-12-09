import { readRun } from '../../../../packages/cli/src/flow-logs.ts';
import { readProjects, runOwner } from '../../../../packages/cli/src/projects.ts';
import { dataDir, refused, runsDir, withReason } from '../../flows/local.ts';

/** One run as the run page shows it: its steps, spend, artifacts, patch and open questions, and the project that owns it. */
export const GET = withReason(async (request: Request, { params }: { params: Promise<{ run: string }> }) => {
  const no = refused(request);
  if (no) return no;
  const { run } = await params;
  const detail = readRun(runsDir(), run);
  if (!detail) return Response.json({ error: `no run ${run}` }, { status: 404 });
  const projectSlug = runOwner(readProjects(dataDir()), detail.folder)?.slug;
  return Response.json({ ...detail, ...(projectSlug && { projectSlug }) });
});
