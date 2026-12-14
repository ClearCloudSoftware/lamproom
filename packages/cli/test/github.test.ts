import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeGh } from './fake-gh.ts';
import { ghFileText, ghMarkdownFiles, ghOwners, ghRepos, ghStatusAsync, ghSwitch, loginOk } from '../src/github.ts';

const host = (login: string, active: boolean, state = 'success', error = '') =>
  ({ state, ...(error && { error }), active, host: 'github.com', login, tokenSource: 'keyring', gitProtocol: 'https' });
const statusOf = (...hosts: object[]) => `echo '${JSON.stringify({ hosts: hosts.length ? { 'github.com': hosts } : {} })}'`;

test('status: connected, with every account gh holds', async () => {
  const gh = fakeGh({ 'auth status --json hosts': statusOf(host('alex-work', false), host('alex', true)) });
  assert.deepEqual(await ghStatusAsync(gh), { state: 'connected', login: 'alex', accounts: ['alex-work', 'alex'] });
});

test('status: missing, signed out, rejected', async () => {
  assert.deepEqual(await ghStatusAsync('/nonexistent/gh'), { state: 'missing' });
  assert.deepEqual(await ghStatusAsync(fakeGh({ 'auth status --json hosts': `${statusOf()}; echo 'You are not logged into any GitHub hosts.' >&2` })), { state: 'signed-out' });
  const rejected = fakeGh({ 'auth status --json hosts': statusOf(host('bob', true, 'error', 'HTTP 401: Bad credentials (https://api.github.com/)')) });
  assert.deepEqual(await ghStatusAsync(rejected), { state: 'rejected', login: 'bob', message: 'HTTP 401: Bad credentials (https://api.github.com/)' });
});

test('owners: the account first, then the organizations it is an active member of', async () => {
  const gh = fakeGh({ 'api user --jq .login': 'echo alex', 'api user/memberships/orgs?state=active --paginate --jq .[].organization.login': 'printf "lamproom\\nclearcloud-labs\\n"' });
  assert.deepEqual(await ghOwners(gh), { ok: true, owners: ['alex', 'lamproom', 'clearcloud-labs'] });
  assert.deepEqual(await ghOwners(fakeGh({ 'api user --jq .login': 'echo "HTTP 401: Bad credentials" >&2; exit 1' })), { ok: false, error: 'HTTP 401: Bad credentials' });
});

test('repos: listed with their default branch and size', async () => {
  const row = { defaultBranchRef: { name: 'trunk' }, description: 'Invoices', diskUsage: 27000, isPrivate: true, name: 'billing-svc', primaryLanguage: { name: 'Go' }, pushedAt: '2026-11-08T10:00:00Z' };
  const empty = { defaultBranchRef: null, description: null, diskUsage: 0, isPrivate: false, name: 'blank', primaryLanguage: null, pushedAt: '2026-11-01T10:00:00Z' };
  const gh = fakeGh({ 'repo list alex *': `echo '${JSON.stringify([row, empty])}'` });
  assert.deepEqual(await ghRepos('alex', gh), {
    ok: true,
    repos: [
      { owner: 'alex', name: 'billing-svc', description: 'Invoices', language: 'Go', pushedAt: '2026-11-08T10:00:00Z', private: true, defaultBranch: 'trunk', sizeKb: 27000 },
      { owner: 'alex', name: 'blank', description: '', language: null, pushedAt: '2026-11-01T10:00:00Z', private: false, defaultBranch: null, sizeKb: 0 },
    ],
  });
});

test('repos: a restricted org says so', async () => {
  const gh = fakeGh({
    'repo list partner-co *':
      "echo 'GraphQL: Although you appear to have the correct authorization credentials, the `partner-co` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited.' >&2; exit 1",
    'repo list gone *': "echo 'GraphQL: Could not resolve to a RepositoryOwner with the login of gone.' >&2; exit 1",
  });
  const r = await ghRepos('partner-co', gh);
  assert.equal(r.ok ? 'ok' : r.reason, 'restricted');
  assert.deepEqual(await ghRepos('gone', gh), { ok: false, reason: 'error', error: 'GraphQL: Could not resolve to a RepositoryOwner with the login of gone.' });
});

test('a bad owner or login never reaches gh', async () => {
  assert.equal(loginOk('ClearCloudSoftware'), true);
  assert.equal(loginOk('--help'), false);
  assert.equal(loginOk('a/b'), false);
  assert.equal(loginOk(''), false);
  const gh = fakeGh({});
  assert.deepEqual(await ghRepos('--repo=x', gh), { ok: false, reason: 'error', error: 'not a GitHub account name: --repo=x' });
  assert.deepEqual(await ghSwitch('-x', gh), { ok: false, error: 'not a GitHub account name: -x' });
});

test('switch: gh auth switch to the account given', async () => {
  const gh = fakeGh({ 'auth switch --hostname github.com --user alex-work': 'echo "✓ Switched active account" >&2' });
  assert.deepEqual(await ghSwitch('alex-work', gh), { ok: true });
});

test('status: what is not about the login is not reported as one', async () => {
  const old = fakeGh({ 'auth status --json hosts': "echo 'unknown flag: --json' >&2; echo 'Usage:  gh auth status [flags]' >&2; exit 1" });
  assert.deepEqual(await ghStatusAsync(old), { state: 'error', message: 'this GitHub CLI is too old for Lamproom; update it (brew upgrade gh, or your package manager), then check again' });
  const offline = fakeGh({ 'auth status --json hosts': statusOf(host('alex', true, 'timeout', 'dial tcp: lookup api.github.com: no such host')) });
  assert.deepEqual(await ghStatusAsync(offline), { state: 'error', message: 'dial tcp: lookup api.github.com: no such host' });
  const slow = fakeGh({ 'auth status --json hosts': 'sleep 5' });
  assert.deepEqual(await ghStatusAsync(slow, 200), { state: 'error', message: 'the GitHub CLI did not answer: timed out after 0.2 s' });
});

test('status: a gh that exits non-zero while it says signed out, and one that is too old', async () => {
  const out = fakeGh({ 'auth status --json hosts': `${statusOf()}; echo 'You are not logged into any GitHub hosts.' >&2; exit 1` });
  assert.deepEqual(await ghStatusAsync(out), { state: 'signed-out' });
  const old = fakeGh({ 'auth status --json hosts': `echo 'unknown flag: --json' >&2; exit 1` });
  assert.deepEqual(await ghStatusAsync(old), { state: 'error', message: 'this GitHub CLI is too old for Lamproom; update it (brew upgrade gh, or your package manager), then check again' });
});

test('ghStatusAsync: does not block the event loop', async () => {
  const gh = fakeGh({ 'auth status --json hosts': `sleep 1; ${statusOf()}` });
  let ticked = false;
  setTimeout(() => (ticked = true), 50);
  const p = ghStatusAsync(gh);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(ticked, true);
  assert.deepEqual(await p, { state: 'signed-out' });
});

test('gh calls do not block the server', async () => {
  const gh = fakeGh({ 'repo list alex *': "sleep 0.3; echo '[]'" });
  let ticks = 0;
  const timer = setInterval(() => ticks++, 20);
  const r = await ghRepos('alex', gh);
  clearInterval(timer);
  assert.deepEqual(r, { ok: true, repos: [] });
  assert.ok(ticks >= 5, `ticks: ${ticks}`);
});

test('repos: a restricted org says so whatever line gh puts it on', async () => {
  const gh = fakeGh({
    'repo list partner-co *':
      "echo 'GraphQL: the `partner-co` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited.' >&2; echo 'see https://docs.github.com/articles/restricting-access' >&2; exit 1",
  });
  const r = await ghRepos('partner-co', gh);
  assert.deepEqual(r, { ok: false, reason: 'restricted', error: 'see https://docs.github.com/articles/restricting-access' });
});

test('ghMarkdownFiles lists the markdown blobs, BACKLOG.md first', async () => {
  const tree = JSON.stringify({ tree: [
    { path: 'README.md', type: 'blob', size: 2048 }, { path: 'docs', type: 'tree' }, { path: 'docs/roadmap.md', type: 'blob', size: 900 },
    { path: 'BACKLOG.md', type: 'blob', size: 300 }, { path: 'src/app.py', type: 'blob', size: 10 }, { path: 'notes/Plan.MARKDOWN', type: 'blob', size: 10 },
  ] });
  const gh = fakeGh({ 'api repos/clearcloud-labs/ingest-pipeline/git/trees/develop?recursive=1': `echo '${tree}'` });
  const r = await ghMarkdownFiles('clearcloud-labs/ingest-pipeline', 'develop', gh);
  assert.deepEqual(r.ok && r.files.map((f) => f.path), ['BACKLOG.md', 'README.md', 'docs/roadmap.md', 'notes/Plan.MARKDOWN']);
});
test('ghFileText refuses paths outside the repo and bad branches before calling gh', async () => {
  for (const path of ['../secrets.md', '/etc/x.md', '~/x.md', 'docs/../../x.md', 'notes.txt']) assert.equal((await ghFileText('a/b', 'main', path, 'false')).ok, false);
  assert.equal((await ghFileText('a/b', 'main..x', 'BACKLOG.md', 'false')).ok, false);
  assert.equal((await ghFileText('a b', 'main', 'BACKLOG.md', 'false')).ok, false);
  assert.equal((await ghMarkdownFiles('a/b', 'ma in', 'false')).ok, false);
});
test('ghFileText reads the file, flags a missing one and refuses a file over 256 KB', async () => {
  const gh = fakeGh({
    'api -H Accept: application/vnd.github.raw repos/a/b/contents/BACKLOG.md?ref=main': 'echo "- [ ] one"',
    'api -H Accept: application/vnd.github.raw repos/a/b/contents/gone.md?ref=main': 'echo "gh: Not Found (HTTP 404)" >&2; exit 1',
    'api -H Accept: application/vnd.github.raw repos/a/b/contents/huge.md?ref=main': 'head -c 300000 /dev/zero | tr "\\0" x',
  });
  assert.deepEqual(await ghFileText('a/b', 'main', 'BACKLOG.md', gh), { ok: true, text: '- [ ] one\n' });
  assert.deepEqual(await ghFileText('a/b', 'main', 'gone.md', gh), { ok: false, error: 'gh: Not Found (HTTP 404)', notFound: true });
  assert.deepEqual(await ghFileText('a/b', 'main', 'huge.md', gh), { ok: false, error: 'huge.md is larger than 256 KB' });
});
