/**
 * A task workspace's preview: its app started in the project's box (on this machine for a Trusted project) and shown on a
 * 127.0.0.1 address. `startPreview` checks, then starts `preview-main.ts` detached, which holds the box, the proxy and the
 * relay until it is stopped (`stopPreview`) or the app exits. Its state is `<data>/previews/<project id>/<task id>.json`,
 * its output `….log` beside it; a state whose process is gone reads as stopped and is deleted, except a failed one,
 * which stays until the next start so the page can say why.
 */
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostGit, TASK_ID } from '@lamproom/adapters';
import { launch, refusalLine } from './flow-start.ts';
import { findProject } from './isolation.ts';
import { alive, processStart } from './lock.ts';
import { proposalOf } from './analysis-run.ts';
import { baseProjectFile, projectSettings, withAnalysis } from './project.ts';
import type { AppSettings, ProjectSettings } from './project.ts';
import { readProjects } from './projects.ts';
import type { Project } from './projects.ts';
import { inspectOne, openRepo } from './workspace-git.ts';
import type { Repo, WorkspaceRow } from './workspace-git.ts';

/**
 * `filesAtStart`: how many files Git saw uncommitted in the workspace as the preview started, for Stop's count of what it
 * left. `pidStart`: when process `pid` started (`processStart`), so a pid the system has given another process since (a
 * reboot) is never taken for the preview, nor signalled.
 */
export type PreviewState = { pid: number; state: 'starting' | 'ready' | 'failed'; url?: string; error?: string; startedAt: string; image?: string; filesAtStart?: number; pidStart?: string };

const PREVIEW_MAIN = resolve(dirname(fileURLToPath(import.meta.url)), 'preview-main.ts');
/** What preview-main prints once its checks pass and its state says `starting`. */
export const STARTING_LINE = '-- preview starting';
const STOP_WAIT_MS = 10_000;
const ID = /^[\w-]+$/;

/** The preview's files: `state` (.json), `log`, `stop` (Windows' stop request); undefined for an id that is no file name. */
export function previewFiles(dataDir: string, projectId: string, workspaceId: string) {
  if (!ID.test(projectId) || !TASK_ID.test(workspaceId)) return undefined;
  const base = join(dataDir, 'previews', projectId, workspaceId);
  return { base, state: `${base}.json`, log: `${base}.log`, stop: `${base}.stop` };
}

/** The label on a preview's box that names its workspace (`lamproom.preview=<project id>/<task id>`). */
export const previewLabel = (projectId: string, workspaceId: string) => `lamproom.preview=${projectId}/${workspaceId}`;

/**
 * Removes what a preview process that died without cleaning up left in Docker: its box, found by `previewLabel`, and the
 * box's own proxy and network, named after it (`lr-box-<id>-…` → `lr-proxy-<id>.internal`, `lr-net-<id>`). Best effort:
 * with no Docker (or none running) the first call fails fast and nothing else is tried.
 */
function sweep(projectId: string, workspaceId: string): void {
  const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8', timeout: 10_000, windowsHide: true });
  const ps = docker('ps', '-a', '--format', '{{.Names}}', '--filter', `label=${previewLabel(projectId, workspaceId)}`);
  if (ps.status !== 0) return;
  for (const name of ps.stdout.split('\n').filter(Boolean)) {
    const run = /^lr-box-(\w+)-/.exec(name)?.[1];
    docker('rm', '-f', name, ...(run ? [`lr-proxy-${run}.internal`] : []));
    if (run) docker('network', 'rm', `lr-net-${run}`);
  }
}

/**
 * The workspace's preview, or undefined when it has none or its process is gone: the file is then deleted, and what that
 * process left in Docker is removed (`sweep`). A failed one is kept.
 */
export function previewOf(dataDir: string, projectId: string, workspaceId: string): PreviewState | undefined {
  const at = previewFiles(dataDir, projectId, workspaceId);
  if (!at) return undefined;
  let s: PreviewState;
  try {
    s = JSON.parse(readFileSync(at.state, 'utf8'));
  } catch {
    return undefined; // none (written whole, so never half)
  }
  if (typeof s?.pid !== 'number') return undefined;
  if (s.state === 'failed') return s;
  // A start time `ps` could not read (it timed out, or no fork) is unknown, not another process's: the pid is trusted.
  if (alive(s.pid)) {
    const st = s.pidStart && processStart(s.pid);
    if (!s.pidStart || st === undefined || st === s.pidStart) return s;
  }
  rmSync(at.state, { force: true });
  sweep(projectId, workspaceId);
  return undefined;
}

/** What a preview of task `id` in `folder` (a repo of a project, or a folder in it) runs, or why it may not. */
export interface PreviewPlan { repo: Repo; project: Project; row: WorkspaceRow; folder: string; app: AppSettings; settings: ProjectSettings }

/**
 * The refusals a start makes before anything runs, and what it then runs: `app:` from the workspace's `.lamproom.yaml`,
 * else the base branch's; the sandbox settings always from the base branch's, as a run reads them.
 */
export function previewPlan(dataDir: string, runsDir: string, folder: string, id: string): PreviewPlan | { error: string } {
  if (!TASK_ID.test(id)) return { error: `task id ${JSON.stringify(id)}: use letters, digits, - and _, starting with a letter or digit` };
  const repo = openRepo(folder, dataDir);
  if ('error' in repo) return repo;
  const project = findProject(dataDir, repo.root);
  if (!project) return { error: `${repo.root} is not in a Lamproom project` };
  const row = inspectOne(repo, id, runsDir);
  if (!existsSync(row.path)) return { error: `task ${id} has no workspace in ${repo.root}` };
  if (row.state === 'broken') return { error: `${row.problem}; fix it with: ${row.fix}` };
  if (row.state === 'running') return { error: `a run is working in task ${id}'s workspace${row.pid ? ` (pid ${row.pid})` : ''}; preview it once the run ends` };
  const here = join(row.path, repo.sub);
  const own = projectSettings(here);
  if (!own.ok) return { error: own.errors.join('; ') };
  const file = baseProjectFile(repo.root, project.baseBranch, repo.sub);
  if ('error' in file) return file;
  const base = withAnalysis(projectSettings(here, file.file), proposalOf(runsDir, project)); // the analysis's app command where neither file sets one
  if (!base.ok) return { error: base.errors.join('; ') };
  const app = own.settings.app ?? base.settings.app;
  if (!app) return { error: 'Set the app command in Settings → General' };
  return { repo, project, row, folder: here, app, settings: base.settings };
}

const already = (id: string, s: PreviewState) => `a preview of task ${id} is already ${s.url ? `running at ${s.url}` : 'starting'}`;

/** Starts task `workspaceId`'s preview; resolves once its process says it is starting, or with why it refused. */
export async function startPreview(dataDir: string, runsDir: string, folder: string, workspaceId: string): Promise<{ ok: true; state: PreviewState } | { ok: false; error: string }> {
  const plan = previewPlan(dataDir, runsDir, folder, workspaceId);
  if ('error' in plan) return { ok: false, error: plan.error };
  const at = previewFiles(dataDir, plan.project.id, workspaceId);
  if (!at) return { ok: false, error: `project id ${JSON.stringify(plan.project.id)} is no file name` };
  const now = previewOf(dataDir, plan.project.id, workspaceId);
  if (now && now.state !== 'failed') return { ok: false, error: already(workspaceId, now) };
  sweep(plan.project.id, workspaceId); // a box whose process died with no state file left (deleted by hand, or never read)
  mkdirSync(dirname(at.state), { recursive: true, mode: 0o700 });
  for (const f of [now ? at.state : '', at.log, at.stop]) if (f) rmSync(f, { force: true }); // a failed one's, replaced
  writeFileSync(at.log, '', { mode: 0o600 }); // owner-only: the app's output can print a secret
  const r = await launch([folder, workspaceId], dataDir, dataDir, at.log, new RegExp(`^${STARTING_LINE}$`, 'm'), undefined, false, PREVIEW_MAIN, runsDir);
  if ('said' in r) return { ok: false, error: refusalLine(r.said) };
  const state = previewOf(dataDir, plan.project.id, workspaceId);
  return state ? { ok: true, state } : { ok: false, error: `the preview stopped as it started; its output is in ${at.log}` };
}

/** How many files Git sees uncommitted in task `id`'s workspace; undefined when it cannot say. */
function uncommitted(dataDir: string, projectId: string, id: string): number | undefined {
  const project = readProjects(dataDir).find((p) => p.id === projectId);
  if (!project) return undefined;
  const r = hostGit(project.repoPath, join(project.repoPath, '.lamproom', 'worktrees', `task-${id}`), ['status', '--porcelain', '--untracked-files=normal']);
  return 'refused' in r || r.status !== 0 ? undefined : r.stdout.split('\n').filter(Boolean).length;
}

/**
 * Stops task `workspaceId`'s preview and waits up to 10 s for it to clean up. `stopped`: a preview was running and has
 * stopped; `running`: it was asked to stop and is still running after the wait; `leftFiles`: files Git sees now that it
 * did not as the preview started (build output `.gitignore` misses). A failed preview's file is cleared. On Windows a
 * stop file asks it to stop, as a run's does.
 */
// ponytail: a fixed 10 s wait; slow Docker can outlast it, and the caller then says so (Deferred Work)
export async function stopPreview(dataDir: string, projectId: string, workspaceId: string, platform: NodeJS.Platform = process.platform): Promise<{ stopped: boolean; running?: true; leftFiles?: number }> {
  const at = previewFiles(dataDir, projectId, workspaceId);
  const s = previewOf(dataDir, projectId, workspaceId);
  if (!at || !s) return { stopped: false };
  if (s.state !== 'failed') {
    if (platform === 'win32') writeFileSync(at.stop, '');
    else {
      try {
        process.kill(s.pid, 'SIGTERM');
      } catch {
        // gone already: previewOf below deletes its file
      }
    }
    for (const end = performance.now() + STOP_WAIT_MS; performance.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      const now = previewOf(dataDir, projectId, workspaceId);
      if (!now || now.state === 'failed') break;
    }
    const now = previewOf(dataDir, projectId, workspaceId);
    if (now && now.state !== 'failed') return { stopped: false, running: true };
  }
  rmSync(at.state, { force: true });
  if (s.state === 'failed') return { stopped: false };
  const left = (uncommitted(dataDir, projectId, workspaceId) ?? 0) - (s.filesAtStart ?? Infinity);
  return { stopped: true, ...(left > 0 && { leftFiles: left }) };
}

/** The preview's last `lines` lines of output; '' when it has none. */
export function previewLog(dataDir: string, projectId: string, workspaceId: string, lines = 80): string {
  const at = previewFiles(dataDir, projectId, workspaceId);
  if (!at) return '';
  let fd: number;
  try {
    fd = openSync(at.log, 'r');
  } catch {
    return '';
  }
  try {
    // ponytail: the last 256 KB, which holds 80 lines unless they are very long
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, 256 * 1024));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString('utf8').split('\n').filter((l, i, all) => l || i < all.length - 1).slice(-lines).join('\n');
  } finally {
    closeSync(fd);
  }
}

/** The state as the page and the terminal get it: `pidStart` is this host's own check of the process, not theirs. */
export const previewView = ({ pidStart: _, ...s }: PreviewState): Omit<PreviewState, 'pidStart'> => s;

/** `previewLog` as text for a screen: colours, cursor moves and other control characters (a dev server writes them) are dropped. */
export function plainLog(text: string): string {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '') // CSI, OSC, two-byte escapes
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
}

/** Why a land, clean, run or project removal refuses: the preview outlived its stop. */
export const wouldNotStop = (id: string) => `the preview of task ${id} would not stop; stop it first`;

/**
 * Stops task `id`'s preview before its workspace is landed or removed, whichever repo of a project `folder` is in; a
 * folder that is no repo of a project has none, and the land or removal says so itself. `error`: it would not stop.
 */
export async function stopBeforeRemoval(dataDir: string, folder: string, id: string): Promise<{ error: string } | { stopped: boolean }> {
  const repo = openRepo(folder, dataDir);
  const project = 'error' in repo ? undefined : findProject(dataDir, repo.root);
  if (!project || !TASK_ID.test(id)) return { stopped: false };
  const r = await stopPreview(dataDir, project.id, id);
  return r.running ? { error: wouldNotStop(id) } : { stopped: r.stopped };
}

/**
 * Stops every live preview of project `projectId`, before the project is forgotten (nothing could find them after).
 * `error`: one would not stop, and the project must stay. `stop`: a stand-in for tests.
 */
export async function stopProjectPreviews(dataDir: string, projectId: string, stop: typeof stopPreview = stopPreview): Promise<{ error: string } | undefined> {
  if (!ID.test(projectId)) return undefined;
  let names: string[] = [];
  try {
    names = readdirSync(join(dataDir, 'previews', projectId)).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5));
  } catch {
    return undefined; // none
  }
  for (const id of names) {
    const r = await stop(dataDir, projectId, id);
    const left = previewOf(dataDir, projectId, id); // a stand-in may not say `running`
    if (r.running || (left && left.state !== 'failed')) return { error: wouldNotStop(id) };
  }
  return undefined;
}

/** Deletes what the project's previews left: their state and logs (a removed project has no use for them). */
export function dropProjectPreviews(dataDir: string, projectId: string): void {
  if (ID.test(projectId)) rmSync(join(dataDir, 'previews', projectId), { recursive: true, force: true });
}
