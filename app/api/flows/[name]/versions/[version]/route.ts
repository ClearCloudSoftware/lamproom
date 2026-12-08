import { join } from 'node:path';
import { readVersion } from '../../../../../../packages/cli/src/flow-versions.ts';
import { badName, dataDir, flowsDir, refused } from '../../../local.ts';

/** One saved text of a recipe, with its text; 404 for a version that was never saved. */
export async function GET(request: Request, { params }: { params: Promise<{ name: string; version: string }> }) {
  const { name, version } = await params;
  const no = refused(request) ?? badName(name);
  if (no) return no;
  if (!/^[1-9]\d*$/.test(version)) return Response.json({ error: `"${version}": a version is a whole number above 0` }, { status: 400 });
  const found = readVersion(dataDir(), join(flowsDir(), `${name}.yaml`), Number(version));
  return found ? Response.json(found) : Response.json({ error: `${name}.yaml has no version ${version}` }, { status: 404 });
}
