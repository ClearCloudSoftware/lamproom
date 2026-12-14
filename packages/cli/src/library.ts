/**
 * The skills library's store: Claude plugins cloned from git into `<data>/skills/<name>/<commit>/`, one row each in
 * the `plugins` table. A plugin is cloned into `<data>/skills/_staging/<id>/` first and shown as a preview; only a
 * confirmed preview is installed, or updates the plugin it names. A repository is refused when it holds a link that
 * leads out of it, so nothing outside the clone is ever copied, shown or mounted.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { parse } from 'yaml';
import { frontMatter, isDir, isFile, readPlain, readPlugin, SKILLS_PLUGIN, writeJsonFile } from './config.ts';
import { openDb } from './db.ts';
import { inside } from './flow-config.ts';
import { listRuns } from './flow-logs.ts';
import { FLOW_NAME } from './flow-files.ts';
import { cloneAt, gitUrlProblem, remoteHead } from './library-git.ts';
import type { Result } from './projects.ts';
import { pluginsTable as P, type PluginRow } from './schema.ts';

export interface SkillView { slug: string; description: string; tools: string[]; manifest: string }
/** A flow step (or the flow's `defaults`) that names one of a plugin's skills. */
export interface Use { flow: string; step: string; skill: string }
export interface Preview {
  id: string;
  url: string;
  name: string;
  commit: string;
  hooks: boolean;
  mcp: boolean;
  skills: SkillView[];
  /** Present only when the preview is an update. */
  installed?: { commit: string; skills: string[] };
}
export interface PluginView {
  name: string;
  url: string;
  commit: string;
  installedAt: string;
  latest: string | null;
  checkedAt: string | null;
  hooks: boolean;
  mcp: boolean;
  skills: SkillView[];
  usedBy: Use[];
  /** Why its files can't be read; it can still be removed. */
  problem?: string;
}

export const storeDir = (dataDir: string) => join(dataDir, 'skills');
// `_staging` fails FLOW_NAME, so no plugin is ever named like it.
const stagingDir = (dataDir: string) => join(storeDir(dataDir), '_staging');
const commitDir = (dataDir: string, row: { name: string; commit: string }) => join(storeDir(dataDir), row.name, row.commit);
const db = (dataDir: string) => openDb(join(dataDir, 'lamproom.db'));
const rowOf = (dataDir: string, name: string) => db(dataDir).select().from(P).where(eq(P.name, name)).get();
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (status: 400 | 404 | 409, error: string) => ({ ok: false as const, status, error });
const otherRepo = (name: string, row: PluginRow) => `a plugin named "${name}" is installed from ${row.url}; remove it first`;
/** A git URL without the trailing `/`s that name the same repository; a row saved before URLs were trimmed so compares equal too. */
const bare = (url: string) => url.replace(/\/+$/, '');
const sameUrl = (a: string, b: string) => bare(a) === bare(b);
const GONE = 'that preview is gone (an hour old, or already used); fetch it again';
const HOUR_MS = 3600_000;

/** The last `/` or `:` part of a git URL, without a trailing `/` or `.git`, as a plugin name: lowercase, any other character `-`. */
export function urlName(url: string): string {
  return url.replace(/\/+$/, '').split(/[/:]/).at(-1)!.replace(/\.git$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+/, '');
}

function skillView(dir: string): SkillView {
  const manifest = readPlain(join(dir, 'SKILL.md'), 64 * 1024) ?? '';
  const front = frontMatter(manifest);
  const tools = front['allowed-tools'];
  return {
    slug: typeof front.name === 'string' && front.name ? front.name : basename(dir),
    description: typeof front.description === 'string' ? front.description : '',
    // A string list splits at commas and at spaces outside brackets: `Read Bash(git status:*)` is two tools.
    tools: Array.isArray(tools) ? tools.filter((t): t is string => typeof t === 'string') : typeof tools === 'string' ? tools.split(/\s*,\s*|\s+(?![^(]*\))/).filter(Boolean) : [],
    manifest,
  };
}

/** Every name a step's `/<plugin>:<name>` may use, as config.ts checks it: a skill by its folder or its `name:`, or a command. */
const stepNames = (dir: string) => {
  const p = readPlugin(dir);
  return [...p.skills, ...p.commands];
};

/** A plugin folder's skills, sorted by slug. */
const skillsIn = (dir: string) => [...new Set(readPlugin(dir).skillDirs)].map(skillView).sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

/** `.claude-plugin/plugin.json` as an object, `{}` when there is none; throws when it is no JSON object. */
function manifestOf(dir: string): Record<string, unknown> {
  const file = join(dir, '.claude-plugin', 'plugin.json');
  if (!existsSync(file)) return {};
  let m: unknown;
  try {
    m = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`.claude-plugin/plugin.json is not JSON: ${(e as Error).message}`);
  }
  if (!isRecord(m)) throw new Error('.claude-plugin/plugin.json is not JSON: it holds no object');
  return m;
}

/** The `agents/*.md` files of a plugin folder, and those its manifest's `agents` names. */
function agentFiles(dir: string, manifest: Record<string, unknown>): string[] {
  const named = [manifest.agents].flat().filter((a): a is string => typeof a === 'string').map((a) => join(dir, a));
  return [join(dir, 'agents'), ...named].flatMap((a) => (isDir(a) ? readdirSync(a).filter((f) => f.endsWith('.md')).map((f) => join(a, f)) : a.endsWith('.md') && inside(dir, a) && isFile(a) ? [a] : []));
}

/**
 * What a plugin folder holds: its skills, and whether it brings hooks or MCP servers. `hooks` counts everything Claude
 * Code may run by itself: `hooks/`, `hooks` in plugin.json or in a skill's or agent's front matter, and LSP servers
 * (`.lsp.json`, `lspServers`).
 */
function contents(dir: string, manifest: Record<string, unknown>) {
  const skills = skillsIn(dir);
  const inFront = (text: string) => frontMatter(text).hooks != null;
  return {
    hooks:
      isDir(join(dir, 'hooks')) || manifest.hooks != null || isFile(join(dir, '.lsp.json')) || manifest.lspServers != null ||
      skills.some((s) => inFront(s.manifest)) || agentFiles(dir, manifest).some((f) => inFront(readPlain(f, 64 * 1024) ?? '')),
    mcp: isFile(join(dir, '.mcp.json')) || manifest.mcpServers != null,
    skills,
  };
}

/** A plugin's row as the library shows it. */
function viewOf(dataDir: string, flowsDir: string, row: PluginRow): PluginView {
  const dir = commitDir(dataDir, row);
  const base = { ...row, usedBy: usedBy(flowsDir, row.name) };
  if (!isDir(dir)) return { ...base, hooks: false, mcp: false, skills: [], problem: `its files are missing from ${dir}; remove it, then install it again` };
  let manifest: Record<string, unknown> = {};
  try {
    manifest = manifestOf(dir);
  } catch {
    // checked when it was previewed; a broken one now still shows its skills
  }
  return { ...base, ...contents(dir, manifest) };
}

/** Deletes the previews nobody confirmed within the hour. */
function sweep(dataDir: string) {
  const dir = stagingDir(dataDir);
  for (const id of isDir(dir) ? readdirSync(dir) : []) {
    try {
      if (Date.now() - statSync(join(dir, id)).mtimeMs > HOUR_MS) rmSync(join(dir, id), { recursive: true, force: true });
    } catch {
      // another preview swept it first
    }
  }
}

/** The steps (and `defaults`) of the flows in `flowsDir` whose `skill` is one of plugin `name`'s, as `/<name>:<skill>`. */
export function usedBy(flowsDir: string, name: string): Use[] {
  if (!isDir(flowsDir)) return [];
  const prefix = `/${name}:`;
  const flows = readdirSync(flowsDir).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -'.yaml'.length));
  return flows.filter((f) => FLOW_NAME.test(f)).sort().flatMap((flow) => {
    let raw: unknown;
    try {
      raw = parse(readFileSync(join(flowsDir, `${flow}.yaml`), 'utf8'));
    } catch {
      return []; // the flow designer reports a broken recipe
    }
    if (!isRecord(raw)) return [];
    const use = (step: string, v: unknown): Use[] =>
      isRecord(v) && typeof v.skill === 'string' && v.skill.startsWith(prefix) ? [{ flow, step, skill: v.skill.slice(prefix.length) }] : [];
    return [...use('defaults', raw.defaults), ...(isRecord(raw.steps) ? Object.entries(raw.steps).flatMap(([id, s]) => use(id, s)) : [])];
  });
}

/** The installed commit's folder of plugin `name`, when it has a row and the folder is there. */
export function installedDir(dataDir: string, name: string): string | undefined {
  if (!FLOW_NAME.test(name)) return undefined;
  const row = rowOf(dataDir, name);
  return row && isDir(commitDir(dataDir, row)) ? commitDir(dataDir, row) : undefined;
}

/** Clones `url` into staging and says what installing it would add, or why it can't be installed. Nothing is installed. */
export async function previewPlugin(dataDir: string, pasted: string): Promise<Result<Preview>> {
  const url = bare(pasted.trim());
  const problem = gitUrlProblem(url);
  if (problem) return fail(400, problem);
  sweep(dataDir);
  const id = randomUUID();
  const at = join(stagingDir(dataDir), id);
  const checkout = join(at, 'plugin');
  const refuse = (status: 400 | 409, error: string) => {
    rmSync(at, { recursive: true, force: true });
    return fail(status, error);
  };
  let commit: string;
  try {
    commit = await cloneAt(url, checkout);
  } catch (e) {
    return refuse(400, (e as Error).message);
  }
  let name: string;
  let found: ReturnType<typeof contents>;
  // What the repository holds: whatever goes wrong here is the repository's (400).
  try {
    const root = realpathSync(checkout);
    // Walked by hand: readdirSync's `recursive` descends into linked folders and lists all of them before the first
    // check, so two links to `..` never end and one to `/` lists the whole disk. Here a link is checked, never entered.
    const folders = [checkout];
    for (const d of folders) {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const path = join(d, e.name);
        if (e.isDirectory()) folders.push(path);
        if (!e.isSymbolicLink()) continue;
        let target: string | undefined;
        try {
          target = realpathSync(path);
        } catch {
          // a link to nothing leads nowhere Lamproom can check
        }
        if (target === undefined || !inside(root, target)) {
          return refuse(400, `${relative(checkout, path)} is a link that leads out of the plugin; Lamproom installs only what the repository holds`);
        }
      }
    }
    const manifest = manifestOf(checkout);
    const named = typeof manifest.name === 'string' && manifest.name !== '';
    name = named ? (manifest.name as string) : urlName(url);
    if (name === SKILLS_PLUGIN) return refuse(400, `plugin name "${SKILLS_PLUGIN}" is Lamproom's own (a step's skills: folders); set another "name" in .claude-plugin/plugin.json`);
    if (!FLOW_NAME.test(name)) return refuse(400, `plugin name "${name}" must be lowercase letters, digits, - and _; set "name" in .claude-plugin/plugin.json`);
    // Claude Code names a plugin without one after its folder, which is the commit once installed.
    if (!named) writeJsonFile(join(checkout, '.claude-plugin', 'plugin.json'), { ...manifest, name });
    found = contents(checkout, manifest);
    if (!found.skills.length) return refuse(400, 'no skills: a plugin keeps each skill in skills/<name>/SKILL.md');
  } catch (e) {
    return refuse(400, (e as Error).message);
  }
  // The store's own part: an error here is Lamproom's (a database that won't open), thrown for a 500, with the clone deleted.
  try {
    const row = rowOf(dataDir, name);
    if (row && !sameUrl(row.url, url)) return refuse(409, otherRepo(name, row));
    const dir = row && commitDir(dataDir, row);
    const installed = row && { commit: row.commit, skills: isDir(dir!) ? skillsIn(dir!).map((s) => s.slug) : [] };
    // `was`: the commit installed now, so a confirm after another install of this plugin is refused, not a roll back.
    writeJsonFile(join(at, 'preview.json'), { url, name, commit, was: row?.commit ?? null });
    return { ok: true, value: { id, url, name, commit, ...found, ...(installed && { installed }) } };
  } catch (e) {
    rmSync(at, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Installs the preview `id`, or updates the plugin it names to its commit. The preview is used up either way. Refused
 * when the plugin changed since the preview was fetched (another install, an update or a remove). The checks and the
 * write are one immediate transaction, so the app and a terminal can't both install one name. After an update, the
 * plugin's older commit folders that no unfinished run in `runsDir` names are deleted.
 */
export function installPreview(dataDir: string, flowsDir: string, id: string, runsDir?: string): Result<PluginView> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail(404, GONE);
  sweep(dataDir); // an hour-old preview is gone here too, not only when the next one is fetched
  const at = join(stagingDir(dataDir), id);
  try {
    let p: { url: string; name: string; commit: string; was?: string | null };
    try {
      p = JSON.parse(readFileSync(join(at, 'preview.json'), 'utf8'));
    } catch {
      return fail(404, GONE);
    }
    // Both become a path under the store.
    if (!isRecord(p) || typeof p.url !== 'string' || !FLOW_NAME.test(p.name) || !/^[0-9a-f]{40,64}$/.test(p.commit)) return fail(404, GONE);
    const checkout = join(at, 'plugin');
    const done = db(dataDir).transaction(
      (tx) => {
        const row = tx.select().from(P).where(eq(P.name, p.name)).get();
        if (row && !sameUrl(row.url, p.url)) return fail(409, otherRepo(p.name, row));
        if ((row?.commit ?? null) !== p.was) return fail(409, `${p.name} ${row ? `is at ${row.commit.slice(0, 7)}` : 'was removed'} since this preview was fetched; fetch it again`);
        if (row) {
          const old = commitDir(dataDir, row);
          const now = new Set(stepNames(checkout));
          const dropped = isDir(old) ? stepNames(old).filter((s) => !now.has(s)) : [];
          const uses = usedBy(flowsDir, p.name).filter((u) => dropped.includes(u.skill));
          if (uses.length) {
            const skills = [...new Set(uses.map((u) => u.skill))].join(', ');
            return fail(409, `the new commit drops ${skills}, used by ${uses.map((u) => `${u.flow} · ${u.step}`).join(', ')}; take it out of those steps first`);
          }
        }
        const dest = commitDir(dataDir, p);
        // An existing folder is the same commit; runs may have it mounted, so it stays as it is.
        if (!existsSync(dest)) {
          mkdirSync(dirname(dest), { recursive: true });
          renameSync(checkout, dest);
        }
        const installedAt = new Date().toISOString();
        tx.insert(P)
          .values({ name: p.name, url: p.url, commit: p.commit, installedAt })
          .onConflictDoUpdate({ target: P.name, set: { url: p.url, commit: p.commit, latest: p.commit, installedAt } })
          .run();
        return undefined;
      },
      { behavior: 'immediate' },
    );
    if (done) return done;
    if (runsDir !== undefined) pruneCommits(dataDir, runsDir, p.name, p.commit);
    return { ok: true, value: viewOf(dataDir, flowsDir, rowOf(dataDir, p.name)!) };
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

/** Deletes preview `id`'s fetched files now (a terminal that was told no), instead of leaving them for the hour's sweep. */
export function discardPreview(dataDir: string, id: string): void {
  if (/^[0-9a-f-]{36}$/.test(id)) rmSync(join(stagingDir(dataDir), id), { recursive: true, force: true });
}

/** Every installed plugin, by name. */
export function listPlugins(dataDir: string, flowsDir: string): PluginView[] {
  return db(dataDir).select().from(P).orderBy(asc(P.name)).all().map((row) => viewOf(dataDir, flowsDir, row));
}

/** Deletes plugin `name` unless a recipe uses it or an unfinished run has it mounted. */
export function removePlugin(dataDir: string, flowsDir: string, runsDir: string, name: string): Result<{ removed: string }> {
  if (!FLOW_NAME.test(name) || !rowOf(dataDir, name)) return fail(404, `no plugin ${name} in the library`);
  const uses = usedBy(flowsDir, name);
  if (uses.length) return fail(409, `used by ${uses.map((u) => `${u.flow} · ${u.step}`).join(', ')}; take it out of those steps first`);
  // Any commit of the plugin matches: its folder and a separator.
  const run = mountingRun(runsDir, join(storeDir(dataDir), name), sep);
  if (run) {
    // A stopped or crashed run is paused, and a resume mounts these files again: stopping it frees nothing, ending it does.
    const free = run.status === 'paused' ? `resume it to the end, or delete ${join(runsDir, run.name)} if you won't` : 'let it end first';
    return fail(409, `run ${run.name} is ${run.status} and mounts ${name}; ${free}`);
  }
  // Files first, so a failed delete leaves the plugin listed and Remove can be tried again.
  rmSync(join(storeDir(dataDir), name), { recursive: true, force: true });
  db(dataDir).delete(P).where(eq(P.name, name)).run();
  return { ok: true, value: { removed: name } };
}

/**
 * The first unfinished run in `runsDir` whose flow.json names `folder` followed by `after`: the folder resolved through
 * links (config.ts pins the real path) and JSON-escaped for a Windows path's backslashes.
 */
// ponytail: this sees only the app's runs folder; runs `lr-run-flow` started elsewhere aren't checked
function mountingRun(runsDir: string, folder: string, after = '') {
  const mounted = JSON.stringify((existsSync(folder) ? realpathSync(folder) : folder) + after).slice(1, -1);
  const pin = (run: string) => {
    try {
      return readFileSync(join(runsDir, run, 'flow.json'), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''; // deleted since it was listed: it mounts nothing
      throw e;
    }
  };
  return listRuns(runsDir).find((r) => r.status !== 'done' && r.status !== 'failed' && pin(r.name).includes(mounted));
}

/**
 * Deletes plugin `name`'s commit folders other than `keep` that no unfinished run names: a run that mounted one may
 * still resume onto it. One that is still named stays for the next update to try again; so does one that won't delete.
 */
function pruneCommits(dataDir: string, runsDir: string, name: string, keep: string) {
  const dir = join(storeDir(dataDir), name);
  try {
    for (const c of readdirSync(dir)) {
      // A commit folder is named by its full hash, so its path followed by nothing more can't start another's.
      if (c !== keep && !mountingRun(runsDir, join(dir, c))) rmSync(join(dir, c), { recursive: true, force: true });
    }
  } catch {
    // ponytail: the install stands; a folder left now is tried again at the plugin's next update
  }
}

/** Asks every plugin's remote for its HEAD and records it; an unreachable remote is reported by name, not thrown. */
export async function checkUpdates(dataDir: string, flowsDir: string): Promise<{ plugins: PluginView[]; errors: Record<string, string> }> {
  const errors: Record<string, string> = {};
  // ponytail: every remote is asked at once; queue them if a library ever holds hundreds
  await Promise.all(
    db(dataDir).select().from(P).all().map(async (row) => {
      try {
        const latest = await remoteHead(row.url);
        db(dataDir).update(P).set({ latest, checkedAt: new Date().toISOString() }).where(eq(P.name, row.name)).run();
      } catch (e) {
        errors[row.name] = (e as Error).message;
      }
    }),
  );
  return { plugins: listPlugins(dataDir, flowsDir), errors };
}
