/** The projects API, as TanStack Query options and calls. Types are the server's own (`packages/cli/src/projects.ts`). */
import { mutationOptions, queryOptions, type QueryClient } from '@tanstack/react-query';
import type { StatusId, TaskType } from '../../packages/core/src/board.ts';
import type { GhRepo, GhStatus } from '../../packages/cli/src/github.ts';
import type { CloneInput, CloneJob } from '../../packages/cli/src/clone.ts';
import type { RunStatus } from '../../packages/cli/src/flow-logs.ts';
import type { NewProject, Project, ProjectEdit, ProjectView, Saved } from '../../packages/cli/src/projects.ts';
import type { AppSettings, ApprovedModel, Catalogue, Harness } from '../../packages/cli/src/settings.ts';
import type { KeyTest, KeyView } from '../../packages/cli/src/openrouter.ts';
import type { OllamaState } from '../../packages/cli/src/ollama.ts';
import type { HarnessStatus } from '../../packages/cli/src/harnesses.ts';
import type { DoctorReport } from '../../packages/cli/src/doctor.ts';
import type { SocketState } from '../../packages/cli/src/slack.ts';
import type { Memory } from '../../packages/cli/src/memory.ts';
import type { TaskChoice } from '../../packages/cli/src/task-source-rules.ts';
import type { ProviderModel } from '../../packages/core/src/ports/agent-provider.ts';
import { ApiError, call } from '../flows/api.ts';
import { clonePollMs } from './settings-model.ts';

/**
 * Mirrors `JiraStatus` and `ImportRow` from `packages/cli/src/{jira,schema}.ts`.
 * Inlined here because a bare `import type` from those files drags server-only
 * modules (`node:fs`, drizzle-orm's SQLite core) into the client build and
 * sends Next.js HMR into a reload loop.
 */
export interface JiraStatus {
  connected: boolean;
  kind?: 'atlassian_oauth' | 'atlassian_api_token';
  siteName?: string;
  baseUrl?: string;
  email?: string;
  expiresAt?: string;
  defaultJql?: string;
}

export type ImportState = 'running' | 'done' | 'failed' | 'cancelled';

/** One imported ticket. Mirrors the shape returned by GET /api/projects/<id>/tasks. */
export interface TaskRow {
  projectId: string;
  sourceId: string;
  importKey: string;
  title: string;
  body: string | null;
  labels: string[];
  assignees: string[];
  extras: Record<string, unknown>;
  type: TaskType;
  parentKey: string | null;
  status: StatusId;
  acceptance: string[];
  nonGoals: string[];
  hint: { upstream?: string; titleSlug: string };
  importedAt: string;
  updatedAt: string;
  /** The task workspace, run folder and pull request the card is linked to; null until a run starts or a PR opens. */
  workspace: string | null;
  run: string | null;
  pr: string | null;
  /** Why the card isn't running: a start the dispatcher was refused, or a run whose triage turned it away. */
  held: string | null;
  /** How the run is doing; left off a closed card and a card with no run, or whose run folder is gone. */
  runStatus?: RunStatus | 'dismissed';
}

const PAGE = 500;

/** Every task stored for a project, read 500 at a time until a page comes back short; polled lightly so a running import refreshes. */
export const projectTasksQuery = (projectId: string, sourceId?: string) =>
  queryOptions({
    queryKey: ['project-tasks', projectId, sourceId ?? 'all'] as const,
    queryFn: async () => {
      const tasks: TaskRow[] = [];
      for (let offset = 0; ; offset += PAGE) {
        const params = new URLSearchParams();
        if (sourceId !== undefined) params.set('source', sourceId);
        params.set('limit', String(PAGE));
        params.set('offset', String(offset));
        const page = await call<{ tasks: TaskRow[] }>(`/api/projects/${projectId}/tasks?${params.toString()}`);
        tasks.push(...page.tasks);
        if (page.tasks.length < PAGE) return { tasks };
      }
    },
    refetchInterval: 10_000,
  });

/**
 * Moves a task to a board status; a 404 or 409 throws an ApiError whose message is the server's reason. Refreshes the
 * project's tasks either way. `notes`: what Jira did not do for a Jira card (the move stands).
 */
export const moveTaskMutation = (projectId: string, client: Pick<QueryClient, 'invalidateQueries'>) =>
  mutationOptions({
    mutationFn: ({ sourceId, importKey, to }: { sourceId: string; importKey: string; to: StatusId }) =>
      call<{ task: TaskRow; notes: string[] }>(`/api/projects/${projectId}/tasks/${encodeURIComponent(sourceId)}/${encodeURIComponent(importKey)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: to }),
      }),
    onSettled: () => client.invalidateQueries({ queryKey: ['project-tasks', projectId] }),
  });

export interface ImportRow {
  id: string;
  projectId: string;
  sourceId: string;
  startedAt: string;
  endedAt: string | null;
  state: ImportState;
  created: number;
  updated: number;
  skipped: number;
  pages: number;
  error: string | null;
  /** How the import read its source, e.g. the markdown parser standing in for the importer agent. */
  note: string | null;
  /** The process running the import (the app or a terminal command); null on rows from before it was kept. */
  pid: number | null;
}

export type { AppSettings, CloneJob, GhRepo, GhStatus, Project, ProjectView, Saved };

/** Every project with its run counts and week's spend, polled so a run started elsewhere shows up. */
export const projectsQuery = queryOptions({ queryKey: ['projects'], queryFn: () => call<ProjectView[]>('/api/projects'), refetchInterval: 10_000 });

export const createProject = (input: NewProject) => call<Saved>('/api/projects', { method: 'POST', body: JSON.stringify(input) });
export const updateProject = (id: string, edit: ProjectEdit) => call<Saved>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(edit) });
/** Starts the repo analyst on the project; 422 with lr-run-flow's words when it refuses. */
export const startAnalysis = (id: string) => call<{ run: string }>(`/api/projects/${id}/analysis`, { method: 'POST', body: '{}' });
/** Builds the project's knowledge assets now; 422 with lr-run-flow's words when it refuses. */
export const startKnowledgeBuild = (id: string) => call<{ run: string }>(`/api/projects/${id}/knowledge`, { method: 'POST', body: '{}' });
/** A project's memories, newest first (Memory); what each run saved, to forget one or all. */
export const memoryQuery = (id: string) => queryOptions({ queryKey: ['memory', id], queryFn: () => call<Memory[]>(`/api/projects/${id}/memory`), refetchInterval: 10_000 });
export const forgetMemory = (id: string, memoryId: string) => call<{ ok: true }>(`/api/projects/${id}/memory/${encodeURIComponent(memoryId)}`, { method: 'DELETE', body: '{}' });
export const forgetAllMemory = (id: string) => call<{ ok: true }>(`/api/projects/${id}/memory`, { method: 'DELETE', body: '{}' });
/** A project's secrets: names only, the server never sends a value back. */
export const secretsQuery = (id: string) => queryOptions({ queryKey: ['secrets', id], queryFn: () => call<{ names: string[] }>(`/api/projects/${id}/secrets`) });
export const setSecret = (id: string, name: string, value: string) => call<{ names: string[] }>(`/api/projects/${id}/secrets`, { method: 'PUT', body: JSON.stringify({ name, value }) });
export const deleteSecret = (id: string, name: string) => call<{ names: string[] }>(`/api/projects/${id}/secrets?name=${encodeURIComponent(name)}`, { method: 'DELETE', body: '{}' });
/** Dismisses one of the project's notices (`ProjectView.notices`). */
export const dismissNotice = (projectId: string, id: string) => call<{ ok: true }>(`/api/projects/${projectId}/notices/${encodeURIComponent(id)}`, { method: 'DELETE', body: '{}' });
/** Deletes a repo notice's backlog file and commits that on the base branch, then dismisses the notice. */
export const deleteBacklogFile = (projectId: string, id: string) => call<{ ok: true }>(`/api/projects/${projectId}/notices/${encodeURIComponent(id)}`, { method: 'POST', body: '{}' });
/** `purge` deletes its runs and knowledge assets too. */
export const removeProject = (id: string, purge: boolean) => call<{ ok: true }>(`/api/projects/${id}`, { method: 'DELETE', body: JSON.stringify({ purge }) });

/** A run opened from inside a project stays in that project's scope; with no slug it opens under the app-wide runs. */
export const runHref = (run: string, slug?: string) => `${slug ? `/p/${encodeURIComponent(slug)}` : ''}/runs?run=${encodeURIComponent(run)}`;

export const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * The Overview's runs (newest first): a row each for the `keep` newest, and for any run still going or waiting on you however
 * old; the rest fold into one *older runs* row, in their order.
 */
export function foldRuns<R extends { status: RunStatus }>(runs: R[], keep = 5) {
  const shown: R[] = [], older: R[] = [];
  runs.forEach((r, i) => (i < keep || (r.status !== 'done' && r.status !== 'failed') ? shown : older).push(r));
  return { shown, older };
}

/** The app's settings and what the pages need around them (`/api/settings`). */
export interface AppView { app: AppSettings; problem?: string; defaultFolder: string; machine: { os: string }; github: GhStatus; recentFolders: string[] }
export const appSettingsQuery = queryOptions({ queryKey: ['settings'], queryFn: () => call<AppView>('/api/settings') });
export const updateAppSettings = (edit: Partial<AppSettings>) => call<AppSettings>('/api/settings', { method: 'PATCH', body: JSON.stringify(edit) });

/** The `gh` login and, once connected, its owners: the account, then its organizations. */
export interface GitHubView { status: GhStatus; requestAccessUrl: string; owners?: string[]; error?: string }
export const githubQuery = queryOptions({ queryKey: ['github'], queryFn: () => call<GitHubView>('/api/github') });
export type ReposView = ({ ok: true; repos: GhRepo[] } | { ok: false; reason: 'restricted' | 'error'; error: string }) & { taken: Record<string, string> };
export const reposQuery = (owner: string) => queryOptions({ queryKey: ['github', 'repos', owner], queryFn: () => call<ReposView>(`/api/github/repos?owner=${encodeURIComponent(owner)}`), staleTime: 60_000 });
export const switchAccount = (login: string) => call<{ ok: true }>('/api/github/switch', { method: 'POST', body: JSON.stringify({ login }) });

/** Where a clone of `name` into `parent` would land, numbered past a folder that holds something. */
export const targetQuery = (parent: string, name: string) =>
  queryOptions({ queryKey: ['clone-target', parent, name], queryFn: () => call<{ folder: string }>(`/api/projects/clone?parent=${encodeURIComponent(parent)}&name=${encodeURIComponent(name)}`) });
export const startClone = (input: CloneInput & { analyse: boolean }) => call<CloneJob>('/api/projects/clone', { method: 'POST', body: JSON.stringify(input) });
/** The server no longer knows the clone: it restarted. Any other error is passing, and polling goes on. */
export const cloneLost = (e: Error | null) => e instanceof ApiError && e.status === 404;
/** A clone as it goes, polled until it has failed, the server has forgotten it, or it is done and its follow-up has said its first line. */
export const cloneJobQuery = (id: string) =>
  queryOptions({
    queryKey: ['clone', id],
    queryFn: () => call<CloneJob>(`/api/projects/clone/${id}`),
    refetchInterval: (q) => clonePollMs(q.state.data, cloneLost(q.state.error)),
    retry: false,
  });

/** Each agent CLI on this machine (`/api/agents`); slow-ish, as it runs each CLI. */
export const agentsQuery = queryOptions({ queryKey: ['agents'], queryFn: () => call<Record<Harness, HarnessStatus>>('/api/agents') });

/** What one agent CLI offers a model classes cell (`/api/agents/models`): `fetchedAt` null when it was never listed. Asked of the CLI again when over an hour old. */
export interface AgentModelsView { fetchedAt: string | null; models: ProviderModel[]; error?: string }
export const agentModelsQuery = (cli: Harness) => queryOptions({ queryKey: ['agent-models', cli], queryFn: () => call<AgentModelsView>(`/api/agents/models?cli=${cli}`) });
export const refreshAgentModels = (cli: Harness) => call<AgentModelsView>(`/api/agents/models?cli=${cli}&refresh=1`);

/** The doctor's report on this machine (`/api/doctor`): a couple of seconds and a few network calls, so it runs each time the page opens (showing the last report meanwhile) and on request, never on focus. */
export const doctorQuery = queryOptions({ queryKey: ['doctor'], queryFn: () => call<DoctorReport>('/api/doctor'), staleTime: Infinity, refetchOnMount: 'always', refetchOnWindowFocus: false, retry: false });

/**
 * OpenCode's models (`/api/models`): the OpenRouter key runs would use (never the key) and OpenRouter's list, Ollama
 * on this machine and its list, and the approved models with what refuses or warns of each.
 */
export interface ApprovedView extends ApprovedModel { problem: string | null; warning: string | null }
export interface ModelsView { key: KeyView; catalogue: Catalogue | null; error?: string; ollama: OllamaState; approved: ApprovedView[] }
export const modelsQuery = queryOptions({ queryKey: ['models'], queryFn: () => call<ModelsView>('/api/models') });
export const refreshModels = () => call<ModelsView>('/api/models?refresh=1');
export const saveOpenRouterKey = (key: string) => call<KeyView>('/api/openrouter/key', { method: 'PUT', body: JSON.stringify({ key }) });
export const removeOpenRouterKey = () => call<KeyView>('/api/openrouter/key', { method: 'DELETE', body: '{}' });
export const testOpenRouterKey = () => call<KeyTest>('/api/openrouter/key', { method: 'POST', body: '{}' });

/** Which Claude token runs would use (`source`, last four), never the token. */
export const claudeTokenQuery = queryOptions({ queryKey: ['claude-token'], queryFn: () => call<KeyView>('/api/claude/token') });
export const saveClaudeToken = (token: string) => call<KeyView>('/api/claude/token', { method: 'PUT', body: JSON.stringify({ token }) });
export const removeClaudeToken = () => call<KeyView>('/api/claude/token', { method: 'DELETE', body: '{}' });

/** Whether a Jira credential is configured, so Jira can be picked as a task source. */
export const jiraStatusQuery = queryOptions({ queryKey: ['jira', 'auth-status'], queryFn: () => call<JiraStatus>('/api/jira/auth/status'), refetchInterval: 30_000 });

/** The connected Jira site's projects; pass `enabled: <Jira is connected>`, as the route answers 400 otherwise. */
export const jiraProjectsQuery = queryOptions({ queryKey: ['jira', 'projects'], queryFn: () => call<{ projects: { key: string; name: string }[] }>('/api/jira/projects') });
/** How many issues a JQL query matches; a query Jira can't read is a 400 whose `error` says why. */
export const jiraCountQuery = (jql: string) => queryOptions({ queryKey: ['jira', 'count', jql], queryFn: () => call<{ count: number }>(`/api/jira/count?jql=${encodeURIComponent(jql)}`), retry: false });

/** A repo's Markdown files on a branch, read through GitHub before any clone. */
export const repoMarkdownFilesQuery = (repo: string, branch: string) =>
  queryOptions({
    queryKey: ['github', 'files', repo, branch],
    queryFn: () => call<{ files: { path: string; sizeKb: number }[]; truncated?: boolean }>(`/api/github/files?${new URLSearchParams({ repo, branch }).toString()}`),
    staleTime: 60_000,
  });
/** How many tasks a backlog holds, and the first titles: from its text, a file on GitHub (404 when it is not there), or a file in a project's repo. */
export const previewBacklog = (body: { content: string } | { repo: string; branch: string; path: string } | { projectId: string; path: string }) => call<{ tasks: number; titles: string[] }>('/api/backlog/preview', { method: 'POST', body: JSON.stringify(body) });

/** The Markdown files git tracks in a project's repo, `BACKLOG.md` first. */
export const projectMarkdownFilesQuery = (projectId: string) =>
  queryOptions({ queryKey: ['project-files', projectId], queryFn: () => call<{ files: { path: string; sizeKb: number }[]; truncated?: boolean }>(`/api/projects/${projectId}/markdown-files`), staleTime: 60_000 });
/**
 * Saves the project's task source and starts the import it calls for; `importId` to poll with `importQuery`, `lines` say
 * what happened. `reused`: an import of the project was already running, so `importId` is that one's and none started.
 */
export const saveTaskSource = (projectId: string, tasks: TaskChoice) =>
  call<{ importId?: string; reused?: boolean; lines: string[] }>(`/api/projects/${projectId}/task-source`, { method: 'PUT', body: JSON.stringify({ tasks }) });

/** One import row, polled every 1.5s while running; the poll stops once state leaves 'running'. */
export const importQuery = (importId: string) =>
  queryOptions({
    queryKey: ['import', importId],
    queryFn: () => call<ImportRow>(`/api/imports/${importId}`),
    refetchInterval: (q) => (q.state.data && q.state.data.state !== 'running' ? false : 1500),
  });

/** Slack for escalation (`/api/slack`): which tokens are saved (never the tokens), the socket, the refused channels. */
export interface SlackView { bot: boolean; app: boolean; socket: SocketState | { state: 'off' }; problems: string[]; address: string }
export type SlackTest = { ok: true; team: string; teamId: string; bot: string } | { ok: false; error: string };
export const slackQuery = queryOptions({ queryKey: ['slack'], queryFn: () => call<SlackView>('/api/slack'), refetchInterval: 5000 });
export const saveSlackTokens = (t: { bot?: string; app?: string }) => call<SlackView>('/api/slack', { method: 'PUT', body: JSON.stringify(t) });
export const removeSlackTokens = () => call<SlackView>('/api/slack', { method: 'DELETE', body: '{}' });
export const testSlackTokens = () => call<SlackTest>('/api/slack', { method: 'POST', body: '{}' });
