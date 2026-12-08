import { checkUpdates, storeDir } from '../../../../packages/cli/src/library.ts';
import { dataDir, flowsDir, refused } from '../../flows/local.ts';

/** Asks each plugin's git remote for its latest commit; a plugin whose remote could not be reached is named in `errors`, not a failed request. */
export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;
  try {
    return Response.json({ dir: storeDir(dataDir()), ...(await checkUpdates(dataDir(), flowsDir())) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
