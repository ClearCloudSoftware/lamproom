import { removePlugin } from '../../../../../packages/cli/src/library.ts';
import { dataDir, flowsDir, refused, runsDir } from '../../../flows/local.ts';

type Params = { params: Promise<{ name: string }> };

/** Removes a plugin; 404 when it is not installed, 409 when a flow or a running step still uses it. */
export async function DELETE(request: Request, { params }: Params) {
  const { name } = await params;
  const no = refused(request);
  if (no) return no;
  try {
    const done = removePlugin(dataDir(), flowsDir(), runsDir(), name);
    return done.ok ? Response.json(done.value) : Response.json({ error: done.error }, { status: done.status });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
