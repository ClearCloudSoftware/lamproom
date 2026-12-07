import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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
