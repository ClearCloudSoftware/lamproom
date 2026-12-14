import { connection } from 'next/server';
import { z } from 'zod';
import { previewBacklog, textOf } from '../../../../packages/cli/src/backlog-import.ts';
import { ghFileText } from '../../../../packages/cli/src/github.ts';
import { readProjects } from '../../../../packages/cli/src/projects.ts';
import { MAX_BACKLOG_BYTES, MD_PATH } from '../../../../packages/cli/src/task-source-rules.ts';
import { dataDir, refused } from '../../flows/local.ts';

const Body = z.union([z.object({ content: z.string() }), z.object({ repo: z.string(), branch: z.string(), path: z.string() }), z.object({ projectId: z.string(), path: z.string() })]);

/** `{ content }`, `{ repo, branch, path }` (a file on GitHub) or `{ projectId, path }` (a file in its repo): how many tasks the backlog holds, `{ tasks, titles }`. */
export async function POST(request: Request) {
  await connection();
  const no = refused(request);
  if (no) return no;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: 'send { content }, { repo, branch, path } or { projectId, path }' }, { status: 400 });
  let text: string;
  if ('content' in body.data) {
    if (Buffer.byteLength(body.data.content) > MAX_BACKLOG_BYTES) return Response.json({ error: 'the backlog is larger than 256 KB' }, { status: 400 });
    text = body.data.content;
  } else if ('projectId' in body.data) {
    const { projectId, path } = body.data;
    if (!MD_PATH.test(path)) return Response.json({ error: `not a Markdown file path: ${path}` }, { status: 400 });
    const project = readProjects(dataDir()).find((p) => p.id === projectId);
    if (!project) return Response.json({ error: `no project ${projectId}` }, { status: 404 });
    const r = textOf(project, { path });
    if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
    text = r.text;
  } else {
    const r = await ghFileText(body.data.repo, body.data.branch, body.data.path);
    if (!r.ok) return Response.json({ error: r.error }, { status: r.notFound ? 404 : /^not a |larger than/.test(r.error) ? 400 : 502 });
    text = r.text;
  }
  return Response.json(previewBacklog(text));
}
