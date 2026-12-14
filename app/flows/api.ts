/** The flows API, as TanStack Query options and calls. Types are the server's own (`packages/cli/src/flow-files.ts`). */
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import type { FlowCheck, FlowFile, FlowSummary, PromptFile } from '../../packages/cli/src/flow-files.ts';
import type { FlowVersion } from '../../packages/cli/src/flow-versions.ts';

export type { FlowCheck, FlowFile, FlowSummary, FlowVersion, PromptFile };
/** A saved text of a recipe, with the runs that started on it and what they spent. */
export type VersionRow = FlowVersion & { runs: number; spentUsd: number };
/** `dir`: where the recipes are, as `pnpm lr-run-flow` in the app's folder would name it: relative when inside it. */
export interface Library { dir: string; flows: FlowSummary[] }
export interface Draft { text: string; check: FlowCheck }

/**
 * A refusal from the API: `error` says why, `check` comes with a save the check refused, `askOver` with a run refused
 * for its project's monthly cap that may go past it (`--over-project-budget`).
 */
export class ApiError extends Error {
  status: number;
  check?: FlowCheck;
  askOver?: boolean;
  constructor(status: number, body: { error?: string; check?: FlowCheck; askOver?: boolean }) {
    super(body.error ?? `HTTP ${status}`);
    this.status = status;
    this.check = body.check;
    this.askOver = body.askOver;
  }
}

/**
 * How long a page waits on the server: past the slowest normal request (a pull request's push and `gh` calls, a library
 * clone, a run's start), so only a server that hangs reaches it. Event streams don't go through here.
 */
const DEADLINE_MS = 5 * 60_000;

/** `fetch` with the deadline; a server that never answers rejects with a message that says so. */
export async function request(url: string | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(DEADLINE_MS) });
  } catch (e) {
    if ((e as Error).name !== 'TimeoutError') throw e;
    const method = init?.method ?? 'GET';
    // The page stops waiting, not the server: a push, a merge or a clean-up it was asked for may still finish.
    const after = method === 'GET' ? '' : '. It may still be doing it: check before you try again';
    throw new Error(`${method} ${String(url)}: the server didn't answer in ${DEADLINE_MS / 60_000} minutes${after}`);
  }
}

export async function call<T>(url: string, init?: { method: string; body: string }): Promise<T> {
  const res = await request(url, init && { ...init, headers: { 'content-type': 'application/json' } });
  const body = await res.json().catch(() => ({}));
  // No `error` in the body: a 404 then is most likely another app answering on this port; a 500, a failure our server didn't explain.
  const guess = res.status === 404 ? ': is another app on this port?' : '';
  if (!res.ok) throw new ApiError(res.status, { error: `${init?.method ?? 'GET'} ${url} answered HTTP ${res.status} with no reason${guess}`, ...body });
  return body as T;
}

export const libraryQuery = queryOptions({ queryKey: ['flows'], queryFn: () => call<Library>('/api/flows') });

export const flowQuery = (name: string) =>
  queryOptions({ queryKey: ['flow', name], queryFn: () => call<FlowFile>(`/api/flows/${name}`) });

/** The check of a draft, keyed by its JSON; refetched when the window regains focus, as a prompt file may have changed. */
export const checkQuery = (name: string, draft: string) =>
  queryOptions({
    queryKey: ['check', name, draft],
    queryFn: () => call<Draft>(`/api/flows/${name}/check`, { method: 'POST', body: draft }),
    placeholderData: keepPreviousData,
  });

export const saveFlow = (name: string, draft: unknown, version: string) =>
  call<FlowFile>(`/api/flows/${name}`, { method: 'PUT', body: JSON.stringify({ draft, version }) });

export const createFlow = (name: string) => call<FlowFile>('/api/flows', { method: 'POST', body: JSON.stringify({ name }) });

export const promptQuery = (path: string) =>
  queryOptions({ queryKey: ['prompt', path], queryFn: () => call<PromptFile>(`/api/prompts?path=${encodeURIComponent(path)}`) });

export const savePrompt = (path: string, text: string, version: string | null) =>
  call<PromptFile>('/api/prompts', { method: 'PUT', body: JSON.stringify({ path, text, version }) });

/** A recipe's saved versions, newest first; refetched when its History opens, as a save or a run changes them. */
export const versionsQuery = (name: string) =>
  queryOptions({ queryKey: ['versions', name], queryFn: () => call<{ versions: VersionRow[] }>(`/api/flows/${name}/versions`) });

export const versionQuery = (name: string, version: number) =>
  queryOptions({ queryKey: ['version', name, version], queryFn: () => call<FlowVersion & { text: string }>(`/api/flows/${name}/versions/${version}`) });
