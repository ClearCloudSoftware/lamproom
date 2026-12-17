import { z } from 'zod';
import { findProject } from '../../../../../packages/cli/src/isolation.ts';
import { plainLog, previewLog, previewView, startPreview, stopPreview } from '../../../../../packages/cli/src/preview.ts';
import { openRepo } from '../../../../../packages/cli/src/workspace-git.ts';
import { body, dataDir, refused, runsDir } from '../../../flows/local.ts';

/** The project the repo `?folder=` is in, for the preview files; or the refusal. */
function projectOf(request: Request): { id: string } | Response {
  const repo = openRepo(new URL(request.url).searchParams.get('folder') ?? '', dataDir());
  if ('error' in repo) return Response.json({ error: repo.error }, { status: 422 });
  return findProject(dataDir(), repo.root) ?? Response.json({ error: `${repo.root} is not in a Lamproom project` }, { status: 422 });
}

/** Starts the task's preview: `{ folder }` in, its state (`starting` at first) out; 400 `{ error }` when it may not start. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refused(request);
  if (no) return no;
  const { id } = await params;
  const input = z.object({ folder: z.string() }).safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { folder }' }, { status: 400 });
  const r = await startPreview(dataDir(), runsDir(), input.data.folder, id);
  return r.ok ? Response.json(previewView(r.state)) : Response.json({ error: r.error }, { status: 400 });
}

/** Stops the task's preview (`?folder=`): `{ stopped, leftFiles? }`. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refused(request);
  if (no) return no;
  const { id } = await params;
  const p = projectOf(request);
  return p instanceof Response ? p : Response.json(await stopPreview(dataDir(), p.id, id));
}

/** `?log=1&folder=`: the end of the app's output as plain text, `{ log }`. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refused(request);
  if (no) return no;
  if (new URL(request.url).searchParams.get('log') !== '1') return Response.json({ error: 'send ?log=1' }, { status: 400 });
  const { id } = await params;
  const p = projectOf(request);
  return p instanceof Response ? p : Response.json({ log: plainLog(previewLog(dataDir(), p.id, id)) });
}
