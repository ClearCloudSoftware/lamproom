# Skills Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An app-wide library at `/library` that installs Claude plugins from git, shows their skills, finds and takes updates, removes them, and lets any flow step name a library skill as `skill: /<plugin>:<skill>`.

**Architecture:** One `plugins` table in `lamproom.db`, and one folder per installed commit under `<data>/skills/<plugin>/<commit>/`. `packages/cli/src/library-git.ts` makes the three git calls; `packages/cli/src/library.ts` owns the store. The run check (`configFromObject` in `config.ts`) resolves a step's `/<plugin>:<skill>` through the library when `plugins:` doesn't list that plugin, and mounts the installed commit's folder like any plugin folder, so a run's `flow.json` pins it. Next route handlers under `app/api/library/` and a client page under `app/library/` sit on top, and the flow designer's Skill field suggests the library's skills.

**Tech Stack:** TypeScript run directly by Node 24, `node:test`, Drizzle ORM on better-sqlite3, git on the host, Next.js 16 route handlers and pages, React 19, TanStack Query and Form, shadcn/ui, lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-06-skills-library-design.md` (decisions S1–S3), which builds on `docs/Lamproom/Capability Library/` (D1–D31) and says which of those carry over.

**Where:** branch `feature/skills-library`, worktree `.claude/worktrees/skills-library`, at `dev`'s `6cfb5de` (after the `fix/security-review` merge) plus the commit that adds this plan and its spec. `pnpm install` has run there. Baseline at `6cfb5de`: `pnpm test:packages` 1074 pass, 8 skipped, 0 fail (1082 tests); `pnpm test:app` 60 pass. Work and commit only inside the worktree. Other sessions merge into the shared `dev` checkout, so never touch it.

## Global Constraints

- Call the project Lamproom in code, docs and UI text, never FlowBoard.
- Store data in SQLite through Drizzle. After changing `packages/cli/src/schema.ts`, run `pnpm db:generate --name plugins` at the worktree's root. Never write the migration's SQL or its `meta/` files by hand.
- Build UI from the shadcn/ui components in `components/ui/`. Add a missing one with `pnpm dlx shadcn@latest add <name>`; don't hand-roll it. Use TanStack Query for server data and TanStack Form for forms. Icons come from `lucide-react` only. The house look: light only, zero border-radius, hairlines instead of shadows (follow `app/flows/flows.css` and the existing pages).
- Next.js 16 differs from what you know. Before writing app code, read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` and `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md`. `cacheComponents` is on: a GET handler calls `await connection()` first, as `app/api/flows/route.ts` does. Dynamic params are a Promise, as in `app/api/projects/[id]/memory/route.ts`.
- Every route handler calls `refused(request)` from `app/api/flows/local.ts` first, and returns its response when it gives one. That keeps the routes to this machine and Lamproom's own pages, and makes writes carry the install's key.
- git never prompts and always ends: `GIT_TERMINAL_PROMPT=0`, a timeout on every call, transports limited to https, ssh and file, and `--` before the URL.
- Comments and messages use the codebase's voice: plain sentences that say what and why. A deliberate shortcut gets a `ponytail:` comment that names its ceiling.
- Leftover work goes only in `docs/Lamproom/Deferred Work.md`.
- Never run `pnpm test:live`: it costs money.
- Commits use the repo's style (`feat(library): …`, `docs(library): …`). Each commit message ends with the `Co-Authored-By:` line your session's instructions give.
- `next dev` rewrites a block in `AGENTS.md`. If that shows as a change, commit it with your work, as `AGENTS.md` asks.

## Review Focus

1. **A remote that needs a login or doesn't answer**, such as a private repo, a mistyped host, or an SSH key with a passphrase. git must never prompt and hang the page. It fails within its timeout and gives git's own reason. Test in Task 1: `https://127.0.0.1:9/x.git` fails in under 10 s.
2. **A repo holding a link to a file outside it**, such as `skills/x/SKILL.md → ~/.ssh/id_rsa`. Nothing of the target is copied, shown or mounted. Test in Task 2.
3. **A pasted URL with spaces around it, a trailing slash, or the scp form** (`git@github.com:acme/lr-echo.git`). It's trimmed and named `lr-echo`. Tests in Task 2.
4. **A plugin removed while a run that mounted it is paused or waiting.** This includes a `flow.json` written on Windows, where JSON escapes the backslashes. Remove is refused. Test in Task 3.
5. **Two previews of one plugin name from two repos, confirmed one after the other.** The second is refused (409), never silently turned into an update. Test in Task 2.

---

### Task 1: Git calls for the library

**Files:**
- Create: `packages/cli/src/library-git.ts`
- Test: `packages/cli/test/library-git.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `gitUrlProblem(url: string): string | undefined`: why Lamproom won't clone `url`, or undefined.
  - `cloneAt(url: string, dir: string): Promise<string>`: clones the remote's default branch one commit deep into `dir`, deletes `dir/.git`, and returns the commit. On failure `dir` is gone, and the error's message is git's reason.
  - `remoteHead(url: string): Promise<string>`: the commit the remote's HEAD points at, asked with `ls-remote`.

- [ ] **Step 1: Write the failing tests**

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloneAt, gitUrlProblem, remoteHead } from '../src/library-git.ts';

const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const SKILL = '---\nname: echo\n---\nSay it back.\n';

/** A repo holding one skill, committed twice; its temp base, its folder and its HEAD. */
function repo() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-libgit-')));
  const dir = join(base, 'lr-echo');
  mkdirSync(join(dir, 'skills', 'echo'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['commit.gpgsign', 'false']]) git(dir, 'config', k, v);
  writeFileSync(join(dir, 'skills', 'echo', 'SKILL.md'), SKILL);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'one');
  writeFileSync(join(dir, 'two.txt'), '2');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'two');
  return { base, dir, head: git(dir, 'rev-parse', 'HEAD') };
}

test('gitUrlProblem takes https, ssh, scp-style and file URLs and refuses the rest', () => {
  for (const ok of ['https://github.com/acme/lr-audit.git', 'ssh://git@github.com/acme/lr-audit', 'git@github.com:acme/lr-audit.git', 'file:///Users/me/skills']) {
    assert.equal(gitUrlProblem(ok), undefined, ok);
  }
  for (const bad of ['', 'http://example.com/a.git', 'ext::sh -c touch% /tmp/x', '--upload-pack=touch /tmp/x', '/Users/me/skills', 'fd::17', 'https://github.com/acme/a b']) {
    assert.match(gitUrlProblem(bad) ?? '', /not a git URL Lamproom can clone/, bad);
  }
});

test('cloneAt checks out the default branch one commit deep, returns its commit, and keeps no .git', async () => {
  const r = repo();
  const dest = join(r.base, 'out', 'plugin'); // its parent does not exist yet
  assert.equal(await cloneAt(`file://${r.dir}`, dest), r.head);
  assert.equal(readFileSync(join(dest, 'skills', 'echo', 'SKILL.md'), 'utf8'), SKILL);
  assert.ok(!existsSync(join(dest, '.git')));
});

test('remoteHead reads the remote HEAD without cloning, and sees a new commit', async () => {
  const r = repo();
  assert.equal(await remoteHead(`file://${r.dir}`), r.head);
  writeFileSync(join(r.dir, 'three.txt'), '3');
  git(r.dir, 'add', '.');
  git(r.dir, 'commit', '-qm', 'three');
  assert.equal(await remoteHead(`file://${r.dir}`), git(r.dir, 'rev-parse', 'HEAD'));
});

test("a missing or unreachable remote fails fast with git's reason, and cloneAt leaves no folder", async () => {
  const r = repo();
  const dest = join(r.base, 'gone');
  await assert.rejects(cloneAt('file:///nowhere/at/all', dest), /does not appear to be a git repository/);
  assert.ok(!existsSync(dest));
  await assert.rejects(remoteHead('file:///nowhere/at/all'), /does not appear to be a git repository/);
  const started = Date.now();
  await assert.rejects(remoteHead('https://127.0.0.1:9/x.git')); // nothing listens on port 9: refused at once, never a prompt
  assert.ok(Date.now() - started < 10_000);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test packages/cli/test/library-git.test.ts`
Expected: FAIL: `Cannot find module '…/library-git.ts'`.

- [ ] **Step 3: Implement `packages/cli/src/library-git.ts`**

- `gitUrlProblem` accepts `^(https|ssh)://\S+$`, `^git@[^\s:]+:\S+$` and `^file:///\S*$`, and nothing else. It never runs git. Its one message is `not a git URL Lamproom can clone: use https://…, ssh://…, git@host:path or file:///…`.
- One private runner calls `promisify(execFile)('git', [...SAFE, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout })`, where `SAFE` is `-c protocol.allow=never -c protocol.https.allow=always -c protocol.ssh.allow=always -c protocol.file.allow=always -c submodule.recurse=false`, each as its own argument. On failure it throws `new Error(reason)`. The reason is git's first `fatal:` line without that prefix, else its last non-empty stderr line. When the timeout killed git, the reason is `git took longer than <n> s; check the URL and the network`. Probed on git 2.50: a missing repo's first line is `'/nowhere/at/all' does not appear to be a git repository`, and the protocol settings refuse `ext::` and `http` (`transport 'ext' not allowed`).
- `cloneAt` makes `dirname(dir)`, then runs `clone --quiet --depth 1 --no-tags -- <url> <dir>` (120 s), `rev-parse HEAD` with `cwd: dir` (10 s), and deletes `dir/.git`. On any failure it deletes `dir` and rethrows.
- `remoteHead` runs `ls-remote -- <url> HEAD` (30 s) and returns the first field matching `/^[0-9a-f]{40,64}$/`. With none, it throws `the remote has no HEAD`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node --test packages/cli/test/library-git.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/library-git.ts packages/cli/test/library-git.test.ts
git commit -m "feat(library): clone a plugin and ask a remote for its HEAD, over https, ssh or file only"
```

---

### Task 2: Preview a plugin, then install or update it

**Files:**
- Modify: `packages/cli/src/schema.ts` (add `pluginsTable`; the header comment now counts four tables)
- Create (generated): `packages/cli/drizzle/0004_plugins.sql`, `packages/cli/drizzle/meta/0004_snapshot.json`, and an entry in `packages/cli/drizzle/meta/_journal.json`
- Modify: `packages/cli/src/config.ts` (export `frontMatter`; `readPlugin` also returns `skillDirs`)
- Create: `packages/cli/src/library.ts`
- Test: `packages/cli/test/library.test.ts`

**Interfaces:**
- Consumes: Task 1's `gitUrlProblem` and `cloneAt`. Existing: `readPlugin`, `readPlain`, `isDir`, `isFile` and `SKILLS_PLUGIN` (`config.ts`); `inside` (`flow-config.ts`); `FLOW_NAME` (`flow-files.ts`); `openDb` (`db.ts`); `Result<T>` (`projects.ts`, import it as a type).
- Produces:

```ts
// schema.ts
export const pluginsTable = sqliteTable('plugins', {
  name: text('name').primaryKey(),        // the folder under <data>/skills/ and the prefix of /<name>:<skill>
  url: text('url').notNull(),             // what it was installed from
  commit: text('commit').notNull(),       // the installed commit: <data>/skills/<name>/<commit>/
  installedAt: text('installed_at').notNull(),
  latest: text('latest'),                 // the remote's HEAD at the last Check for updates; null until then
  checkedAt: text('checked_at'),
});
export type PluginRow = typeof pluginsTable.$inferSelect;

// config.ts
export function frontMatter(text: string): Record<string, unknown>; // {} when there is none or it doesn't parse; skillName uses it
export interface Plugin { /* as now, plus: */ skillDirs: string[] } // absolute folders that hold a SKILL.md

// library.ts
export interface SkillView { slug: string; description: string; tools: string[]; manifest: string }
export interface Use { flow: string; step: string; skill: string }
export interface Preview {
  id: string; url: string; name: string; commit: string; hooks: boolean; mcp: boolean; skills: SkillView[];
  installed?: { commit: string; skills: string[] }; // present only when the preview is an update
}
export interface PluginView {
  name: string; url: string; commit: string; installedAt: string; latest: string | null; checkedAt: string | null;
  hooks: boolean; mcp: boolean; skills: SkillView[]; usedBy: Use[];
  problem?: string; // why its files can't be read; it can still be removed
}
export const storeDir: (dataDir: string) => string; // <data>/skills
export function urlName(url: string): string;
export function usedBy(flowsDir: string, name: string): Use[];
export function installedDir(dataDir: string, name: string): string | undefined;
export function previewPlugin(dataDir: string, url: string): Promise<Result<Preview>>;
export function installPreview(dataDir: string, flowsDir: string, id: string): Result<PluginView>;
```

- [ ] **Step 1: Write the failing tests**

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { installedDir, installPreview, previewPlugin, urlName, usedBy } from '../src/library.ts';

const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const skill = (name: string, more = '') => `---\nname: ${name}\ndescription: ${name} it.\n${more}---\nDo ${name}.\n`;
const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  assert.ok(r.ok, JSON.stringify(r));
  return r.value;
};

/** A temp base holding data/ and flows/; `repo` makes and commits a git repo there, `commit` adds a commit to one. */
function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-lib-')));
  const data = join(base, 'data');
  const flows = join(base, 'flows');
  mkdirSync(flows, { recursive: true });
  const commit = (dir: string, files: Record<string, string>, drop: string[] = []) => {
    for (const [p, t] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    for (const p of drop) rmSync(join(dir, p), { recursive: true, force: true });
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'c');
    return git(dir, 'rev-parse', 'HEAD');
  };
  const repo = (name: string, files: Record<string, string>) => {
    const dir = join(base, 'repos', name);
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['commit.gpgsign', 'false']]) git(dir, 'config', k, v);
    return { dir, url: `file://${dir}`, head: commit(dir, files) };
  };
  const stagingDir = join(data, 'skills', '_staging');
  return { base, data, flows, repo, commit, stagingDir, staging: () => (existsSync(stagingDir) ? readdirSync(stagingDir) : []) };
}

test('a preview clones into staging and shows the plugin, without installing it', async () => {
  const s = setup();
  const deps = skill('deps', 'allowed-tools: Read, Bash(git status:*), WebFetch\n');
  const r = s.repo('lr-audit', {
    '.claude-plugin/plugin.json': '{"name":"audit","version":"1.0.2"}',
    'skills/lint/SKILL.md': skill('lint', 'allowed-tools: Read Grep\n'),
    'skills/deps/SKILL.md': deps,
    'hooks/hooks.json': '{}',
  });
  const p = ok(await previewPlugin(s.data, `  ${r.url} `));
  assert.deepEqual([p.url, p.name, p.commit, p.hooks, p.mcp, p.installed], [r.url, 'audit', r.head, true, false, undefined]);
  assert.deepEqual(p.skills, [
    { slug: 'deps', description: 'deps it.', tools: ['Read', 'Bash(git status:*)', 'WebFetch'], manifest: deps },
    { slug: 'lint', description: 'lint it.', tools: ['Read', 'Grep'], manifest: skill('lint', 'allowed-tools: Read Grep\n') },
  ]);
  assert.ok(existsSync(join(s.stagingDir, p.id, 'plugin', 'skills', 'deps', 'SKILL.md')));
  assert.ok(!existsSync(join(s.stagingDir, p.id, 'plugin', '.git')));
  assert.equal(installedDir(s.data, 'audit'), undefined);
});

test('a repo without plugin.json is named after its URL, and its copy gets one', async () => {
  const s = setup();
  const r = s.repo('lr-echo', { 'skills/echo/SKILL.md': skill('echo') });
  const p = ok(await previewPlugin(s.data, r.url));
  assert.equal(p.name, 'lr-echo');
  assert.equal(JSON.parse(readFileSync(join(s.stagingDir, p.id, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).name, 'lr-echo');
});

test('urlName takes the last part of any URL form, without .git or a trailing slash', () => {
  for (const u of ['https://github.com/acme/lr-echo.git', 'https://github.com/acme/lr-echo/', 'git@github.com:acme/lr-echo.git', 'ssh://git@host/x/lr-echo', 'file:///Users/me/lr-echo']) {
    assert.equal(urlName(u), 'lr-echo', u);
  }
});

test('a preview refuses what it cannot install, and leaves nothing in staging', async () => {
  const s = setup();
  const secret = join(s.base, 'secret.txt');
  writeFileSync(secret, 'TOP SECRET');
  const linked = s.repo('linked', { 'skills/x/notes.md': 'x' });
  symlinkSync(secret, join(linked.dir, 'skills', 'x', 'SKILL.md')); // git keeps the link; the clone makes it again
  s.commit(linked.dir, {});
  const cases: [string, RegExp][] = [
    ['ext::sh -c touch% /tmp/x', /not a git URL/],
    [s.repo('empty', { 'README.md': 'hi' }).url, /no skills/],
    [s.repo('caps', { '.claude-plugin/plugin.json': '{"name":"My Plugin"}', 'skills/a/SKILL.md': skill('a') }).url, /lowercase/],
    [s.repo('local', { 'skills/a/SKILL.md': skill('a') }).url, /"local" is Lamproom's own/],
    [s.repo('broken', { '.claude-plugin/plugin.json': '{nope', 'skills/a/SKILL.md': skill('a') }).url, /not JSON/],
    [linked.url, /link that leads out of the plugin/],
  ];
  for (const [url, why] of cases) {
    const r = await previewPlugin(s.data, url);
    assert.ok(!r.ok && r.status === 400 && why.test(r.error), `${url}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(s.staging(), []);
});

test('install moves the preview to <name>/<commit>, records it, and the store finds it', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/deps/SKILL.md': skill('deps') });
  const p = ok(await previewPlugin(s.data, r.url));
  const v = ok(installPreview(s.data, s.flows, p.id));
  const dir = join(s.data, 'skills', 'audit', r.head);
  assert.deepEqual([v.name, v.url, v.commit, v.latest, v.skills.map((k) => k.slug), v.usedBy], ['audit', r.url, r.head, null, ['deps'], []]);
  assert.ok(existsSync(join(dir, 'skills', 'deps', 'SKILL.md')));
  assert.equal(installedDir(s.data, 'audit'), dir);
  assert.deepEqual(s.staging(), []);
  const again = installPreview(s.data, s.flows, p.id);
  assert.ok(!again.ok && again.status === 404, JSON.stringify(again));
});

test('a preview of an installed plugin is an update; one name from two repos is refused at preview and at install', async () => {
  const s = setup();
  const one = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a'), 'skills/b/SKILL.md': skill('b') });
  const fork = s.repo('fork', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  const early = ok(await previewPlugin(s.data, fork.url)); // made before either is installed
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, one.url)).id));
  const late = installPreview(s.data, s.flows, early.id);
  assert.ok(!late.ok && late.status === 409 && /installed from/.test(late.error), JSON.stringify(late));
  const refused = await previewPlugin(s.data, fork.url);
  assert.ok(!refused.ok && refused.status === 409 && /installed from/.test(refused.error), JSON.stringify(refused));
  assert.deepEqual(s.staging(), []);
  const next = s.commit(one.dir, { 'skills/c/SKILL.md': skill('c') }, ['skills/b']);
  const up = ok(await previewPlugin(s.data, one.url));
  assert.deepEqual([up.commit, up.installed, up.skills.map((k) => k.slug)], [next, { commit: one.head, skills: ['a', 'b'] }, ['a', 'c']]);
});

test('an update moves the plugin to the new commit and keeps the old folder; one that drops a used skill is refused', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a'), 'skills/b/SKILL.md': skill('b') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  writeFileSync(join(s.flows, 'uses-b.yaml'), 'budget_usd: 0\nsteps:\n  scan: { skill: /audit:b }\n');
  const next = s.commit(r.dir, {}, ['skills/b']);
  const refused = installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id);
  assert.ok(!refused.ok && refused.status === 409 && /drops b, used by uses-b · scan/.test(refused.error), JSON.stringify(refused));
  assert.equal(installedDir(s.data, 'audit'), join(s.data, 'skills', 'audit', r.head));
  rmSync(join(s.flows, 'uses-b.yaml'));
  const v = ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  assert.equal(v.commit, next);
  assert.equal(installedDir(s.data, 'audit'), join(s.data, 'skills', 'audit', next));
  assert.ok(existsSync(join(s.data, 'skills', 'audit', r.head)), 'the old commit stays for runs that mounted it');
});

test('usedBy finds the steps and defaults that name the plugin, and skips other plugins and unreadable files', () => {
  const s = setup();
  writeFileSync(join(s.flows, 'a.yaml'), 'budget_usd: 0\ndefaults: { skill: /audit:a }\nsteps:\n  one: { prompt: p.md }\n  two: { skill: /audit:b }\n  three: { skill: /other:b }\n  four: { skill: /audit }\n');
  writeFileSync(join(s.flows, 'broken.yaml'), 'steps: [');
  writeFileSync(join(s.flows, 'Not-A-Recipe.yaml'), 'steps:\n  x: { skill: /audit:a }\n');
  assert.deepEqual(usedBy(s.flows, 'audit'), [{ flow: 'a', step: 'defaults', skill: 'a' }, { flow: 'a', step: 'two', skill: 'b' }]);
  assert.deepEqual(usedBy(join(s.base, 'no-such-folder'), 'audit'), []);
});

test('a preview sweeps any preview left for over an hour', async () => {
  const s = setup();
  const old = join(s.stagingDir, randomUUID());
  mkdirSync(join(old, 'plugin'), { recursive: true });
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
  utimesSync(old, twoHoursAgo, twoHoursAgo);
  const p = ok(await previewPlugin(s.data, s.repo('lr-echo', { 'skills/echo/SKILL.md': skill('echo') }).url));
  assert.deepEqual(s.staging(), [p.id]);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test packages/cli/test/library.test.ts`
Expected: FAIL: `Cannot find module '…/library.ts'`.

- [ ] **Step 3: Add the table and generate its migration**

Add `pluginsTable` and `PluginRow` to `packages/cli/src/schema.ts` exactly as the Interfaces block shows, and make the header comment say four tables. Then run `pnpm db:generate --name plugins`.
Expected: a new `packages/cli/drizzle/0004_plugins.sql` that creates `plugins` with the six columns and `name` as its primary key, a new `meta/0004_snapshot.json`, and a fifth entry in `meta/_journal.json`.

- [ ] **Step 4: Extend `config.ts`**

Export `frontMatter(text)`: the front-matter regex and YAML parse that `skillName` does today, returning `{}` when there's none or it doesn't parse. Make `skillName` call it. Have `readPlugin` return the `skillDirs` it already computes. Nothing else in `config.ts` changes in this task.

- [ ] **Step 5: Implement the store half of `packages/cli/src/library.ts`**

Paths: `storeDir(dataDir)` is `<data>/skills`, a plugin's folder is `<store>/<name>`, a commit's is `<store>/<name>/<commit>`, and a preview's is `<store>/_staging/<id>` holding `plugin/` (the checkout) and `preview.json` (`{ url, name, commit }`). The DB is `openDb(join(dataDir, 'lamproom.db'))`, as `memory.ts` opens it. A plugin's name follows `FLOW_NAME`, because it becomes a folder and the prefix of `/<name>:<skill>`.

`urlName(url)`: the URL's last `/` or `:` part, without a trailing `/` and without `.git`.

A skill's view, from one of `readPlugin(dir).skillDirs`: `manifest` is `readPlain(<skill>/SKILL.md, 64 * 1024) ?? ''` (it never follows a link); `slug` is the front matter's `name` when it's a non-empty string, else the folder's name; `description` is its `description` string, else `''`; `tools` is its `allowed-tools` as a list of strings. An array is taken as is. A string is split with `/\s*,\s*|\s+(?![^(]*\))/`, then empty parts are dropped: that splits at commas and at spaces outside brackets. A plugin's skills are sorted by slug.

`hooks` is true when the plugin has a `hooks/` folder or its `plugin.json` sets `hooks`. `mcp` is true when it has `.mcp.json` or its `plugin.json` sets `mcpServers`.

`previewPlugin(dataDir, url)`, in this order. Once the clone exists, every refusal deletes `<store>/_staging/<id>` first.
1. Trim `url`. If `gitUrlProblem(url)` gives a reason, return 400 with it.
2. Delete every `<store>/_staging/*` whose mtime is more than an hour old.
3. Clone with `cloneAt(url, <staging>/<id>/plugin)`, where `id` is `randomUUID()`. A throw returns 400 with its message.
4. Links: walk the checkout with `readdirSync(dir, { recursive: true, withFileTypes: true })`. A symbolic link whose `realpathSync` throws, or whose target isn't `inside(realpathSync(checkout), target)`, returns 400 `<path inside the plugin> is a link that leads out of the plugin; Lamproom installs only what the repository holds`.
5. Manifest: read `.claude-plugin/plugin.json` when it exists. If it isn't a JSON object, return 400 `.claude-plugin/plugin.json is not JSON: <parser message>`. The name is its `name` when that's a non-empty string, else `urlName(url)`.
6. If the name is `SKILLS_PLUGIN` (`local`), return 400 `plugin name "local" is Lamproom's own (a step's skills: folders); set another "name" in .claude-plugin/plugin.json`. If it fails `FLOW_NAME`, return 400 `plugin name "<name>" must be lowercase letters, digits, - and _; set "name" in .claude-plugin/plugin.json`.
7. When the manifest has no name, write `{ ...manifest, name }` to `.claude-plugin/plugin.json` as two-space JSON plus a newline.
8. With no skills, return 400 `no skills: a plugin keeps each skill in skills/<name>/SKILL.md`.
9. If a row has this name and another URL, return 409 `a plugin named "<name>" is installed from <row url>; remove it first`. If a row has this name and this URL, set `installed` to `{ commit, skills }`, the row's commit and the sorted slugs of the installed folder (`[]` when the folder is gone).
10. Write `preview.json`, then return the `Preview`. Leave `installed` out unless it's an update.

`installPreview(dataDir, flowsDir, id)`. Whatever it returns, `<store>/_staging/<id>` is gone afterwards.
1. If `id` doesn't match `/^[0-9a-f-]{36}$/`, or its `preview.json` is missing or doesn't parse, return 404 `that preview is gone (an hour old, or already used); fetch it again`.
2. A row with this name and another URL returns the same 409 as the preview's step 9.
3. Update: the dropped skills are the installed slugs missing from the new checkout. If `usedBy(flowsDir, name)` names any dropped skill, return 409 `the new commit drops <dropped skills in use, joined ", ">, used by <flow · step, joined ", ">; take it out of those steps first`.
4. If `<store>/<name>/<commit>` doesn't exist, make its parent and rename `plugin/` into it. If it exists, keep it: it's the same commit.
5. Insert the row, or on a name conflict update `url`, `commit` and `installedAt` (`onConflictDoUpdate`). `installedAt` is `new Date().toISOString()`. `latest` and `checkedAt` are left as they were.
6. Return the plugin's view. Build it from the row: `skills`, `hooks` and `mcp` come from the commit folder, and `usedBy` is `usedBy(flowsDir, name)`. When the folder is missing, `skills` is `[]`, both marks are false, and `problem` is `its files are missing from <dir>; remove it, then install it again`. Task 3's `listPlugins` reuses this view builder.

`usedBy(flowsDir, name)`: for each `*.yaml` in `flowsDir` whose name passes `FLOW_NAME`, sorted, parse the YAML and skip it if it throws or isn't a mapping. A use is a string `skill` that starts with `/<name>:`. Check `defaults.skill` first (step `defaults`), then each `steps.<id>.skill` in file order. `skill` in the result is the part after the colon. A missing folder gives `[]`.

`installedDir(dataDir, name)`: undefined unless `name` passes `FLOW_NAME`, a row has it, and its commit folder exists. Then it returns that folder.

- [ ] **Step 6: Run the tests to see them pass**

Run: `node --test packages/cli/test/library.test.ts packages/cli/test/config.test.ts packages/cli/test/storage.test.ts`
Expected: PASS. The `config.ts` refactor keeps every existing test green, and the migration applies on a fresh database.

- [ ] **Step 7: Commit**

```bash
git add packages/cli/src/schema.ts packages/cli/drizzle packages/cli/src/config.ts packages/cli/src/library.ts packages/cli/test/library.test.ts
git commit -m "feat(library): preview a plugin from git, then install or update it"
```

---

### Task 3: List plugins, remove one, check for updates

**Files:**
- Modify: `packages/cli/src/library.ts`
- Test: `packages/cli/test/library.test.ts` (add to it)

**Interfaces:**
- Consumes: Task 1's `remoteHead`; Task 2's store, view builder and `usedBy`; `listRuns` (`flow-logs.ts`).
- Produces:
  - `listPlugins(dataDir: string, flowsDir: string): PluginView[]`, sorted by name.
  - `removePlugin(dataDir: string, flowsDir: string, runsDir: string, name: string): Result<{ removed: string }>`
  - `checkUpdates(dataDir: string, flowsDir: string): Promise<{ plugins: PluginView[]; errors: Record<string, string> }>`

- [ ] **Step 1: Write the failing tests** (add `checkUpdates`, `listPlugins` and `removePlugin` to the import)

```ts
test('listPlugins shows every plugin by name, with its marks and uses, and says when its files are gone', async () => {
  const s = setup();
  for (const [name, extra] of [['zeta', { '.mcp.json': '{}' }], ['alpha', {}]] as const) {
    const r = s.repo(name, { 'skills/go/SKILL.md': skill('go'), ...extra });
    ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  }
  writeFileSync(join(s.flows, 'f.yaml'), 'budget_usd: 0\nsteps:\n  s: { skill: /zeta:go }\n');
  const [alpha, zeta] = listPlugins(s.data, s.flows);
  assert.deepEqual([alpha.name, alpha.mcp, alpha.usedBy, alpha.problem], ['alpha', false, [], undefined]);
  assert.deepEqual([zeta.name, zeta.mcp, zeta.usedBy], ['zeta', true, [{ flow: 'f', step: 's', skill: 'go' }]]);
  rmSync(join(s.data, 'skills', 'alpha'), { recursive: true });
  const gone = listPlugins(s.data, s.flows)[0];
  assert.deepEqual(gone.skills, []);
  assert.match(gone.problem ?? '', /files are missing/);
});

test('remove is refused while a recipe uses the plugin or an unfinished run mounts it, and then deletes it', async () => {
  const s = setup();
  const runs = join(s.base, 'runs');
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  writeFileSync(join(s.flows, 'x.yaml'), 'budget_usd: 0\nsteps:\n  s: { skill: /audit:a }\n');
  const used = removePlugin(s.data, s.flows, runs, 'audit');
  assert.ok(!used.ok && used.status === 409 && /used by x · s/.test(used.error), JSON.stringify(used));
  rmSync(join(s.flows, 'x.yaml'));
  // A run's flow.json as JSON writes it, so a Windows path would have its backslashes escaped. No host is alive: paused.
  const run = join(runs, '2026-12-06T10-00-00-x');
  mkdirSync(run, { recursive: true });
  const mount = { kind: 'plugin_dir', path: installedDir(s.data, 'audit') };
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'x', steps: { s: { kind: 'ai', run: { spec: { capabilities: [{ id: 'audit', mount }] } } } } } }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  const live = removePlugin(s.data, s.flows, runs, 'audit');
  assert.ok(!live.ok && live.status === 409 && /2026-12-06T10-00-00-x is not finished/.test(live.error), JSON.stringify(live));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
  assert.deepEqual(ok(removePlugin(s.data, s.flows, runs, 'audit')), { removed: 'audit' });
  assert.equal(installedDir(s.data, 'audit'), undefined);
  assert.ok(!existsSync(join(s.data, 'skills', 'audit')));
  const gone = removePlugin(s.data, s.flows, runs, 'audit');
  assert.ok(!gone.ok && gone.status === 404, JSON.stringify(gone));
});

test('check for updates records what each remote has now, and reports an unreachable one without failing', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  const lost = s.repo('lost', { 'skills/a/SKILL.md': skill('a') });
  for (const u of [r.url, lost.url]) ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, u)).id));
  const next = s.commit(r.dir, { 'skills/b/SKILL.md': skill('b') });
  rmSync(lost.dir, { recursive: true });
  const { plugins, errors } = await checkUpdates(s.data, s.flows);
  const audit = plugins.find((p) => p.name === 'audit')!;
  assert.deepEqual([audit.commit, audit.latest], [r.head, next]);
  assert.ok(audit.checkedAt);
  assert.deepEqual(Object.keys(errors), ['lost']);
  assert.match(errors.lost, /does not appear to be a git repository/);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test packages/cli/test/library.test.ts`
Expected: FAIL: the three new functions are not exported.

- [ ] **Step 3: Implement them in `library.ts`**

- `listPlugins`: every row, ordered by name, through Task 2's view builder.
- `removePlugin`, in this order:
  1. No row: 404 `no plugin <name> in the library`.
  2. `usedBy` isn't empty: 409 `used by <flow · step, joined ", ">; take it out of those steps first`.
  3. Some run in `listRuns(runsDir)` has a status other than `done` or `failed`, and its `flow.json` text contains `JSON.stringify(<store>/<name> + sep).slice(1, -1)` (the plugin's folder as JSON writes it, so any commit of it matches): 409 `run <run name> is not finished and mounts <name>; let it end, or stop it, first`. Add a `ponytail:` comment saying this sees only the app's runs folder; runs `lr-run-flow` started elsewhere aren't checked.
  4. Delete `<store>/<name>` (recursive, force), then delete the row. Files go first, so a failed delete leaves the plugin listed and Remove can be tried again.
  5. Return `{ removed: name }`.
- `checkUpdates`: for every row, all at once (`Promise.all`), call `remoteHead(row.url)`. On success set `latest` and `checkedAt` (ISO now); on failure put `errors[name] = message`. Then return `{ plugins: listPlugins(…), errors }`. Add a `ponytail:` comment: every remote is asked at once; queue them if a library ever holds hundreds.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node --test packages/cli/test/library.test.ts`
Expected: PASS, every test in the file.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/library.ts packages/cli/test/library.test.ts
git commit -m "feat(library): list plugins, remove one when nothing uses it, check for updates"
```

---

### Task 4: A step's `/<plugin>:<skill>` mounts the library's installed commit

**Files:**
- Modify: `packages/cli/src/config.ts` (`ModelRules.libraryPlugin`; `configFromObject` resolves and mounts)
- Modify: `packages/cli/src/flow-config.ts` (keep the old warning only when no library is asked)
- Modify: `packages/cli/src/models.ts` (`modelRules` fills `libraryPlugin`)
- Test: `packages/cli/test/flow-config.test.ts`, `packages/cli/test/library.test.ts`, `packages/adapters/test/docker.test.ts`

**Interfaces:**
- Consumes: Task 2's `installedDir`.
- Produces: `ModelRules.libraryPlugin?(name: string): string | undefined`, the installed commit's folder of library plugin `name`. When absent, as in tests, the library isn't asked. Every check already receives `ModelRules` from `modelRules(dataDir)`: `lr-run-flow`, `lr-run-agent`, the designer, the run sheet and `lr-doctor`.

- [ ] **Step 1: Write the failing tests**

In `packages/cli/test/flow-config.test.ts` (it already has `change`, `DELIVERY`, `flowProject` and `ModelRules`):

```ts
test('a skill the library holds mounts its installed commit; a plugin nowhere is refused when the library is asked', () => {
  const lib = (dirs: Record<string, string>): ModelRules => ({ problem: () => undefined, warning: () => undefined, libraryPlugin: (n) => dirs[n] });
  const audit = { 'store/audit/abc123/.claude-plugin/plugin.json': '{"name":"audit"}', 'store/audit/abc123/skills/deps/SKILL.md': '---\nname: deps\n---\nAudit.\n' };
  const load = (keys: string, extra: Record<string, string> = audit) => {
    const base = flowProject(change('{ prompt: prompts/plan.md,', `{ prompt: prompts/plan.md, ${keys},`), extra);
    return { base, r: loadFlow('flow.yaml', base, undefined, undefined, lib({ audit: join(base, 'store/audit/abc123') })) };
  };
  const { base, r } = load('skill: /audit:deps');
  assert.ok(r.ok, JSON.stringify(r));
  const plan = r.config.steps.plan;
  assert.ok(plan.kind === 'ai');
  assert.deepEqual(plan.run.spec.capabilities, [{ id: 'audit', provider: 'claude-code', mount: { kind: 'plugin_dir', path: join(base, 'store/audit/abc123'), skills: ['skills'] } }]);
  assert.equal(plan.run.spec.prompt.invocation, '/audit:deps');
  assert.ok(!r.config.warnings.some((w) => w.includes('.skill')), r.config.warnings.join('\n'));

  const nope = load('skill: /audit:nope').r;
  assert.deepEqual(nope.ok ? [] : nope.errors, ['flow.yaml: steps.plan.skill: plugin "audit" has no skill or command "nope"']);
  const ghost = load('skill: /ghost:x').r;
  assert.deepEqual(ghost.ok ? [] : ghost.errors, ['flow.yaml: steps.plan.skill: no plugin "ghost" in plugins: or in the library; install it on the Library page']);

  // A plugins: folder of that name wins over the library.
  const listed = load('plugins: [tools], skill: /audit:deps', { ...audit, 'tools/.claude-plugin/plugin.json': '{"name":"audit"}', 'tools/skills/deps/SKILL.md': 'x' });
  assert.ok(listed.r.ok, JSON.stringify(listed.r));
  const step = listed.r.config.steps.plan;
  assert.ok(step.kind === 'ai');
  assert.deepEqual(step.run.spec.capabilities?.map((c) => c.mount.kind === 'plugin_dir' && c.mount.path), [join(listed.base, 'tools')]);

  // /local:<name> is still a skills: folder: the library is never asked for local.
  const local = load('skills: [mine/echo], skill: /local:echo', { 'mine/echo/SKILL.md': '---\nname: echo\n---\nEcho.\n' }).r;
  assert.ok(local.ok, JSON.stringify(local));
});
```

In `packages/cli/test/library.test.ts`:

```ts
import { modelRules } from '../src/models.ts';

test('the rules every check uses find the library plugins, and nothing else', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  const rules = modelRules(s.data);
  assert.equal(rules.libraryPlugin?.('audit'), join(s.data, 'skills', 'audit', r.head));
  assert.equal(rules.libraryPlugin?.('ghost'), undefined);
  assert.equal(rules.libraryPlugin?.('../../etc'), undefined);
});
```

In `packages/adapters/test/docker.test.ts` (it already has `PROFILE`, `noDocker`, `done`, `dockerArgs` and `dockerExecHost`; add `mkdirSync` to its `node:fs` import). Library plugins live in the data folder, which every box hides; these two tests pin the rule the store relies on:

```ts
test('dockerArgs: a read-only mount below a hidden folder is still mounted, over the tmpfs that hides the rest', () => {
  const plugin = { source: '/app/data/skills/audit/abc', target: '/app/data/skills/audit/abc', readOnly: true };
  const a = dockerArgs({ ...PROFILE, hide: ['/app/data'], mounts: [{ source: '/app', target: '/app', readOnly: true }, plugin] }, 'sh', [], '/w', []).join(' ');
  assert.ok(a.includes('--tmpfs /app/data'), a);
  assert.ok(a.includes('-v /app/data/skills/audit/abc:/app/data/skills/audit/abc:ro'), a);
});

test('a box sees a plugin mounted below the hidden data folder, and nothing else of that folder', { skip: noDocker }, async () => {
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'lr-docker-app-')));
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'lr-docker-work-')));
  const plugin = join(app, 'data', 'skills', 'audit', 'abc');
  mkdirSync(plugin, { recursive: true });
  writeFileSync(join(plugin, 'SKILL.md'), 'audit');
  writeFileSync(join(app, 'data', 'api-key'), 'secret');
  const host = dockerExecHost({ ...PROFILE, hide: [join(app, 'data')], mounts: [{ source: app, target: app, readOnly: true }, { source: plugin, target: plugin, readOnly: true }] });
  const { out, code } = await done(host.spawn('sh', ['-c', `cat ${plugin}/SKILL.md; echo; ls ${app}/data`], { cwd: work }));
  assert.equal(code, 0, out);
  assert.deepEqual(out.trim().split('\n'), ['audit', 'skills']);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `node --test packages/cli/test/flow-config.test.ts packages/cli/test/library.test.ts packages/adapters/test/docker.test.ts`
Expected: the new flow-config test and the `modelRules` test FAIL (no `libraryPlugin`; the library is never asked). The `dockerArgs` test passes already: it pins behaviour the library now relies on. With Docker running, the box test passes too. If it fails, stop and report: plugins in boxes would need another mount target.

- [ ] **Step 3: Resolve and mount library plugins**

- `config.ts`:
  - Add `libraryPlugin?(name: string): string | undefined` to `ModelRules`, with a doc comment. Widen the interface's comment to "the app's rules a check reads from the data folder: OpenCode's models, and the library's plugins".
  - In `configFromObject`'s qualified-skill branch, when no `plugins:` entry has that name and the name isn't `SKILLS_PLUGIN`, ask `models?.libraryPlugin?.(plugin)`. If it gives a folder, read it with `readPlugin`, so the existing skill and command checks apply, and remember the folder. If it gives none and `models?.libraryPlugin` exists, add the error line `skill: no plugin "<plugin>" in plugins: or in the library; install it on the Library page`.
  - The remembered folder joins `spec.capabilities` after the `plugins:` entries as `{ id: <plugin>, provider: y.adapter, mount: { kind: 'plugin_dir', path: real(folder), skills: readPlugin(folder).skillRoots } }`. Set `spec.capabilities` when either kind exists.
  - Update the comment `A plugin not in plugins: is the agent's own, and goes unchecked.` to say that the library is asked first.
- `flow-config.ts`: add the existing warning (`plugin "…" is not in plugins:, so nothing checks it; the agent must already have it`) only when `models?.libraryPlugin` is absent. With the library, `configFromObject` decides.
- `models.ts`: `modelRules` returns `libraryPlugin: (name) => installedDir(dataDir, name)`, with `// ponytail: the library rides on ModelRules, the one object every check already gets from the data folder; rename it when a third kind of rule joins`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `node --test packages/cli/test/flow-config.test.ts packages/cli/test/library.test.ts packages/cli/test/config.test.ts packages/adapters/test/docker.test.ts`
Expected: PASS. The existing test `a plugin skill is checked when its plugin is in plugins:, and warned about when it is not` still passes unchanged, because it passes no rules.

- [ ] **Step 5: Run the whole package suite and the type check**

Run: `pnpm test:packages && pnpm typecheck:packages`
Expected: 0 failures and no type errors. The test count is the baseline's 1082 plus the new tests.

- [ ] **Step 6: Commit**

```bash
git add packages/cli/src/config.ts packages/cli/src/flow-config.ts packages/cli/src/models.ts packages/cli/test/flow-config.test.ts packages/cli/test/library.test.ts packages/adapters/test/docker.test.ts
git commit -m "feat(library): a step's /plugin:skill mounts the library's installed commit"
```

---

### Task 5: The `/api/library` routes

**Files:**
- Create: `app/api/library/route.ts` (GET the library, POST an install)
- Create: `app/api/library/preview/route.ts` (POST)
- Create: `app/api/library/check/route.ts` (POST)
- Create: `app/api/library/plugins/[name]/route.ts` (DELETE)

**Interfaces:**
- Consumes: Tasks 2 and 3 (`storeDir`, `listPlugins`, `previewPlugin`, `installPreview`, `checkUpdates`, `removePlugin`); `refused`, `body`, `dataDir`, `flowsDir` and `runsDir` from `app/api/flows/local.ts`; `connection` from `next/server`; `zod`.
- Produces the HTTP contract Tasks 6 and 7 call:

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/library` | none | 200 `{ dir: string; plugins: PluginView[] }` |
| `POST /api/library/preview` | `{ url: string }` (1–2048 chars) | 200 `Preview`; 400 or 409 `{ error }` |
| `POST /api/library` | `{ previewId: string }` | 201 `PluginView`; 404 or 409 `{ error }` |
| `POST /api/library/check` | none | 200 `{ dir; plugins; errors: Record<string, string> }` |
| `DELETE /api/library/plugins/:name` | none | 200 `{ removed }`; 404 or 409 `{ error }` |

A body that fails its zod schema gets 400 with the first issue's message. A store error the function throws (an unreadable `lamproom.db`, say) gets 500 `{ error: message }`, as `app/api/projects/[id]/memory/route.ts` does.

- [ ] **Step 1: Read the Next 16 guides named in Global Constraints, then write the four route files**

Follow `app/api/flows/route.ts`: `refused` first, and `await connection()` in the GET.

- [ ] **Step 2: Type-check**

Run: `pnpm typecheck:app`
Expected: no errors.

- [ ] **Step 3: Smoke-test against a dev server on throwaway folders**

```bash
T=$(mktemp -d); mkdir -p "$T/flows" "$T/repo/skills/echo"
printf -- '---\nname: echo\ndescription: Says it back.\n---\nEcho.\n' > "$T/repo/skills/echo/SKILL.md"
git -C "$T/repo" init -q -b main && git -C "$T/repo" add . && git -C "$T/repo" -c user.name=t -c user.email=t@t -c commit.gpgsign=false commit -qm one
LAMPROOM_DATA_DIR="$T/data" LAMPROOM_FLOWS_DIR="$T/flows" LAMPROOM_RUNS_DIR="$T/runs" pnpm dev --port 3123   # run in the background; wait for "Ready"
```

`pnpm dev` listens on `127.0.0.1` only, so use that address, not `localhost`. Then, with `K=$(cat "$T/data/api-key")` (the server makes it as it starts) and `-H "cookie: lamproom_key=$K" -H 'origin: http://127.0.0.1:3123' -H 'content-type: application/json'` on every write:

| Call | Expected |
|---|---|
| `curl -s 127.0.0.1:3123/api/library` | `{"dir":"…/data/skills","plugins":[]}` |
| POST `{"url":"file://$T/repo"}` to `/api/library/preview` | 200 with `"name":"repo"` and a skill whose slug is `echo` |
| POST `{"previewId":"<id from the preview>"}` to `/api/library` | 201 with `"commit"` set |
| `curl -s 127.0.0.1:3123/api/library` | the one plugin, `"usedBy":[]` |
| POST to `/api/library/check` | 200, `"errors":{}` and `"latest"` equal to `"commit"` |
| DELETE `/api/library/plugins/repo` | 200 `{"removed":"repo"}` |
| POST `/api/library/preview` without the cookie | 403 |

Stop the dev server afterwards. If Next warns that it inferred a workspace root outside the worktree, say so in your report; don't change `next.config.ts`.

- [ ] **Step 4: Commit**

```bash
git add app/api/library
git commit -m "feat(library): the /api/library routes"
```

---

### Task 6: The Library page

**Files:**
- Create: `app/library/model.ts` and `app/library/model.test.ts` (the page's pure rules)
- Create: `app/library/api.ts` (TanStack Query options and calls)
- Create: `app/library/page.tsx`, `app/library/library.tsx`, `app/library/install.tsx`
- Modify: `app/sidebar.tsx` (the Library slot becomes a link)

**Interfaces:**
- Consumes: Task 5's routes; `call` and `ApiError` from `app/flows/api.ts`; the types `PluginView`, `Preview`, `SkillView` and `Use` from `packages/cli/src/library.ts`, imported as types the way `app/flows/api.ts` imports the flows types.
- Produces (Task 7 uses `pluginsQuery`):

```ts
// app/library/api.ts
export type { PluginView, Preview, SkillView, Use };
export interface LibraryView { dir: string; plugins: PluginView[] }
export interface Checked extends LibraryView { errors: Record<string, string> }
export const pluginsQuery: /* queryOptions, key ['library'], GET /api/library */;
export const previewPlugin: (url: string) => Promise<Preview>;          // POST /api/library/preview
export const installPreview: (previewId: string) => Promise<PluginView>; // POST /api/library
export const checkUpdates: () => Promise<Checked>;                      // POST /api/library/check
export const removePlugin: (name: string) => Promise<{ removed: string }>; // DELETE /api/library/plugins/:name

// app/library/model.ts
export const NET_TOOLS: string[]; // ['Bash', 'WebFetch', 'WebSearch']
export function netTools(tools: string[]): string[];
export type Dot = 'update' | 'used' | 'unused';
export function dot(p: Pick<PluginView, 'commit' | 'latest' | 'usedBy'>): Dot;
export function skillChanges(installed: string[], next: string[]): { added: string[]; removed: string[] };
export function matches(p: PluginView, query: string): boolean;
export const short: (commit: string) => string; // first 7 characters
```

- [ ] **Step 1: Write the failing tests** in `app/library/model.test.ts`

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PluginView } from './api.ts';
import { dot, matches, netTools, short, skillChanges } from './model.ts';

const plugin = (over: Partial<PluginView> = {}): PluginView => ({
  name: 'audit', url: 'https://github.com/acme/lr-audit.git', commit: 'a'.repeat(40), installedAt: '2026-12-06T10:00:00.000Z',
  latest: null, checkedAt: null, hooks: false, mcp: false,
  skills: [{ slug: 'deps', description: 'Audit dependencies.', tools: ['Read'], manifest: '' }], usedBy: [], ...over,
});
const use = [{ flow: 'f', step: 's', skill: 'deps' }];

test('netTools keeps the tools that reach outside the workspace, rules on them included', () => {
  assert.deepEqual(netTools(['Read', 'Bash(git status:*)', 'WebFetch', 'Grep', 'WebSearch']), ['Bash(git status:*)', 'WebFetch', 'WebSearch']);
});

test('the dot shows an update first, then whether any step uses the plugin', () => {
  assert.equal(dot(plugin({ latest: 'b'.repeat(40), usedBy: use })), 'update');
  assert.equal(dot(plugin({ latest: 'a'.repeat(40), usedBy: use })), 'used');
  assert.equal(dot(plugin()), 'unused');
});

test('skillChanges lists what an update adds and drops', () => {
  assert.deepEqual(skillChanges(['a', 'b'], ['b', 'c']), { added: ['c'], removed: ['a'] });
  assert.deepEqual(skillChanges(['a'], ['a']), { added: [], removed: [] });
});

test('the search matches a name, URL, skill or description, in any case', () => {
  for (const q of ['AUD', 'acme', 'deps', 'dependencies', '  ']) assert.ok(matches(plugin(), q), q);
  assert.ok(!matches(plugin(), 'secret'));
  assert.equal(short('0123456789abcdef'), '0123456');
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test app/library/model.test.ts`
Expected: FAIL: `Cannot find module './model.ts'` (or `./api.ts`).

- [ ] **Step 3: Write `api.ts` and `model.ts`**

`netTools` keeps a tool whose name, before any `(`, is in `NET_TOOLS`. `matches` lower-cases and trims the query; an empty query matches everything. Every `api.ts` call goes through `call()`. A DELETE sends `'{}'` as its body, because `call()` always sends JSON.

- [ ] **Step 4: Run it to see it pass**

Run: `node --test app/library/model.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Build the page**

- `app/sidebar.tsx`: replace `<Soon icon={Blocks} label="Library" />` with `<Item href="/library" icon={Blocks} label="Library" active={path.startsWith('/library')} />`.
- `app/library/page.tsx`: `metadata` title `Library · Lamproom`. It renders `<Library />` and imports `'../flows/flows.css'` for the pane styles, as `app/runs/page.tsx` does. Everything loads in the browser.
- `app/library/library.tsx` (`'use client'`, `export function Library()`), laid out as the spec's *The Library page* describes. Visual reference: `docs/mockups/capability-library.html`, without kinds, packs, providers and agents. Copy the rail's markup and classes from `app/flows/library.tsx`. In detail:
  - **Top bar:** label `library`, `<n> plugins · <m> skills`, **Check for updates** (`RefreshCw`, spinning while the check runs) and **+ Install from git** (`Plus`). After a check, show each `errors[name]` on that plugin's detail as `Couldn't check: <reason>`.
  - **Rail:** search field, placeholder `Search plugins and skills…`, filtered with `matches`. One row per plugin: its dot, the name, the URL, and `<k> skills · <n> uses`. Dot titles: `update available`, `in use`, `used by nothing`. Amber is the app's wait colour (`bg-wait`, `var(--wait-ink)`), as the rail's waiting count uses. *In use* is solid ink, and *used by nothing* is a hollow ring. With no hits: `Nothing matches. Clear the search.`
  - **Detail:** the name, large and monospace; the URL, linked with `ExternalLink` when it starts `https://`; `commit <short> · installed <YYYY-MM-DD>`. When `dot` is `update`, show **Update to `<short(latest)>`** (`ArrowUpCircle`), which opens the install dialog on the plugin's URL and fetches at once. **Remove** (`Trash2`) uses an `AlertDialog` (pattern: `app/projects/memory.tsx`): title `Remove <name>?`, text `Its skills leave the library. A step that names one fails its check until you install it again.` It's disabled while `usedBy` isn't empty, with `used by <n> step(s)` beside it. A `problem` shows as an error line. Amber notes (`TriangleAlert`): `hooks` gives `Ships hooks/: commands Claude Code runs by itself in every step that mounts this plugin.`; `mcp` gives `Ships .mcp.json: MCP servers. As built they don't start, because runs use a strict MCP config.` Then each skill: `/<name>:<slug>` in monospace, its description, its tools with the network tools amber, and its `SKILL.md` in a `Collapsible` `<pre>`, closed by default. Last, **Used by**: `<flow> · <step>` per use, or `Nothing uses this. No step names it, so removing it is safe.`
  - **Status bar:** `<n> plugins · <u> updates available · <x> used by nothing · store <dir>`. The update count is amber when it isn't zero.
  - **States:** loading shows `Skeleton` rows; a failed load shows the error and **Try again**; an empty library shows `No plugins yet. Install one from a git URL: https://, ssh://, git@host:path or file:///.` with the install button; with nothing selected, `Select a plugin.` Select the first plugin when the page loads.
  - After an install, update, remove or check, invalidate `['library']`. After an install or update, select that plugin.
- `app/library/install.tsx` (`export function InstallDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; url?: string; onInstalled: (name: string) => void })`), built on the shadcn `Dialog`:
  - The title is `Install from git`, or `Update <name>` when the preview has `installed`. The URL field uses TanStack Form, with placeholder `https://github.com/owner/repo.git`, plus **Fetch**. Below sits `Nothing is written until you confirm.`
  - While fetching: the field is read-only, and `<Loader label="Reading the repository…" inline />` (`components/loader.tsx`) shows.
  - Ready: name, `commit <short>` and URL. The amber notes and network tools as in the detail pane. Each skill as `/<name>:<slug>` with its description and tools. For an update, `Adds: …` and `Drops: …` from `skillChanges`, each `none` when empty. The confirm button reads **Install `<name>`**, or **Update to `<short>`**.
  - A refusal (`ApiError.message`) shows in the dialog in red, and the URL becomes editable again. Closing, by Esc, the backdrop or **Cancel**, writes nothing.
  - Given `url`, it fills the field and fetches as it opens.

- [ ] **Step 6: Check it in the browser**

Start the dev server as in Task 5 step 3, open `http://127.0.0.1:3123/?key=<key>`, then go to `/library`. The `run` skill can drive this. Walk through each of these and see it work:
1. The rail's **Library** link is active, and the page shows the empty state.
2. Make the fixture repo hold `hooks/hooks.json` and a skill with `allowed-tools: Read, Bash`, then install it from `file://…`. The dialog shows both amber marks before you confirm. After the confirm, the plugin is selected with a hollow dot.
3. Write `$T/flows/demo.yaml` holding `budget_usd: 0` and `steps: { s: { skill: /repo:echo } }`, then reload. The dot is solid, *Used by* lists `demo · s`, and **Remove** is disabled.
4. Commit to the fixture so it drops `echo` and adds another skill, then click **Check for updates**. The dot turns amber. **Update to …** opens the dialog with `Adds:` and `Drops: echo`. Confirming is refused with the *drops echo, used by demo · s* message.
5. Delete `demo.yaml`, then update again. It succeeds and the dot clears. Then **Remove**, confirm, and the plugin is gone.

- [ ] **Step 7: Run the checks**

Run: `pnpm test:app && pnpm typecheck:app && pnpm lint`
Expected: all pass. `test:app` has the baseline's 60 plus the 4 new tests.

- [ ] **Step 8: Commit**

```bash
git add app/library app/sidebar.tsx
git commit -m "feat(library): the Library page, from the rail's Library slot"
```

---

### Task 7: The flow designer suggests library skills

**Files:**
- Modify: `app/flows/inspector.tsx` (the step's Skill field)

**Interfaces:**
- Consumes: Task 6's `pluginsQuery`. Existing in `StepPanel`: the `input(name, label, props, check, after)` helper.
- Produces: nothing new.

- [ ] **Step 1: Give the Skill field the library's skills**

In `StepPanel`, read `useQuery(pluginsQuery)`, and build the options as `/<plugin>:<slug>` for every skill of every plugin. Call `input('skill', 'Skill', { placeholder: '/plugin:name', list: 'skill-options' }, undefined, after)`. `after` holds a `<datalist id="skill-options">` with one `<option>` per option, and a small `Link` to `/library` that reads `Library`. It stays a free-text field: a `skills:` folder's bare `/name` must still be typed in. Don't add a check here; the designer's existing check already shows Task 4's refusal.

- [ ] **Step 2: Check it in the browser**

With the dev server from Task 5 and a plugin installed, open `/flows`, create a flow, add a step and focus **Skill**. The field suggests `/repo:<skill>`. Pick it and save: the YAML now has `skill: /repo:<skill>`, and the check shows no problem for that step. Then type `/ghost:x`: the strip shows `steps.<step>.skill: no plugin "ghost" in plugins: or in the library; install it on the Library page`, and the save is refused.

- [ ] **Step 3: Run the checks**

Run: `pnpm typecheck:app && pnpm lint`
Expected: both pass.

- [ ] **Step 4: Commit**

```bash
git add app/flows/inspector.tsx
git commit -m "feat(flows): the Skill field suggests the library's skills"
```

---

### Task 8: Docs, leftovers, and the full check

**Files:**
- Modify: `docs/Lamproom/Running Agent Work.md`, the source of the `/docs` page
- Modify: `docs/Lamproom/Capability Library/Capability Library Decisions.md`, `Capability Library Index.md`, `Capability Storage On Disk.md`, `Capability Library API And Routes.md`, `Capability Library Screen.md` and `Capability Library Roadmap.md`
- Modify: `docs/Lamproom/Deferred Work.md`

Write in the docs' own style: second person, present tense, short sentences, Obsidian wikilinks between notes.

- [ ] **Step 1: Rewrite the *Capability Library* section of `Running Agent Work.md` as built**

It describes a library that doesn't exist (per-project store, agents, seeds, project routes). Replace its *Key concepts*, *How it works*, *Configure and use* and *Limits and status* with the shipped library, keeping the headings so the page's contents still work:
- What it is: one app-wide library of Claude plugins at `/library`. Each plugin is installed from git at one commit, into `<data>/skills/<plugin>/<commit>/`.
- How to install, check for updates, update and remove, with the refusals.
- How a step uses a skill: `skill: /<plugin>:<skill>`, and the check's refusal when the plugin is nowhere.
- How a run pins its commit (`flow.json` paths, `--resume`), where the folder is mounted under each runtime, and what amber means under S3.
- Limits: skills only (no agents, seeds, bundles or provider packs); old commit folders are never deleted; *used by* sees only the flows folder and the app's runs folder; any git URL, https, ssh or file only, at the default branch; plugin MCP servers don't start.
- Also fix the mentions elsewhere on the page: *How the parts fit together* (its sentence on the capability library, and the diagram's `Capability Library<br/>skills, agents` node), the table row ending *As built, steps name `skills:` and `plugins:` folders directly*, and the *Flow Design* sentence *Skills and plugins aren't pinned; every launch reads them afresh*. They must now say that library plugins resolve by name and are pinned by their commit folder, while `skills:` and `plugins:` folders still aren't pinned.

- [ ] **Step 2: Mark the Capability Library notes as built**

- `Capability Library Decisions.md`: add a `> [!check] As built, <date>` callout at the top. It lists S1–S3 with what each replaces (from the spec's *Decisions* table), names the spec and plan, and says which D-decisions shipped as written: D4, D7 narrowed, D8, D9, D13, D16, D18 and D19.
- `Capability Library Index.md`, `Capability Storage On Disk.md`, `Capability Library API And Routes.md` and `Capability Library Screen.md`: under each title, add a one-line callout giving what shipped (app-wide at `<data>/skills/`, `/api/library` and its routes, `/library`) and linking to the Decisions callout.
- `Capability Library Roadmap.md`: tick the v1 items that shipped and mark the rest *deferred (S1)*.

- [ ] **Step 3: Update `Deferred Work.md`**

- In *Run flow rules*, the row *Skills and plugins are not pinned*: say that library plugins are now pinned by their commit folder, and that `skills:` and `plugins:` folders still aren't.
- Add a `## Skills library` section, and a line for it in *Contents*. List the spec's *Deferred* items. Add anything this build left undone or found, each with the file it concerns.

- [ ] **Step 4: Run every check**

Run: `pnpm test:packages && pnpm test:app && pnpm typecheck:packages && pnpm typecheck:app && pnpm lint`
Expected: everything passes. Packages: the baseline's 1074 passing (8 skipped) plus this branch's new tests, with 0 failures. App: 60 plus 4. Then load `/docs` in the dev server and check that the *Capability Library* section renders and its links work.

- [ ] **Step 5: Commit**

```bash
git add docs
git commit -m "docs(library): the skills library as built"
```

---

## Finish

Use superpowers:finishing-a-development-branch, but don't merge into `dev` and don't push: Alex decides that. Report the branch name, the commits, the test counts against the baseline, anything the browser checks showed, and what went into `Deferred Work.md`.
