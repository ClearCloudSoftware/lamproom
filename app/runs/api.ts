/** The runs API, as TanStack Query options and calls. Types are the server's own (`packages/cli/src/flow-logs.ts`). */
import { queryOptions } from '@tanstack/react-query';
import type { RunArtifact, RunDetail, RunStatus, RunSummary, StepLog } from '../../packages/cli/src/flow-logs.ts';
import { call } from '../flows/api.ts';

export type { RunArtifact, RunDetail, RunStatus, RunSummary, StepLog };
export const LIVE: ReadonlySet<RunStatus> = new Set(['starting', 'running', 'queued', 'waiting']);

const at = (run: string) => `/api/runs/${encodeURIComponent(run)}`;

/** The run page's two clocks: time steps ran, and time a person held the run up (its gates, and its manual steps, which wait on you). */
export function timesOf(run: RunDetail, now: number): { agentMs: number; waitingMs: number } {
  const manual = new Set(run.steps.filter((s) => s.kind === 'manual').map((s) => s.name));
  let agentMs = 0;
  let waitingMs = run.waitingMs;
  for (const r of run.runs) {
    if (!r.startedAt) continue;
    const ms = (r.endedAt ? Date.parse(r.endedAt) : now) - Date.parse(r.startedAt);
    if (manual.has(r.step)) waitingMs += ms;
    else agentMs += ms;
  }
  return { agentMs, waitingMs };
}

/** A run as GET /api/runs lists it: `project` is the id of the project that owns its folder, as the server works it out. */
export type RunRow = RunSummary & { project?: string };
/** Every run, newest first, polled so a new one shows up. */
export const runsQuery = queryOptions({ queryKey: ['runs'], queryFn: () => call<RunRow[]>('/api/runs'), refetchInterval: 5000 });

/**
 * One run's steps, spend, artifacts and open questions. The run page refetches it on every pushed change
 * (`/events`); `poll` is for a view without the push, and a slow fallback with it.
 */
export const runQuery = (run: string, poll: boolean) =>
  queryOptions({ queryKey: ['run', run], queryFn: () => call<RunDetail>(at(run)), refetchInterval: poll ? 1500 : 10_000 });

/** One run's step logs; refetched on a pushed change, polled only when `poll`. */
export const logsQuery = (run: string, poll: boolean) =>
  queryOptions({ queryKey: ['logs', run], queryFn: () => call<StepLog[]>(`${at(run)}/logs`), refetchInterval: poll ? 1500 : 10_000 });

/** Every artifact of a project's runs, newest run first; `gone` counts the runs whose artifacts folder was cleaned up. Polled so a new one shows up. */
export const projectArtifactsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['artifacts', projectId],
    queryFn: () => call<{ artifacts: RunArtifact[]; gone: number }>(`/api/projects/${encodeURIComponent(projectId)}/artifacts`),
    // ponytail: each poll reads every run's pin; poll fast only while one of the project's runs is live, a new run shows on the next slow poll or on focus. Index runs by project if run folders reach the thousands.
    refetchInterval: (q) => (q.state.data?.artifacts.some((a) => LIVE.has(a.status)) ? 10_000 : 60_000),
  });

/** `version`: the artifact's `modifiedAt`, so a rewritten file is read again instead of served from the cache. */
export const artifactQuery = (run: string, type: string, version = 0) =>
  queryOptions({ queryKey: ['artifact', run, type, version], queryFn: () => call<{ text: string; cut: boolean }>(`${at(run)}/artifact?type=${encodeURIComponent(type)}`) });

const post = (url: string, body: unknown = {}) => call<{ ok: true }>(url, { method: 'POST', body: JSON.stringify(body) });
/** An artifact the page uses only when the run wrote one: `null` when it didn't, never a 404. */
export const optionalArtifactQuery = (run: string, type: string) =>
  queryOptions({ queryKey: ['artifact', run, type, 'optional'], queryFn: () => call<{ text: string; cut: boolean } | null>(`${at(run)}/artifact?type=${encodeURIComponent(type)}&optional=1`) });

export const answerRun = (run: string, id: string, answers: Record<string, unknown>) => post(`${at(run)}/answer`, { id, answers });
/** Stops the whole flow, or only step run `stepRun`, whose step then waits for Retry or Fail. */
export const stopRun = (run: string, stepRun?: number) => post(`${at(run)}/stop`, stepRun === undefined ? {} : { run: stepRun });
/** Lets the runs going finish and starts nothing new; the flow then waits paused for Resume. */
export const pauseRun = (run: string) => post(`${at(run)}/pause`);
export const dismissRun = (run: string) => post(`${at(run)}/dismiss`);
/** `overProjectBudget`: past an *ask me first* project's monthly cap, after the page asked. */
export const resumeRun = (run: string, budgetUsd?: number, overProjectBudget?: boolean) =>
  post(`${at(run)}/resume`, { ...(budgetUsd !== undefined && { budgetUsd }), ...(overProjectBudget && { overProjectBudget }) });

export const builtQuery = (run: string) =>
  queryOptions({ queryKey: ['built', run], queryFn: () => call<{ from: 'patch' | 'folder' | 'none'; text: string; cut: boolean }>(`${at(run)}/built`) });

/** `from`: the task whose unlanded branch a new task workspace starts from (needs `workspace`). `link`: the board card this run is for; the card moves to in progress. `linked` comes back false when the card was deleted meanwhile. */
export const startRun = (input: { flow: string; folder: string; task: string; budgetUsd?: number; allowDirty?: boolean; workspace?: string; from?: string; overProjectBudget?: boolean; link?: { project: string; source: string; key: string } }) =>
  call<{ name: string; linked?: boolean }>('/api/runs', { method: 'POST', body: JSON.stringify(input) });
