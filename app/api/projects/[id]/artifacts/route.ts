import { listArtifacts } from '../../../../../packages/cli/src/flow-logs.ts';
import { ownerOf, readProjects, realOr } from '../../../../../packages/cli/src/projects.ts';
import { dataDir, refused, runsDir } from '../../../flows/local.ts';

/** The artifacts of one project's runs, newest run first. A run counts toward the innermost project holding its folder. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refused(request);
  if (no) return no;
  const { id } = await params;
  const all = readProjects(dataDir());
  const project = all.find((p) => p.id === id);
  if (!project) return Response.json({ error: `no project ${id}` }, { status: 404 });
  return Response.json(listArtifacts(runsDir(), (folder) => ownerOf(all, realOr(folder)) === project));
}
