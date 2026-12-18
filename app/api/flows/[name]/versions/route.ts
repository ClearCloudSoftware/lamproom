import { join } from 'node:path';
import { moneyUsd } from '../../../../../packages/cli/src/budget.ts';
import { listRuns } from '../../../../../packages/cli/src/flow-logs.ts';
import { listVersions } from '../../../../../packages/cli/src/flow-versions.ts';
import { badName, dataDir, flowsDir, refused, runsDir } from '../../local.ts';

/** Every saved text of one recipe, newest first, with the runs that started on it and what they spent. */
export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const no = refused(request) ?? badName(name);
  if (no) return no;
  const path = join(flowsDir(), `${name}.yaml`);
  const runs = listRuns(runsDir()).filter((r) => r.recipe?.path === path);
  const versions = listVersions(dataDir(), path).map((v) => {
    const mine = runs.filter((r) => r.recipe?.version === v.version);
    return { ...v, runs: mine.length, spentUsd: mine.reduce((n, r) => n + moneyUsd(r), 0) };
  });
  return Response.json({ versions });
}
