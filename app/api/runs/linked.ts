/** A run started from a board card: the checks before it starts, and the link after. */
import { join } from 'node:path';
import { canStart } from '../../../packages/core/src/board.ts';
import { expandHome } from '../../../packages/cli/src/config.ts';
import { findProject } from '../../../packages/cli/src/isolation.ts';
import { readProjects } from '../../../packages/cli/src/projects.ts';
import type { Started, StartInput } from '../../../packages/cli/src/flow-start.ts';
import { runStatus } from '../../../packages/cli/src/flow-logs.ts';
import { getTask, linkTaskRun, openDb, settleTaskRuns } from '../../../packages/cli/src/storage.ts';
import { dataDir, runsDir } from '../flows/local.ts';
import { followOnJira } from '../jira/follow.ts';

// ponytail: one app process serves every start, so a set of cards being started is enough; a database claim if that changes.
const STARTING = new Set<string>();

export interface TaskLink { project: string; source: string; key: string }

/**
 * Starts `input` with `start` for the card `link` names, and links the run to the card. The card is read from the
 * database and judged by its own type and status, never by what the request says: 404 for a project that isn't
 * there, 409 for a card that isn't there or can't be started, or a folder that isn't the project's. 422 when the start is
 * refused, with nothing linked. `linked: false` when the card was deleted while the run started.
 */
export async function startLinked(link: TaskLink, input: StartInput, start: (input: StartInput) => Promise<Started>): Promise<Response> {
  const data = dataDir();
  if (!readProjects(data).some((p) => p.id === link.project)) return Response.json({ error: `project not found: ${link.project}` }, { status: 404 });
  if (!input.workspace) return Response.json({ error: 'a run for a card needs a workspace' }, { status: 400 });
  const db = openDb(join(data, 'lamproom.db'));
  followOnJira(settleTaskRuns(db, link.project, (run) => runStatus(runsDir(), run)), 'ready-for-human'); // a card whose run just ended can be started again without waiting for the board's next read
  const row = getTask(db, link.project, link.source, link.key);
  if (!row) return Response.json({ error: `The board has no card ${link.key}. Refresh the board.` }, { status: 409 });
  if (!canStart(row.type, row.status)) {
    return Response.json({ error: `A ${row.type} in ${row.status} can't be started: only a task or bug in backlog, ready-for-agent or ready-for-human can.` }, { status: 409 });
  }
  if (findProject(data, expandHome(input.folder))?.id !== link.project) {
    return Response.json({ error: "That folder isn't this project's. A run for a card starts in the project's own repo." }, { status: 409 });
  }
  // Checked and taken in the same step as canStart: the link comes only once the run folder is named, which can take a while.
  const going = `${link.project}/${link.source}/${link.key}`;
  if (STARTING.has(going)) return Response.json({ error: 'This card is starting already.' }, { status: 409 });
  STARTING.add(going);
  let r: Started;
  try {
    r = await start(input);
  } finally {
    STARTING.delete(going);
  }
  if (!r.ok) return Response.json({ error: r.error, ...(r.askOver && { askOver: true }) }, { status: 422 });
  const linked = linkTaskRun(db, link.project, link.source, link.key, { workspace: input.workspace, run: r.name }) > 0;
  if (linked) followOnJira([{ ...row, status: 'in progress' }], 'in progress');
  return Response.json({ name: r.name, linked });
}
