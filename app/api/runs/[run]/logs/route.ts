import { readLogs } from '../../../../../packages/cli/src/flow-logs.ts';
import { refused, runsDir, withReason } from '../../../flows/local.ts';

/** Every step log of one run, a parsed line per event. */
export const GET = withReason(async (request: Request, { params }: { params: Promise<{ run: string }> }) => {
  const no = refused(request);
  if (no) return no;
  const { run } = await params;
  const logs = readLogs(runsDir(), run);
  return logs ? Response.json(logs) : Response.json({ error: `no run ${run}` }, { status: 404 });
});
