import { connection } from 'next/server';
import { forgetAll, readMemories } from '../../../../../packages/cli/src/memory.ts';
import { readProjects } from '../../../../../packages/cli/src/projects.ts';
import { dataDir, refused } from '../../../flows/local.ts';

type Params = { params: Promise<{ id: string }> };

const project = (id: string) => readProjects(dataDir()).find((p) => p.id === id);

/** The project's memories, newest first; 500 with why when its store cannot be read (a JSON file from before that does not parse is kept aside, not an error). */
export async function GET(request: Request, { params }: Params) {
  await connection();
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  if (!project(id)) return Response.json({ error: `no project ${id}` }, { status: 404 });
  try {
    return Response.json(readMemories(dataDir(), id));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Forgets every memory of the project; 500 with why when its store cannot be written. */
export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  if (!project(id)) return Response.json({ error: `no project ${id}` }, { status: 404 });
  try {
    forgetAll(dataDir(), id);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
  return Response.json({ ok: true });
}
