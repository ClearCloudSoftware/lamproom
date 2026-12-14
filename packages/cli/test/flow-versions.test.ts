import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentVersion, listVersions, readVersion, recordVersion } from '../src/flow-versions.ts';

const data = () => mkdtempSync(join(tmpdir(), 'lr-versions-'));

test('recordVersion numbers each new text, and a repeat of the latest is that version', () => {
  const d = data();
  assert.equal(recordVersion(d, '/f/a.yaml', 'one', 'designer').version, 1);
  assert.equal(recordVersion(d, '/f/a.yaml', 'one', 'disk').version, 1);
  assert.equal(recordVersion(d, '/f/a.yaml', 'two', 'designer').version, 2);
  assert.equal(recordVersion(d, '/f/b.yaml', 'two', 'designer').version, 1);
});

test('a text that comes back after a change is a new version, as a restore is', () => {
  const d = data();
  recordVersion(d, '/f/a.yaml', 'one', 'designer');
  recordVersion(d, '/f/a.yaml', 'two', 'designer');
  assert.equal(recordVersion(d, '/f/a.yaml', 'one', 'designer').version, 3);
});

test('listVersions is newest first, readVersion gives the text, and currentVersion only matches the latest', () => {
  const d = data();
  recordVersion(d, '/f/a.yaml', 'one', 'designer', new Date('2026-12-01T10:00:00Z'));
  recordVersion(d, '/f/a.yaml', 'two', 'disk', new Date('2026-12-02T10:00:00Z'));
  const all = listVersions(d, '/f/a.yaml');
  assert.deepEqual(all.map((v) => [v.version, v.by, v.savedAt]), [[2, 'disk', '2026-12-02T10:00:00.000Z'], [1, 'designer', '2026-12-01T10:00:00.000Z']]);
  assert.equal(readVersion(d, '/f/a.yaml', 1)?.text, 'one');
  assert.equal(readVersion(d, '/f/a.yaml', 3), undefined);
  assert.equal(currentVersion(d, '/f/a.yaml', 'two')?.version, 2);
  assert.equal(currentVersion(d, '/f/a.yaml', 'one'), null);
  assert.equal(currentVersion(d, '/f/none.yaml', 'one'), null);
});

test("a recipe is known by its file's real path: the same file reached through a link has the same versions", { skip: process.platform === 'win32' && 'symlinks need privileges' }, () => {
  const d = data();
  const real = join(d, 'flows');
  mkdirSync(real);
  writeFileSync(join(real, 'a.yaml'), 'one');
  symlinkSync(real, join(d, 'linked'));
  const via = join(d, 'linked', 'a.yaml');
  recordVersion(d, join(real, 'a.yaml'), 'one', 'designer');
  assert.equal(recordVersion(d, via, 'two', 'disk').version, 2);
  assert.deepEqual(listVersions(d, via).map((v) => v.version), [2, 1]);
  assert.equal(currentVersion(d, join(real, 'a.yaml'), 'two')?.version, 2);
  assert.equal(readVersion(d, via, 1)?.text, 'one');
  // a file not on disk (yet) is known by its folder's real path
  assert.equal(recordVersion(d, join(d, 'linked', 'new.yaml'), 'x', 'designer').version, 1);
  assert.equal(listVersions(d, join(real, 'new.yaml')).length, 1);
});
