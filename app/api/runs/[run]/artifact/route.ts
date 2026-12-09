import { readArtifact } from '../../../../../packages/cli/src/flow-logs.ts';
import { refused, runsDir, withReason } from '../../../flows/local.ts';

/** One artifact of the run, `?type=`, as text; `cut` when the file is longer than is read. */
export const GET = withReason(async (request: Request, { params }: { params: Promise<{ run: string }> }) => {
  const no = refused(request);
  if (no) return no;
  const { run } = await params;
  const artifact = readArtifact(runsDir(), run, new URL(request.url).searchParams.get('type') ?? '');
  return artifact ? Response.json(artifact) : Response.json({ error: 'no such artifact in this run' }, { status: 404 });
});
