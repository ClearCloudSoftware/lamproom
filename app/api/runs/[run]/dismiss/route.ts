import { dismissRun } from '../../../../../packages/cli/src/flow-logs.ts';
import { refused, runsDir, withReason } from '../../../flows/local.ts';

/** Takes a paused run's open gates out of the inbox; its run page keeps them, and a gate it stops at after a resume comes back. */
export const POST = withReason(async (request: Request, { params }: { params: Promise<{ run: string }> }) => {
  const no = refused(request);
  if (no) return no;
  const { run } = await params;
  return dismissRun(runsDir(), run) ? Response.json({ ok: true }) : Response.json({ error: `${run} is not a paused run` }, { status: 409 });
});
