import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Prompts } from '../src/ask/terminal.ts';
import { installedDir, listPlugins } from '../src/library.ts';
import { libraryCli, type LibraryDeps } from '../src/library-cli.ts';

const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const skill = (name: string, more = '', description = `${name} it.`) => `---\nname: ${name}\ndescription: ${description}\n${more}---\nDo ${name}.\n`;

/** A temp base holding data/, flows/, runs/ and file:// repos, as library.test.ts builds them. */
function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-lib-cli-')));
  const data = join(base, 'data');
  const flows = join(base, 'flows');
  const runs = join(base, 'runs');
  mkdirSync(flows, { recursive: true });
  const commit = (dir: string, files: Record<string, string>) => {
    for (const [p, t] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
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
  return { base, data, flows, runs, repo, commit, staging: () => (existsSync(stagingDir) ? readdirSync(stagingDir) : []) };
}
type S = ReturnType<typeof setup>;
const deps = (s: S, more: Partial<LibraryDeps> = {}): LibraryDeps => ({ cwd: s.base, dataDir: s.data, flowsDir: s.flows, runsDir: s.runs, tty: false, ...more });
async function cli(args: string[], d: LibraryDeps) {
  const c = { out: '', err: '' };
  const code = await libraryCli(args, { out: (x) => void (c.out += x + '\n'), err: (x) => void (c.err += x + '\n') }, d);
  return { code, ...c };
}
/** A confirm that answers `answer` (a thrown error is Ctrl+C) and records what it was asked. */
const confirming = (answer: boolean | Error) => {
  const asked: string[] = [];
  const prompts = {
    confirm: async (c: { message: string }) => {
      asked.push(c.message);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Prompts;
  return { asked, prompts };
};
const ctrlC = Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' });
const escaped = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

test('add with no terminal and no --yes exits 2 at once, and installs nothing', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { 'skills/a/SKILL.md': skill('a') });
  const out = await cli(['add', r.url], deps(s));
  assert.equal(out.code, 2);
  assert.match(out.err, /no terminal to confirm in; add --yes/);
  assert.ok(!out.out.includes('fetching'), out.out);
  assert.deepEqual(listPlugins(s.data, s.flows), []);
  assert.deepEqual(s.staging(), []);
});

test('add shows what the plugin holds, asks, and installs on yes; control characters in plugin text print as ?', async () => {
  const s = setup();
  const r = s.repo('lr-audit', {
    '.claude-plugin/plugin.json': '{"name":"audit"}',
    'skills/lint/SKILL.md': skill('lint', 'allowed-tools: Read Grep\n', 'lints \x1b[2J it'),
    '.mcp.json': '{}',
  });
  const c = confirming(true);
  const out = await cli(['add', r.url], deps(s, { tty: true, prompts: c.prompts }));
  assert.equal(out.code, 0, out.err);
  assert.match(out.out, new RegExp(`-- fetching ${escaped(r.url)}`));
  assert.match(out.out, new RegExp(`-- audit @ ${r.head.slice(0, 7)} from ${escaped(r.url)}`));
  assert.match(out.out, /  lint {2}lints \?\[2J it {2}tools: Read, Grep/);
  assert.match(out.out, /-- ships \.mcp\.json: MCP servers; they do not start in runs/);
  assert.ok(!out.out.includes('\x1b'), JSON.stringify(out.out));
  assert.match(out.out, /-- installed audit \(/);
  assert.deepEqual(c.asked, ['Install audit?']);
  assert.ok(installedDir(s.data, 'audit'));
  assert.deepEqual(s.staging(), []);
});

test('add answered no leaves nothing behind and exits 0; Ctrl+C exits 130', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { 'skills/a/SKILL.md': skill('a') });
  const no = await cli(['add', r.url], deps(s, { tty: true, prompts: confirming(false).prompts }));
  assert.deepEqual([no.code, /-- not installed/.test(no.out)], [0, true]);
  const c = await cli(['add', r.url], deps(s, { tty: true, prompts: confirming(ctrlC).prompts }));
  assert.deepEqual([c.code, /-- not installed/.test(c.out)], [130, true]);
  assert.deepEqual(listPlugins(s.data, s.flows), []);
  assert.deepEqual(s.staging(), []);
});

test('a plugin with hooks needs --allow-hooks as well as --yes', async () => {
  const s = setup();
  const r = s.repo('lr-hooky', { 'skills/a/SKILL.md': skill('a'), 'hooks/hooks.json': '{}' });
  const refused = await cli(['add', r.url, '--yes'], deps(s));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /--allow-hooks/);
  assert.match(refused.out, /-- ships hooks or LSP servers: commands Claude Code runs by itself in every step that mounts this plugin/);
  assert.deepEqual(listPlugins(s.data, s.flows), []);
  assert.deepEqual(s.staging(), []);
  const done = await cli(['add', r.url, '--yes', '--allow-hooks'], deps(s));
  assert.equal(done.code, 0, done.err);
  assert.equal(listPlugins(s.data, s.flows)[0].hooks, true);
});

test('add refuses what the app refuses: a bad URL, a long URL, a plugin with no skills', async () => {
  const s = setup();
  const bad = await cli(['add', 'http://example.com/x.git', '--yes'], deps(s));
  assert.equal(bad.code, 1);
  assert.match(bad.err, /lr-library: not a git URL Lamproom can clone/);
  const long = await cli(['add', `https://example.com/${'x'.repeat(2048)}`, '--yes'], deps(s));
  assert.equal(long.code, 2);
  const empty = s.repo('lr-empty', { 'README.md': 'x' });
  const none = await cli(['add', empty.url, '--yes'], deps(s));
  assert.equal(none.code, 1);
  assert.match(none.err, /no skills/);
  assert.deepEqual(s.staging(), []);
});

test('add of an installed plugin shows the update and installs it', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  assert.equal((await cli(['add', r.url, '--yes'], deps(s))).code, 0);
  const head = s.commit(r.dir, { 'skills/b/SKILL.md': skill('b') });
  const c = confirming(true);
  const out = await cli(['add', r.url], deps(s, { tty: true, prompts: c.prompts }));
  assert.equal(out.code, 0, out.err);
  assert.match(out.out, new RegExp(`-- update audit: ${r.head.slice(0, 7)} → ${head.slice(0, 7)}`));
  assert.match(out.out, new RegExp(`^-- ${r.head.slice(0, 7)} has: a$`, 'm')); // what is installed now; the new commit's skills follow
  assert.doesNotMatch(out.out, /installed skills/);
  assert.deepEqual(c.asked, [`Update to ${head.slice(0, 7)}?`]);
  assert.match(out.out, /-- updated audit/);
});

test('list shows each plugin, its marks, its use; --json is the app list', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a'), '.mcp.json': '{}' });
  assert.match((await cli(['list'], deps(s))).out, /no plugins/);
  await cli(['add', r.url, '--yes'], deps(s));
  writeFileSync(join(s.flows, 'f.yaml'), 'budget_usd: 0\nsteps:\n  s: { skill: /audit:a }\n');
  const text = await cli(['list'], deps(s));
  assert.match(text.out, new RegExp(`audit {2}${r.head.slice(0, 7)} {2}1 skill {2}${escaped(r.url)} {2}mcp {2}used by f · s`));
  const json = await cli(['list', '--json'], deps(s));
  assert.deepEqual(JSON.parse(json.out), JSON.parse(JSON.stringify(listPlugins(s.data, s.flows))));
});

test('remove needs --yes, is refused while a paused run mounts the plugin, and then deletes it', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  await cli(['add', r.url, '--yes'], deps(s));
  const no = await cli(['remove', 'audit'], deps(s));
  assert.equal(no.code, 1);
  assert.match(no.err, new RegExp(`removing audit deletes its files from ${escaped(join(s.data, 'skills'))}; flows that use it fail until it is installed again. Add --yes to remove it`));
  const run = join(s.runs, '2026-12-06T10-00-00-x');
  mkdirSync(run, { recursive: true });
  const mount = { kind: 'plugin_dir', path: installedDir(s.data, 'audit') };
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'x', steps: { s: { kind: 'ai', run: { spec: { capabilities: [{ id: 'audit', mount }] } } } } } }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  const busy = await cli(['remove', 'audit', '--yes'], deps(s));
  assert.equal(busy.code, 1);
  assert.match(busy.err, /run 2026-12-06T10-00-00-x is paused and mounts audit/);
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
  const done = await cli(['remove', 'audit', '--yes'], deps(s));
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /-- removed audit/);
  assert.deepEqual(listPlugins(s.data, s.flows), []);
  assert.equal((await cli(['remove', 'audit', '--yes'], deps(s))).code, 1);
});

test('check prints an update, and names an unreachable remote and exits 1', async () => {
  const s = setup();
  const a = s.repo('lr-a', { '.claude-plugin/plugin.json': '{"name":"a"}', 'skills/x/SKILL.md': skill('x') });
  const b = s.repo('lr-b', { '.claude-plugin/plugin.json': '{"name":"b"}', 'skills/x/SKILL.md': skill('x') });
  for (const r of [a, b]) await cli(['add', r.url, '--yes'], deps(s));
  const head = s.commit(a.dir, { 'skills/y/SKILL.md': skill('y') });
  const moved = await cli(['check'], deps(s));
  assert.equal(moved.code, 0, moved.err);
  assert.match(moved.out, new RegExp(`update available → ${head.slice(0, 7)}`));
  assert.match(moved.out, /→ pnpm lr-library add /);
  rmSync(b.dir, { recursive: true });
  const lost = await cli(['check', '--json'], deps(s));
  assert.equal(lost.code, 1);
  assert.match(lost.err, /-- b: /);
  assert.deepEqual(Object.keys(JSON.parse(lost.out).errors), ['b']);
});

test('--help prints the usage; a missing argument is a usage error', async () => {
  const s = setup();
  const h = await cli(['add', '--help'], deps(s));
  assert.deepEqual([h.code, /pnpm lr-library remove <name> --yes/.test(h.out)], [0, true]);
  assert.equal((await cli(['add'], deps(s))).code, 2);
  assert.equal((await cli(['remove'], deps(s))).code, 2);
  assert.equal((await cli([], deps(s))).code, 2);
});

test('--yes at a terminal installs without asking', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { 'skills/a/SKILL.md': skill('a') });
  const c = confirming(false);
  const out = await cli(['add', r.url, '--yes'], deps(s, { tty: true, prompts: c.prompts }));
  assert.equal(out.code, 0, out.err);
  assert.deepEqual(c.asked, []);
  assert.equal(listPlugins(s.data, s.flows).length, 1);
});

test('an install refused after yes says why and exits 1, leaving nothing fetched', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  const other = s.repo('fork', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  // While the question waits, another repo is installed under the same name.
  const prompts = { confirm: async () => (await cli(['add', other.url, '--yes'], deps(s))).code === 0 } as unknown as Prompts;
  const out = await cli(['add', r.url], deps(s, { tty: true, prompts }));
  assert.equal(out.code, 1);
  assert.match(out.err, new RegExp(`^lr-library: a plugin named "audit" is installed from ${escaped(other.url)}; remove it first$`, 'm'));
  assert.equal(listPlugins(s.data, s.flows)[0].url, other.url);
  assert.deepEqual(s.staging(), []);
});

test('a clean-up that fails after a no or Ctrl+C is said, and keeps the exit code', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const s = setup();
  const r = s.repo('lr-audit', { 'skills/a/SKILL.md': skill('a') });
  const staging = join(s.data, 'skills', '_staging');
  t.after(() => chmodSync(staging, 0o755));
  for (const [answer, code] of [[false, 0], [ctrlC, 130]] as const) {
    const prompts = {
      confirm: async () => {
        chmodSync(staging, 0o555); // the fetched folder can't be deleted now, as when a scanner holds it on Windows
        if (answer instanceof Error) throw answer;
        return answer;
      },
    } as unknown as Prompts;
    const out = await cli(['add', r.url], deps(s, { tty: true, prompts }));
    chmodSync(staging, 0o755);
    assert.equal(out.code, code, out.err);
    assert.match(out.err, /^-- warning: the fetched files stay until a fetch an hour from now clears them: /m);
  }
});
