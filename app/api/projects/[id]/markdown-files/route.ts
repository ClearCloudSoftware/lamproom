import { statSync } from 'node:fs';
import { join } from 'node:path';
import { hostGit } from '../../../../../packages/adapters/src/index.ts';
import { connection } from 'next/server';
import { readProjects } from '../../../../../packages/cli/src/projects.ts';
import { dataDir, refused } from '../../../flows/local.ts';

type Params = { params: Promise<{ id: string }> };

/**
 * The Markdown files git tracks in the project's checkout, `{ files: { path, sizeKb }[], truncated? }`, `BACKLOG.md`
 * first, then by path: what an import of a repo path reads (`textOf`). `truncated`: there were more than 500.
 */
// ponytail: the first 500, as GitHub's list (`ghMarkdownFiles`); a repo with more needs a search box
export async function GET(request: Request, { params }: Params) {
  await connection();
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  const project = readProjects(dataDir()).find((p) => p.id === id);
  if (!project) return Response.json({ error: `no project ${id}` }, { status: 404 });
  const r = hostGit(project.repoPath, project.repoPath, ['ls-files', '-z', '--', '*.md', '*.markdown']);
  if ('refused' in r) return Response.json({ error: r.refused }, { status: 502 });
  if (r.status !== 0) return Response.json({ error: `${project.repoPath}: git cannot read this repo` }, { status: 502 });
  const files = r.stdout.split('\0').filter(Boolean).flatMap((path) => {
    try {
      return [{ path, sizeKb: Math.max(1, Math.round(statSync(join(project.repoPath, path)).size / 1024)) }];
    } catch {
      return []; // tracked, but deleted in the checkout
    }
  });
  files.sort((a, b) => Number(b.path === 'BACKLOG.md') - Number(a.path === 'BACKLOG.md') || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return Response.json({ files: files.slice(0, 500), ...(files.length > 500 && { truncated: true }) });
}
