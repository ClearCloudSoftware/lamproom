import { z } from 'zod';
import { readProjects } from '../../../../../packages/cli/src/projects.ts';
import { TaskChoiceSchema } from '../../../../../packages/cli/src/task-sources.ts';
import { body, dataDir, refused } from '../../../flows/local.ts';
import { applyTaskChoice, taskChoiceDeps } from '../../task-choice.ts';

type Params = { params: Promise<{ id: string }> };

/** `{ tasks }`: saves it as the project's task source and starts the import it calls for, `{ importId?, reused?, lines }`; 400 on a bad body, 404 for no such project. */
export async function PUT(request: Request, { params }: Params) {
  const { id } = await params;
  const no = refused(request);
  if (no) return no;
  const input = z.object({ tasks: TaskChoiceSchema }).safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { tasks }' }, { status: 400 });
  const project = readProjects(dataDir()).find((p) => p.id === id);
  if (!project) return Response.json({ error: `no project ${id}` }, { status: 404 });
  const lines: string[] = [];
  // Answers once the import has started; `finished` is not waited for.
  const { importId, reused } = await applyTaskChoice(project, input.data.tasks, (l) => lines.push(l), taskChoiceDeps());
  return Response.json({ importId, reused, lines });
}
