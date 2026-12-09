import { z } from 'zod';
import { listRuns, liveRuns } from '../../../packages/cli/src/flow-logs.ts';
import { startRun } from '../../../packages/cli/src/flow-start.ts';
import { body, dataDir, flowsDir, refused, runsDir, withReason } from '../flows/local.ts';

/** The run folders, newest first; `?flow=` keeps the runs of that flow, `?live=1` only the ones going now (the desktop app asks before quitting). */
export const GET = withReason(async (request: Request) => {
  const no = refused(request);
  if (no) return no;
  const params = new URL(request.url).searchParams;
  if (params.get('live') === '1') return Response.json(liveRuns(runsDir()));
  const flow = params.get('flow');
  const runs = listRuns(runsDir());
  return Response.json(flow ? runs.filter((r) => r.flow === flow) : runs);
});

const Start = z.object({ flow: z.string(), folder: z.string(), task: z.string(), budgetUsd: z.number().min(0).optional(), allowDirty: z.boolean().optional(), workspace: z.string().optional(), overProjectBudget: z.boolean().optional() });

/** Starts a run of a flow in the library: `lr-run-flow --page` in the background. 422 with lr-run-flow's words if it refuses. */
export const POST = withReason(async (request: Request) => {
  const no = refused(request);
  if (no) return no;
  const input = Start.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { flow, folder, task, budgetUsd?, allowDirty?, workspace?, overProjectBudget? }' }, { status: 400 });
  const r = await startRun(runsDir(), flowsDir(), input.data, dataDir());
  return r.ok ? Response.json({ name: r.name }) : Response.json({ error: r.error, ...(r.askOver && { askOver: true }) }, { status: 422 });
});
