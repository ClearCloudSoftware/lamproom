import { COST_WINDOWS, type CostWindow, costView } from '../../../packages/cli/src/costs.ts';
import { readProjects } from '../../../packages/cli/src/projects.ts';
import { dataDir, refused, runsDir } from '../flows/local.ts';

/** The Cost page's view: `?days=7|30|90` (30 when absent) and `?project=<slug>` (every run when absent). */
export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;
  const q = new URL(request.url).searchParams;
  const days = Number(q.get('days') ?? 30) as CostWindow;
  if (!COST_WINDOWS.includes(days)) return Response.json({ error: 'days is 7, 30 or 90' }, { status: 400 });
  const projects = readProjects(dataDir());
  const project = q.get('project') ?? undefined;
  if (project !== undefined && !projects.some((p) => p.slug === project)) return Response.json({ error: `no project ${project}` }, { status: 404 });
  return Response.json(costView(runsDir(), projects, { days, project }));
}
