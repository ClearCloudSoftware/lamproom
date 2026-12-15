/**
 * What the workspace pages read and do, on the host: every task worktree in a repo and where it stands against
 * the base branch, a task branch's commits and diffs, landing it, and removing it. Agents never run git here;
 * every command is one a person could type, and the pages show it.
 */
import { copyFileSync, existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { hostGit, hostGitAsync, repoGitDirs, TASK_ID, worktreeWorkspace } from '@lamproom/adapters';
import { printableLine } from './ask/terminal.ts';
import { tickBacklog, workspaceCards } from './backlog-tick.ts';
import { readAppSettings } from './app-settings.ts';
import { CUT, shown } from './page-shared.ts';
import { expandHome } from './config.ts';
import { listRuns } from './flow-logs.ts';
import type { RunStatus } from './flow-logs.ts';
import { ghPrCreate, ghPrFind, ghStatusAsync, slugOk } from './github.ts';
import { findProject } from './isolation.ts';
import { landMessage } from './land-message.ts';
import { heldBy } from './lock.ts';
import { commitRepoFile, owns } from './projects.ts';
import { resolveSettings } from './settings.ts';

export { landMessage };
export const ID_RULE = 'use letters, digits, - and _, starting with a letter or digit';

type Git = { ok: boolean; code: number | null; out: string; err: string; refused?: true };
/** git in `cwd`, a worktree of the repo at `root` or the repo itself, through `hostGit`; a refusal is a failure with its reason. */
function gitIn(root: string, cwd: string, ...args: string[]): Git {
  const r = hostGit(root, cwd, args, { maxBuffer: 64 * 1024 * 1024 });
  if ('refused' in r) return { ok: false, code: null, out: '', err: r.refused, refused: true };
  return { ok: !r.error && r.status === 0, code: r.status, out: r.stdout ?? '', err: (r.stderr || r.error?.message || '').trim() };
}
/** git in the repo's own top folder `root`. */
const git = (root: string, ...args: string[]) => gitIn(root, root, ...args);
const lines = (s: string) => s.split('\n').filter(Boolean);

/**
 * The repository `folder` is in, and where `folder` sits inside it, so a run in a subfolder keeps its place. The
 * repo is its project's (in `dataDir`), never one git finds from `folder`: a box can plant a `.git` there.
 */
export function repoOf(folder: string, dataDir: string): { root: string; sub: string } | { error: string } {
  if (!existsSync(folder)) return { error: `${folder}: no such folder` };
  const project = findProject(dataDir, folder);
  if (!project) return { error: `${folder} is not in a Lamproom project; create one for its repo first` };
  const dirs = repoGitDirs(project.repoPath, project.repoPath);
  if ('error' in dirs) return { error: dirs.noRepo ? `${folder} is not in a git repository` : dirs.error };
  return { root: dirs.workTree, sub: relative(dirs.workTree, realpathSync.native(folder)) };
}

/** A repo as the pages see it: its top folder, the branch it is on (the base every task branch lands in), and that branch's tip. */
export interface Repo { root: string; sub: string; base: string; head: string }

/** `~/` and absolute paths only: the pages run in a server whose own folder means nothing to the person typing. */
export function openRepo(input: string, dataDir: string): Repo | { error: string } {
  const folder = expandHome(input);
  if (!isAbsolute(folder)) return { error: 'the folder must be an absolute path, or start with ~/' };
  const r = repoOf(folder, dataDir);
  if ('error' in r) return r;
  // In full and cut by hand: `--short` says `heads/main` when a tag `main` exists too.
  const base = git(r.root, 'symbolic-ref', 'HEAD');
  if (!base.ok) return { error: `${r.root} is not on a branch; check out the branch tasks land in first` };
  return { ...r, base: base.out.trim().replace(/^refs\/heads\//, ''), head: git(r.root, 'rev-parse', '--short', 'HEAD').out.trim() };
}

const wtPath = (repo: Repo, id: string) => join(repo.root, '.lamproom', 'worktrees', `task-${id}`);
export const branchOf = (id: string) => `lr/task-${id}`;
/** A branch by its full name: git takes a tag of the same short name first. */
const heads = (branch: string) => `refs/heads/${branch}`;
const hasBranch = (repo: Repo, branch: string) => git(repo.root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).ok;

/**
 * `running`: a lr-run-flow holds it. `dirty`: uncommitted work in it. `unmerged`: commits not in the base yet.
 * `merged`: nothing the base lacks, safe to clean up. `branch-only`: the folder is gone, the branch is not.
 * `broken`: a plain folder in the way, or the worktree switched to another branch.
 */
export type WorkspaceState = 'running' | 'dirty' | 'unmerged' | 'merged' | 'branch-only' | 'broken';

export interface WorkspaceRow {
  id: string;
  path: string;
  branch: string;
  state: WorkspaceState;
  /** Commits on the branch the base lacks, and on the base the branch lacks. */
  ahead: number;
  behind: number;
  uncommitted: string[];
  /** The task branch this one builds on (its upstream, when that is `lr/task-*`), and whether that branch no longer exists. */
  on?: string;
  onGone?: true;
  /** The branch's work is already in the base (a squash keeps the branch, so `ahead` stays above 0); set by `listWorkspaces` only when asked (`landed: true`), for a branch with commits. */
  landed?: true;
  pid?: number;
  /** What is wrong with a broken one, and the command that fixes it. */
  problem?: string;
  fix?: string;
  lastCommit?: { sha: string; subject: string; when: string };
  lastRun?: { name: string; flow: string; status: RunStatus };
}

/** Every task workspace in the repo: a folder under .lamproom/worktrees/, a branch lr/task-*, or both. */
export function listWorkspaces(repo: Repo, runsDir: string, opts: { landed?: boolean } = {}): WorkspaceRow[] {
  const dir = join(repo.root, '.lamproom', 'worktrees');
  const ids = new Set<string>();
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (n.startsWith('task-')) ids.add(n.slice(5));
  for (const b of lines(git(repo.root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/lr/').out)) if (b.startsWith('lr/task-')) ids.add(b.slice(8));
  const runs = runFolders(runsDir);
  const registered = worktrees(repo);
  const rows = [...ids].filter((id) => TASK_ID.test(id)).sort().map((id) => inspect(repo, id, registered, runs));
  // `landed` costs several synchronous git calls a row, so only when asked (New run's "Builds on" skips what has landed), never on the Workspaces page's poll.
  return opts.landed ? rows.map((row) => (row.ahead && landedIn(repo, row.branch) ? { ...row, landed: true as const } : row)) : rows;
}

/** One task's workspace, whether or not it exists yet; undefined state fields mean "no such workspace". */
export function inspectOne(repo: Repo, id: string, runsDir: string): WorkspaceRow & { exists: boolean } {
  const row = inspect(repo, id, worktrees(repo), runFolders(runsDir));
  return { ...row, exists: existsSync(row.path) || hasBranch(repo, row.branch) };
}

/** Registered worktrees, real path → branch ('' when detached). */
function worktrees(repo: Repo): Map<string, string> {
  const map = new Map<string, string>();
  for (const block of git(repo.root, 'worktree', 'list', '--porcelain').out.split('\n\n')) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (path && existsSync(path)) map.set(realpathSync(path), /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? '');
  }
  return map;
}

/** Each run folder's working folder, newest run first. */
function runFolders(runsDir: string): Array<{ name: string; flow: string; status: RunStatus; folder: string }> {
  return listRuns(runsDir).flatMap((r) => {
    try {
      const pin = JSON.parse(readFileSync(join(runsDir, r.name, 'flow.json'), 'utf8')) as { config?: { folder?: unknown } };
      return typeof pin.config?.folder === 'string' ? [{ ...r, folder: pin.config.folder }] : [];
    } catch {
      return [];
    }
  });
}

const LIVE: ReadonlySet<RunStatus> = new Set(['starting', 'running', 'queued', 'waiting']);

function inspect(repo: Repo, id: string, registered: Map<string, string>, runs: ReturnType<typeof runFolders>): WorkspaceRow {
  const path = wtPath(repo, id), branch = branchOf(id);
  const row: WorkspaceRow = { id, path, branch, state: 'merged', ahead: 0, behind: 0, uncommitted: [] };
  const folder = existsSync(path);
  if (folder) {
    const on = registered.get(realpathSync(path));
    if (on === undefined) {
      row.problem = `${path} exists but is not a git worktree`;
      row.fix = `mv ${shown(path)} ${shown(`${path}.old`)}`;
    } else if (on !== branch) {
      row.problem = `the worktree is on ${on || 'no branch'}, not ${branch}`;
      row.fix = `git -C ${shown(path)} switch ${branch}`;
    } else {
      // Untracked files are asked for by name, so a `status.showUntrackedFiles=no` in the person's config cannot hide them.
      const st = gitIn(repo.root, path, 'status', '--porcelain', '--untracked-files=normal');
      if (st.refused) {
        row.problem = st.err;
        row.fix = `git -C ${shown(repo.root)} worktree repair ${shown(path)}`;
      } else {
        row.uncommitted = lines(st.out).map((l) => l.slice(3));
        row.pid = heldBy(join(path, '.lamproom', 'lock'));
      }
    }
  }
  if (hasBranch(repo, branch)) {
    const [behind, ahead] = git(repo.root, 'rev-list', '--left-right', '--count', `${heads(repo.base)}...${heads(branch)}`).out.trim().split(/\s+/).map(Number);
    row.ahead = ahead || 0;
    row.behind = behind || 0;
    const [sha, subject, when] = git(repo.root, 'log', '-1', '--format=%h%x1f%s%x1f%cr', heads(branch)).out.trim().split('\x1f');
    if (sha) row.lastCommit = { sha, subject, when };
    Object.assign(row, stackedOn(repo, branch));
  }
  const last = runs.find((r) => owns({ repoPath: path }, r.folder));
  if (last) row.lastRun = { name: last.name, flow: last.flow, status: last.status };
  row.state = row.problem ? 'broken'
    : row.pid !== undefined || (last && LIVE.has(last.status)) ? 'running'
    : !folder ? 'branch-only'
    : row.uncommitted.length ? 'dirty'
    : row.ahead ? 'unmerged'
    : 'merged';
  return row;
}

/** What starting a run would do: the New run sheet's preview. `refused` says why Start is off. */
export interface Preview {
  mode: 'folder' | 'workspace';
  /** The run's folder: the repo folder, or its place inside the task's worktree. */
  folder?: string;
  path?: string;
  branch?: string;
  outcome?: 'new' | 'reused' | 'branch-only' | 'dirty';
  from?: string;
  ahead?: number;
  uncommitted?: number;
  lastCommit?: WorkspaceRow['lastCommit'];
  refused?: string;
}

export function preview(input: string, id: string, runsDir: string, dataDir: string): Preview {
  const repo = openRepo(input, dataDir);
  const mode = id ? 'workspace' : 'folder';
  if ('error' in repo) return { mode, refused: repo.error };
  if (!id) {
    const here = join(repo.root, repo.sub);
    const pid = heldBy(join(here, '.lamproom', 'lock'));
    return pid === undefined ? { mode, folder: here } : { mode, folder: here, refused: `another lr-run-flow (pid ${pid}) is working in ${here}; give this run a task workspace instead` };
  }
  if (!TASK_ID.test(id)) return { mode, refused: `task id ${JSON.stringify(id)}: ${ID_RULE}` };
  const row = inspectOne(repo, id, runsDir);
  const base = { mode, path: row.path, branch: row.branch, folder: join(row.path, repo.sub), ahead: row.ahead, lastCommit: row.lastCommit } as const;
  if (!row.exists) return { ...base, outcome: 'new', from: `${repo.base} @ ${repo.head}` };
  if (row.state === 'broken') return { ...base, refused: `${row.problem}; fix it with: ${row.fix}` };
  if (row.state === 'running') return { ...base, refused: `a run is working in this workspace${row.pid ? ` (pid ${row.pid})` : ''}; let it finish or stop it first` };
  if (row.state === 'branch-only') return { ...base, outcome: 'branch-only' };
  if (row.state === 'dirty') return { ...base, outcome: 'dirty', uncommitted: row.uncommitted.length };
  return { ...base, outcome: 'reused' };
}

export interface Commit { sha: string; subject: string; author: string; when: string; a: number; d: number; files: number }
export interface FileDiff { path: string; a: number; d: number; binary: boolean; patch: string }
export interface Review {
  repo: Repo;
  row: WorkspaceRow;
  /** What `cut`, `commits` and the diff compare with: the base, or a stacked task's parent branch until it lands. */
  against: string;
  /** The commit the branch was cut from (their merge base). */
  cut: string;
  /** On the branch, not on `against`: what landing brings in. Newest first. */
  commits: Commit[];
  /** On the base since the cut. */
  baseCommits: Commit[];
  /** Files changed on both sides: where landing may conflict. */
  overlap: string[];
}

function commits(repo: Repo, range: string): Commit[] {
  return git(repo.root, 'log', '--format=\x1e%h\x1f%s\x1f%an\x1f%cr', '--numstat', range).out.split('\x1e').filter(Boolean).map((rec) => {
    const [head, ...rest] = rec.split('\n');
    const [sha, subject, author, when] = head.split('\x1f');
    const stats = rest.filter(Boolean).map((l) => l.split('\t'));
    const n = (k: 0 | 1) => stats.reduce((s, x) => s + (Number(x[k]) || 0), 0);
    return { sha, subject, author, when, a: n(0), d: n(1), files: stats.length };
  });
}

export function review(input: string, id: string, runsDir: string, dataDir: string): Review | { error: string } {
  const repo = openRepo(input, dataDir);
  if ('error' in repo) return repo;
  if (!TASK_ID.test(id)) return { error: `task id ${JSON.stringify(id)}: ${ID_RULE}` };
  const row = inspectOne(repo, id, runsDir);
  if (!hasBranch(repo, row.branch)) return { error: `task ${id} has no branch ${row.branch}` };
  const to = against(repo, row);
  const from = heads(to);
  const branch = heads(row.branch);
  const cut = git(repo.root, 'merge-base', from, branch).out.trim().slice(0, 7);
  const names = (range: string) => new Set(lines(git(repo.root, 'diff', '--name-only', range).out));
  const base = heads(repo.base);
  const ours = names(`${base}...${branch}`);
  const overlap = [...names(`${branch}...${base}`)].filter((f) => ours.has(f));
  return { repo, row, against: to, cut, commits: commits(repo, `${from}..${branch}`), baseCommits: commits(repo, `${branch}..${base}`), overlap };
}

/** The diff of the whole branch against the base, or a stacked task's parent until it lands (`commit` absent), or of one commit on either side. */
export function diffOf(input: string, id: string, dataDir: string, commit?: string): FileDiff[] | { error: string } {
  const repo = openRepo(input, dataDir);
  if ('error' in repo) return repo;
  if (!TASK_ID.test(id)) return { error: `task id ${JSON.stringify(id)}: ${ID_RULE}` };
  const branch = branchOf(id);
  if (!hasBranch(repo, branch)) return { error: `task ${id} has no branch ${branch}` };
  let args: string[];
  if (commit === undefined) {
    const to = diffBase(repo, id);
    args = ['diff', `${heads(to)}...${heads(branch)}`];
  } else {
    // Only a commit of this comparison: the page asks for a diff, not for any object in the repo.
    const known = lines(git(repo.root, 'rev-list', `${heads(repo.base)}...${heads(branch)}`).out);
    const full = /^[0-9a-f]{4,40}$/.test(commit) ? known.find((s) => s.startsWith(commit)) : undefined;
    if (!full) return { error: `${commit} is not a commit of ${branch} or of ${repo.base} since the branch was cut` };
    args = ['show', '--format=', full];
  }
  const stat = lines(git(repo.root, ...args, '--numstat').out).map((l) => l.split('\t'));
  const patches = git(repo.root, ...args, '--no-color', '--no-ext-diff', '-p').out.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff --git '));
  return stat.map(([a, d, path], k) => {
    const patch = patches[k] ?? '';
    const at = patch.indexOf('\n@@');
    // ponytail: a huge file's patch is cut at CUT lines; the page says so and names the command for the rest
    const body = at < 0 ? '' : patch.slice(at + 1).split('\n').slice(0, CUT).join('\n');
    return { path: path.replace(/^.*\{(.*) => (.*)\}(.*)$/, (_m, _o, n, rest) => n + rest), a: Number(a) || 0, d: Number(d) || 0, binary: a === '-', patch: body };
  });
}

/**
 * Whether `branch`'s work is in the base: a land Lamproom made (recorded in git config with the branch's tip then;
 * trusted while the base still has that land and the branch is still at that tip, so a branch that moved on after
 * landing must land again), or else a merge of the two that leaves the base's tree as it is, which also sees a land made elsewhere
 * (a pull request merged on GitHub and pulled). The merge check alone says "not landed" once the base edits the same lines.
 */
function landedIn(repo: Repo, branch: string): boolean {
  const [sha, tip] = git(repo.root, 'config', '--get', `branch.${branch}.lamproomLanded`).out.trim().split(' ');
  const hex = /^[0-9a-f]{40,64}$/;
  if (hex.test(sha) && hex.test(tip) && tip === git(repo.root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).out.trim() && git(repo.root, 'merge-base', '--is-ancestor', sha, heads(repo.base)).ok) return true;
  return addsNothing(repo, git(repo.root, 'merge-tree', '--write-tree', heads(repo.base), `refs/heads/${branch}`));
}

/** Whether a `merge-tree --write-tree` of the base and a branch left the base's tree as it is: the branch adds nothing to it. */
const addsNothing = (repo: Repo, merged: Git) => merged.ok && merged.out.split('\n')[0].trim() === git(repo.root, 'rev-parse', `${heads(repo.base)}^{tree}`).out.trim();

/** The task branch a stacked task builds on (its upstream), and whether git says that branch is gone; nothing for a task that builds on none. */
function stackedOn(repo: Repo, branch: string): Pick<WorkspaceRow, 'on' | 'onGone'> {
  // The upstream's full name: a tag called like the parent makes git shorten its branch to heads/lr/task-<id>.
  const [up, track] = git(repo.root, 'for-each-ref', '--format=%(upstream)%00%(upstream:track)', heads(branch)).out.trim().split('\0');
  if (!up?.startsWith('refs/heads/lr/task-')) return {};
  return { on: up.slice('refs/heads/'.length), ...(track === '[gone]' && { onGone: true as const }) }; // git keeps naming a deleted upstream
}

/** A stacked task's parent: `open` (there, not landed), `landed`, or `gone` (its branch was deleted); undefined for a task that builds on nothing. */
function stackOf(repo: Repo, row: Pick<WorkspaceRow, 'on' | 'onGone'>): 'open' | 'landed' | 'gone' | undefined {
  return !row.on ? undefined : row.onGone ? 'gone' : landedIn(repo, row.on) ? 'landed' : 'open';
}

/**
 * What a task's commit list and diff compare with: the parent's branch while it hasn't landed, so a stacked task shows
 * only its own commits, else the base. The `.github/` check of a pull request keeps the base's merge-base on purpose:
 * pushing the branch pushes the parent's files too.
 */
function against(repo: Repo, row: Pick<WorkspaceRow, 'on' | 'onGone'>): string {
  return stackOf(repo, row) === 'open' ? row.on! : repo.base;
}
/** What task `id`'s diff compares with, by its short name, for a command to print. */
export const diffBase = (repo: Repo, id: string) => against(repo, stackedOn(repo, branchOf(id)));

/** What must hold before landing; each says how to make it hold. `checkout: false` leaves out the repo's own checkout, which a pull request does not touch. */
export function preflight(repo: Repo, row: WorkspaceRow, checkout = true): Array<{ ok: boolean; text: string }> {
  const stack = stackOf(repo, row);
  const stale = stack && { gone: `${row.on} is gone; update this branch first`, landed: `${row.on} landed; update this branch first`, open: `builds on ${row.on}, which hasn't landed; land it first` }[stack];
  const changed = checkout ? lines(git(repo.root, 'status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude).lamproom').out).length : 0;
  return [
    ...(checkout ? [{ ok: changed === 0, text: changed ? `${repo.root} has ${changed} uncommitted change(s) on ${repo.base}; commit or stash them first` : `${repo.root} is on ${repo.base}, nothing uncommitted` }] : []),
    { ok: row.state !== 'broken', text: row.state === 'broken' ? `${row.problem}; fix it with: ${row.fix}` : 'the workspace is a healthy worktree' },
    { ok: row.state !== 'running', text: row.state === 'running' ? 'a run is working in the workspace; let it finish first' : 'no lr-run-flow holds the workspace' },
    { ok: row.state !== 'dirty', text: row.state === 'dirty' ? `${row.uncommitted.length} uncommitted file(s) in the workspace would not land; commit them in the workspace first` : 'nothing uncommitted in the workspace' },
    { ok: row.ahead > 0, text: row.ahead ? `${row.ahead} commit(s) to land` : `nothing to land: ${row.branch} has no commits ${repo.base} lacks` },
    // A stacked task lands after its parent, and after an Update that moves it onto the base (which clears `on`). A pull request has no wait for an unlanded parent (it can target the parent's branch), but a stale child would carry the parent's landed commits again.
    ...(stale && (checkout || stack !== 'open') ? [{ ok: false, text: stale }] : []),
  ];
}

export type Strategy = 'merge' | 'squash' | 'ff';
type Act = { ok: true; head?: string; note?: string } | { ok: false; error: string; conflicts?: string[] };

/** What land refuses for the strategy itself, before it merges; `message` undefined: the caller makes one. */
const strategyRefusal = (row: WorkspaceRow, strategy: Strategy, message?: string) =>
  strategy !== 'ff' && message !== undefined && !message.trim() ? 'the commit message is empty'
  : strategy === 'ff' && row.state === 'branch-only' ? 'rebase needs the workspace folder; run the task again to bring it back, or pick another strategy'
  : undefined;

function ready(input: string, id: string, runsDir: string, dataDir: string): { repo: Repo; row: WorkspaceRow } | { error: string } {
  const repo = openRepo(input, dataDir);
  if ('error' in repo) return repo;
  if (!TASK_ID.test(id)) return { error: `task id ${JSON.stringify(id)}: ${ID_RULE}` };
  const row = inspectOne(repo, id, runsDir);
  if (!row.exists) return { error: `task ${id} has no workspace` };
  return { repo, row };
}

/** Merges in memory, touching no checkout: whether landing would conflict, and where. `as`: the strategy's own refusals are checks too. */
export function dryRun(input: string, id: string, runsDir: string, dataDir: string, as?: { strategy: Strategy; message?: string }): (Act & { checks?: ReturnType<typeof preflight> }) {
  const r = ready(input, id, runsDir, dataDir);
  if ('error' in r) return { ok: false, error: r.error };
  const checks = preflight(r.repo, r.row);
  const m = git(r.repo.root, 'merge-tree', '--write-tree', '--name-only', '--no-messages', heads(r.repo.base), heads(r.row.branch));
  // Land finds a squash that cancels out after `merge --squash`; here the merged tree is the base's own. A branch with nothing to land already failed its check.
  const no = as && (strategyRefusal(r.row, as.strategy, as.message) ?? (as.strategy === 'squash' && r.row.ahead > 0 && addsNothing(r.repo, m) ? "nothing to land: the task's changes cancel out" : undefined));
  if (no) checks.push({ ok: false, text: no });
  if (m.code === 0) return { ok: true, checks };
  if (m.code === 1) return { ok: false, error: 'landing would conflict', conflicts: lines(m.out).slice(1), checks };
  return { ok: false, error: `git merge-tree: ${m.err}`, checks };
}

/** Lands the task branch in the base, in the repo's own checkout; undone in full when git stops half-way. */
export function land(input: string, id: string, strategy: Strategy, message: string, runsDir: string, dataDir: string): Act {
  const r = ready(input, id, runsDir, dataDir);
  if ('error' in r) return { ok: false, error: r.error };
  const { repo, row } = r;
  const failed = preflight(repo, row).filter((c) => !c.ok);
  if (failed.length) return { ok: false, error: failed.map((c) => c.text).join('; ') };
  const no = strategyRefusal(row, strategy, message);
  if (no) return { ok: false, error: no };
  const conflicts = (cwd: string) => lines(gitIn(repo.root, cwd, 'diff', '--name-only', '--diff-filter=U').out);
  if (strategy === 'merge') {
    const m = git(repo.root, 'merge', '--no-ff', '-m', message, heads(row.branch));
    if (!m.ok) {
      const c = conflicts(repo.root);
      git(repo.root, 'merge', '--abort');
      return { ok: false, error: `git merge: ${m.err || m.out.trim()}`, conflicts: c };
    }
  } else if (strategy === 'squash') {
    const m = git(repo.root, 'merge', '--squash', heads(row.branch));
    if (!m.ok) {
      const c = conflicts(repo.root);
      git(repo.root, 'reset', '--merge');
      return { ok: false, error: `git merge --squash: ${m.err || m.out.trim()}`, conflicts: c };
    }
    // A commit with nothing staged prints a full status, which goes into submodules whatever the options (host-git.ts).
    if (git(repo.root, 'write-tree').out.trim() === git(repo.root, 'rev-parse', 'HEAD^{tree}').out.trim()) {
      git(repo.root, 'reset', '--merge');
      return { ok: false, error: "nothing to land: the task's changes cancel out" };
    }
    const c = git(repo.root, 'commit', '-m', message);
    if (!c.ok) {
      git(repo.root, 'reset', '--merge');
      return { ok: false, error: `git commit: ${c.err || c.out.trim()}` };
    }
  } else {
    const u = rebase(repo, row);
    if (!u.ok) return u;
    const f = git(repo.root, 'merge', '--ff-only', heads(row.branch));
    if (!f.ok) return { ok: false, error: `git merge --ff-only: ${f.err}` };
  }
  // The land is recorded, which the merge check cannot see once the base edits the same lines; a stack left on the branch is cleared, so clean-up's `-d` checks against the base.
  // A record git refuses (a locked config) doesn't undo the land: the note says so, and `landedIn` falls back to its merge check.
  const recorded = git(repo.root, 'config', `branch.${row.branch}.lamproomLanded`, `${git(repo.root, 'rev-parse', 'HEAD').out.trim()} ${git(repo.root, 'rev-parse', `refs/heads/${row.branch}`).out.trim()}`);
  if (git(repo.root, 'config', '--get', `branch.${row.branch}.merge`).ok) git(repo.root, 'branch', '--unset-upstream', row.branch);
  const head = git(repo.root, 'rev-parse', '--short', 'HEAD').out.trim();
  const notes = [
    ...(strategy === 'squash' ? [`git cannot tell a squashed branch was merged, so clean up keeps ${row.branch}`] : []),
    ...(recorded.ok ? [] : [`warning: the land was not recorded (git config: ${printableLine(recorded.err || `exit ${recorded.code}`)}), so Lamproom falls back to git merge-tree to tell that ${row.branch} landed, which misses it once ${repo.base} changes the same lines`]),
  ];
  return { ok: true, head, ...(notes.length > 0 && { note: notes.join('; ') }) };
}

/** `git rebase <args>` in the workspace (the base by default); a conflict is undone in full and named, `onto` being where it was replaying. */
function rebase(repo: Repo, row: WorkspaceRow, args: string[] = [heads(repo.base)], onto = repo.base): Act {
  const b = gitIn(repo.root, row.path, 'rebase', ...args);
  if (b.ok) return { ok: true };
  if (b.refused) return { ok: false, error: b.err };
  const c = lines(gitIn(repo.root, row.path, 'diff', '--name-only', '--diff-filter=U').out);
  gitIn(repo.root, row.path, 'rebase', '--abort');
  return { ok: false, error: `the branch does not replay cleanly on ${onto}; nothing was changed`, conflicts: c };
}

/**
 * The commit above which the task's own commits start, when its parent `row.on` may have been rewritten since the
 * task was cut from it: git's fork point (the parent's old tips in its reflog), else the parent's tip when that is
 * already in the task (not rewritten). Otherwise there is nothing to go on, and guessing would replay the parent's
 * old commits as the task's own, so the person is told the command to run by hand.
 */
function ownStart(repo: Repo, row: WorkspaceRow, target: string): { sha: string } | { error: string } {
  const at = (...args: string[]) => gitIn(repo.root, row.path, ...args);
  const on = `refs/heads/${row.on}`; // a tag with the parent's name would win over the bare one
  const fork = at('merge-base', '--fork-point', on, 'HEAD');
  if (fork.ok) return { sha: fork.out.trim() };
  if (at('merge-base', '--is-ancestor', on, 'HEAD').ok) return { sha: at('merge-base', on, 'HEAD').out.trim() };
  const p = shown(row.path);
  // Onto the base, the task also leaves its landed parent's stack by hand: Update would refuse the same way before it got there.
  const off = target === repo.base ? ` && git -C ${p} branch --unset-upstream ${row.branch}` : '';
  return { error: `${row.on} was rewritten after ${row.branch} was cut from it, and git no longer remembers its old commits, so Lamproom can't tell which commits are this task's own; nothing was changed. Find the newest of ${row.on}'s old commits in the log (git -C ${p} log --oneline), then run: git -C ${p} rebase --onto ${target} <that commit>${off}` };
}

/**
 * Replays the task branch on the base's tip, in the workspace; a conflict is undone in full and named. A stacked
 * task (`on`) follows its stack: onto the parent while it has not landed (and still on it, its upstream); once it
 * has landed, onto the base with only the task's own commits, and off the stack; with the parent's branch gone,
 * onto the base with everything the branch has, and off the stack.
 */
export function updateFromBase(input: string, id: string, runsDir: string, dataDir: string): Act {
  const r = ready(input, id, runsDir, dataDir);
  if ('error' in r) return { ok: false, error: r.error };
  const { repo, row } = r;
  if (row.state === 'running' || row.state === 'dirty' || row.state === 'broken' || row.state === 'branch-only') {
    return { ok: false, error: `the workspace is ${row.state === 'dirty' ? 'holding uncommitted work' : row.state}; it can be updated only when it is idle and clean` };
  }
  const parent = stackOf(repo, row);
  let u: Act;
  if (parent === 'open' || parent === 'landed') {
    // Where the task's own commits start above its parent. Not a bare `git rebase`: whether that follows a rewritten parent depends on the person's `rebase.forkPoint`.
    const target = parent === 'open' ? row.on! : repo.base;
    const from = ownStart(repo, row, target);
    u = 'error' in from ? { ok: false, error: from.error } : rebase(repo, row, ['--onto', heads(parent === 'open' ? row.on! : repo.base), from.sha], target);
  } else u = rebase(repo, row);
  if (!u.ok) return u;
  if (parent === 'landed' || parent === 'gone') {
    const off = gitIn(repo.root, row.path, 'branch', '--unset-upstream', row.branch);
    if (!off.ok) return { ok: false, error: `${row.branch} was replayed onto ${repo.base}, but git branch --unset-upstream failed: ${off.err}; run it yourself (git -C ${shown(row.path)} branch --unset-upstream ${row.branch}), then Update again` };
  }
  return { ok: true, head: gitIn(repo.root, row.path, 'rev-parse', '--short', 'HEAD').out.trim() };
}

/** An error from git or gh, or a name in one, for a page or a log: no userinfo in a URL (a token can sit there), printable, one line. */
const scrub = (text: string) => printableLine(text.replace(/(\w+:\/\/)[^\s/]*@/g, '$1'));
/** The end of what a command printed: where it says why it stopped. */
const tail = (text: string) => scrub(text.trim().split('\n').filter(Boolean).slice(-6).join('\n'));

/**
 * `owner/repo` of a github.com remote, over https or ssh (`git@github.com:o/r`, `ssh://git@github.com[:22]/o/r`,
 * `git+ssh://…`); undefined for any other host however it is spelled (`github.com.evil.example`, `evil.example/github.com/o/r`).
 */
export function githubSlug(url: string): string | undefined {
  let path = /^[\w.-]+@github\.com:([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(url)?.[1]; // git@github.com:o/r.git
  if (path === undefined) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return undefined;
    }
    const ssh = u.protocol === 'ssh:' || u.protocol === 'git+ssh:' || u.protocol === 'ssh+git:';
    if ((u.protocol !== 'https:' && !ssh) || u.hostname.toLowerCase() !== 'github.com' || (u.port && !(ssh && u.port === '22'))) return undefined;
    path = u.pathname.replace(/^\/+/, '').replace(/\/$/, '').replace(/\.git$/, '');
  }
  return slugOk(path) ? path : undefined;
}

/**
 * The ssh command a push uses: the person's own (`GIT_SSH_COMMAND`, else the repo's `core.sshCommand`) or `ssh`, with
 * options that stop it asking for a password and bound a connection that goes quiet (the push's own limit only ends
 * git, not the ssh it started). Appended after theirs, so an option they set wins. undefined, leaving the setting as it
 * is, for `GIT_SSH` (a program whose options cannot be added to) and for an ssh that is not OpenSSH (plink takes no `-o`).
 */
function sshCommand(root: string): string | undefined {
  let own = process.env.GIT_SSH_COMMAND ?? '';
  if (!own) {
    const c = hostGit(root, root, ['config', '--get', 'core.sshCommand']);
    own = 'refused' in c || c.status !== 0 ? '' : c.stdout.trim();
  }
  if (!own) return process.env.GIT_SSH ? undefined : `ssh ${SSH_OPTIONS}`;
  const name = sshProgram(own).split(/[\\/]/).pop()?.toLowerCase();
  return name === 'ssh' || name === 'ssh.exe' ? `${own} ${SSH_OPTIONS}` : undefined;
}

/**
 * The program of an ssh command, read as the shell git hands the command to reads its first word: quotes, and `\` as an
 * escape outside single quotes. Git for Windows runs it through its sh too, so `C:/Program\ Files/…/ssh.exe` and a quoted
 * `"C:\Program Files\…\ssh.exe"` are ssh, and an unquoted `C:\Program Files\…` is `C:Program`, which git can't run either.
 */
export function sshProgram(command: string): string {
  let word = '';
  let quote: string | undefined;
  let started = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === "'") quote = undefined;
      else word += c;
    } else if (quote === '"') {
      if (c === '"') quote = undefined;
      else if (c === '\\' && '"\\$`'.includes(command[i + 1] ?? '')) word += command[++i];
      else word += c;
    } else if (/\s/.test(c)) {
      if (started) break;
      continue;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === '\\') word += command[++i] ?? '';
    else word += c;
    started = true;
  }
  return word;
}
const SSH_OPTIONS = '-o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15';

/** `base`: the branch a new pull request was opened into (not given for one already open, which keeps the base it has). `githubFiles`: with the refusal for a branch that changes `.github/`, those files (cleaned, at most 20), so a page can ask for the person's say-so. */
type Opened = { ok: true; url: string; updated: boolean; base?: string; notes?: string[] } | { ok: false; error: string; githubFiles?: string[] };

/**
 * Pushes the task branch to the repo's GitHub origin and opens a pull request for it with gh, on the person's own git
 * and gh logins: draft unless `draft` is false. An open pull request from the branch is returned with `updated`, after
 * the push brought it up to date. Refused for an Untrusted project, and for a branch that changes files under `.github/`
 * (GitHub runs workflows from the pushed branch, with the repo's secrets) unless `allowGithubChanges`. The step commits
 * on the branch are unsigned. Never throws; every error is clean text with no URL userinfo.
 */
export async function openPullRequest(input: string, id: string, opts: { title: string; body: string; draft?: boolean; allowGithubChanges?: boolean }, runsDir: string, dataDir: string, gh = 'gh'): Promise<Opened> {
  try {
    return await openPr(input, id, opts, runsDir, dataDir, gh);
  } catch (e) {
    return { ok: false, error: scrub((e as Error).message) };
  }
}

async function openPr(input: string, id: string, opts: { title: string; body: string; draft?: boolean; allowGithubChanges?: boolean }, runsDir: string, dataDir: string, gh: string): Promise<Opened> {
  const fail = (error: string) => ({ ok: false as const, error: scrub(error) });
  const r = ready(input, id, runsDir, dataDir);
  if ('error' in r) return fail(r.error);
  const { repo, row } = r;
  const project = findProject(dataDir, repo.root);
  if (!project) return fail(`${repo.root} is not in a Lamproom project`);
  if (resolveSettings(readAppSettings(dataDir), project.type, project.overrides).trust.value === 'untrusted') return fail("pull requests aren't offered for Untrusted projects yet");
  const failed = preflight(repo, row, false).filter((c) => !c.ok);
  if (failed.length) return fail(failed.map((c) => c.text).join('; '));
  const title = printableLine(opts.title).trim();
  if (!title) return fail('the pull request title is empty');

  const origin = git(repo.root, 'config', '--get', 'remote.origin.url').out.trim();
  const slug = project.source.kind === 'github' ? project.source.repo : githubSlug(origin);
  if (!slug) return fail('Open PR needs a GitHub origin');
  if (!slugOk(slug)) return fail(`${slug} is not a GitHub repository name`); // before anything is pushed
  // The branch must not go to one repo while the pull request opens on another: not by origin's url, and not by a
  // pushurl or a pushInsteadOf, which send the push elsewhere. A non-GitHub address (a mirror) is left alone.
  const originSlug = githubSlug(origin);
  if (originSlug && originSlug.toLowerCase() !== slug.toLowerCase()) return fail(`origin is ${originSlug}, but this project is ${slug}`);
  const pushUrls = lines(git(repo.root, 'remote', 'get-url', '--push', '--all', 'origin').out);
  for (const url of pushUrls) {
    const there = githubSlug(url);
    if (there && there.toLowerCase() !== slug.toLowerCase()) return fail(`origin pushes to ${there}, but this project is ${slug}`);
  }

  const branch = row.branch;
  if (!opts.allowGithubChanges) {
    // Plumbing over the trees, so a submodule (gitlink) under .github/ is listed, not skipped; no rename detection, so a
    // move out of .github/ lists its old path too.
    const mb = git(repo.root, 'merge-base', heads(repo.base), heads(branch));
    if (!mb.ok) return fail(`git merge-base: ${tail(mb.err)}`);
    const d = git(repo.root, 'diff-tree', '-r', '--name-only', '-z', '--no-renames', mb.out.trim(), heads(branch));
    if (!d.ok) return fail(`git diff-tree: ${tail(d.err)}`);
    const files = d.out.split('\0').filter((f) => f === '.github' || f.startsWith('.github/'));
    if (files.length) {
      const shown = files.slice(0, 20).map(scrub);
      return { ...fail(`${branch} changes ${files.length} file(s) under .github/, and GitHub runs workflows from the pushed branch's own files, with the repo's secrets; review them, then allow it: ${shown.join(', ')}${files.length > 20 ? `, and ${files.length - 20} more` : ''}`), githubFiles: shown };
    }
  }

  // gh must be there and signed in before anything is pushed: a push starts CI, and the pull request comes after it.
  const login = await ghStatusAsync(gh);
  if (login.state === 'missing') return fail('the GitHub CLI (gh) is not installed; install it, then open the pull request');
  if (login.state === 'signed-out') return fail('gh is not signed in to github.com; run: gh auth login');
  if (login.state === 'rejected') return fail(`GitHub refused gh's login (${login.message}); run: gh auth login`);
  if (login.state === 'error') return fail(login.message);

  // A stacked task's pull request goes into its parent's branch while the parent's own pull request is open, so it shows only this task's commits. Asked before the push, which would leave a branch with no pull request if the lookup failed. The parent is there and has not landed: preflight refused otherwise.
  let base = repo.base;
  if (row.on) {
    const parent = await ghPrFind(slug, row.on, gh);
    if (!parent.ok) return fail(parent.error);
    if (parent.url) base = row.on;
  }

  // The backlog box is ticked on the branch, before the push, so the pull request carries the tick. Every check passed.
  const notes = tickOnBranch(dataDir, input, id, repo, opts.allowGithubChanges);

  const ssh = sshCommand(repo.root);
  const ref = `refs/heads/${branch}`;
  // The lease stops a push over commits someone else pushed since this machine last looked; `--force-if-includes` also
  // stops it when a fetch (an editor's) brought them in, unless the branch includes them (a rebase does). The branch only,
  // never submodules (hostGitCommand's config says so for every host git call too). No prompt of any kind: an empty
  // GIT_ASKPASS outranks core.askPass and SSH_ASKPASS in git, and GCM_INTERACTIVE keeps Git Credential Manager's window
  // shut. A transfer that stalls is cut by git itself (low speed), as an ssh that goes quiet is by its options.
  const n = Number(process.env.GIT_CONFIG_COUNT) || 0;
  const push = await hostGitAsync(repo.root, repo.root, ['push', '--no-verify', '--no-recurse-submodules', '--force-with-lease', '--force-if-includes', 'origin', `${ref}:${ref}`], {
    env: {
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      GCM_INTERACTIVE: 'never',
      ...(ssh && { GIT_SSH_COMMAND: ssh }),
      GIT_CONFIG_COUNT: String(n + 2),
      [`GIT_CONFIG_KEY_${n}`]: 'http.lowSpeedLimit',
      [`GIT_CONFIG_VALUE_${n}`]: '1000',
      [`GIT_CONFIG_KEY_${n + 1}`]: 'http.lowSpeedTime',
      [`GIT_CONFIG_VALUE_${n + 1}`]: '30',
    },
    timeoutMs: 120_000,
  });
  if ('refused' in push) return fail(push.refused);
  if (push.error) return fail(`git push ${push.error.message.startsWith('timed out') ? '' : 'failed: '}${push.error.message}`);
  if (push.status !== 0) {
    const text = push.stderr || push.stdout;
    const noLogin = /terminal prompts disabled|could not read (Username|Password)|Authentication failed/i.test(text) && [origin, ...pushUrls].some((u) => /^https:/i.test(u));
    return fail(`git push: ${tail(text) || `exited ${push.status}`}${noLogin ? '; git has no login for this https remote, or GitHub refused the one it has; run: gh auth setup-git' : ''}`);
  }

  const found = await ghPrFind(slug, branch, gh);
  if (!found.ok) return fail(found.error);
  const done = notes.length ? { notes } : {};
  if (found.url) return { ok: true, url: found.url, updated: true, ...done };
  const made = await ghPrCreate({ slug, base, head: branch, title, body: opts.body, draft: opts.draft ?? true }, gh);
  return made.ok ? { ok: true, url: made.url, updated: false, base, ...done } : fail(made.error);
}

/**
 * Ticks the markdown cards' boxes in the task worktree and commits each, that one file alone and unsigned like the
 * step commits, with the worktree's HEAD required to be the task branch; a box already ticked (a re-push) changes
 * nothing. A file under `.github/` is left alone unless `allowGithubChanges`: the check for it ran before the tick.
 * Notes for the ticks skipped.
 */
function tickOnBranch(dataDir: string, folder: string, id: string, repo: Repo, allowGithubChanges?: boolean): string[] {
  try {
    const found = workspaceCards(dataDir, folder, id);
    if (!found) return [];
    const wt = wtPath(repo, id);
    const blocked = allowGithubChanges ? undefined : (rel: string) => (/^\.github(\/|$)/i.test(rel.split(sep).join('/')) ? `${rel} is under .github/, which a pull request needs your say-so to change` : undefined);
    return tickBacklog(found.cards, repo.root, wt, (file, message) => commitRepoFile(repo.root, branchOf(id), file, message, { cwd: wt, unsigned: true }), blocked);
  } catch (e) {
    return [printableLine(`the backlog boxes were not ticked: ${(e as Error).message}`)];
  }
}

/**
 * Removes a task's worktree, and its branch when that is merged. Refuses while a run holds it (its lock, or a live
 * run in `runsDir` whose folder is in the worktree, as `list` counts it), and uncommitted work unless `force`.
 * `lockSub`: where the run's folder sits in the repo, for the lock of a run in a subfolder.
 */
// ponytail: a run starting after this check still loses its folder.
export async function removeWorkspace(root: string, lockSub: string, id: string, force: boolean, runsDir: string): Promise<{ ok: true; branchKept?: string } | { ok: false; error: string }> {
  if (!TASK_ID.test(id)) return { ok: false, error: `task id ${JSON.stringify(id)}: ${ID_RULE}` };
  const path = join(root, '.lamproom', 'worktrees', `task-${id}`);
  const pid = heldBy(join(path, lockSub, '.lamproom', 'lock')) ?? heldBy(join(path, '.lamproom', 'lock'));
  if (pid !== undefined) return { ok: false, error: `a lr-run-flow (pid ${pid}) is working in ${path}; let it finish or stop it first` };
  const live = runFolders(runsDir).find((r) => LIVE.has(r.status) && owns({ repoPath: path }, r.folder));
  if (live) return { ok: false, error: `a run (${live.name}) is working in ${path}; let it finish or stop it first` };
  try {
    const { branchKept } = await worktreeWorkspace(root).destroy({ id }, { force });
    return { ok: true, ...(branchKept && { branchKept }) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Commits what an agent step left in the task worktree `wsPath` of the repo at `root`, on the host, whatever the
 * step's sandbox could write: everything but `.lamproom`, the run's own files. `message`: the subject, then the
 * trailer after a blank line. Nothing staged, nothing committed. Hooks never run (`hostGit`). `error`: git's words
 * (no name set, signing, an `index.lock`); the caller carries on.
 */
export function commitStep(root: string, wsPath: string, message: string): { committed: boolean } | { error: string } {
  try {
    return commitIn(root, wsPath, message);
  } catch (e) {
    return { error: (e as Error).message }; // a spawn that throws (a NUL in the message): a commit never fails the step or the run
  }
}

function commitIn(root: string, wsPath: string, message: string): { committed: boolean } | { error: string } {
  const fail = (g: Git) => ({ error: g.err || g.out.trim() || `git exited with ${g.code}` });
  // The glob form: a plain `:(exclude).lamproom` makes git refuse when `.lamproom` is in info/exclude, as it is. It also covers a run in a subfolder.
  const add = gitIn(root, wsPath, 'add', '-A', '--', '.', ':(exclude,glob)**/.lamproom/**');
  if (!add.ok) return fail(add);
  // `diff --cached --quiet`: 0 nothing staged, 1 something staged. A commit with nothing staged prints a full status (host-git.ts).
  const staged = gitIn(root, wsPath, 'diff', '--cached', '--quiet');
  if (staged.ok) return { committed: false };
  if (staged.code !== 1) return fail(staged);
  // Unsigned: a signer that waits for a person (pinentry, an SSH agent prompt) would freeze the host's loop, and nothing bounds it.
  const commit = gitIn(root, wsPath, 'commit', '--no-gpg-sign', '-q', '-m', message);
  return commit.ok ? { committed: true } : fail(commit);
}

/**
 * The files in `folder` as a git tree, for getting back what a step broke: `git restore --source=<tree> -- <file>`.
 * Tracked and untracked files go in; ignored ones, `.lamproom` and `exclude` (paths below `folder`) do not. It
 * works in its own index file, `index` (copied from the real one the first time, so tracked files are not hashed again),
 * and writes a tree and its blobs, no commit and no ref: the real index, the stash and the refs stay as they were,
 * and git's gc prunes the unreferenced objects after `gc.pruneExpire` (two weeks by default). Hooks never run
 * (`hostGit`). `undefined`: `folder` is in no git repo.
 */
// ponytail: spawnSync blocks the host while git walks the tree; use an async spawn if launches stall. The first snapshot
// with a given index file hashes every untracked, un-ignored file (measured: 6.4 s for 20,000 files); later ones with
// the same file only the changed ones (0.38 s). A stale `<index>.lock` from a crash makes every later snapshot with
// that index fail with `{ error }` until the lock is removed. When `folder` is a subfolder of the repo, the tree also
// holds the rest of the repo as the real index has it.
export function snapshot(repoPath: string, folder: string, index: string, exclude: string[]): { tree: string } | { error: string } | undefined {
  const dirs = repoGitDirs(repoPath, folder);
  if ('error' in dirs) return dirs.noRepo ? undefined : { error: dirs.error };
  const env = { GIT_INDEX_FILE: resolve(index) }; // absolute: git runs in `folder`, not where the caller is
  const run = (args: string[], opts: { env?: Record<string, string> } = { env }): { error: string } | { out: string } => {
    const r = hostGit(repoPath, folder, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
    if ('refused' in r) return { error: r.refused };
    return r.error || r.status !== 0 ? { error: (r.stderr || r.error?.message || `git ${args[0]} failed`).trim() } : { out: r.stdout };
  };
  if (!existsSync(env.GIT_INDEX_FILE)) {
    const real = run(['rev-parse', '--git-path', 'index'], {}); // the real index: no GIT_INDEX_FILE for this call
    if ('error' in real) return real;
    try {
      copyFileSync(resolve(folder, real.out.trim()), env.GIT_INDEX_FILE);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { error: (e as Error).message }; // no index yet: start empty
    }
  }
  // Pathspecs use / on every OS. A path git already ignores (Lamproom adds `.lamproom` to info/exclude) is left out of
  // the list: `add` skips it anyway, and an excluded pathspec that is wholly ignored makes `add` exit 1.
  const skip = ['.lamproom', ...exclude]
    .map((p) => p.split(sep).join('/'))
    .filter((p) => 'error' in run(['check-ignore', '-q', '--', p], {}))
    .map((p) => `:(exclude,literal)${p}`); // literal: a * or [ in a path is no glob
  const added = run(['add', '-A', '--', '.', ...skip]);
  if ('error' in added) return added;
  const tree = run(['write-tree']);
  return 'error' in tree ? tree : { tree: tree.out.trim() };
}
