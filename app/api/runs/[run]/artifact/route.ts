import { readArtifact } from '../../../../../packages/cli/src/flow-logs.ts';
import { refused, runsDir, withReason } from '../../../flows/local.ts';

/**
 * One artifact of the run, `?type=`, as text; `cut` when the file is longer than is read. `&optional=1`: a missing one
 * answers `null`, not a 404, for a page that only adds it when there is one (the browser logs every 404 in red).
 */
export const GET = withReason(async (request: Request, { params }: { params: Promise<{ run: string }> }) => {
  const no = refused(request);
  if (no) return no;
  const { run } = await params;
  const query = new URL(request.url).searchParams;
  const artifact = readArtifact(runsDir(), run, query.get('type') ?? '');
  if (!artifact && query.get('optional') === '1') return Response.json(null);
  return artifact ? Response.json(artifact) : Response.json({ error: 'no such artifact in this run' }, { status: 404 });
});
