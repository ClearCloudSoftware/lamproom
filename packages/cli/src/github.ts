/**
 * GitHub, through the installed `gh` CLI and whoever is logged in to it, the way the Claude provider uses the
 * installed `claude` login: Lamproom keeps no token of its own. Every call runs `gh` with its arguments as a list,
 * never through a shell, and a name from a request is checked before it becomes one of them.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from './clone.ts';
import { MAX_BACKLOG_BYTES, MD_PATH } from './task-source-rules.ts';

export type GhStatus =
  | { state: 'connected'; login: string; accounts: string[] }
  | { state: 'missing' }
  | { state: 'signed-out' }
  | { state: 'rejected'; login: string; message: string }
  /** gh is there but can't say: too old, offline, or not answering. */
  | { state: 'error'; message: string };

/** `defaultBranch`: null for a repo with no commits. `sizeKb`: GitHub's disk usage. */
export interface GhRepo { owner: string; name: string; description: string; language: string | null; pushedAt: string; private: boolean; defaultBranch: string | null; sizeKb: number }

/** Where GitHub lets a member ask an organization to approve the GitHub CLI, the app Lamproom reaches GitHub through. */
export const GH_REQUEST_ACCESS_URL = 'https://github.com/settings/connections/applications/178c6fc778ccc68e1d6a';

/** A GitHub user or organization name: letters, digits and single hyphens, never starting with one. */
export const loginOk = (name: string) => /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(name);
const badLogin = (name: string) => `not a GitHub account name: ${name}`;

const GH_ENV = () => ({ ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' });
/** What a `gh` call said, in `spawnSync`'s shape: `error` only when gh could not run or did not finish; a death by a signal is a null status. */
type Ran = { status: number | null; stdout: string; stderr: string; error?: Error };
/** Runs `gh` without blocking the server: a non-zero exit is a status, not an error. */
const runAsync = (gh: string, args: string[], timeout = 30_000, cwd?: string): Promise<Ran> =>
  new Promise((done) =>
    execFile(gh, args, { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024, env: GH_ENV(), windowsHide: true, cwd }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | null;
      if (!e) return done({ status: 0, stdout, stderr });
      if (e.killed) return done({ status: null, stdout, stderr, error: new Error(`timed out after ${timeout / 1000} s`) });
      if (typeof e.code === 'number') return done({ status: e.code, stdout, stderr });
      if (e.signal) return done({ status: null, stdout, stderr });
      done({ status: null, stdout, stderr, error: e });
    }),
  );
/** What went wrong, in gh's words: the last line it wrote that says anything. */
const why = (r: Ran) => (r.error ? r.error.message : (r.stderr || r.stdout).trim().split('\n').filter(Boolean).at(-1) ?? `gh exited ${r.status}`);

/** GitHub turning the token down, as opposed to not being reached. */
const AUTH = /\b401\b|bad credentials|token|unauthori[sz]ed/i;

/** Who `gh` is logged in as on github.com, and every account it holds there. */
export async function ghStatusAsync(gh = 'gh', timeoutMs = 30_000): Promise<GhStatus> {
  return statusOf(await runAsync(gh, STATUS, timeoutMs));
}

const STATUS = ['auth', 'status', '--json', 'hosts'];
function statusOf(r: Ran): GhStatus {
  if (r.error) return (r.error as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'missing' } : { state: 'error', message: `the GitHub CLI did not answer: ${r.error.message}` };
  let hosts: { login: string; active: boolean; state: string; error?: string }[] = [];
  try {
    hosts = (JSON.parse(r.stdout) as { hosts: Record<string, typeof hosts> }).hosts['github.com'] ?? [];
  } catch {
    if (/unknown flag/.test(r.stderr)) return { state: 'error', message: 'this GitHub CLI is too old for Lamproom; update it (brew upgrade gh, or your package manager), then check again' };
    return { state: 'error', message: why(r) };
  }
  const active = hosts.find((h) => h.active);
  if (!active) return { state: 'signed-out' };
  if (active.state !== 'success') {
    const message = active.error ?? 'GitHub refused the token';
    return AUTH.test(message) || !active.error ? { state: 'rejected', login: active.login, message } : { state: 'error', message };
  }
  return { state: 'connected', login: active.login, accounts: hosts.map((h) => h.login) };
}

/** The logged-in account, then the organizations it is an active member of. */
export async function ghOwners(gh = 'gh'): Promise<{ ok: true; owners: string[] } | { ok: false; error: string }> {
  const me = await runAsync(gh, ['api', 'user', '--jq', '.login']);
  if (me.error || me.status !== 0) return { ok: false, error: why(me) };
  const orgs = await runAsync(gh, ['api', 'user/memberships/orgs?state=active', '--paginate', '--jq', '.[].organization.login']);
  if (orgs.error || orgs.status !== 0) return { ok: false, error: why(orgs) };
  return { ok: true, owners: [me.stdout.trim(), ...orgs.stdout.split('\n').filter(Boolean)] };
}

interface Row { name: string; description: string | null; primaryLanguage: { name: string } | null; pushedAt: string; isPrivate: boolean; defaultBranchRef: { name: string } | null; diskUsage: number | null }

/**
 * The owner's repositories the account can read. `restricted`: an organization that limits OAuth apps, so GitHub
 * refuses gh until an owner approves it there.
 */
// ponytail: the first 1000 repos; an owner with more needs a search box that asks GitHub, not a filter over a list
export async function ghRepos(owner: string, gh = 'gh'): Promise<{ ok: true; repos: GhRepo[] } | { ok: false; reason: 'restricted' | 'error'; error: string }> {
  if (!loginOk(owner)) return { ok: false, reason: 'error', error: badLogin(owner) };
  const r = await runAsync(gh, ['repo', 'list', owner, '--limit', '1000', '--json', 'name,description,primaryLanguage,pushedAt,isPrivate,defaultBranchRef,diskUsage']);
  if (r.error || r.status !== 0) {
    // the restriction may be on any line of what gh said; `error` stays the last one, for display
    return { ok: false, reason: /OAuth App access restrictions/i.test(`${r.stderr}\n${r.stdout}`) ? 'restricted' : 'error', error: why(r) };
  }
  return {
    ok: true,
    repos: (JSON.parse(r.stdout) as Row[]).map((x) => ({
      owner,
      name: x.name,
      description: x.description ?? '',
      language: x.primaryLanguage?.name ?? null,
      pushedAt: x.pushedAt,
      private: x.isPrivate,
      defaultBranch: x.defaultBranchRef?.name ?? null,
      sizeKb: x.diskUsage ?? 0,
    })),
  };
}

/**
 * The token gh holds for github.com, for the one call gh does not make itself: the issues import's GraphQL pages
 * (`@lamproom/adapters`' GithubTaskSource). Asked for each import and never stored.
 */
export async function ghToken(gh = 'gh'): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const r = await runAsync(gh, ['auth', 'token', '--hostname', 'github.com']);
  const token = r.stdout.trim();
  if (r.error || r.status !== 0 || token === '') return { ok: false, error: `the GitHub CLI has no login for github.com: ${r.error ? r.error.message : 'run gh auth login'}` };
  return { ok: true, token };
}

/** Makes another account gh already holds for github.com the active one. */
export async function ghSwitch(login: string, gh = 'gh'): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!loginOk(login)) return { ok: false, error: badLogin(login) };
  const r = await runAsync(gh, ['auth', 'switch', '--hostname', 'github.com', '--user', login]);
  return r.error || r.status !== 0 ? { ok: false, error: why(r) } : { ok: true };
}

/** `owner/repo` as GitHub names them: an owner of letters, digits and `-`, never starting with a symbol (so it is never read as a flag), and a repo of letters, digits, `.`, `_` and `-`, which may start with a dot (an organization's `.github`) but is never `.` or `..`. */
export const slugOk = (slug: string) => /^[A-Za-z0-9][\w.-]*\/(?!\.{1,2}$)[\w.-]+$/.test(slug);
const badSlug = (slug: string) => `not a GitHub repository name: ${slug}`;
/** A pull request's address on github.com: all Lamproom accepts as what gh answered. */
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

/**
 * The open pull request from `head` in `slug` that is the repo's own, if any: its address. gh matches the branch name
 * only, so a fork's pull request from a branch of the same name comes back too (`isCrossRepository`); it is not the task's.
 */
export async function ghPrFind(slug: string, head: string, gh = 'gh', timeoutMs = 30_000): Promise<{ ok: true; url?: string } | { ok: false; error: string }> {
  if (!slugOk(slug)) return { ok: false, error: badSlug(slug) };
  const r = await runAsync(gh, ['pr', 'list', '--repo', slug, '--head', head, '--state', 'open', '--json', 'url,isCrossRepository'], timeoutMs);
  if (r.error || r.status !== 0) return { ok: false, error: `gh pr list: ${why(r)}` };
  let rows: unknown;
  try {
    rows = JSON.parse(r.stdout);
  } catch {
    return { ok: false, error: 'gh pr list: its answer was not JSON' };
  }
  if (!Array.isArray(rows)) return { ok: false, error: 'gh pr list: its answer was not a list' };
  const own = (rows as Array<{ url?: unknown; isCrossRepository?: unknown }>).find((row) => row?.isCrossRepository === false);
  const url = own?.url;
  if (url === undefined) return { ok: true };
  return typeof url === 'string' && PR_URL.test(url) ? { ok: true, url } : { ok: false, error: 'gh pr list: its answer was not a github.com pull request address' };
}

/**
 * Opens a pull request of `head` into `base` in `slug`. gh runs in a folder of its own, so it reads no repo's config,
 * and gets the body as a file, never on its command line; both are removed after, whatever happened. `--head` is
 * named, so gh does not push. The address is the last line gh printed.
 */
export async function ghPrCreate(a: { slug: string; base: string; head: string; title: string; body: string; draft: boolean }, gh = 'gh', timeoutMs = 60_000): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!slugOk(a.slug)) return { ok: false, error: badSlug(a.slug) };
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), 'lr-pr-'));
    const file = join(dir, 'body.md');
    writeFileSync(file, a.body);
    const r = await runAsync(gh, ['pr', 'create', '--repo', a.slug, '--base', a.base, '--head', a.head, '--title', a.title, '--body-file', file, ...(a.draft ? ['--draft'] : [])], timeoutMs, dir);
    if (r.error || r.status !== 0) return { ok: false, error: `gh pr create: ${why(r)}` };
    const url = r.stdout.trim().split('\n').filter(Boolean).at(-1) ?? '';
    return PR_URL.test(url) ? { ok: true, url } : { ok: false, error: 'gh pr create: it did not print a github.com pull request address' };
  } catch (e) {
    return { ok: false, error: `gh pr create: ${(e as Error).message}` };
  } finally {
    try {
      if (dir) rmSync(dir, { recursive: true, force: true });
    } catch {
      // a folder Windows will not let go of must not replace what gh did; the system's temp cleanup gets it
    }
  }
}

/** A branch name gh may be asked about: no shell here, but no `..` or odd characters in a URL either. */
const branchOk = (branch: string) => /^[A-Za-z0-9._/-]+$/.test(branch) && !branch.includes('..');
const badInput = (repo: string, branch: string) => (REPO.test(repo) ? (branchOk(branch) ? null : `not a branch name: ${branch}`) : `not a GitHub repository: ${repo}`);

/**
 * The repo's Markdown files on a branch, `BACKLOG.md` at the root first, then by path. `truncated`: the list is not
 * all of them, because GitHub cut a very large tree short or there were more than 500. `notFound`: GitHub knows no such
 * repo or branch.
 */
// ponytail: the first 500 by that order; a repo with more needs a search box
export async function ghMarkdownFiles(
  repo: string,
  branch: string,
  gh = 'gh',
): Promise<{ ok: true; files: { path: string; sizeKb: number }[]; truncated?: true } | { ok: false; error: string; notFound?: true }> {
  const bad = badInput(repo, branch);
  if (bad) return { ok: false, error: bad };
  const r = await runAsync(gh, ['api', `repos/${repo}/git/trees/${branch}?recursive=1`]);
  if (r.error || r.status !== 0) return { ok: false, error: why(r), ...(/HTTP 404/.test(r.stderr) && { notFound: true as const }) };
  try {
    const { tree, truncated } = JSON.parse(r.stdout) as { tree: { path: string; type: string; size?: number }[]; truncated?: boolean };
    const files = tree
      .filter((e) => e.type === 'blob' && /\.(md|markdown)$/i.test(e.path))
      .map((e) => ({ path: e.path, sizeKb: Math.max(1, Math.round((e.size ?? 0) / 1024)) }))
      .sort((a, b) => Number(b.path === 'BACKLOG.md') - Number(a.path === 'BACKLOG.md') || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { ok: true, files: files.slice(0, 500), ...((truncated === true || files.length > 500) && { truncated: true as const }) };
  } catch {
    return { ok: false, error: 'GitHub sent a file list Lamproom could not read' };
  }
}

/** One Markdown file's text on a branch. `notFound`: GitHub has no such file. */
export async function ghFileText(repo: string, branch: string, path: string, gh = 'gh'): Promise<{ ok: true; text: string } | { ok: false; error: string; notFound?: true }> {
  const bad = badInput(repo, branch) ?? (MD_PATH.test(path) ? null : `not a Markdown file path: ${path}`);
  if (bad) return { ok: false, error: bad };
  const r = await runAsync(gh, ['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${branch}`]);
  if (r.error || r.status !== 0) return { ok: false, error: why(r), ...(/HTTP 404/.test(r.stderr) && { notFound: true as const }) };
  if (Buffer.byteLength(r.stdout) > MAX_BACKLOG_BYTES) return { ok: false, error: `${path} is larger than 256 KB` };
  return { ok: true, text: r.stdout };
}
