import { connection } from 'next/server';
import { ghMarkdownFiles } from '../../../../packages/cli/src/github.ts';
import { refused } from '../../flows/local.ts';

/** `?repo=owner/name&branch=`: the repo's Markdown files, `{ files: { path, sizeKb }[] }`, or 400/502 `{ error }`. */
export async function GET(request: Request) {
  await connection();
  const no = refused(request);
  if (no) return no;
  const q = new URL(request.url).searchParams;
  const r = await ghMarkdownFiles(q.get('repo') ?? '', q.get('branch') ?? '');
  if (r.ok) return Response.json({ files: r.files });
  // a name the app rejects is the caller's mistake; anything else is GitHub or gh failing
  return Response.json({ error: r.error }, { status: /^not a / .test(r.error) ? 400 : 502 });
}
