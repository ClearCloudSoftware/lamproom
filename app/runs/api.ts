/** The runs API, as TanStack Query options and calls. Types are the server's own (`packages/cli/src/flow-logs.ts`). */
import { queryOptions } from '@tanstack/react-query';
import type { RunDetail, RunStatus, RunSummary, StepLog } from '../../packages/cli/src/flow-logs.ts';
import { call } from '../flows/api.ts';

export type { RunDetail, RunStatus, RunSummary, StepLog };
export const LIVE: ReadonlySet<RunStatus> = new Set(['starting', 'running', 'queued', 'waiting']);

const at = (run: string) => `/api/runs/${encodeURIComponent(run)}`;

/** Every run, newest first, polled so a new one shows up. */
export const runsQuery = queryOptions({ queryKey: ['runs'], queryFn: () => call<RunSummary[]>('/api/runs'), refetchInterval: 5000 });

/**
 * One run's steps, spend, artifacts and open questions. The run page refetches it on every pushed change
 * (`/events`); `poll` is for a view without the push, and a slow fallback with it.
 */
export const runQuery = (run: string, poll: boolean) =>
  queryOptions({ queryKey: ['run', run], queryFn: () => call<RunDetail>(at(run)), refetchInterval: poll ? 1500 : 10_000 });

/** One run's step logs; refetched on a pushed change, polled only when `poll`. */
export const logsQuery = (run: string, poll: boolean) =>
  queryOptions({ queryKey: ['logs', run], queryFn: () => call<StepLog[]>(`${at(run)}/logs`), refetchInterval: poll ? 1500 : 10_000 });

export const artifactQuery = (run: string, type: string) =>
  queryOptions({ queryKey: ['artifact', run, type], queryFn: () => call<{ text: string }>(`${at(run)}/artifact?type=${encodeURIComponent(type)}`) });

const post = (url: string, body: unknown = {}) => call<{ ok: true }>(url, { method: 'POST', body: JSON.stringify(body) });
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

export const startRun = (input: { flow: string; folder: string; task: string; budgetUsd?: number; allowDirty?: boolean; workspace?: string; overProjectBudget?: boolean }) =>
  call<{ name: string }>('/api/runs', { method: 'POST', body: JSON.stringify(input) });
