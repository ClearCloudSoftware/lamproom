import { z } from 'zod';
import { TASK_ID } from '../../../packages/adapters/src/workspace/worktree.ts';
import { listRuns, liveRuns } from '../../../packages/cli/src/flow-logs.ts';
import { startRun } from '../../../packages/cli/src/flow-start.ts';
import { readProjects, runOwner } from '../../../packages/cli/src/projects.ts';
import { startLinked } from './linked.ts';
import { body, dataDir, flowsDir, refused, runsDir, withReason } from '../flows/local.ts';

/**
 * The run folders, newest first, each with `project`: the id of the project that owns its folder (`runOwner`, the
 * innermost), none when no project does or the projects list can't be read. `?flow=` keeps the runs of that flow, `?live=1` only the ones going now (the
 * desktop app asks before quitting).
 */
export const GET = withReason(async (request: Request) => {
  const no = refused(request);
  if (no) return no;
  const params = new URL(request.url).searchParams;
  if (params.get('live') === '1') return Response.json(liveRuns(runsDir()));
  const flow = params.get('flow');
  // A projects list that can't be read leaves the runs without an owner rather than failing the list the pages poll.
  let projects: ReturnType<typeof readProjects> = [];
  try {
    projects = readProjects(dataDir());
  } catch {
    // no owners
  }
  // One owner lookup (a realpath) per folder, not per run: most runs share their project's folder.
  const owners = new Map<string, string | undefined>();
  const owner = (folder: string) => {
    if (!owners.has(folder)) owners.set(folder, runOwner(projects, folder)?.id);
    return owners.get(folder);
  };
  const runs = listRuns(runsDir()).map((r) => ({ ...r, project: owner(r.folder) }));
  return Response.json(flow ? runs.filter((r) => r.flow === flow) : runs);
});

const Start = z.object({ flow: z.string(), folder: z.string(), task: z.string(), budgetUsd: z.number().min(0).optional(), allowDirty: z.boolean().optional(), workspace: z.string().optional(), from: z.string().regex(TASK_ID).optional(), overProjectBudget: z.boolean().optional(), link: z.object({ project: z.string(), source: z.string(), key: z.string() }).optional() }).refine((s) => s.from === undefined || !!s.workspace); // a start point is for a task workspace

/** Starts a run of a flow in the library: `lr-run-flow --page` in the background. 422 with lr-run-flow's words if it refuses. With a `link` (a board card), the card must be startable and the folder the project's (409 otherwise), and the run is linked to the card. */
export const POST = withReason(async (request: Request) => {
  const no = refused(request);
  if (no) return no;
  const input = Start.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { flow, folder, task, budgetUsd?, allowDirty?, workspace?, from? (a task id, with workspace), overProjectBudget?, link?: { project, source, key } }' }, { status: 400 });
  const { link, ...start } = input.data;
  const go = (i: typeof start) => startRun(runsDir(), flowsDir(), i, dataDir());
  if (link) return startLinked(link, start, go);
  const r = await go(start);
  return r.ok ? Response.json({ name: r.name }) : Response.json({ error: r.error, ...(r.askOver && { askOver: true }) }, { status: 422 });
});
