import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropProjectSecrets, projectSecrets, secretNameProblem, setProjectSecret, setSecret } from '../src/secrets.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-secrets-')));

test('a project secret is set, read back and deleted with null; other keys of secrets.json stay', () => {
  const d = temp();
  setSecret(d, 'openrouter', 'sk-or-1');
  assert.deepEqual(setProjectSecret(d, 'p1', 'DATABASE_URL', 'postgres://x'), { ok: true });
  assert.deepEqual(setProjectSecret(d, 'p2', 'API', 'two'), { ok: true });
  assert.deepEqual(projectSecrets(d, 'p1'), { DATABASE_URL: 'postgres://x' });
  assert.deepEqual(projectSecrets(d, 'nobody'), {});
  assert.equal(JSON.parse(readFileSync(join(d, 'secrets.json'), 'utf8')).openrouter, 'sk-or-1');
  assert.equal(statSync(join(d, 'secrets.json')).mode & 0o777, 0o600);
  assert.deepEqual(setProjectSecret(d, 'p1', 'DATABASE_URL', null), { ok: true });
  assert.deepEqual(projectSecrets(d, 'p1'), {});
  assert.deepEqual(projectSecrets(d, 'p2'), { API: 'two' });
});

test('dropProjectSecrets removes one project and leaves the rest of the file', () => {
  const d = temp();
  setSecret(d, 'slackBot', 'xoxb-1');
  setProjectSecret(d, 'p1', 'A', '1');
  setProjectSecret(d, 'p2', 'B', '2');
  dropProjectSecrets(d, 'p1');
  const file = JSON.parse(readFileSync(join(d, 'secrets.json'), 'utf8'));
  assert.deepEqual(file, { slackBot: 'xoxb-1', projects: { p2: { B: '2' } } });
  dropProjectSecrets(d, 'p2');
  assert.deepEqual(JSON.parse(readFileSync(join(d, 'secrets.json'), 'utf8')), { slackBot: 'xoxb-1' });
});

test('setSecret keeps the projects key; a project secret with no other key leaves no file once removed', () => {
  const d = temp();
  setProjectSecret(d, 'p1', 'A', '1');
  setSecret(d, 'openrouter', 'k');
  setSecret(d, 'openrouter', null);
  assert.deepEqual(projectSecrets(d, 'p1'), { A: '1' });
  setProjectSecret(d, 'p1', 'A', null);
  assert.throws(() => statSync(join(d, 'secrets.json')), /ENOENT/);
});

test('names that are not allowed say why; others pass', () => {
  for (const bad of ['PATH', 'path', 'HOME', 'PORT', 'SHELL', 'CLAUDE_CONFIG_DIR', 'http_proxy', 'HTTPS_PROXY', 'No_Proxy', 'LAMPROOM_X', '1ABC', 'A-B', '', 'A'.repeat(65), 'CARGO_HOME', 'GOPATH', 'GIT_EXEC_PATH', 'SSL_CERT_FILE', 'DOCKER_HOST', 'docker_config', '__proto__'])
    assert.match(secretNameProblem(bad) ?? '', /\w/, bad);
  for (const ok of ['DATABASE_URL', '_X', 'a1', 'A'.repeat(64), 'DOCKERFILE', '__PROTO__']) assert.equal(secretNameProblem(ok), undefined, ok);
});

test('a bad name or value is refused and nothing is written', () => {
  const d = temp();
  assert.equal(setProjectSecret(d, 'p', 'PATH', 'x').ok, false);
  assert.equal(setProjectSecret(d, 'p', 'A', '').ok, false);
  assert.equal(setProjectSecret(d, 'p', 'A', 'x'.repeat(8193)).ok, false);
  assert.equal(setProjectSecret(d, 'p', 'A', 'a\0b').ok, false);
  assert.deepEqual(setProjectSecret(d, 'p', 'A', 'x'.repeat(8192)), { ok: true });
  assert.equal(setProjectSecret(d, 'p', 'PATH', null).ok, true); // deleting needs no valid name: nothing is stored under a refused one
});
