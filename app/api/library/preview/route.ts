import { z } from 'zod';
import { previewPlugin } from '../../../../packages/cli/src/library.ts';
import { body, dataDir, refused } from '../../flows/local.ts';

const Preview = z.object({ url: z.string().min(1, 'a git URL is required').max(2048, 'that URL is too long') });

/** Fetches a plugin from git, `{ url }`, and says what it holds; nothing is installed until `POST /api/library`. */
export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;
  const input = Preview.safeParse(await body(request));
  if (!input.success) return Response.json({ error: input.error.issues[0].message }, { status: 400 });
  try {
    const done = await previewPlugin(dataDir(), input.data.url);
    return done.ok ? Response.json(done.value) : Response.json({ error: done.error }, { status: done.status });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
