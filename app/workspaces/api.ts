/** The workspaces API, as TanStack Query options and calls. Types are the server's own (`packages/cli/src/workspace-git.ts`). */
import { queryOptions } from '@tanstack/react-query';
import type { Commit, FileDiff, Preview, Repo, Review, Strategy, WorkspaceRow, WorkspaceState } from '../../packages/cli/src/workspace-git.ts';
import { shown } from '../../packages/cli/src/page-shared.ts';
import type { PreviewState } from '../../packages/cli/src/preview.ts';
import { call, request } from '../flows/api.ts';

export type { Commit, FileDiff, Preview, Repo, Review, Strategy, WorkspaceRow, WorkspaceState };

/** The folder the New run sheet remembers: the repo the pages open on until you name another. */
export const FOLDER_KEY = 'lamproom.newRun.folder';
export const rememberedFolder = () => {
  try {
    return localStorage.getItem(FOLDER_KEY) ?? '';
  } catch {
    return '';
  }
};

const q = (folder: string) => `folder=${encodeURIComponent(folder)}`;
const at = (id: string) => `/api/workspaces/${encodeURIComponent(id)}`;

/** A task's preview as the API sends it (`previewView`: no pid start). */
export type PreviewView = Omit<PreviewState, 'pidStart'>;
export type PreviewRow = WorkspaceRow & { preview?: PreviewView };

/** Polled, so a run finishing frees its row without a reload; every 2 s while a preview is starting. `appCommand`: the base branch's `app.command`. */
export const workspacesQuery = (folder: string) =>
  queryOptions({
    queryKey: ['workspaces', folder],
    queryFn: () => call<{ repo: Repo; rows: PreviewRow[]; appCommand: string | null }>(`/api/workspaces?${q(folder)}`),
    refetchInterval: (query) => (query.state.data?.rows.some((r) => r.preview?.state === 'starting') ? 2000 : 4000),
    enabled: folder !== '',
  });

export const startPreview = (folder: string, id: string) => call<PreviewView>(`${at(id)}/preview`, { method: 'POST', body: JSON.stringify({ folder }) });
export const stopPreview = (folder: string, id: string) => call<{ stopped: boolean; running?: true; leftFiles?: number }>(`${at(id)}/preview?${q(folder)}`, { method: 'DELETE', body: '' });
/** The end of the app's output as plain text; polled while the preview starts, so its last line shows. */
export const previewLogQuery = (folder: string, id: string, live: boolean) =>
  queryOptions({ queryKey: ['workspace-preview-log', folder, id], queryFn: () => call<{ log: string }>(`${at(id)}/preview?log=1&${q(folder)}`), refetchInterval: live ? 2000 : false });

/** The same list with `landed` marked, for New run's "Builds on": read when the sheet opens and on focus, never polled (marking costs git calls a row). */
export const landedWorkspacesQuery = (folder: string) =>
  queryOptions({ queryKey: ['workspaces', folder, 'landed'], queryFn: () => call<{ repo: Repo; rows: WorkspaceRow[] }>(`/api/workspaces?${q(folder)}&landed=1`), enabled: folder !== '' });

export const previewQuery = (folder: string, id: string) =>
  queryOptions({ queryKey: ['workspace-preview', folder, id], queryFn: () => call<Preview>(`/api/workspace-preview?${q(folder)}&id=${encodeURIComponent(id)}`), enabled: folder !== '' });

export const reviewQuery = (folder: string, id: string) =>
  queryOptions({ queryKey: ['workspace', folder, id], queryFn: () => call<Review>(`${at(id)}?${q(folder)}`), enabled: folder !== '' && id !== '' });

/** `commit` '' is the whole branch against the base. */
export const diffQuery = (folder: string, id: string, commit: string) =>
  queryOptions({
    queryKey: ['workspace-diff', folder, id, commit],
    queryFn: () => call<FileDiff[]>(`${at(id)}/diff?${q(folder)}${commit ? `&commit=${encodeURIComponent(commit)}` : ''}`),
    enabled: folder !== '' && id !== '',
  });

export type ActResult = { ok: true; head?: string; note?: string; notes?: string[]; branchKept?: string } | { ok: false; error: string; conflicts?: string[] };
export type DryRun = ActResult & { checks?: Array<{ ok: boolean; text: string }> };

/** A refusal comes back as a result, not a throw: the page shows git's words where the button was. */
async function act<T>(id: string, payload: Record<string, unknown>): Promise<T> {
  const res = await request(at(id), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }).catch((e: Error) => e);
  if (res instanceof Error) return { ok: false, error: res.message } as T;
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as T;
}
export const dryRun = (folder: string, id: string) => act<DryRun>(id, { action: 'dry-run', folder });
export const updateFromBase = (folder: string, id: string) => act<ActResult>(id, { action: 'update', folder });
export const landBranch = (folder: string, id: string, strategy: Strategy, message: string) => act<ActResult>(id, { action: 'land', folder, strategy, message });
/** `base`: the branch a new pull request was opened into (not given for one that was already open). `githubFiles`: the refusal for a branch that changes `.github/`: those files, so the page can ask before pushing them. */
export type PrResult = { ok: true; url: string; updated: boolean; base?: string; notes?: string[] } | { ok: false; error: string; githubFiles?: string[] };
export type OpenedPr = Extract<PrResult, { ok: true }>;
export const openPr = (folder: string, id: string, p: { title: string; body: string; allowGithubChanges?: boolean }) => act<PrResult>(id, { action: 'pr', folder, draft: true, ...p });
export const cleanUp = (folder: string, id: string, force: boolean) => act<ActResult>(id, { action: 'clean', folder, force });

/** The command a person would type for the same thing; every action on these pages shows its own. */
export const cli = {
  clean: (folder: string, id: string, force: boolean) => `pnpm lr-workspace clean --folder ${shown(folder)}${force ? ' --force' : ''} ${shown(id)}`,
  run: (folder: string, id: string) => `pnpm lr-run-flow --folder ${shown(folder)} --task <file> --workspace ${shown(id)} <flow.yaml>`,
};
