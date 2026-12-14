import { join } from 'node:path';
import { openDb } from '../../../../../../packages/cli/src/db.ts';
import { dismissNotice } from '../../../../../../packages/cli/src/notices.ts';
import { dataDir, refused } from '../../../../flows/local.ts';

type Params = { params: Promise<{ id: string; notice: string }> };

/** Dismisses one of the project's notices: 404 when the project has no such notice. */
export async function DELETE(request: Request, { params }: Params) {
  const { id, notice } = await params;
  const no = refused(request);
  if (no) return no;
  return dismissNotice(openDb(join(dataDir(), 'lamproom.db')), id, notice)
    ? Response.json({ ok: true })
    : Response.json({ error: 'no such notice; it may be dismissed already' }, { status: 404 });
}
