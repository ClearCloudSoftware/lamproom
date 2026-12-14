import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkUpdates, installedDir, installPreview, listPlugins, previewPlugin, removePlugin, urlName, usedBy } from '../src/library.ts';
import { modelRules } from '../src/models.ts';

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
  // A plugin name is lowercase letters, digits, - and _, and starts with a letter or digit.
  for (const [u, name] of [['https://github.com/acme/My-Skills.git', 'my-skills'], ['git@github.com:acme/Skills.For.Claude.git', 'skills-for-claude'], ['file:///Users/me/.dotfiles', 'dotfiles']]) {
    assert.equal(urlName(u), name, u);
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
  assert.equal(v.latest, next, 'a plugin just updated shows no update until the next check');
  assert.equal(installedDir(s.data, 'audit'), join(s.data, 'skills', 'audit', next));
  assert.ok(existsSync(join(s.data, 'skills', 'audit', r.head)), 'the old commit stays for runs that mounted it');
});

test('an update that drops a command, or a skill a step names by its folder, is refused while a step uses it', async () => {
  const s = setup();
  const r = s.repo('lr-audit', {
    '.claude-plugin/plugin.json': '{"name":"audit"}',
    'skills/dependency-audit/SKILL.md': skill('deps'),
    'skills/lint/SKILL.md': skill('lint'),
    'commands/review.md': 'Review it.\n',
  });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  writeFileSync(join(s.flows, 'f.yaml'), 'budget_usd: 0\nsteps:\n  cmd: { skill: /audit:review }\n  dir: { skill: /audit:dependency-audit }\n');
  s.commit(r.dir, {}, ['commands', 'skills/dependency-audit']);
  const refused = installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id);
  assert.ok(!refused.ok && refused.status === 409 && /drops review, dependency-audit, used by f · cmd, f · dir/.test(refused.error), JSON.stringify(refused));
  assert.equal(installedDir(s.data, 'audit'), join(s.data, 'skills', 'audit', r.head));
});

test('a preview left for over an hour can no longer be installed', async () => {
  const s = setup();
  const p = ok(await previewPlugin(s.data, s.repo('lr-echo', { 'skills/echo/SKILL.md': skill('echo') }).url));
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
  utimesSync(join(s.stagingDir, p.id), twoHoursAgo, twoHoursAgo);
  const r = installPreview(s.data, s.flows, p.id);
  assert.ok(!r.ok && r.status === 404, JSON.stringify(r));
  assert.equal(installedDir(s.data, 'lr-echo'), undefined);
});

test('a repo named with capitals or dots, and no name in plugin.json, installs under its name in lowercase', async () => {
  const s = setup();
  const r = s.repo('My.Skills', { 'skills/echo/SKILL.md': skill('echo') });
  const p = ok(await previewPlugin(s.data, r.url));
  assert.equal(p.name, 'my-skills');
  ok(installPreview(s.data, s.flows, p.id));
  assert.equal(installedDir(s.data, 'my-skills'), join(s.data, 'skills', 'my-skills', r.head));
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

test('links that lead inside the plugin are allowed, and the walk does not follow them', async () => {
  const s = setup();
  const r = s.repo('loops', { 'skills/a/SKILL.md': skill('a') });
  symlinkSync('..', join(r.dir, 'skills', 'up1'));
  symlinkSync('..', join(r.dir, 'skills', 'up2'));
  s.commit(r.dir, {});
  const started = Date.now();
  const p = ok(await previewPlugin(s.data, r.url));
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
  assert.deepEqual(p.skills.map((k) => k.slug), ['a']);
});

test('a link to a folder outside the repo is refused, and leaves nothing in staging', async () => {
  const s = setup();
  const outside = join(s.base, 'outside');
  mkdirSync(outside);
  const r = s.repo('out', { 'skills/a/SKILL.md': skill('a') });
  symlinkSync(outside, join(r.dir, 'skills', 'out'));
  s.commit(r.dir, {});
  const refused = await previewPlugin(s.data, r.url);
  assert.ok(!refused.ok && refused.status === 400 && /skills\/out is a link that leads out of the plugin/.test(refused.error), JSON.stringify(refused));
  assert.deepEqual(s.staging(), []);
});

test('a link to a path that does not exist is refused, and leaves nothing in staging', async () => {
  const s = setup();
  const r = s.repo('dangling', { 'skills/a/SKILL.md': skill('a') });
  symlinkSync(join(s.base, 'no-such-path'), join(r.dir, 'skills', 'gone'));
  s.commit(r.dir, {});
  const refused = await previewPlugin(s.data, r.url);
  assert.ok(!refused.ok && refused.status === 400 && /skills\/gone is a link that leads out of the plugin/.test(refused.error), JSON.stringify(refused));
  assert.deepEqual(s.staging(), []);
});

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
  // Stopped or crashed: no live host. Stopping it does nothing more, so the refusal names what frees the plugin.
  const paused = removePlugin(s.data, s.flows, runs, 'audit');
  assert.ok(!paused.ok && paused.status === 409 && /run 2026-12-06T10-00-00-x is paused and mounts audit; resume it to the end, or delete /.test(paused.error) && paused.error.includes(run), JSON.stringify(paused));
  writeFileSync(join(run, 'host.json'), JSON.stringify({ pid: process.pid }));
  const live = removePlugin(s.data, s.flows, runs, 'audit');
  assert.ok(!live.ok && live.status === 409 && /run 2026-12-06T10-00-00-x is running and mounts audit; let it end first/.test(live.error), JSON.stringify(live));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
  assert.deepEqual(ok(removePlugin(s.data, s.flows, runs, 'audit')), { removed: 'audit' });
  assert.equal(installedDir(s.data, 'audit'), undefined);
  assert.ok(!existsSync(join(s.data, 'skills', 'audit')));
  const gone = removePlugin(s.data, s.flows, runs, 'audit');
  assert.ok(!gone.ok && gone.status === 404, JSON.stringify(gone));
});

test('remove finds an unfinished run when the data folder is reached through a link', async () => {
  const s = setup();
  const runs = join(s.base, 'runs');
  const linked = join(s.base, 'linked-data');
  symlinkSync(s.data, linked);
  mkdirSync(s.data, { recursive: true });
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  ok(installPreview(linked, s.flows, ok(await previewPlugin(linked, r.url)).id));
  // A run pins the real path of the plugin, as config.ts resolves it.
  const run = join(runs, '2026-12-06T10-00-00-x');
  mkdirSync(run, { recursive: true });
  const mount = { kind: 'plugin_dir', path: realpathSync(installedDir(linked, 'audit')!) };
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'x', steps: { s: { kind: 'ai', run: { spec: { capabilities: [{ id: 'audit', mount }] } } } } } }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  const live = removePlugin(linked, s.flows, runs, 'audit');
  assert.ok(!live.ok && live.status === 409 && /is paused and mounts audit/.test(live.error), JSON.stringify(live));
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

test('the rules every check uses find the library plugins, and nothing else', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  const rules = modelRules(s.data);
  assert.equal(rules.libraryPlugin?.('audit'), join(s.data, 'skills', 'audit', r.head));
  assert.equal(rules.libraryPlugin?.('ghost'), undefined);
  assert.equal(rules.libraryPlugin?.('../../etc'), undefined);
});

test('an update deletes the old commit folders no unfinished run names, and keeps one a run may resume onto', async () => {
  const s = setup();
  const runs = join(s.base, 'runs');
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id, runs));
  const second = s.commit(r.dir, { 'skills/b/SKILL.md': skill('b') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id, runs));
  assert.deepEqual(readdirSync(join(s.data, 'skills', 'audit')), [second], 'no run named the first commit');
  // A paused run mounts the second commit: it stays through the next update, and goes at the one after it ends.
  const run = join(runs, '2026-12-14T10-00-00-x');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'x', mount: installedDir(s.data, 'audit') } }));
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  const third = s.commit(r.dir, { 'skills/c/SKILL.md': skill('c') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id, runs));
  assert.deepEqual(readdirSync(join(s.data, 'skills', 'audit')).sort(), [second, third].sort());
  writeFileSync(join(run, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
  const fourth = s.commit(r.dir, { 'skills/d/SKILL.md': skill('d') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id, runs));
  assert.deepEqual(readdirSync(join(s.data, 'skills', 'audit')), [fourth]);
});

test('a URL with a trailing slash names the same plugin as one without', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, `${r.url}/`)).id));
  assert.equal(listPlugins(s.data, s.flows)[0].url, r.url);
  const next = s.commit(r.dir, { 'skills/b/SKILL.md': skill('b') });
  const up = ok(await previewPlugin(s.data, `${r.url}//`));
  assert.equal(up.installed?.commit, r.head);
  assert.equal(ok(installPreview(s.data, s.flows, up.id)).commit, next);
});

test('a preview confirmed after another install of the plugin is refused, not rolled back; so is one of a name installed since', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { '.claude-plugin/plugin.json': '{"name":"audit"}', 'skills/a/SKILL.md': skill('a') });
  const first = ok(await previewPlugin(s.data, r.url));
  const twin = ok(await previewPlugin(s.data, r.url)); // another process's preview, made at the same time
  ok(installPreview(s.data, s.flows, first.id));
  const late = installPreview(s.data, s.flows, twin.id);
  assert.ok(!late.ok && late.status === 409 && late.error === `audit is at ${r.head.slice(0, 7)} since this preview was fetched; fetch it again`, JSON.stringify(late));
  const stale = ok(await previewPlugin(s.data, r.url)); // shows the installed commit
  const next = s.commit(r.dir, { 'skills/b/SKILL.md': skill('b') });
  ok(installPreview(s.data, s.flows, ok(await previewPlugin(s.data, r.url)).id));
  const back = installPreview(s.data, s.flows, stale.id);
  assert.ok(!back.ok && back.status === 409, JSON.stringify(back));
  assert.equal(listPlugins(s.data, s.flows)[0].commit, next);
  assert.deepEqual(s.staging(), []);
});

test('hooks in a skill’s or an agent’s front matter, and LSP servers, count as hooks', async () => {
  const s = setup();
  const cases: Record<string, string>[] = [
    { 'skills/a/SKILL.md': skill('a', 'hooks:\n  PreToolUse: []\n') },
    { 'skills/a/SKILL.md': skill('a'), 'agents/rev.md': '---\nname: rev\nhooks:\n  Stop: []\n---\nReview.\n' },
    { 'skills/a/SKILL.md': skill('a'), '.lsp.json': '{}' },
    { 'skills/a/SKILL.md': skill('a'), '.claude-plugin/plugin.json': '{"name":"x","lspServers":{}}' },
    { 'skills/a/SKILL.md': skill('a'), 'agents/rev.md': '---\nname: rev\n---\nReview.\n' },
  ];
  const marks = [];
  for (const [i, files] of cases.entries()) marks.push(ok(await previewPlugin(s.data, s.repo(`p${i}`, files).url)).hooks);
  assert.deepEqual(marks, [true, true, true, true, false]);
});

test('a database that will not open after the clone is thrown for a 500, and leaves nothing in staging', async () => {
  const s = setup();
  const r = s.repo('lr-audit', { 'skills/a/SKILL.md': skill('a') });
  mkdirSync(join(s.data, 'lamproom.db'), { recursive: true }); // a folder where the database file goes
  await assert.rejects(previewPlugin(s.data, r.url));
  assert.deepEqual(s.staging(), []);
  // what the repository holds is still a 400
  const none = await previewPlugin(s.data, s.repo('empty', { 'README.md': 'x' }).url);
  assert.ok(!none.ok && none.status === 400, JSON.stringify(none));
});
