import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pinIntact, publish, writePin } from '../src/pin.ts';

const dirs = () => {
  const base = mkdtempSync(join(tmpdir(), 'lr-pin-'));
  const data = join(base, 'data');
  const run = join(base, 'run');
  mkdirSync(run);
  return { data, run };
};

test('a pin is intact until its text or its signature changes', () => {
  const { data, run } = dirs();
  writePin(data, run, 'text');
  assert.equal(pinIntact(data, run, 'text'), true);
  assert.equal(pinIntact(data, run, 'texts'), false);
  writeFileSync(join(run, 'flow.json.sig'), 'x'.repeat(64));
  assert.equal(pinIntact(data, run, 'text'), false);
});

test("a pin is signed with its run's name: the pair copied into another run's folder is not intact there", () => {
  const { data, run } = dirs();
  writePin(data, run, 'text');
  const other = join(run, '..', 'other');
  mkdirSync(other);
  for (const f of ['flow.json', 'flow.json.sig']) writeFileSync(join(other, f), readFileSync(join(run, f)));
  assert.equal(pinIntact(data, other, 'text'), false);
  assert.equal(pinIntact(data, run, 'text'), true);
});

test('a pin signed before the name was (its text alone) is still intact, so a run paused then resumes', () => {
  const { data, run } = dirs();
  writePin(data, run, 'x'); // makes the key
  const key = readFileSync(join(data, 'run-key'), 'utf8').trim();
  writeFileSync(join(run, 'flow.json.sig'), createHmac('sha256', key).update('text').digest('hex'));
  assert.equal(pinIntact(data, run, 'text'), true);
  assert.equal(pinIntact(data, run, 'texts'), false);
});

test('a malformed run key is an error that says what to do, and is never replaced', () => {
  const { data, run } = dirs();
  mkdirSync(data);
  writeFileSync(join(data, 'run-key'), 'nope');
  assert.throws(() => writePin(data, run, 'text'), /not a Lamproom key: delete it/);
  assert.equal(readFileSync(join(data, 'run-key'), 'utf8'), 'nope');
});

test('a key that fails leaves the pin signed before it', () => {
  const { data, run } = dirs();
  writePin(data, run, 'old');
  const key = readFileSync(join(data, 'run-key'), 'utf8');
  writeFileSync(join(data, 'run-key'), 'nope');
  assert.throws(() => writePin(data, run, 'new'), /not a Lamproom key/);
  writeFileSync(join(data, 'run-key'), key);
  assert.equal(readFileSync(join(run, 'flow.json'), 'utf8'), 'old');
  assert.equal(pinIntact(data, run, 'old'), true);
});

test('publish on a disk without hard links makes the file with an exclusive create, and leaves no temp file', () => {
  const { run } = dirs();
  const path = join(run, 'key');
  const noLinks = () => {
    throw Object.assign(new Error('no hard links'), { code: 'EPERM' });
  };
  publish(path, 'one', false, noLinks);
  assert.equal(readFileSync(path, 'utf8'), 'one');
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.throws(() => publish(path, 'two', false, noLinks), { code: 'EEXIST' });
  assert.equal(readFileSync(path, 'utf8'), 'one');
  assert.deepEqual(readdirSync(run), ['key']);
});

test('a stale temp file linked to the key is not written through', () => {
  const { data, run } = dirs();
  writePin(data, run, 'text');
  const key = join(data, 'run-key');
  const before = readFileSync(key, 'utf8');
  // a crash left a hard link to the key under the temp name publish would use
  linkSync(key, `${key}.${process.pid}.tmp`);
  assert.throws(() => publish(key, 'new', false), { code: 'EEXIST' });
  assert.equal(existsSync(`${key}.${process.pid}.tmp`), false);
  assert.equal(readFileSync(key, 'utf8'), before);
});
