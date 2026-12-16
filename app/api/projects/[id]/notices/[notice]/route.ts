import { join } from 'node:path';
import { openDb } from '../../../../../../packages/cli/src/db.ts';
import { deleteBacklog, dismissNotice } from '../../../../../../packages/cli/src/notices.ts';
import { readProjects } from '../../../../../../packages/cli/src/projects.ts';
import { dataDir, refused } from '../../../../flows/local.ts';

type Params = { params: Promise<{ id: string; notice: string }> };

/** Dismisses one of the project's notices: 404 when the project has no such notice. */
export async function DELETE(request: Request, { params }: Params) {
  const { id, notice } = await params;
  const no = refused(request);
  if (no) return no;
  return dismissNotice(openDb(join(dataDir(), 'lamproom.db')), id, notice)
    ? Response.json({ ok: true })
    : Response.json({ error: 'no such notice; it may be dismissed already' }, { status: 404 });
}

/** Carries out a delete-backlog notice: deletes the file from the repo and commits that on the base branch (`deleteBacklog`). */
export async function POST(request: Request, { params }: Params) {
  const { id, notice } = await params;
  const no = refused(request);
  if (no) return no;
  const project = readProjects(dataDir()).find((p) => p.id === id);
  if (!project) return Response.json({ error: `no project ${id}` }, { status: 404 });
  const r = deleteBacklog(openDb(join(dataDir(), 'lamproom.db')), project, notice);
  return r.ok ? Response.json({ ok: true }) : Response.json({ error: r.error }, { status: r.status });
}
