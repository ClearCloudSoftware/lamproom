import { connection } from 'next/server';
import { readProjects } from '../../../../../packages/cli/src/projects.ts';
import { projectSecrets, setProjectSecret } from '../../../../../packages/cli/src/secrets.ts';
import { dataDir, refused, withReason } from '../../../flows/local.ts';

type Params = { params: Promise<{ id: string }> };

const project = (id: string) => readProjects(dataDir()).find((p) => p.id === id);
/** The names of the project's secrets. Never a value: nothing this route answers carries one. */
const names = (id: string) => Response.json({ names: Object.keys(projectSecrets(dataDir(), id)).sort() });

/** The project's secret names, sorted. */
export const GET = withReason(async (request: Request, { params }: Params) => {
  await connection();
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  if (!project(id)) return Response.json({ error: `no project ${id}` }, { status: 404 });
  return names(id);
});

/** Sets or replaces one secret, body `{ name, value }`; 400 with why when the name or value is refused. */
export const PUT = withReason(async (request: Request, { params }: Params) => {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  if (!project(id)) return Response.json({ error: `no project ${id}` }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { name?: unknown; value?: unknown } | null;
  if (typeof body?.name !== 'string' || typeof body.value !== 'string') return Response.json({ error: 'send { "name": text, "value": text }' }, { status: 400 });
  const set = setProjectSecret(dataDir(), id, body.name, body.value);
  return set.ok ? names(id) : Response.json({ error: set.error }, { status: 400 });
});

/** Deletes the secret `?name=` names (none stored under it is not an error). */
export const DELETE = withReason(async (request: Request, { params }: Params) => {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  if (!project(id)) return Response.json({ error: `no project ${id}` }, { status: 404 });
  const name = new URL(request.url).searchParams.get('name');
  if (!name) return Response.json({ error: 'name the secret: ?name=NAME' }, { status: 400 });
  setProjectSecret(dataDir(), id, name, null);
  return names(id);
});
