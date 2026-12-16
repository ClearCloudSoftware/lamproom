import { join } from 'node:path';
import { connection } from 'next/server';
import { z } from 'zod';
import { analysisView } from '../../../packages/cli/src/analysis-run.ts';
import { openDb } from '../../../packages/cli/src/db.ts';
import { slackProblems } from '../../../packages/cli/src/escalation.ts';
import { listRuns } from '../../../packages/cli/src/flow-logs.ts';
import { knowledgeView } from '../../../packages/cli/src/knowledge-run.ts';
import { listNotices } from '../../../packages/cli/src/notices.ts';
import { createProject, readProjects, viewProjects } from '../../../packages/cli/src/projects.ts';
import { readAppSettings } from '../../../packages/cli/src/app-settings.ts';
import { listImports } from '../../../packages/cli/src/storage.ts';
import { readTaskSource } from '../../../packages/cli/src/task-sources.ts';
import { readTypeFlows } from '../../../packages/cli/src/type-flows.ts';
import { readReadyStart } from '../../../packages/cli/src/ready-starts.ts';
import type { Overrides } from '../../../packages/cli/src/settings.ts';
import { body, dataDir, flowsDir, refused, runsDir } from '../flows/local.ts';

/** Every project, with its runs counted by status and the last seven days' spend. */
export async function GET(request: Request) {
  await connection(); // the list is read on every request, never at build time
  const no = refused(request);
  if (no) return no;
  const runs = runsDir();
  const summaries = listRuns(runs);
  const db = openDb(join(dataDir(), 'lamproom.db'));
  const byName = new Map(summaries.map((s) => [s.name, s])); // each run is read once per poll, by listRuns
  const views = viewProjects(readProjects(dataDir()), summaries, flowsDir(), readAppSettings(dataDir()), Date.now(), (run) => analysisView(runs, run, byName.get(run)), (p, kn) => knowledgeView(runs, p, kn, p.knowledgeBuild && byName.get(p.knowledgeBuild.run)), (id) => listNotices(db, id), (id) => readTaskSource(db, id) ?? null, (id) => listImports(db, id, { limit: 1 })[0] ?? null, (id) => readTypeFlows(db, id), (id) => readReadyStart(db, id));
  // Slack's refusal of the channel a project escalates to (not_in_channel, …), as a problem line.
  return Response.json(views.map((v) => ({ ...v, problems: [...v.problems, ...slackProblems(dataDir(), v.settings.escalation.value.channel)] })));
}

/** The shape only; `createProject` checks the values (overrides, limits) and says what is wrong with them. */
const Create = z.object({
  name: z.string(),
  repoPath: z.string(),
  type: z.enum(['software', 'research', 'writing', 'data']),
  slug: z.string().optional(),
  owner: z.string().optional(),
  overrides: z.record(z.string(), z.unknown()).optional(),
  limits: z.object({ memoryMb: z.number().optional(), cpus: z.number().optional() }).optional(),
  checkCommand: z.string().optional(),
});

/**
 * A project from a git repo already on this machine, `{ name, repoPath, type, slug?, owner?, overrides?, limits?,
 * checkCommand? }`: 201, or 400/409 with why. The wizard clones instead (`/api/projects/clone`).
 */
export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;
  const input = Create.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { name, repoPath, type, slug?, owner?, overrides?, limits?, checkCommand? }' }, { status: 400 });
  const r = createProject(dataDir(), flowsDir(), { ...input.data, overrides: input.data.overrides as Overrides | undefined });
  return r.ok ? Response.json(r.value, { status: 201 }) : Response.json({ error: r.error }, { status: r.status });
}
