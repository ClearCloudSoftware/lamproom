import { connection } from 'next/server';
import { join } from 'node:path';
import { z } from 'zod';
import { startBacklogImport } from '../../../../packages/cli/src/backlog-import.ts';
import { cloneTarget, startClone } from '../../../../packages/cli/src/clone.ts';
import { openDb } from '../../../../packages/cli/src/db.ts';
import { buildThenAnalyse } from '../../../../packages/cli/src/knowledge-run.ts';
import type { Overrides } from '../../../../packages/cli/src/settings.ts';
import { FOLDER, FOLDER_RE } from '../../../../packages/cli/src/settings.ts';
import { TaskChoiceSchema } from '../../../../packages/cli/src/task-sources.ts';
import { startJiraIntake } from '../../jira/intake.ts';
import { body, dataDir, flowsDir, refused, runsDir } from '../../flows/local.ts';
import { applyTaskChoice, type TaskChoiceDeps } from '../task-choice.ts';

/** `?parent=&name=`: the folder a clone of `name` would go to, `{ folder }`, numbered past one that holds something. */
export async function GET(request: Request) {
  await connection();
  const no = refused(request);
  if (no) return no;
  const q = new URL(request.url).searchParams;
  const parent = q.get('parent') ?? '';
  const name = q.get('name') ?? '';
  if (!FOLDER_RE.test(parent.trim())) return Response.json({ error: FOLDER }, { status: 400 });
  if (!/^(?!\.\.?$)[A-Za-z0-9._-]+$/.test(name)) return Response.json({ error: 'send ?parent=&name=' }, { status: 400 });
  return Response.json({ folder: cloneTarget(parent, name) });
}

/** The shape only; `startClone` checks the values and says what is wrong with them. */
const Clone = z.object({
  repo: z.string(),
  type: z.enum(['software', 'research', 'writing', 'data']),
  parent: z.string(),
  makeDefault: z.boolean(),
  overrides: z.record(z.string(), z.unknown()),
  limits: z.object({ memoryMb: z.number().optional(), cpus: z.number().optional() }),
  tasks: TaskChoiceSchema,
});

/** `{ repo, type, parent, makeDefault, overrides, limits, tasks }`: 201 with the clone job, or 400/409 with why. */
export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;
  const input = Clone.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { repo, type, parent, makeDefault, overrides, limits, tasks }' }, { status: 400 });
  const deps: TaskChoiceDeps = {
    db: openDb(join(dataDir(), 'lamproom.db')),
    markdown: (p, i) => startBacklogImport(deps.db, dataDir(), runsDir(), p, i),
    jira: startJiraIntake,
  };
  // The choice is applied from the hook, so it still runs when the wizard's dialog has closed mid-clone.
  const r = startClone(dataDir(), flowsDir(), { ...input.data, overrides: input.data.overrides as Overrides }, 'gh', undefined, (p, say) =>
    applyTaskChoice(p, input.data.tasks, say, deps).then(() => buildThenAnalyse(dataDir(), runsDir(), p, say)));
  return r.ok ? Response.json(r.value, { status: 201 }) : Response.json({ error: r.error }, { status: r.status });
}
