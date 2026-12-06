import { readInbox } from '../../../packages/cli/src/inbox.ts';
import { dataDir, refused, runsDir } from '../flows/local.ts';

/** Every question and gate waiting on you, across runs, and the steps running now. */
export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;
  return Response.json(readInbox(runsDir(), dataDir()));
}
