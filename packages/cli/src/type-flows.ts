/** The flow each task type runs in a project (`task_type_flows`). A type with no row runs the project's default flow. */
import { and, eq } from 'drizzle-orm';
import type { RunnableType, TypeFlows } from '@lamproom/core';
import type { LamproomDb } from './db.ts';
import { taskTypeFlowsTable as T } from './schema.ts';

export function readTypeFlows(db: LamproomDb, projectId: string): TypeFlows {
  return Object.fromEntries(db.select().from(T).where(eq(T.projectId, projectId)).all().map((r) => [r.type, r.flow]));
}

/** Sets each type given to its flow; null or '' takes the type back to the project's default. Types left out stay. */
export function writeTypeFlows(db: LamproomDb, projectId: string, flows: Partial<Record<RunnableType, string | null>>): void {
  db.transaction((tx) => {
    for (const [type, flow] of Object.entries(flows) as [RunnableType, string | null][]) {
      tx.delete(T).where(and(eq(T.projectId, projectId), eq(T.type, type))).run();
      if (flow) tx.insert(T).values({ projectId, type, flow }).run();
    }
  });
}
