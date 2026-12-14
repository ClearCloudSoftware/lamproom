import { connection } from 'next/server';
import { z } from 'zod';
import { installPreview, listPlugins, storeDir } from '../../../packages/cli/src/library.ts';
import { body, dataDir, flowsDir, refused, runsDir } from '../flows/local.ts';

/** The skills library: the folder it lives in and every plugin installed in it; 500 with why when its store cannot be read. */
export async function GET(request: Request) {
  await connection(); // the store is read on every request, never at build time
  const no = refused(request);
  if (no) return no;
  try {
    return Response.json({ dir: storeDir(dataDir()), plugins: listPlugins(dataDir(), flowsDir()) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

const Install = z.object({ previewId: z.string().min(1, 'a previewId is required') });

/** Installs what `/preview` fetched, `{ previewId }`; 404 when that preview is gone, 409 when another repo has the name, the plugin changed since the preview, or the update drops a skill a step uses (the URL of an installed plugin updates it, 201). */
export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;
  const input = Install.safeParse(await body(request));
  if (!input.success) return Response.json({ error: input.error.issues[0].message }, { status: 400 });
  try {
    const done = installPreview(dataDir(), flowsDir(), input.data.previewId, runsDir());
    return done.ok ? Response.json(done.value, { status: 201 }) : Response.json({ error: done.error }, { status: done.status });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
