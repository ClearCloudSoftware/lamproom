/**
 * The dispatcher: on each whole multiple of `DISPATCH_MS` (20 seconds), so the board can count down to it, for each project whose ready-for-agent cards start by themselves
 * (`ready-starts.ts`), it starts the cards that have waited longest there, while fewer than the project's cap are in
 * progress. A card starts as a press of Start would start it (`startCard`). A refused start (the budget spent, Docker
 * down) puts the card back with the refusal as its `held` reason, and it's tried again after `RETRY_MS`.
 * Started from `instrumentation-node.ts`.
 */
import { join } from 'node:path';
import { canStart, flowFor } from '../../../packages/core/src/board.ts';
import type { LamproomDb } from '../../../packages/cli/src/db.ts';
import type { Started, StartInput } from '../../../packages/cli/src/flow-start.ts';
import { startRun } from '../../../packages/cli/src/flow-start.ts';
import { readProjects } from '../../../packages/cli/src/projects.ts';
import { readReadyStart } from '../../../packages/cli/src/ready-starts.ts';
import { openDb, tasksIn } from '../../../packages/cli/src/storage.ts';
import { readTypeFlows } from '../../../packages/cli/src/type-flows.ts';
import { passAfter, RETRY_MS, taskText, workspaceIdOf } from '../../projects/board-model.ts';
import { dataDir, flowsDir, runsDir } from '../flows/local.ts';
import { settleRuns, startCard } from './linked.ts';

/** One pass. Never rejects: a start that throws is logged, and the card is back where it was. */
// ponytail: one cap per project, none for the machine; add an app-wide cap if several projects starve one box.
export async function dispatchPass(db: LamproomDb, data: string, start: (input: StartInput) => Promise<Started>, now = Date.now(), log: (line: string) => void = console.log): Promise<void> {
  for (const p of readProjects(data)) {
    const rs = readReadyStart(db, p.id);
    if (!rs.auto) continue;
    settleRuns(db, p.id);
    let free = rs.cap - tasksIn(db, p.id, 'in progress').length;
    const typeFlows = readTypeFlows(db, p.id);
    for (const row of tasksIn(db, p.id, 'ready-for-agent')) {
      if (free <= 0) break;
      if (!canStart(row.type, row.status) || (row.held && now - Date.parse(row.updatedAt) < RETRY_MS)) continue;
      const flow = flowFor(row.type, typeFlows, p.defaultFlow);
      if (!flow) continue; // the board says the project has no flow for it
      try {
        const r = await startCard(db, row, { flow, folder: p.repoPath, task: taskText(row), workspace: row.workspace ?? workspaceIdOf(row) }, start, (error) => error);
        log(`-- dispatcher: ${p.slug} ${row.importKey}: ${r.ok ? `started ${r.name}` : `held: ${r.error}`}`);
        if (r.ok) free--;
      } catch (e) {
        log(`-- dispatcher: ${p.slug} ${row.importKey}: not started: ${(e as Error).message}`);
      }
    }
  }
}

/** Once per process: a second call (a dev reload) keeps the first loop. A pass that overruns the next skips it. */
export function startDispatcher(): void {
  const g = globalThis as { __lrDispatcher?: true };
  if (g.__lrDispatcher) return;
  g.__lrDispatcher = true;
  // On the clock's marks, not every 20s from boot: the board's countdown (`passAfter`) reads the same marks.
  const next = () => setTimeout(pass, passAfter(Date.now()) - Date.now()).unref();
  const pass = async () => {
    try {
      const data = dataDir();
      await dispatchPass(openDb(join(data, 'lamproom.db')), data, (i) => startRun(runsDir(), flowsDir(), i, data));
    } catch (e) {
      console.error(`-- dispatcher: the pass failed: ${(e as Error).message}`);
    } finally {
      next();
    }
  };
  next();
}
