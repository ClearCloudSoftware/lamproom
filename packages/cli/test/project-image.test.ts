import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, rmSync, mkdtempSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Toolchain } from '../src/analysis.ts';
import { chooseImage, type DockerProbe, ensureHome, homeOf, prepareImage, pullSaying } from '../src/project-image.ts';

const py: Toolchain = { language: 'python', version: '3.12', evidence: ['pyproject.toml'] };
const node: Toolchain = { language: 'node', version: '24', evidence: ['package.json'] };
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/** Docker 28 with the kit and every image on arm64; `o` replaces any of it. */
function fake(o: Partial<DockerProbe> = {}): DockerProbe & { calls: string[] } {
  const calls: string[] = [];
  const base: DockerProbe = { version: () => '28.0.1', inspect: () => ({ arch: 'arm64', path: '/usr/bin:/bin' }), pull: async () => undefined };
  const p = { ...base, ...o };
  return {
    calls,
    version: () => (calls.push('version'), p.version()),
    inspect: (i) => (calls.push(`inspect:${i}`), p.inspect(i)),
    pull: (i) => (calls.push(`pull:${i}`), p.pull(i)),
  };
}

test("the flow's own image wins", () => assert.equal(chooseImage({ flowImage: true, override: 'x:1', toolchains: [py] }), null));
test('the override beats the analysis', () => assert.deepEqual(chooseImage({ flowImage: false, override: 'x:1', toolchains: [py] }), { image: 'x:1', why: 'from .lamproom.yaml', analysis: false }));
test('the analysis, with its evidence', () => assert.deepEqual(chooseImage({ flowImage: false, toolchains: [py] }), { image: 'python:3.12-slim', why: 'for Python 3.12, from pyproject.toml', analysis: true }));
test('the analysis without a version or evidence says so', () =>
  assert.deepEqual(chooseImage({ flowImage: false, toolchains: [{ language: 'c', version: null, evidence: [] }] }), { image: 'gcc:14', why: 'for C/C++', analysis: true }));
test('node only: nothing', () => assert.equal(chooseImage({ flowImage: false, toolchains: [node] }), null));
test("an override of Lamproom's own image is no project image, whatever the analysis found", () => assert.equal(chooseImage({ flowImage: false, override: 'lamproom:cli', toolchains: [py] }), null));
test('nothing at all: nothing', () => assert.equal(chooseImage({ flowImage: false, toolchains: [] }), null));

test('refusals', async () => {
  assert.deepEqual(await prepareImage('x:1', 'gvisor', fake()), { refused: "a project image (x:1) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or clear the image in Settings → Sandbox" });
  assert.deepEqual(await prepareImage('x:1', 'gvisor', fake(), true), {
    refused: "a project image (x:1, picked by the analysis) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or set the image to lamproom:cli in Settings → Sandbox",
  });
  assert.deepEqual(await prepareImage('x:1', 'container', fake({ version: () => '27.5.1' })), { refused: 'a project image needs Docker 28 or later (image mounts); this Docker is 27.5.1' });
  assert.deepEqual(await prepareImage('x:1', 'container', fake({ inspect: (i) => (i === 'lamproom:kit' ? undefined : { arch: 'arm64' }) })), {
    refused: 'lamproom:kit is missing: build it with docker build -f docker/kit.Dockerfile -t lamproom:kit .',
  });
  assert.deepEqual(await prepareImage('x:1', 'container', fake({ inspect: (i) => (i === 'lamproom:kit' ? { arch: 'arm64' } : undefined), pull: async () => 'manifest unknown' })), { refused: 'could not pull x:1: manifest unknown' });
  assert.deepEqual(await prepareImage('x:1', 'container', fake({ inspect: (i) => ({ arch: i === 'lamproom:kit' ? 'arm64' : 'amd64' }) })), {
    refused: "x:1 is built for amd64, and this machine's boxes are arm64; pick an image for arm64",
  });
});

test('an image keeps its own PATH', async () => assert.deepEqual(await prepareImage('x', 'container', fake()), { kit: { path: '/usr/bin:/bin' } }));

test("an image with no PATH gets Docker's default", async () => {
  const r = await prepareImage('x', 'container', fake({ inspect: () => ({ arch: 'arm64' }) }));
  assert.deepEqual(r, { kit: { path: DEFAULT_PATH } });
});

test('a missing image is pulled, then inspected', async () => {
  let pulled = false;
  const p = fake({ inspect: (i) => (i === 'x:1' && !pulled ? undefined : { arch: 'arm64' }), pull: async () => void (pulled = true) });
  assert.deepEqual(await prepareImage('x:1', 'container', p), { kit: { path: DEFAULT_PATH } });
  assert.deepEqual(p.calls.filter((c) => c.endsWith('x:1')), ['inspect:x:1', 'pull:x:1', 'inspect:x:1']);
});

test('a long pull is said first and again while it lasts, so a start from the app is not given up on as quiet', async () => {
  const said: string[] = [];
  const slow = () => new Promise<string | undefined>((r) => setTimeout(() => r('manifest unknown'), 250));
  assert.equal(await pullSaying(slow, 'x:1', (l) => said.push(l), 50), 'manifest unknown');
  assert.equal(said[0], '-- pulling x:1');
  assert.ok(said.length >= 3 && said.slice(1).every((l) => /^-- still pulling x:1 \(\d+s\)$/.test(l)), said.join('\n'));
  const n = said.length;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(said.length, n); // and quiet once it is done
});

test("a project's home: a folder anyone may write in, under a homes folder only this user reads, its agents' state folders made", { skip: process.platform === 'win32' }, () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
  const home = homeOf(data, 'p-1');
  assert.equal(home, join(data, 'homes', 'p-1'));
  assert.equal(ensureHome(home), undefined);
  assert.equal(ensureHome(home), undefined); // again: it is there
  const mode = (p: string) => statSync(p).mode & 0o777;
  assert.equal(mode(join(data, 'homes')), 0o700);
  for (const d of ['', '.claude', '.config', '.config/opencode', '.local', '.local/share', '.local/share/opencode', '.local/state/opencode', '.cache', '.cache/opencode', '.cache/claude-cli-nodejs']) assert.equal(mode(join(home, d)), 0o777, d);
});

test("a link or a file planted in a project's home is removed, never followed: what it points at is left as it was", { skip: process.platform === 'win32' }, () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'lr-outside-')));
  writeFileSync(join(outside, 'secret'), 'x');
  const before = () => [statSync(outside).mode & 0o777, statSync(join(outside, 'secret')).mode & 0o777, readdirSync(outside).sort().join()];
  const was = before();
  const home = homeOf(data, 'p-1');
  ensureHome(home);
  for (const d of ['.local', '.config', '.claude']) rmDir(join(home, d)); // as a box can
  symlinkSync(outside, join(home, '.local'), 'dir');
  symlinkSync(outside, join(home, '.config'), 'dir');
  writeFileSync(join(home, '.claude'), 'a file');
  ensureHome(home);
  assert.deepEqual(before(), was);
  for (const d of ['.claude', '.config', '.config/opencode', '.local', '.local/share', '.local/share/opencode']) assert.ok(lstatSync(join(home, d)).isDirectory(), d);
  // the home itself a link
  rmDir(home);
  symlinkSync(outside, home, 'dir');
  ensureHome(home);
  assert.deepEqual(before(), was);
  assert.ok(lstatSync(home).isDirectory());
  // and the homes folder
  rmDir(join(data, 'homes'));
  mkdirSync(join(outside, 'p-1'));
  symlinkSync(outside, join(data, 'homes'), 'dir');
  ensureHome(home);
  assert.ok(lstatSync(join(data, 'homes')).isDirectory() && lstatSync(home).isDirectory());
  assert.equal(statSync(join(outside, 'p-1')).isDirectory() && readdirSync(join(outside, 'p-1')).length, 0); // nothing made through it
  assert.equal(statSync(outside).mode & 0o777, was[0]);
});

const rmDir = (p: string) => rmSync(p, { recursive: true, force: true });

test("a folder already in the home keeps its mode: ensureHome opens only what it makes", { skip: process.platform === 'win32' }, () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
  const home = homeOf(data, 'p-1');
  ensureHome(home);
  chmodSync(join(home, '.local'), 0o700);
  rmDir(join(home, '.claude'));
  assert.equal(ensureHome(home), undefined);
  assert.equal(statSync(join(home, '.local')).mode & 0o777, 0o700);
  assert.equal(statSync(join(home, '.claude')).mode & 0o777, 0o777); // made again, open
});

test("a home ensureHome cannot finish is said, not thrown", { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
  const home = homeOf(data, 'p-1');
  ensureHome(home);
  rmDir(join(home, '.config'));
  mkdirSync(join(home, '.config'), { mode: 0o500 }); // as a box can leave it: a folder this user cannot write in
  t.after(() => chmodSync(join(home, '.config'), 0o700));
  const why = ensureHome(home);
  assert.match(why ?? '', /^the project's home .+ could not be prepared \(EACCES: .+\); remove it to start afresh$/);
  assert.ok(why?.startsWith(`the project's home ${home} could not be prepared (`), why);
});

test("two runs of a new project starting at once both get its home: neither is refused for the other's folder", { skip: process.platform === 'win32', timeout: 60_000 }, async () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
  const src = new URL('../src/project-image.ts', import.meta.url).href;
  // each process makes 40 new homes, the same 40 in the same order, so their mkdirs meet
  const code = `const { ensureHome, homeOf } = await import(${JSON.stringify(src)});
const bad = []; for (let i = 0; i < 40; i++) { const why = ensureHome(homeOf(${JSON.stringify(data)}, 'p-' + i)); if (why) bad.push(why); }
console.log(JSON.stringify(bad));`;
  const one = () => new Promise<string>((done) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', code]);
    let out = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (out += d));
    c.on('exit', () => done(out.trim()));
  });
  const outs = await Promise.all(Array.from({ length: 6 }, one));
  assert.deepEqual(outs, outs.map(() => '[]'));
});
