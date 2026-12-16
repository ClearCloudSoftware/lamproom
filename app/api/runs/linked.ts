/** A run started from a board card: the checks before it starts, and the link after. */
import { join } from 'node:path';
import { canStart } from '../../../packages/core/src/board.ts';
import { expandHome } from '../../../packages/cli/src/config.ts';
import { findProject } from '../../../packages/cli/src/isolation.ts';
import { readProjects } from '../../../packages/cli/src/projects.ts';
import type { Started, StartInput } from '../../../packages/cli/src/flow-start.ts';
import { runStatus, turnedAwayAt } from '../../../packages/cli/src/flow-logs.ts';
import type { LamproomDb } from '../../../packages/cli/src/db.ts';
import type { TaskRow } from '../../../packages/cli/src/schema.ts';
import { claimTask, getTask, linkTaskRun, openDb, releaseTask, settleTaskRuns } from '../../../packages/cli/src/storage.ts';
import { dataDir, runsDir } from '../flows/local.ts';
import { followOnJira } from '../jira/follow.ts';

/**
 * Moves each of the project's cards whose run ended out of `in progress`: to `needs-context` when the flow's first
 * step turned it away, else to `ready-for-human`. Each goes to Jira as its own status.
 */
export function settleRuns(db: LamproomDb, projectId: string): void {
  const settled = settleTaskRuns(db, projectId, (run) => runStatus(runsDir(), run), (run) => turnedAwayAt(runsDir(), run));
  for (const status of ['ready-for-human', 'needs-context'] as const) followOnJira(settled.filter((t) => t.status === status), status);
}

const STARTING = 'This card is starting already.';

export type CardStart = { ok: true; name: string; linked: boolean } | { ok: false; status: 409 | 422; error: string; askOver?: true };

/**
 * Starts `input` for the card `row`, as read just now: claims it (`claimTask`), so of a press of Start and the
 * dispatcher only one starts it, then starts the run and links it. A refused start puts the card back as it was,
 * with `held` saying why (the card's own `held` when it's a press: the sheet says why instead).
 */
export async function startCard(db: LamproomDb, row: TaskRow, input: StartInput, start: (input: StartInput) => Promise<Started>, held: (error: string) => string | null = () => row.held): Promise<CardStart> {
  if (!claimTask(db, row)) return { ok: false, status: 409, error: STARTING };
  let r: Started;
  try {
    r = await start(input);
  } catch (e) {
    releaseTask(db, row, held((e as Error).message));
    throw e;
  }
  if (!r.ok) {
    releaseTask(db, row, held(r.error));
    return { ok: false, status: 422, error: r.error, ...(r.askOver && { askOver: true as const }) };
  }
  const linked = linkTaskRun(db, row.projectId, row.sourceId, row.importKey, { workspace: input.workspace!, run: r.name }) > 0;
  if (linked) followOnJira([{ ...row, status: 'in progress' }], 'in progress');
  return { ok: true, name: r.name, linked };
}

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
  settleRuns(db, link.project); // a card whose run just ended can be started again without waiting for the board's next read
  const row = getTask(db, link.project, link.source, link.key);
  if (!row) return Response.json({ error: `The board has no card ${link.key}. Refresh the board.` }, { status: 409 });
  if (row.status === 'in progress' && row.run === null) return Response.json({ error: STARTING }, { status: 409 }); // claimed, its run not named yet
  if (!canStart(row.type, row.status)) {
    return Response.json({ error: `A ${row.type} in ${row.status} can't be started: only a task or bug in backlog, ready-for-agent or ready-for-human can.` }, { status: 409 });
  }
  if (findProject(data, expandHome(input.folder))?.id !== link.project) {
    return Response.json({ error: "That folder isn't this project's. A run for a card starts in the project's own repo." }, { status: 409 });
  }
  const r = await startCard(db, row, input, start);
  if (!r.ok) return Response.json({ error: r.error, ...(r.askOver && { askOver: true }) }, { status: r.status });
  return Response.json({ name: r.name, linked: r.linked });
}
