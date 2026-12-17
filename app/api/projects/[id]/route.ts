import { z } from 'zod';
import type { ApprovalRule } from '../../../../packages/cli/src/approvals.ts';
import { listRuns } from '../../../../packages/cli/src/flow-logs.ts';
import { dropProjectPreviews, stopProjectPreviews } from '../../../../packages/cli/src/preview.ts';
import { removeProject, updateProject } from '../../../../packages/cli/src/projects.ts';
import type { Overrides } from '../../../../packages/cli/src/settings.ts';
import { body, dataDir, flowsDir, refused, runsDir } from '../../flows/local.ts';

type Params = { params: Promise<{ id: string }> };

const Edit = z.object({
  name: z.string().optional(),
  defaultFlow: z.string().nullable().optional(),
  typeFlows: z.object({ task: z.string().nullable().optional(), bug: z.string().nullable().optional() }).strict().optional(),
  readyStart: z.object({ auto: z.boolean().optional(), cap: z.number().optional() }).strict().optional(),
  checkCommand: z.string().nullable().optional(),
  appCommand: z.string().nullable().optional(),
  baseBranch: z.string().nullable().optional(),
  overrides: z.record(z.string(), z.unknown()).optional(),
  approvals: z.array(z.unknown()).optional(),
  networkHosts: z.array(z.string()).optional(),
  limits: z.object({ memoryMb: z.number().optional(), cpus: z.number().optional() }).optional(),
  image: z.string().nullable().optional(),
});

/**
 * `{ name?, defaultFlow?, typeFlows?, readyStart?: { auto?, cap? }, checkCommand?, appCommand?, baseBranch?, overrides?, limits?, image?, approvals? }`; a null check command or app command removes
 * it from the repo's `.lamproom.yaml`, a null type flow sends that type back to the default flow, `overrides` replaces the project's whole set, `limits` the repo's, `image` the repo's box image (null or empty removes it), `approvals` the list of saved rules.
 */
export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  const input = Edit.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { name?, defaultFlow?, typeFlows?: { task?, bug? }, readyStart?: { auto?, cap? }, checkCommand?, appCommand?, baseBranch?, overrides?, limits?, image?, approvals?, networkHosts? }' }, { status: 400 });
  const r = updateProject(dataDir(), flowsDir(), id, { ...input.data, overrides: input.data.overrides as Overrides | undefined, approvals: input.data.approvals as ApprovalRule[] | undefined });
  return r.ok ? Response.json(r.value) : Response.json({ error: r.error }, { status: r.status });
}

/** `{ purge? }`: forgets the project, never while one of its runs is going; the repo stays, and its runs too unless `purge`. */
export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  const input = z.object({ purge: z.boolean().optional() }).safeParse((await body(request)) ?? {});
  if (!input.success) return Response.json({ error: 'send { purge? }' }, { status: 400 });
  const live = await stopProjectPreviews(dataDir(), id);
  if (live) return Response.json({ error: live.error }, { status: 409 });
  try {
    const r = removeProject(dataDir(), id, listRuns(runsDir()), input.data.purge ? { runsDir: runsDir() } : undefined);
    if (r.ok) dropProjectPreviews(dataDir(), id);
    return r.ok ? Response.json({ ok: true }) : Response.json({ error: r.error }, { status: r.status });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 }); // its memory, tasks or imports could not be forgotten: the project stays
  }
}
