/**
 * The projects Lamproom knows: `projects.json` in its data folder, one record per codebase. A record is thin, a
 * name, a slug for page URLs, the repo's top folder and the flow new runs start on; the repo's own settings, such
 * as its check command, stay in the repo's `.lamproom.yaml` (`project.ts`). Runs belong to the project whose
 * repo holds their folder.
 */
import { spawnSync } from 'node:child_process';
import { absolutePath, excludeLamproom, hostCommand, hostGit } from '@lamproom/adapters';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import { type ApprovalRule, ApprovalRuleSchema } from './approvals.ts';
import { budgetState, claudeNote, monthName, monthOf, startOf, windowDays } from './budget.ts';
import { expandHome, isDir, isFile, writeJsonFile } from './config.ts';
import { FLOW_NAME } from './flow-files.ts';
import { forgetAll } from './memory.ts';
import { forgetProjectRows, openDb } from './storage.ts';
import { writeTypeFlows } from './type-flows.ts';
import { NEW_PROJECT, WAIT, readyStartError, writeReadyStart, type ReadyStart } from './ready-starts.ts';
import { RUNNABLE_TYPES, type RunnableType, type TypeFlows } from '@lamproom/core';
import { projectSlug } from './slug.ts';
import { type AnalysisView, HOST, MAX_HOSTS } from './analysis.ts';
import type { KnowledgeView } from './knowledge.ts';
import type { Notice } from './notices.ts';
import type { ImportRow } from './schema.ts';
import type { TaskSource } from './task-source-rules.ts';
import { LIVE, type RunStatus, type RunSummary } from './flow-logs.ts';
import { homeOf } from './project-image.ts';
import { dropProjectSecrets } from './secrets.ts';
import { type Limits, PROJECT_FILE, projectSettings, setAppCommand, setCheckCommand, setImage, setLimits, withAnalysis } from './project.ts';
import { type AppSettings, type Knowledge, type Overrides, OverridesSchema, platformOverrides, PROJECT_TYPES, type ProjectTypeId, type Resolved, resolveSettings } from './settings.ts';

export { startOf };

/** Where the repo came from: cloned from GitHub as `owner/name`, or a folder already on this machine. */
export type Source = { kind: 'github'; repo: string } | { kind: 'local' };

/**
 * `repoPath`: the repo's top folder, real path; `defaultFlow`: the flow new runs start on, the type's first in the
 * library at registration, or null to pick one each run; `baseBranch`: the branch work starts from and lands on, the
 * one checked out at registration (null: HEAD was detached); `type`: decides its flows and the defaults its settings
 * start from; `overrides`: the settings it sets over those (`settings.ts`); `approvals`: what its owner chose to
 * allow from now on (`approvals.ts`), absent on a record from before them. `analysis`: the repo analyst's latest run
 * (`analysis-run.ts`); `networkHosts`: the hosts its owner let its sandboxes reach, never set from the repo.
 * `knowledgeBuild`: its maps' latest build, the run and the commit it mapped, null for a repo with no commits
 * (`knowledge-run.ts`).
 */
export interface Project {
  id: string;
  name: string;
  slug: string;
  repoPath: string;
  defaultFlow: string | null;
  baseBranch: string | null;
  createdAt: string;
  type: ProjectTypeId;
  source: Source;
  overrides: Overrides;
  approvals?: ApprovalRule[];
  analysis?: { run: string };
  networkHosts?: string[];
  knowledgeBuild?: { run: string; commit: string | null };
}
export type Result<T> = { ok: true; value: T } | { ok: false; status: 400 | 404 | 409; error: string };

export const SLUG = /^[a-z0-9][a-z0-9-]*$/;
export { projectSlug, slugify } from './slug.ts';
const fileOf = (dataDir: string) => join(dataDir, 'projects.json');
const BAD_APPROVAL = "an approval is { kind: 'edit' } or { kind: 'shell', prefix }";
const fail = (status: 400 | 404 | 409, error: string) => ({ ok: false as const, status, error });

export function readProjects(dataDir: string): Project[] {
  const file = fileOf(dataDir);
  const projects = isFile(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Partial<Project>[]) : [];
  // A record from before types, sources and overrides: a local software project with nothing overridden.
  return projects.map((p) => ({ ...p, type: p.type ?? 'software', source: p.source ?? { kind: 'local' }, overrides: p.overrides ?? {} }) as Project);
}

/** The project a command's `--project` (or `<project>`) names: by its slug or its id. `findProject` (isolation.ts) finds one by a folder. */
export const projectByRef = (dataDir: string, ref: string): Project | undefined => readProjects(dataDir).find((p) => p.slug === ref || p.id === ref);

// ponytail: read, change, write with no lock; the app, lr-run-flow (addApproval) and the knowledge scheduler all write, so a rare simultaneous write could be lost
const writeProjects = (dataDir: string, projects: Project[]) => writeJsonFile(fileOf(dataDir), projects);

/** Keeps `run` as the project's latest repo analysis; nothing when the project is gone. */
export function setAnalysisRun(dataDir: string, id: string, run: string): void {
  const all = readProjects(dataDir);
  const p = all.find((x) => x.id === id);
  if (!p) return;
  p.analysis = { run };
  writeProjects(dataDir, all);
}

/** Keeps `build` as the project's latest knowledge build; nothing when the project is gone. */
export function setKnowledgeBuild(dataDir: string, id: string, build: { run: string; commit: string | null }): void {
  const all = readProjects(dataDir);
  const p = all.find((x) => x.id === id);
  if (!p) return;
  p.knowledgeBuild = build;
  writeProjects(dataDir, all);
}

/** The git repo holding `path` (absolute, or from `~/`): its top folder, as a real path. */
export function repoRoot(path: string): Result<string> {
  const p = expandHome(path.trim());
  if (!isAbsolute(p)) return fail(400, 'the repo folder must be an absolute path, or start with ~/');
  if (!isDir(p)) return fail(400, `${p}: no such folder`);
  // Plain git: registering trusts the repo the person names (createProject refuses one inside a project's repo, which a box
  // may have made); from then on Lamproom's git uses only its .git (hostGit).
  // PATH's absolute entries only: the folder may be one a box wrote, holding a planted `git` a relative entry would find.
  // git by its path (`hostCommand`): on Windows a bare name is looked up in the cwd, this folder, first.
  const env = absolutePath(process.env, [p]);
  let bin: ReturnType<typeof hostCommand>;
  try {
    bin = hostCommand('git', ['rev-parse', '--show-toplevel', '--absolute-git-dir'], process.platform, env);
  } catch (e) {
    return fail(400, (e as Error).message);
  }
  const { command, args, ...verbatim } = bin;
  const git = spawnSync(command, args, { ...verbatim, cwd: p, env, encoding: 'utf8', windowsHide: true });
  if (git.error || git.status !== 0) return fail(400, `${p}: not in a git repository; run git init there first`);
  // A .git a box wrote can name any work tree (core.worktree) or git dir: the folder must be in the one, and git's
  // dir the repo's own.
  // `.native`: the case on disk, as git gives it, on a case-insensitive disk too.
  const [top, gitDir] = git.stdout.trim().split('\n').map((l) => realpathSync.native(l));
  const here = realpathSync.native(p);
  if (here !== top && !here.startsWith(top + sep)) return fail(400, `${p} is not inside ${top}, the repo git names for it; a sandboxed run may have made its .git`);
  if (gitDir !== join(top, '.git')) return fail(400, `${top}'s git dir is ${gitDir}, not ${join(top, '.git')}; register the repo's own folder`);
  return { ok: true, value: top };
}

/** True when the run's folder is the project's repo or a folder inside it. */
export const owns = (p: Pick<Project, 'repoPath'>, folder: string) => folder === p.repoPath || folder.startsWith(p.repoPath + sep);

/**
 * The project of `realFolder` among `projects`: the innermost whose repo holds it, so a repo inside another project's
 * is its own project and the outer one's settings never apply to it.
 */
export const ownerOf = <P extends Pick<Project, 'repoPath'>>(projects: P[], realFolder: string) =>
  projects.filter((p) => owns(p, realFolder)).reduce<P | undefined>((best, p) => (best && best.repoPath.length >= p.repoPath.length ? best : p), undefined);

const flowCheck = (flowsDir: string, flow: string | null | undefined) =>
  flow && (!FLOW_NAME.test(flow) || !isFile(join(flowsDir, `${flow}.yaml`))) ? `no flow "${flow}" in the library` : undefined;

/**
 * `owner`: the repo's owner, for the slug when the name's is taken; `limits` and `checkCommand` go into the repo's
 * `.lamproom.yaml`, the rest onto the record.
 */
export interface NewProject {
  name: string;
  repoPath: string;
  type: ProjectTypeId;
  source?: Source;
  slug?: string;
  owner?: string;
  overrides?: Overrides;
  limits?: Limits;
  checkCommand?: string;
}

/** git's output in the repo at `repo`, through `hostGit`; undefined when it fails or is refused. */
const gitOut = (repo: string, ...args: string[]) => {
  const r = hostGit(repo, repo, args);
  return 'refused' in r || r.status !== 0 ? undefined : r.stdout.trim();
};
/** The branch checked out, even in a repo with no commits yet; undefined when HEAD is detached. */
export const currentBranch = (repo: string) => gitOut(repo, 'symbolic-ref', '--short', '-q', 'HEAD');

const REASON_MAX = 2000; // characters of git's reason a save answers with

/** Git reads a pathspec as plain text, never as `:(glob)` or other magic: a file name can come from an agent. */
export const LITERAL_PATHSPECS = { GIT_LITERAL_PATHSPECS: '1' };

/**
 * Commits `file` (relative to the checkout) alone, with `message`, when `base` is the branch checked out. It is a
 * literal pathspec commit, so whatever else is staged stays staged and out of it, and a file name is never read as a
 * pattern. A task worktree is cut from the base's last commit, so what its runs should see has to be committed
 * there. Hooks never run (`hostGit`). Returns why it did not commit: the checkout is on another branch, or git
 * refuses (signing, no user name), its words cut to the last `REASON_MAX` characters. The file stays as it is then.
 * `at`: a task worktree `cwd` of the repo at `repo`, whose branch is `base`, and `unsigned` to commit without a
 * signature, as its step commits are. Otherwise it signs as the land's own merge and squash commits do
 * (workspace-git.ts), and as `commitProjectFile` always did.
 */
export function commitRepoFile(repo: string, base: string | null, file: string, message: string, at: { cwd?: string; unsigned?: true } = {}): string | undefined {
  const cwd = at.cwd ?? repo;
  const head = hostGit(repo, cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const on = 'refused' in head || head.status !== 0 ? undefined : head.stdout.trim();
  if (!base || on !== base) return `${cwd} is on ${on ?? 'no branch'}, not ${base ?? 'a base branch'}, so ${file} was not committed`;
  const run = (...args: string[]) => {
    const r = hostGit(repo, cwd, args, { env: LITERAL_PATHSPECS });
    if ('refused' in r) return r.refused;
    if (r.status === 0) return undefined;
    const why = r.stderr?.trim() || r.stdout?.trim() || r.error?.message || `git ${args[0]} failed`;
    return why.length > REASON_MAX ? `…${why.slice(-REASON_MAX)}` : why; // a chatty signing program's last words say why it refused
  };
  return run('add', '--', file) ?? run('commit', ...(at.unsigned ? ['--no-gpg-sign'] : []), '-q', '-m', message, '--', file);
}

/**
 * Commits `.lamproom.yaml` alone, as Lamproom just wrote it, when the base branch is checked out: a task worktree is
 * cut from that branch's last commit, so its runs see the check command and limits only once they are committed. On
 * another branch the file stays uncommitted and `repoProblems` says so. Returns git's reason when git refuses.
 */
function commitProjectFile(repo: string, base: string | null): string | undefined {
  const r = hostGit(repo, repo, ['status', '--porcelain=v1', '--untracked-files=normal', '--', PROJECT_FILE]);
  if ('refused' in r || r.status !== 0) return `git cannot read ${repo}: ${'refused' in r ? r.refused : r.stderr?.trim() || r.error?.message || 'git status failed'}`;
  const st = base && currentBranch(repo) === base ? r.stdout.trim() : undefined;
  if (!st) return; // another branch, which repoProblems reports, or nothing changed
  const xy = st.slice(0, 2);
  const verb = xy === '??' || xy.includes('A') ? 'Add' : xy.includes('D') ? 'Remove' : 'Update';
  return commitRepoFile(repo, base, PROJECT_FILE, `${verb} ${PROJECT_FILE}, Lamproom's project settings`);
}

/** What a save answers: the project, and git's reason when the `.lamproom.yaml` it wrote could not be committed. */
export type Saved = Project & { notCommitted?: string };

/** The first issue's message, as a 400. */
const overridesError = (ov: unknown) => {
  const r = OverridesSchema.safeParse(ov);
  return r.success ? undefined : fail(400, r.error.issues[0].message);
};
const hasLimits = (l: Limits | undefined): l is Limits => !!l && (l.memoryMb !== undefined || l.cpus !== undefined);

/**
 * Registers a repo. 400 for a folder that is not a git repo, a type not offered yet or overrides that do not pass;
 * 409 when the repo or the slug given already has a project, or the repo is inside a project's. A slug left out comes
 * from `projectSlug`. Limits and a check command given are written to the repo's `.lamproom.yaml`, unless that file
 * does not pass.
 */
export function createProject(dataDir: string, flowsDir: string, input: NewProject, now = new Date(), os: string = process.platform): Result<Saved> {
  const name = input.name.trim();
  if (!name) return fail(400, 'name the project');
  const type = PROJECT_TYPES[input.type];
  if (!type) return fail(400, `no project type "${input.type}"`);
  if (type.soon) return fail(400, `${type.name} projects are coming soon`);
  const badOverrides = overridesError(input.overrides ?? {});
  if (badOverrides) return badOverrides;
  const root = repoRoot(input.repoPath);
  if (!root.ok) return root;
  const projects = readProjects(dataDir);
  const twin = projects.find((p) => p.repoPath === root.value);
  if (twin) return fail(409, `${root.value} is already the project ${twin.name}`);
  // A box writes its project's repo, so a .git found inside it may be one a run planted, not one to trust.
  const outer = projects.find((p) => owns(p, root.value));
  if (outer) return fail(409, `${root.value} is inside project ${outer.name}'s repo; a sandboxed run may have made its .git. Register the outer repo, or remove ${join(root.value, '.git')} if Lamproom's runs made it`);
  let slug = input.slug?.trim();
  if (slug) {
    if (!SLUG.test(slug)) return fail(400, 'a slug may only use lowercase letters, digits and -');
    if (projects.some((p) => p.slug === slug)) return fail(409, `the slug ${slug} is taken`);
  } else slug = projectSlug(projects, name, input.owner);
  // A repo whose .lamproom.yaml does not pass is registered without writing to it; its page says what is wrong.
  const fileOk = projectSettings(root.value).ok;
  if (fileOk && input.checkCommand?.trim()) {
    const set = setCheckCommand(root.value, input.checkCommand);
    if (!set.ok) return fail(400, set.errors.join('\n'));
  }
  if (fileOk && hasLimits(input.limits)) {
    const set = setLimits(root.value, input.limits);
    if (!set.ok) return fail(400, set.errors.join('\n'));
  }
  const baseBranch = currentBranch(root.value) ?? null;
  const notCommitted = fileOk && (input.checkCommand?.trim() || hasLimits(input.limits)) ? commitProjectFile(root.value, baseBranch) : undefined;
  const defaultFlow = type.flows.find((f) => isFile(join(flowsDir, `${f}.yaml`))) ?? null;
  excludeLamproom(root.value); // .lamproom/, where Lamproom keeps its own files in the repo, stays out of commits
  const project: Project = {
    id: randomUUID(),
    name,
    slug,
    repoPath: root.value,
    defaultFlow,
    baseBranch,
    createdAt: now.toISOString(),
    type: type.id,
    source: input.source ?? { kind: 'local' },
    overrides: input.overrides ?? platformOverrides(os), // recorded here, not resolved by OS: existing projects never change
  };
  writeProjects(dataDir, [...projects, project]);
  // Each task type's own flow, where the library has it; a type left out runs the default flow.
  const typeFlows = Object.entries(type.typeFlows ?? {}).filter(([, f]) => isFile(join(flowsDir, `${f}.yaml`)));
  const db = openDb(join(dataDir, 'lamproom.db'));
  if (typeFlows.length) writeTypeFlows(db, project.id, Object.fromEntries(typeFlows));
  writeReadyStart(db, project.id, NEW_PROJECT); // a new project's ready-for-agent cards start by themselves; an older one's wait for Start
  return { ok: true, value: { ...project, ...(notCommitted && { notCommitted }) } };
}

/** `overrides` replaces the project's whole set; `limits` replaces the repo's (an empty one removes them); `image` is the box image the repo names (null or empty removes it); `approvals` replaces the list. */
export interface ProjectEdit { name?: string; defaultFlow?: string | null; typeFlows?: Partial<Record<RunnableType, string | null>>; readyStart?: Partial<ReadyStart>; checkCommand?: string | null; appCommand?: string | null; baseBranch?: string | null; overrides?: Overrides; limits?: Limits; image?: string | null; approvals?: ApprovalRule[]; networkHosts?: string[] }

/**
 * Renames, moves the default flow, sets the check command (null or empty removes it), the box image (an image reference,
 * as `.lamproom.yaml`'s `sandbox.image`; null or empty removes it), the base branch (a branch of
 * the repo, or the one checked out before its first commit), the overrides, the limits or the approvals. The slug and
 * repo stay.
 */
export function updateProject(dataDir: string, flowsDir: string, id: string, edit: ProjectEdit): Result<Saved> {
  const projects = readProjects(dataDir);
  const at = projects.findIndex((p) => p.id === id);
  if (at === -1) return fail(404, 'no such project');
  if (edit.name !== undefined && !edit.name.trim()) return fail(400, 'name the project');
  const badFlow = flowCheck(flowsDir, edit.defaultFlow);
  if (badFlow) return fail(400, badFlow);
  for (const [type, flow] of Object.entries(edit.typeFlows ?? {})) {
    if (!(RUNNABLE_TYPES as readonly string[]).includes(type)) return fail(400, `a ${type} runs no flow of its own; only tasks and bugs do`);
    const bad = flowCheck(flowsDir, flow);
    if (bad) return fail(400, `${type}s: ${bad}`);
  }
  const badOverrides = edit.overrides !== undefined ? overridesError(edit.overrides) : undefined;
  if (badOverrides) return badOverrides;
  const badStart = edit.readyStart && readyStartError(edit.readyStart);
  if (badStart) return fail(400, badStart);
  // A rule on the record that no longer passes (a runner list that grew) is dead: an edit drops it instead of failing on it.
  const approvals = edit.approvals !== undefined
    ? z.array(ApprovalRuleSchema).safeParse(edit.approvals.filter((r) => ApprovalRuleSchema.safeParse(r).success || !(projects[at].approvals ?? []).some((h) => isDeepStrictEqual(h, r))))
    : undefined;
  if (approvals && !approvals.success) return fail(400, BAD_APPROVAL);
  // Host names are not case-sensitive: a stored `PyPI.org` and an accepted `pypi.org` are one entry.
  const hosts = edit.networkHosts && [...new Set(edit.networkHosts.map((h) => h.toLowerCase()))].sort();
  if (edit.networkHosts !== undefined) {
    const bad = edit.networkHosts.find((h) => !HOST.test(h));
    if (bad !== undefined) return fail(400, `network hosts: ${bad} is not a host name`);
    if (hosts!.length > MAX_HOSTS) return fail(400, `network hosts: at most ${MAX_HOSTS}`);
  }
  const branch = edit.baseBranch?.trim();
  if (branch && gitOut(projects[at].repoPath, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`) === undefined && branch !== currentBranch(projects[at].repoPath)) {
    return fail(400, `${projects[at].repoPath} has no branch ${branch}`);
  }
  if (edit.checkCommand !== undefined) {
    const set = setCheckCommand(projects[at].repoPath, edit.checkCommand ?? undefined);
    if (!set.ok) return fail(400, set.errors.join('\n'));
  }
  if (edit.appCommand !== undefined) {
    const set = setAppCommand(projects[at].repoPath, edit.appCommand ?? undefined);
    if (!set.ok) return fail(400, set.errors.join('\n'));
  }
  if (edit.limits !== undefined) {
    const set = setLimits(projects[at].repoPath, edit.limits);
    if (!set.ok) return fail(400, set.errors.join('\n'));
  }
  if (edit.image !== undefined) {
    const set = setImage(projects[at].repoPath, edit.image?.trim() || undefined);
    if (!set.ok) return fail(400, set.errors.join('\n'));
  }
  const notCommitted = edit.checkCommand !== undefined || edit.appCommand !== undefined || edit.limits !== undefined || edit.image !== undefined ? commitProjectFile(projects[at].repoPath, edit.baseBranch !== undefined ? branch || null : projects[at].baseBranch) : undefined;
  const p = {
    ...projects[at],
    ...(edit.name !== undefined && { name: edit.name.trim() }),
    ...(edit.defaultFlow !== undefined && { defaultFlow: edit.defaultFlow || null }),
    ...(edit.baseBranch !== undefined && { baseBranch: branch || null }),
    ...(edit.overrides !== undefined && { overrides: edit.overrides }),
    ...(approvals?.success && { approvals: approvals.data }),
    ...(hosts && { networkHosts: hosts }),
  };
  projects[at] = p;
  writeProjects(dataDir, projects);
  if (edit.typeFlows) writeTypeFlows(openDb(join(dataDir, 'lamproom.db')), id, edit.typeFlows);
  if (edit.readyStart) writeReadyStart(openDb(join(dataDir, 'lamproom.db')), id, edit.readyStart);
  return { ok: true, value: { ...p, ...(notCommitted && { notCommitted }) } };
}

/** Saves a rule for the project's runs from now on; a rule it already has is not saved twice. */
export function addApproval(dataDir: string, id: string, rule: ApprovalRule): Result<Project> {
  const parsed = ApprovalRuleSchema.safeParse(rule);
  if (!parsed.success) return fail(400, BAD_APPROVAL);
  const projects = readProjects(dataDir);
  const at = projects.findIndex((x) => x.id === id);
  if (at === -1) return fail(404, 'no such project');
  const have = projects[at].approvals ?? [];
  if (have.some((r) => JSON.stringify(r) === JSON.stringify(parsed.data))) return { ok: true, value: projects[at] };
  projects[at] = { ...projects[at], approvals: [...have, parsed.data] };
  writeProjects(dataDir, projects);
  return { ok: true, value: projects[at] };
}


/**
 * Forgets the project, its memory, its imported tasks and its import history: 404 when there is none, 409 while `runs`
 * has a live run in its repo; its repo, runs and `.lamproom.yaml` stay where they are. The rows go first, in one
 * transaction: a store that cannot be written throws and leaves the project in place with all of them, not its notes
 * or tasks orphaned. The caller lists the runs (listRuns), as for projectSpendUsd.
 *
 * With `purge`, its run folders in `purge.runsDir` (logs, artifacts and the costs the cost page reads) and its knowledge
 * assets go too, before the rows: a folder that cannot be deleted throws with the project still there, and removing it
 * again finishes the job. A run in a repo nested inside this one belongs to that project and stays. Its home folder
 * (`<data>/homes/<id>`, mounted in its boxes) goes too, and stays without `purge`: it holds the tools' downloads and caches
 * (the agents' own state is a fresh tmpfs in each box, never in the home). Its preview secrets (`secrets.json`) go too.
 */
export function removeProject(dataDir: string, id: string, runs: RunSummary[], purge?: { runsDir: string }): Result<Project> {
  const projects = readProjects(dataDir);
  const p = projects.find((x) => x.id === id);
  if (!p) return fail(404, 'no such project');
  const live = runs.filter((r) => LIVE.has(r.status) && owns(p, r.folder)).length; // a paused run can be resumed under any project
  if (live) return fail(409, `${live} of its runs ${live === 1 ? 'is' : 'are'} still going; stop ${live === 1 ? 'it' : 'them'} first`);
  if (purge) {
    for (const r of runs) if (ownerOf(projects, r.folder) === p) rmSync(join(purge.runsDir, r.name), { recursive: true, force: true });
    rmSync(join(dataDir, 'internal', 'knowledge', id), { recursive: true, force: true });
    rmSync(homeOf(dataDir, id), { recursive: true, force: true }); // a link in its place goes, not what it names
  }
  forgetAll(dataDir, id, (db) => forgetProjectRows(db, id));
  dropProjectSecrets(dataDir, id);
  writeProjects(dataDir, projects.filter((x) => x !== p));
  return { ok: true, value: p };
}

/** A project as the projects page shows it: its runs counted by status and what they cost in the last seven days. */
export interface ProjectView extends Project {
  /** The repo's `.lamproom.yaml` `check_command`, which overrides the analysis's; null when it has none. */
  checkCommand: string | null;
  /** The command that starts the app on `$PORT`, from the repo's `.lamproom.yaml` `app.command`, which overrides the analysis's; null when it has none. */
  appCommand: string | null;
  /** The check and app commands runs and previews use: the repo's, else the latest finished analysis's (`withAnalysis`); null for none. */
  checkUsed: string | null;
  appUsed: string | null;
  /** The flow each task type runs, where the project set one (`type-flows.ts`); any other type runs `defaultFlow`. */
  typeFlows: TypeFlows;
  /** Whether its ready-for-agent cards start by themselves, and how many of its cards may be in progress at once (`ready-starts.ts`). */
  readyStart: ReadyStart;
  /** The repo's sandbox limits; none when its `.lamproom.yaml` sets none or does not pass. */
  limits: Limits;
  /** The box image the repo's `.lamproom.yaml` names; null when it names none. */
  image: string | null;
  /** Every setting's value for this project, and where it came from. */
  settings: Resolved;
  /** What needs a look: the repo is gone, its `.lamproom.yaml` does not pass, or its checkout is not where work starts. */
  problems: string[];
  runs: Partial<Record<RunStatus, number>>;
  /** Money only: Claude step runs are on the subscription and are left out (see `monthClaudeUsd`). */
  weekSpendUsd: number;
  /** What its runs spent this calendar month, each step run's cost in the month it was spent, against its monthly cap (`budget.ts`); Claude's list price is in it. */
  monthSpendUsd: number;
  /** The part of `monthSpendUsd` that is Claude at list price, not billed. */
  monthClaudeUsd: number;
  /** Its latest repo analysis as it stands, read from `analysis.run`, or null when it has none (`analysis.ts`). */
  analysed: AnalysisView | null;
  /** Where its knowledge assets stand, read from `knowledgeBuild` and its base branch (`knowledge.ts`). */
  knowledge: KnowledgeView;
  /** What it says until the user dismisses it, oldest first (`notices.ts`). */
  notices: Notice[];
  /** Where its tasks come from (`task-sources.ts`), or null: made by hand. */
  taskSource: (TaskSource & { lastSyncAt: string | null }) | null;
  /** Its newest import, or null when it has had none (`listImports`). */
  lastImport: Pick<ImportRow, 'state' | 'created' | 'updated' | 'error' | 'startedAt'> | null;
}

/** Until a caller passes `analysisView`: `projects.ts` cannot import it, as it reads runs (see `viewProjects`). */
const unread = (run: string): AnalysisView => ({ run, status: 'failed', spentUsd: 0, error: 'not read' });
/** Until a caller passes `knowledgeView`, likewise. */
const unbuilt = (p: Project, kn: Knowledge): KnowledgeView => (!kn.graphify && !kn.serena ? { status: 'off' } : p.knowledgeBuild ? { status: 'failed', error: 'not read' } : { status: 'never' });

/** `path` with its links resolved, or as given when it no longer exists. */
export const realOr = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path; // gone: the path as the run recorded it
  }
};

/** The project a run in `folder` belongs to: the innermost holding its real folder. The one rule the budget, the project page and the Cost page share. */
export const runOwner = <P extends Pick<Project, 'repoPath'>>(projects: P[], folder: string) => ownerOf(projects, realOr(folder));

/**
 * What the project `projectId`'s runs spent in `month` (`'2026-11'`, `budget.ts`), each step run's cost in the month it
 * was spent, the run named `except` left out. A run counts toward the innermost project holding its folder (`ownerOf`).
 * Claude step runs count at list price (the cap's option A); `claudeOnly` adds up just those, for the label that says so.
 */
export function projectSpendUsd(runs: RunSummary[], projects: Pick<Project, 'id' | 'repoPath'>[], projectId: string, month: string, except?: string, claudeOnly = false): number {
  return runs
    .flatMap((r) => {
      if (r.name === except) return [];
      const spent = Object.entries((claudeOnly ? r.claudeByDay : r.spentByDay) ?? {}).reduce((n, [day, usd]) => (day.startsWith(`${month}-`) ? n + usd : n), 0);
      return spent > 0 && runOwner(projects, r.folder)?.id === projectId ? [spent] : []; // the owner is looked up (a realpath) only for a run that spent in the month
    })
    .reduce((n, usd) => n + usd, 0);
}

/**
 * What in the repo's checkout stops or misleads a run: lr-run-flow refuses uncommitted changes, a worktree needs a commit
 * to branch from, and work should start from the base branch. `.lamproom/` is Lamproom's own, so it is left out. An uncommitted `.lamproom.yaml` only
 * misleads (display only, nothing refuses a run for it).
 */
// ponytail: one git status per project per poll of the list; cache by the index's mtime if many repos make it slow
export function repoProblems(p: Pick<Project, 'repoPath' | 'baseBranch'>): string[] {
  const st = hostGit(p.repoPath, p.repoPath, ['status', '--porcelain=v1', '--branch', '--untracked-files=no', '--', '.', ':(exclude).lamproom']);
  if ('refused' in st) return [st.refused];
  if (st.status !== 0) return [`${p.repoPath}: git cannot read this repo`];
  const [head, ...changed] = st.stdout.trim().split('\n');
  const problems: string[] = [];
  const branch = currentBranch(p.repoPath);
  if (head.startsWith('## No commits yet')) problems.push('the repo has no commits yet; commit once so work has something to branch from');
  if (!branch) problems.push(`HEAD is detached${p.baseBranch ? `; check out ${p.baseBranch}` : ''}`);
  else if (p.baseBranch && branch !== p.baseBranch) problems.push(`${branch} is checked out, not the base branch ${p.baseBranch}`);
  if (changed.length) problems.push(`${changed.length} uncommitted change${changed.length === 1 ? '' : 's'}; a run will not start until they are committed or stashed`);
  // A task worktree is cut from a commit, so an uncommitted .lamproom.yaml (untracked, or edited) is missing there: no check command, default sandbox limits.
  const file = hostGit(p.repoPath, p.repoPath, ['status', '--porcelain=v1', '--untracked-files=normal', '--', '.lamproom.yaml']);
  if ('refused' in file || file.status !== 0) return problems; // the first status already reported what is wrong with the repo
  if (file.stdout.trim()) problems.push(".lamproom.yaml is not committed; runs in a task worktree won't see its check command or limits");
  return problems;
}

/** The steps of the flow whose `shell:` is empty, so they run the project's check_command; none when it cannot be read. */
function projectCheckSteps(flowsDir: string, flow: string): string[] {
  try {
    const y = parse(readFileSync(join(flowsDir, `${flow}.yaml`), 'utf8')) as { steps?: Record<string, { shell?: unknown }> };
    return Object.entries(y?.steps ?? {}).filter(([, st]) => st && typeof st === 'object' && 'shell' in st && st.shell === null).map(([n]) => n);
  } catch {
    return []; // a flow that does not parse says so in the designer and when a run starts
  }
}

/**
 * The pages' view of each project. `analysisOf` reads a repo analysis from its run (`analysisView`) and `knowledgeOf`
 * a knowledge build (`knowledgeView`), `noticesOf` a project's notices (`listNotices`), `taskSourceOf` its task source
 * (`readTaskSource`) and `lastImportOf` its newest import (`listImports`): they are passed in, because importing them here would loop back through
 * `flow-logs.ts` and `isolation.ts` to this module.
 */
// ponytail: "this week" is the last seven calendar days, as on the Cost page, and each step run's cost counts on the day it was spent
export function viewProjects(projects: Project[], runs: RunSummary[], flowsDir: string, app: AppSettings, now = Date.now(), analysisOf: (run: string) => AnalysisView = unread, knowledgeOf: (p: Project, kn: Knowledge) => KnowledgeView = unbuilt, noticesOf: (id: string) => Notice[] = () => [], taskSourceOf: (id: string) => ProjectView['taskSource'] = () => null, lastImportOf: (id: string) => ProjectView['lastImport'] = () => null, typeFlowsOf: (id: string) => TypeFlows = () => ({}), readyStartOf: (id: string) => ReadyStart = () => WAIT): ProjectView[] {
  const week = windowDays(7, now);
  return projects.map((p) => {
    const mine = runs.filter((r) => runOwner(projects, r.folder)?.id === p.id);
    const counts: ProjectView['runs'] = {};
    for (const r of mine) counts[r.status] = (counts[r.status] ?? 0) + 1;
    const weekSpendUsd = mine.reduce((n, r) => week.reduce((m, d) => m + (r.spentByDay[d] ?? 0) - (r.claudeByDay?.[d] ?? 0), n), 0);
    const month = monthOf(now);
    const monthSpendUsd = projectSpendUsd(runs, projects, p.id, month);
    const monthClaudeUsd = projectSpendUsd(runs, projects, p.id, month, undefined, true);
    const resolved = resolveSettings(app, p.type, p.overrides);
    const cap = resolved.budget.value;
    const b = budgetState(cap, monthSpendUsd);
    const of = `its $${cap.capUsd?.toFixed(2)} for ${monthName(month)}`;
    const budget = b.over ? [`spent $${monthSpendUsd.toFixed(2)}${claudeNote(monthClaudeUsd)} of ${of}; new runs ${cap.onLimit === 'ask' ? 'ask first' : 'are paused'}`] : b.alert ? [`spent ${b.pct}% of ${of}`] : [];
    const settings = isDir(p.repoPath) ? projectSettings(p.repoPath) : { ok: false as const, errors: [`${p.repoPath}: the repo is gone; it moved or was deleted`] };
    const checkCommand = settings.ok ? (settings.settings.checkCommand ?? null) : null;
    const analysed = p.analysis ? analysisOf(p.analysis.run) : null;
    const used = withAnalysis(settings, analysed?.status === 'done' ? analysed.proposal : undefined);
    const checkUsed = used.ok ? (used.settings.checkCommand ?? null) : null;
    // Projects OQ 6: a flow the project runs (its default, or a task type's) that needs the check command, in a repo
    // that sets none, is said here, before a run.
    const typeFlows = typeFlowsOf(p.id);
    const runsFlows = [...new Set([p.defaultFlow, ...Object.values(typeFlows)].filter((f): f is string => !!f))];
    const problems = settings.ok && !checkUsed
      ? runsFlows.flatMap((flow) => {
          const needsCheck = projectCheckSteps(flowsDir, flow);
          return needsCheck.length ? [`${flow}'s ${needsCheck.join(', ')} run${needsCheck.length === 1 ? 's' : ''} the project's check command, and none is set; analyse the repo or set one, or a run will be refused`] : [];
        })
      : [];
    const typeProblem = Object.hasOwn(PROJECT_TYPES, p.type) ? [] : [`the project's type "${p.type}" is not one Lamproom knows; its settings are the app's`];
    return {
      ...p,
      baseBranch: p.baseBranch ?? null, // a record from before base branches has none
      checkCommand,
      appCommand: settings.ok ? (settings.settings.app?.command ?? null) : null,
      checkUsed,
      appUsed: used.ok ? (used.settings.app?.command ?? null) : null,
      typeFlows,
      readyStart: readyStartOf(p.id),
      limits: settings.ok ? settings.settings.limits : {},
      image: settings.ok ? settings.settings.image ?? null : null,
      settings: resolved,
      problems: [...typeProblem, ...(settings.ok ? [] : settings.errors), ...problems, ...budget, ...(isDir(p.repoPath) ? repoProblems(p) : [])],
      runs: counts,
      weekSpendUsd,
      monthSpendUsd,
      monthClaudeUsd,
      analysed,
      knowledge: knowledgeOf(p, resolved.knowledge.value),
      notices: noticesOf(p.id),
      taskSource: taskSourceOf(p.id),
      lastImport: lastImportOf(p.id),
    };
  });
}
