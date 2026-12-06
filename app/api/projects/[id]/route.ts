import { z } from 'zod';
import type { ApprovalRule } from '../../../../packages/cli/src/approvals.ts';
import { listRuns } from '../../../../packages/cli/src/flow-logs.ts';
import { owns, readProjects, removeProject, updateProject } from '../../../../packages/cli/src/projects.ts';
import type { Overrides } from '../../../../packages/cli/src/settings.ts';
import { body, dataDir, flowsDir, refused, runsDir } from '../../flows/local.ts';

type Params = { params: Promise<{ id: string }> };
/** A run with a host still at it (the runs page's LIVE); a paused run can be resumed under any project. */
const LIVE = new Set(['starting', 'running', 'queued', 'waiting']);

const Edit = z.object({
  name: z.string().optional(),
  defaultFlow: z.string().nullable().optional(),
  checkCommand: z.string().nullable().optional(),
  baseBranch: z.string().nullable().optional(),
  overrides: z.record(z.string(), z.unknown()).optional(),
  approvals: z.array(z.unknown()).optional(),
  networkHosts: z.array(z.string()).optional(),
  limits: z.object({ memoryMb: z.number().optional(), cpus: z.number().optional() }).optional(),
});

/**
 * `{ name?, defaultFlow?, checkCommand?, baseBranch?, overrides?, limits?, approvals? }`; a null check command removes it from the
 * repo's `.lamproom.yaml`, `overrides` replaces the project's whole set, `limits` the repo's, `approvals` the list of saved rules.
 */
export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  const input = Edit.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { name?, defaultFlow?, checkCommand?, baseBranch?, overrides?, limits?, approvals?, networkHosts? }' }, { status: 400 });
  const r = updateProject(dataDir(), flowsDir(), id, { ...input.data, overrides: input.data.overrides as Overrides | undefined, approvals: input.data.approvals as ApprovalRule[] | undefined });
  return r.ok ? Response.json(r.value) : Response.json({ error: r.error }, { status: r.status });
}

/** Forgets the project, never while one of its runs is going; the repo and the runs stay. */
export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  const project = readProjects(dataDir()).find((p) => p.id === id);
  if (!project) return Response.json({ error: 'no such project' }, { status: 404 });
  const live = listRuns(runsDir()).filter((r) => LIVE.has(r.status) && owns(project, r.folder));
  if (live.length) return Response.json({ error: `${live.length} of its runs ${live.length === 1 ? 'is' : 'are'} still going; stop ${live.length === 1 ? 'it' : 'them'} first` }, { status: 409 });
  try {
    removeProject(dataDir(), id);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 }); // its memory could not be forgotten: the project stays
  }
  return Response.json({ ok: true });
}
