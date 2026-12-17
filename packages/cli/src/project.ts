/**
 * A project's own settings: `.lamproom.yaml` in the folder a flow runs in, committed with the repo. What a
 * step may use depends on the repo (its test suite) and the machine, not on the recipe, so no flow sets these.
 */
import { execFile, spawnSync } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join, sep } from 'node:path';
import { hostGit } from '@lamproom/adapters';
import { type Document, isMap, isScalar, parseDocument, YAMLMap } from 'yaml';
import { z } from 'zod';
import { IMAGE_REF, IMAGE_REF_ERROR } from './box-image.ts';
import { isFile, issueLines, readYaml } from './config.ts';

export { IMAGE_REF, IMAGE_REF_ERROR };

export const PROJECT_FILE = '.lamproom.yaml';

/** What every container of a run may use: memory in MB, CPUs as a count (1.5 is a CPU and a half). */
export interface Limits { memoryMb?: number; cpus?: number }
/** What `app-check.ts` starts: `command` serves on `$PORT`, and `paths` are fetched once it answers. */
export interface AppSettings { command: string; paths: string[] }
/** `checkCommand`: what a shell step with an empty `shell:` runs, such as `pnpm lint && pnpm test`. `app`: what the app check runs. `image`: the Docker image its boxes use in place of the analysis's (`sandbox.image`). */
export interface ProjectSettings { limits: Limits; checkCommand?: string; app?: AppSettings; image?: string }

const PATH_ERROR = 'a path on the app: starts with / (not // or a backslash), no control characters, at most 200 characters';
const AppSchema = z
  .object({
    // A newline or tab is a fine part of a shell script; any other control character is refused (a NUL makes the spawn throw)
    command: z.string().trim().min(1).max(2000).refine((c) => !/[\x00-\x08\x0b-\x1f\x7f]/.test(c), { error: 'a command with no control character but a tab or a newline' }),
    paths: z
      .array(z.string().max(200, { error: PATH_ERROR }).regex(/^\/(?![\/\\])[^\x00-\x1f\x7f\\]*$/, { error: PATH_ERROR }))
      .min(1)
      .max(20)
      .default(['/']),
  })
  .strict();

const Schema = z
  .object({
    check_command: z.string().trim().min(1).optional(),
    app: AppSchema.optional(),
    sandbox: z.object({ memory_mb: z.number().int().min(64).optional(), cpus: z.number().positive().optional(), image: z.string().regex(IMAGE_REF, { error: IMAGE_REF_ERROR }).optional() }).strict().optional(),
  })
  .strict();

/**
 * The folder's settings; none when it has no `.lamproom.yaml`, or one with nothing in it (empty, only comments, or only
 * `---`, `null` or `~`). `file`: the file's text to read in place of the folder's, null for none (a task workspace's run
 * takes it from the base branch, `baseProjectFile`).
 */
export function projectSettings(folder: string, file?: string | null): { ok: true; settings: ProjectSettings } | { ok: false; errors: string[] } {
  if (file === null || (file === undefined && !isFile(join(folder, PROJECT_FILE)))) return { ok: true, settings: { limits: {} } };
  const text = file ?? readFileSync(join(folder, PROJECT_FILE), 'utf8');
  const doc = parseDocument(text);
  if (!doc.errors.length && (doc.contents === null || (isScalar(doc.contents) && doc.contents.value === null))) return { ok: true, settings: { limits: {} } }; // removing the only key leaves this
  const read = readYaml(PROJECT_FILE, folder, text);
  if (!read.ok) return { ok: false, errors: read.errors.map((l) => `${join(folder, l)}`) };
  const r = Schema.safeParse(read.raw);
  if (!r.success) return { ok: false, errors: r.error.issues.flatMap((i) => issueLines(i, read.raw)).map((l) => `${read.abs}: ${l}`) };
  const sb = r.data.sandbox ?? {};
  const limits = { ...(sb.memory_mb !== undefined && { memoryMb: sb.memory_mb }), ...(sb.cpus !== undefined && { cpus: sb.cpus }) };
  return { ok: true, settings: { limits, ...(r.data.check_command && { checkCommand: r.data.check_command }), ...(r.data.app && { app: r.data.app }), ...(sb.image && { image: sb.image }) } };
}

/**
 * The settings a run and a preview use: `.lamproom.yaml`'s, with the latest finished analysis's check and app commands
 * where the file sets none. The file's own value is an override; the analysis's needs no Accept.
 */
export function withAnalysis<R extends ReturnType<typeof projectSettings>>(r: R, proposed?: { checkCommand: string | null; appCommand: string | null }): R {
  if (!r.ok || !proposed) return r;
  const s = r.settings;
  return {
    ...r,
    settings: {
      ...s,
      ...(!s.checkCommand && proposed.checkCommand && { checkCommand: proposed.checkCommand }),
      ...(!s.app && proposed.appCommand && { app: { command: proposed.appCommand, paths: ['/'] } }),
    },
  };
}

/**
 * `.lamproom.yaml` at `sub` (a folder relative to the repo's top, '' for the top) as committed on `branch` of the repo at
 * `root`, HEAD when null: its text, or null when that commit has none. A task workspace's run reads this, not its
 * worktree's copy, which the task's agents may have edited and committed.
 */
export function baseProjectFile(root: string, branch: string | null, sub: string): { file: string | null } | { error: string } {
  const commit = hostGit(root, root, ['rev-parse', '--verify', '--quiet', `${branch ? `refs/heads/${branch}` : 'HEAD'}^{commit}`]);
  if ('refused' in commit) return { error: commit.refused };
  if (commit.status !== 0) return { error: `${PROJECT_FILE} is read from the base branch ${branch ?? 'HEAD'}, which is not a commit in ${root}` };
  const at = `${commit.stdout.trim()}:${[...sub.split(sep).filter(Boolean), PROJECT_FILE].join('/')}`;
  const type = hostGit(root, root, ['cat-file', '-t', at]);
  if ('refused' in type) return { error: type.refused };
  if (type.status !== 0) return { file: null };
  if (type.stdout.trim() !== 'blob') return { error: `${at}: not a file` };
  const blob = hostGit(root, root, ['cat-file', 'blob', at]);
  if ('refused' in blob) return { error: blob.refused };
  return blob.status === 0 ? { file: blob.stdout } : { error: `${at}: git could not read it: ${blob.stderr.trim()}` };
}

/** The folder's limits; none when it has no `.lamproom.yaml`. `file` as in `projectSettings`. */
export function projectLimits(folder: string, file?: string | null): { ok: true; limits: Limits } | { ok: false; errors: string[] } {
  const r = projectSettings(folder, file);
  return r.ok ? { ok: true, limits: r.settings.limits } : r;
}

/**
 * Edits the folder's `.lamproom.yaml`, keeping its other keys and comments; the file is made when there is none,
 * and goes when the edit leaves nothing in it, not even a comment. A file that does not pass is left as it is.
 */
function editProjectFile(folder: string, edit: (doc: Document) => void): { ok: true } | { ok: false; errors: string[] } {
  const now = projectSettings(folder);
  if (!now.ok) return now;
  const path = join(folder, PROJECT_FILE);
  const doc = parseDocument(isFile(path) ? readFileSync(path, 'utf8') : '');
  // No file, an empty one, or `---`, `null` or `~` alone: an empty mapping to add to, with the comments the file held (the yaml
  // library cannot set or delete in a document with no mapping). An edit that adds nothing leaves the file as it was.
  const bare = doc.contents == null || (isScalar(doc.contents) && doc.contents.value === null);
  if (bare) {
    const note = isScalar(doc.contents) ? [doc.contents.commentBefore, doc.contents.comment].filter(Boolean).join('\n') : '';
    doc.contents = doc.createNode({}) as YAMLMap.Parsed; // from the document, so a nested set (sandbox.memory_mb) knows its schema
    if (note) doc.commentBefore = [doc.commentBefore, note].filter(Boolean).join('\n');
  }
  edit(doc);
  if (bare && isMap(doc.contents) && !doc.contents.items.length) return { ok: true };
  const text = String(doc);
  if (text.trim() !== '{}') writeFileSync(path, text);
  else if (isFile(path)) unlinkSync(path);
  return { ok: true };
}

/** Sets or, with undefined, removes `check_command`. */
export const setCheckCommand = (folder: string, command: string | undefined) =>
  editProjectFile(folder, (doc) => (command?.trim() ? doc.set('check_command', command.trim()) : doc.delete('check_command')));

/**
 * Sets or, with undefined, removes `app:`. The command is `AppSchema`'s (no control character but a tab or a newline); an
 * `app:` already there keeps its `paths`, a new one gets `/`.
 */
export function setAppCommand(folder: string, command: string | undefined): { ok: true } | { ok: false; errors: string[] } {
  const c = command?.trim();
  if (c) {
    const bad = AppSchema.shape.command.safeParse(c).error;
    if (bad) return { ok: false, errors: [bad.issues[0].message] };
  }
  return editProjectFile(folder, (doc) => {
    if (!c) doc.delete('app');
    else if (doc.hasIn(['app', 'command'])) doc.setIn(['app', 'command'], c);
    else doc.set('app', doc.createNode({ command: c, paths: ['/'] }));
  });
}

const MEMORY = 'a whole number of MB, 64 or more';
const CPUS = 'more than 0; 1.5 is a CPU and a half';
export const LimitsSchema = z.strictObject({
  memoryMb: z.number({ error: MEMORY }).int({ error: MEMORY }).min(64, { error: MEMORY }).optional(),
  cpus: z.number({ error: CPUS }).positive({ error: CPUS }).optional(),
});

/** This machine's memory in MB and its CPUs: the most a limit may ask for when it is set here. */
export const machineLimits = () => ({ memoryMb: Math.floor(totalmem() / 2 ** 20), cpus: availableParallelism() });

/**
 * What is wrong with the limits, in the words the pages use; undefined when nothing is. Setting a limit also caps it
 * at `machine` (this machine's), since a box can't get more; reading a committed file doesn't, as another machine may have more.
 */
export function limitsError(limits: Limits, machine = machineLimits()): string | undefined {
  const bad = LimitsSchema.safeParse(limits).error?.issues[0].message;
  if (bad) return bad;
  if (limits.memoryMb !== undefined && limits.memoryMb > machine.memoryMb) return `${MEMORY}, at most ${machine.memoryMb}: this machine's memory`;
  if (limits.cpus !== undefined && limits.cpus > machine.cpus) return `${CPUS}, at most ${machine.cpus}: this machine's CPUs`;
}

/** Sets or, with undefined, removes `sandbox.image`, and `sandbox:` once empty. */
export function setImage(folder: string, image: string | undefined): { ok: true } | { ok: false; errors: string[] } {
  if (image !== undefined && !IMAGE_REF.test(image)) return { ok: false, errors: [IMAGE_REF_ERROR] };
  return editProjectFile(folder, (doc) => {
    if (image !== undefined) doc.setIn(['sandbox', 'image'], image);
    else if (doc.hasIn(['sandbox', 'image'])) doc.deleteIn(['sandbox', 'image']);
    const sb = doc.get('sandbox');
    if (isMap(sb) && sb.items.length === 0) doc.delete('sandbox');
  });
}

/** Sets `sandbox.memory_mb` and `sandbox.cpus` to the limits given, removing those left out, and `sandbox:` once empty. */
export function setLimits(folder: string, limits: Limits): { ok: true } | { ok: false; errors: string[] } {
  const bad = limitsError(limits);
  if (bad) return { ok: false, errors: [bad] };
  return editProjectFile(folder, (doc) => {
    for (const [key, v] of [['memory_mb', limits.memoryMb], ['cpus', limits.cpus]] as const) {
      if (v !== undefined) doc.setIn(['sandbox', key], v);
      else if (doc.hasIn(['sandbox', key])) doc.deleteIn(['sandbox', key]);
    }
    const sb = doc.get('sandbox');
    if (isMap(sb) && sb.items.length === 0) doc.delete('sandbox');
  });
}

/**
 * Without a project limit, a Docker container gets a quarter of Docker's memory, so a runaway step is killed
 * before it starves the rest (parallel steps, other containers); undefined when Docker does not say.
 */
// ponytail: a quarter, whatever the fan-out; four parallel steps at their limit can still fill Docker's memory
export function dockerDefaultMemoryMb(docker = 'docker'): number | undefined {
  return memoryOf(runSync(docker, MEM_TOTAL));
}
export async function dockerDefaultMemoryMbAsync(docker = 'docker'): Promise<number | undefined> {
  return memoryOf(await runAsync(docker, MEM_TOTAL));
}

/** Whether Docker has gVisor's `runsc` runtime installed (the Untrusted isolation tier needs it). */
export function dockerHasGvisor(docker = 'docker'): boolean {
  return gvisorIn(runSync(docker, RUNTIMES));
}
export async function dockerHasGvisorAsync(docker = 'docker'): Promise<boolean> {
  return gvisorIn(await runAsync(docker, RUNTIMES));
}

/** Why a step cannot run in `image` yet, or undefined when Docker is up and has the image. */
export function dockerNotReady(image: string, docker = 'docker', timeoutMs = DOCKER_TIMEOUT_MS): string | undefined {
  const inspect = runSync(docker, ['image', 'inspect', image], timeoutMs);
  if (inspect.status === 0) return undefined;
  if (inspect.timedOut) return noAnswer(timeoutMs);
  const info = runSync(docker, ['info'], timeoutMs);
  return info.status === 0 ? noImage(image) : info.timedOut ? noAnswer(timeoutMs) : NOT_RUNNING;
}
/** `dockerNotReady` without blocking: what a page's server calls. */
export async function dockerNotReadyAsync(image: string, docker = 'docker', timeoutMs = DOCKER_TIMEOUT_MS): Promise<string | undefined> {
  const inspect = await runAsync(docker, ['image', 'inspect', image], timeoutMs);
  if (inspect.status === 0) return undefined;
  if (inspect.timedOut) return noAnswer(timeoutMs);
  const info = await runAsync(docker, ['info'], timeoutMs);
  return info.status === 0 ? noImage(image) : info.timedOut ? noAnswer(timeoutMs) : NOT_RUNNING;
}

// --- each docker probe runs sync (a run starting) or async (a page's server) over one parser ----------------------

/** What a `docker` call said: its exit status (null when it could not run), whether it ran out of time, and its stdout. */
type Ran = { status: number | null; timedOut?: boolean; stdout: string };
const DOCKER_TIMEOUT_MS = 10_000;
const runSync = (docker: string, args: string[], timeoutMs = DOCKER_TIMEOUT_MS): Ran => {
  const r = spawnSync(docker, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  return { status: r.status, timedOut: (r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT', stdout: r.stdout ?? '' };
};
const runAsync = (docker: string, args: string[], timeoutMs = DOCKER_TIMEOUT_MS): Promise<Ran> =>
  new Promise((done) =>
    execFile(docker, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true }, (err, stdout) => done({ status: err ? null : 0, timedOut: err?.killed === true, stdout: stdout ?? '' })),
  );

const MEM_TOTAL = ['info', '--format', '{{.MemTotal}}'];
const RUNTIMES = ['info', '--format', '{{json .Runtimes}}'];
export const NOT_RUNNING = 'Docker is not running';
/** A Docker that hung is not a Docker that is off: the fix differs. */
export const noAnswer = (ms: number) => `Docker did not answer in ${ms / 1000} s`;
const noImage = (image: string) => `no image ${image}; build it from the repo root: docker build -f docker/Dockerfile -t ${image} .`;

function memoryOf(r: Ran): number | undefined {
  const total = Number(r.stdout.trim());
  return r.status === 0 && total > 0 ? Math.floor(total / 4 / 2 ** 20) : undefined;
}

function gvisorIn(r: Ran): boolean {
  if (r.status !== 0) return false;
  try {
    return 'runsc' in JSON.parse(r.stdout);
  } catch {
    return false;
  }
}
