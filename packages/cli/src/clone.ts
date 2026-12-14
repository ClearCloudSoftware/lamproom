/**
 * Cloning a GitHub repo into a project: where it goes, then a job that runs `gh repo clone`, keeps git's output for
 * the wizard to show, and registers the project once git is done. Nothing is registered for a clone that fails.
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { absolutePath, endWithProcess, killTree } from '@lamproom/adapters';
import { readAppSettings, updateAppSettings } from './app-settings.ts';
import { printableLine } from './ask/terminal.ts';
import { refusalLine } from './flow-start.ts';
import { isDir, isFile, toAbs } from './config.ts';
import { type Limits, limitsError, PROJECT_FILE, projectLimits } from './project.ts';
import { createProject, ownerOf, type Project, readProjects, type Result } from './projects.ts';
import { type TaskChoice, TaskChoiceSchema, describeChoice } from './task-source-rules.ts';
import { FOLDER, FOLDER_RE, type Overrides, OverridesSchema, PROJECT_TYPES, type ProjectTypeId, trustText } from './settings.ts';

/** `owner/name` as GitHub allows them; anything else never reaches gh's arguments. */
export const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const expand = (p: string) => toAbs(p.trim().replace(/\/+$/, ''), '/');
/** `folder` with its nearest existing part resolved through symlinks, so it compares with a registered repo's path. */
function realTarget(folder: string): string {
  const rest: string[] = [];
  let at = folder;
  while (!existsSync(at) && dirname(at) !== at) {
    rest.unshift(basename(at));
    at = dirname(at);
  }
  return join(realpathSync.native(at), ...rest);
}
const holdsSomething = (folder: string) => isDir(folder) && readdirSync(folder).length > 0;

/** `<parent>/<name>`, or `-2`, `-3`… past a folder that holds something or is `taken` (a clone in flight). */
export function cloneTarget(parent: string, name: string, taken: Set<string> = new Set()): string {
  const base = join(expand(parent), name);
  let folder = base;
  for (let n = 2; holdsSomething(folder) || taken.has(folder); n++) folder = `${base}-${n}`;
  return folder;
}

/** The folders projects were cloned into, newest first, once each, leaving out `exclude` (the default). */
export function recentParents(projects: Pick<Project, 'repoPath' | 'createdAt' | 'source'>[], exclude: string): string[] {
  const newest = projects.filter((p) => p.source.kind === 'github').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...new Set(newest.map((p) => dirname(p.repoPath)))].filter((d) => d !== expand(exclude));
}

/** `parent`: the folder the clone goes inside, absolute or from `~/`; `makeDefault`: save it as the projects folder. */
export interface CloneInput { repo: string; type: ProjectTypeId; parent: string; makeDefault: boolean; overrides: Overrides; limits: Limits; tasks: TaskChoice }
/** `lines`: git's output, a progress line replaced as it moves, then Lamproom's own `-- …` lines. `followUp`: set at done when an analysis follows; it always ends with a `-- analysis …` line, which the wizard waits for. */
export interface CloneJob { id: string; repo: string; folder: string; phase: 'cloning' | 'setting up' | 'done' | 'failed'; pct: number; lines: string[]; project?: Project; notCommitted?: string; error?: string; projectFile?: 'new' | 'changed'; finishedAt?: number; followUp?: true }

// ponytail: jobs live in this process; a restart mid-clone loses the job (the wizard says so) and may leave a partial folder
const jobs: Map<string, CloneJob> = ((globalThis as { __lrClones?: Map<string, CloneJob> }).__lrClones ??= new Map());

/** How long a finished job stays for a wizard tab in the background to find it when it polls again. */
const KEEP_MS = 60 * 60_000;

export const cloneJob = (id: string) => jobs.get(id);
const inFlight = () => [...jobs.values()].filter((j) => j.phase === 'cloning' || j.phase === 'setting up');
const fail = (status: 400 | 409, error: string) => ({ ok: false as const, status, error });

/**
 * What starts the repo analyst on a new project (`buildThenAnalyse`, which builds the knowledge assets first); `say`
 * adds a line to the clone's log. It runs after the job is done, so it can take minutes; its result line is added when
 * it settles. Its refusal is logged, never the clone's failure.
 */
export type Analyse = (project: Project, say: (line: string) => void) => Promise<{ ok: true; run: string } | { ok: false; error: string }>;

/**
 * Checks everything a clone needs before it starts, then starts it; the job is returned at once and fills as git goes.
 * `quietMs`: how long git may say nothing before the clone is stopped and failed (a stalled network, a prompt).
 * `analyse`: started, not awaited, once the project is registered and the job is done; none starts no analysis. Its
 * lines also go to `log` (the server log), because the wizard stops reading the job at done.
 */
export function startClone(dataDir: string, flowsDir: string, input: CloneInput, gh = 'gh', quietMs = 5 * 60_000, analyse?: Analyse, log: (line: string) => void = console.log): Result<CloneJob> {
  for (const [id, j] of jobs) if (j.finishedAt && Date.now() - j.finishedAt > KEEP_MS) jobs.delete(id);
  if (!REPO.test(input.repo)) return fail(400, `not a GitHub repository: ${input.repo}`);
  const type = PROJECT_TYPES[input.type];
  if (!type) return fail(400, `no project type "${input.type}"`);
  if (type.soon) return fail(400, `${type.name} projects are coming soon`);
  if (!FOLDER_RE.test(input.parent.trim())) return fail(400, FOLDER);
  const ov = OverridesSchema.safeParse(input.overrides);
  if (!ov.success) return fail(400, ov.error.issues[0].message);
  const tasks = TaskChoiceSchema.safeParse(input.tasks);
  if (!tasks.success) return fail(400, `tasks: ${tasks.error.issues[0].message}`);
  const badLimits = limitsError(input.limits);
  if (badLimits) return fail(400, badLimits);
  if (inFlight().some((j) => j.repo === input.repo)) return fail(409, `${input.repo} is being cloned`);
  const twin = readProjects(dataDir).find((p) => p.source.kind === 'github' && p.source.repo === input.repo);
  if (twin) return fail(409, `${input.repo} is already the project ${twin.name}`);

  const [owner, name] = input.repo.split('/');
  const folder = cloneTarget(input.parent, name, new Set(inFlight().map((j) => j.folder)));
  const outer = ownerOf(readProjects(dataDir), realTarget(folder));
  if (outer) return fail(409, `${folder} is inside project ${outer.name}'s repo; choose a folder outside that repo`);
  const job: CloneJob = { id: randomUUID(), repo: input.repo, folder, phase: 'cloning', pct: 0, lines: [`$ gh repo clone ${input.repo} ${folder}`] };
  jobs.set(job.id, job);

  // Its own process group, so stopping it stops the git that gh runs too; on Windows the tree kill reaches git, and gh
  // left attached dies with the server. No prompts: ssh asks on the terminal otherwise. PATH's absolute entries only: the
  // git gh runs starts a filter (git-lfs) from the new work tree, where a relative entry would find one the repo ships.
  const detached = process.platform !== 'win32';
  const child = spawn(gh, ['repo', 'clone', input.repo, folder, '--', '--progress'], {
    detached,
    windowsHide: true,
    env: absolutePath({ ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }, [folder]),
  });
  if (detached) endWithProcess(child); // the server's end ends the clone's group too
  const end = (patch: Partial<CloneJob>) => Object.assign(job, patch, { finishedAt: Date.now() });
  let quiet: NodeJS.Timeout | undefined;
  const hush = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      end({ phase: 'failed', error: `git went quiet for ${quietMs >= 60_000 ? `${quietMs / 60_000} min` : `${quietMs / 1000} s`}, so the clone was stopped; check the network and the GitHub CLI’s login, then try again` });
      if (child.pid) killTree(child.pid, 'SIGKILL', true);
    }, quietMs);
  };
  hush();
  let rest = '';
  const take = (chunk: Buffer) => {
    hush();
    const parts = (rest + chunk.toString()).split(/\r|\n/);
    rest = parts.pop() ?? '';
    for (const line of parts.map((l) => l.trimEnd()).filter(Boolean)) {
      // git rewrites a line per phase as it moves ("Receiving objects:  50%"), with `remote:` lines between them;
      // keep only each phase's latest
      const phase = /^(.*?:)\s+\d+%/.exec(line)?.[1];
      const at = phase ? job.lines.findLastIndex((l) => l.startsWith(phase) && /^.*?:\s+\d+%/.test(l)) : -1;
      if (at >= 0) job.lines[at] = line;
      else job.lines.push(line);
      const pct = /^Receiving objects:\s+(\d+)%/.exec(line);
      if (pct) job.pct = Number(pct[1]);
    }
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  child.on('error', (e) => {
    clearTimeout(quiet);
    end({ phase: 'failed', error: e.message });
  });
  child.on('close', (code) => {
    if (rest.trim()) take(Buffer.from('\n'));
    clearTimeout(quiet); // after the last output, which starts the clock again
    if (job.phase === 'failed') return;
    if (code !== 0) return end({ phase: 'failed', error: job.lines.at(-1) ?? `gh exited ${code}` });
    job.phase = 'setting up';
    job.pct = 100;
    const hadFile = isFile(join(folder, PROJECT_FILE));
    const made = createProject(dataDir, flowsDir, { name, owner, repoPath: folder, type: input.type, source: { kind: 'github', repo: input.repo }, overrides: ov.data, limits: input.limits });
    if (!made.ok) return end({ phase: 'failed', error: made.error });
    const { notCommitted, ...p } = made.value;
    job.project = p; // known from here, so the wizard shows its notices while the analysis is still starting; `done` is the phase
    if (notCommitted) job.notCommitted = notCommitted;
    const own = Object.keys(p.overrides);
    const limits = [input.limits.memoryMb && `${input.limits.memoryMb} MB`, input.limits.cpus && `${input.limits.cpus} CPUs`].filter(Boolean).join(' · ');
    const wrote = limits && projectLimits(folder).ok;
    if (wrote) job.projectFile = hadFile ? 'changed' : 'new';
    const app = input.makeDefault ? updateAppSettings(dataDir, { projectsFolder: input.parent.trim() }) : undefined;
    job.lines.push(
      ...(app?.ok ? [`-- your projects folder is now ${input.parent.trim()} (app settings); new projects clone there`] : []),
      '-- added .lamproom/ to .git/info/exclude',
      `-- project ${p.name} registered at /p/${p.slug}: ${type.name}, ${trustText(p.overrides.trust ?? type.defaults.trust ?? readAppSettings(dataDir).trust)}`,
      `-- task source: ${describeChoice(input.tasks)}`,
      own.length ? `-- overrides: ${own.join(', ')}` : '-- every setting inherited',
      ...(notCommitted ? [`-- .lamproom.yaml is not committed: ${notCommitted}`] : []),
      ...(!limits ? [] : wrote ? [`-- wrote .lamproom.yaml: sandbox limits ${limits}`] : ['-- .lamproom.yaml in the repo does not pass, so the limits were not written; the project page says why']),
    );
    end({ phase: 'done', project: p, ...(analyse && { followUp: true as const }) }); // the wizard stops here; the build and the analysis go on without it
    if (!analyse) return;
    const said = (r: Awaited<ReturnType<Analyse>>) => (r.ok ? `-- analysis started: run ${r.run}` : `-- analysis not started: ${refusalLine(r.error)}`);
    // detached; the async wrapper turns a synchronous throw into a rejection, and the catch keeps any rejection from reaching the server
    const note = (line: string) => (job.lines.push(line), log(`-- clone ${input.repo}: ${printableLine(line).replace(/^-- /, '')}`));
    void (async () => analyse(p, note))()
      .catch((e: Error) => ({ ok: false as const, error: e.message }))
      .then((r) => note(said(r)));
  });
  return { ok: true, value: job };
}
