import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Toolchain } from '../src/analysis.ts';
import { chooseImage, type DockerProbe, ensureHome, homeOf, prepareImage } from '../src/project-image.ts';

const py: Toolchain = { language: 'python', version: '3.12', evidence: ['pyproject.toml'] };
const node: Toolchain = { language: 'node', version: '24', evidence: ['package.json'] };
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/** Docker 28 with the kit and every image on arm64; `o` replaces any of it. */
function fake(o: Partial<DockerProbe> = {}): DockerProbe & { calls: string[] } {
  const calls: string[] = [];
  const base: DockerProbe = { version: () => '28.0.1', inspect: () => ({ arch: 'arm64', path: '/usr/bin:/bin' }), pull: () => undefined };
  const p = { ...base, ...o };
  return {
    calls,
    version: () => (calls.push('version'), p.version()),
    inspect: (i) => (calls.push(`inspect:${i}`), p.inspect(i)),
    pull: (i) => (calls.push(`pull:${i}`), p.pull(i)),
  };
}

test("the flow's own image wins", () => assert.equal(chooseImage({ flowImage: true, override: 'x:1', toolchains: [py] }), null));
test('the override beats the analysis', () => assert.deepEqual(chooseImage({ flowImage: false, override: 'x:1', toolchains: [py] }), { image: 'x:1', why: 'from .lamproom.yaml' }));
test('the analysis, with its evidence', () => assert.deepEqual(chooseImage({ flowImage: false, toolchains: [py] }), { image: 'python:3.12-slim', why: 'for Python 3.12, from pyproject.toml' }));
test('the analysis without a version or evidence says so', () =>
  assert.deepEqual(chooseImage({ flowImage: false, toolchains: [{ language: 'c', version: null, evidence: [] }] }), { image: 'gcc:14', why: 'for C/C++' }));
test('node only: nothing', () => assert.equal(chooseImage({ flowImage: false, toolchains: [node] }), null));
test('nothing at all: nothing', () => assert.equal(chooseImage({ flowImage: false, toolchains: [] }), null));

test('refusals', () => {
  assert.deepEqual(prepareImage('x:1', 'gvisor', fake()), { refused: "a project image (x:1) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or clear the image in Settings → Sandbox" });
  assert.deepEqual(prepareImage('x:1', 'container', fake({ version: () => '27.5.1' })), { refused: 'a project image needs Docker 28 or later (image mounts); this Docker is 27.5.1' });
  assert.deepEqual(prepareImage('x:1', 'container', fake({ inspect: (i) => (i === 'lamproom:kit' ? undefined : { arch: 'arm64' }) })), {
    refused: 'lamproom:kit is missing: build it with docker build -f docker/kit.Dockerfile -t lamproom:kit .',
  });
  assert.deepEqual(prepareImage('x:1', 'container', fake({ inspect: (i) => (i === 'lamproom:kit' ? { arch: 'arm64' } : undefined), pull: () => 'manifest unknown' })), { refused: 'could not pull x:1: manifest unknown' });
  assert.deepEqual(prepareImage('x:1', 'container', fake({ inspect: (i) => ({ arch: i === 'lamproom:kit' ? 'arm64' : 'amd64' }) })), {
    refused: "x:1 is built for amd64, and this machine's boxes are arm64; pick an image for arm64",
  });
});

test('an image keeps its own PATH', () => assert.deepEqual(prepareImage('x', 'container', fake()), { kit: { path: '/usr/bin:/bin' } }));

test("an image with no PATH gets Docker's default", () => {
  const r = prepareImage('x', 'container', fake({ inspect: () => ({ arch: 'arm64' }) }));
  assert.deepEqual(r, { kit: { path: DEFAULT_PATH } });
});

test('a missing image is pulled, then inspected', () => {
  let pulled = false;
  const p = fake({ inspect: (i) => (i === 'x:1' && !pulled ? undefined : { arch: 'arm64' }), pull: () => void (pulled = true) });
  assert.deepEqual(prepareImage('x:1', 'container', p), { kit: { path: DEFAULT_PATH } });
  assert.deepEqual(p.calls.filter((c) => c.endsWith('x:1')), ['inspect:x:1', 'pull:x:1', 'inspect:x:1']);
});

test("a project's home: a folder anyone may write in, under a homes folder only this user reads, its agents' state folders made", { skip: process.platform === 'win32' }, () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-home-')));
  const home = homeOf(data, 'p-1');
  assert.equal(home, join(data, 'homes', 'p-1'));
  ensureHome(home);
  ensureHome(home); // again: it is there
  const mode = (p: string) => statSync(p).mode & 0o777;
  assert.equal(mode(join(data, 'homes')), 0o700);
  for (const d of ['', '.claude', '.config', '.config/opencode', '.local', '.local/share', '.local/share/opencode']) assert.equal(mode(join(home, d)), 0o777, d);
});
