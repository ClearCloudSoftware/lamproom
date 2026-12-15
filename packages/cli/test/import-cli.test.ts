import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpTransport } from '@lamproom/adapters';
import type { Prompts } from '../src/ask/terminal.ts';
import type { RunLook } from '../src/backlog-import.ts';
import { importCli, type ImportCliDeps } from '../src/import-cli.ts';
import { resolveClientSecret, secretFromEnvLocal } from '../src/jira-import.ts';
import { finishImport, getImport, listImports, listTasks, openDb, recordImport } from '../src/storage.ts';

const BACKLOG = '## Backlog\n\n- **Filter list by status** — add a dropdown\n- **Export CSV**: from the table\n';
const AGENT = JSON.stringify([{ title: 'Filter list by status' }, { title: 'Export CSV' }]);
const started = async () => ({ ok: true as const, name: 'run-1' });
const lookDone = (output: string): RunLook => () => ({ status: 'done', output });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A faked importer run that stays `running` until `release()`, so its polling loop ends with the test. */
function hold() {
  let stop = false;
  return { look: (() => ({ status: stop ? 'failed' : 'running' })) as RunLook, release: () => void (stop = true) };
}

/** A data folder with one registered project `demo` (id p1) whose repo is `<dir>/repo`; the backlog files live outside it. */
function setup() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-import-cli-')));
  const repo = join(dir, 'repo');
  const dataDir = join(dir, 'data');
  mkdirSync(repo);
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify([{ id: 'p1', name: 'Demo App', slug: 'demo', repoPath: repo }]));
  const file = join(dir, 'backlog.md');
  writeFileSync(file, BACKLOG);
  return { dir, dataDir, file, db: openDb(join(dataDir, 'lamproom.db')), deps: { cwd: dir, dataDir, runsDir: join(dir, 'runs'), tty: false, import: { start: started, look: lookDone(AGENT), pollMs: 1 } } as ImportCliDeps };
}
async function cli(args: string[], d: ImportCliDeps) {
  const c = { out: '', err: '' };
  const code = await importCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, d);
  return { code, ...c };
}

test('imports a file from outside the repo, then the same file again creates nothing new', async () => {
  const { db, deps, file, dir } = setup();
  const first = await cli(['markdown', file, '--project', 'demo'], deps);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, new RegExp(`^-- importing ${file} into demo \\(import [0-9a-f-]{36}\\); the importer agent reads it first, the parser if it can't$`, 'm'));
  assert.match(first.out, /^-- imported: 2 created, 0 updated$/m);
  assert.doesNotMatch(first.out, /^-- read by/m);
  assert.deepEqual(listTasks(db, 'p1', {}).map((t) => t.importKey).sort(), ['export-csv', 'filter-list-by-status']);
  // A relative name is read from where the command was typed, and the project may be named by its id.
  const again = await cli(['markdown', 'backlog.md', '--project', 'p1'], { ...deps, cwd: dir });
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /^-- imported: 0 created, 2 updated$/m);
});

test('the note says when the parser read the file, and a note from the agent shows no control characters', async () => {
  const { deps, file } = setup();
  const r = await cli(['markdown', file, '--project', 'demo'], { ...deps, import: { start: async () => ({ ok: false, error: 'locked\x1b[31m\nfake -- line' }), pollMs: 1 } });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^-- imported: 2 created, 0 updated$/m);
  assert.match(r.out, /^-- read by the parser: the importer agent did not start: locked\?\[31m fake -- line$/m);
  assert.doesNotMatch(r.out, /\x1b/);
});

test('--json prints the final import row, as GET /api/imports/<id> returns it', async () => {
  const { deps, file } = setup();
  const r = await cli(['markdown', file, '--project', 'demo', '--json'], deps);
  assert.equal(r.code, 0, r.err);
  const row = JSON.parse(r.out); // stdout is only the JSON: a script can pipe it to jq
  assert.deepEqual([row.state, row.created, row.updated, row.sourceId, row.projectId], ['done', 2, 0, 'markdown', 'p1']);
  assert.doesNotMatch(r.out, /^-- /m); // no `--` line at all: the import id is in the row
});

test('a failed import exits 1 with the error', async () => {
  const { dir, deps } = setup();
  const prose = join(dir, 'prose.md');
  writeFileSync(prose, 'just prose');
  const r = await cli(['markdown', prose, '--project', 'demo'], { ...deps, import: { start: started, look: () => ({ status: 'failed' }), pollMs: 1 } });
  assert.equal(r.code, 1);
  assert.match(r.err, /^lr-import: the importer agent failed, and the parser found no task in the backlog either$/m);
});

test('what the app would refuse is refused before anything runs: no project, no file, empty, too big, unreadable', async () => {
  const { dir, deps, file, db } = setup();
  const no = { ...deps, import: { start: (async () => assert.fail('must not start a run')) as never } };
  const empty = join(dir, 'empty.md');
  writeFileSync(empty, ' \n');
  const bad = join(dir, 'bad.md');
  writeFileSync(bad, Buffer.alloc(200_000, 0xff));
  const big = join(dir, 'big.md');
  writeFileSync(big, 'x'.repeat(256 * 1024 + 1));
  const cases: [string[], RegExp][] = [
    [['markdown', file, '--project', 'nope'], /^lr-import: no project nope; pnpm lr-project list names them$/m],
    [['markdown', join(dir, 'missing.md'), '--project', 'demo'], new RegExp(`^lr-import: ${join(dir, 'missing.md')}: no such file$`, 'm')],
    [['markdown', dir, '--project', 'demo'], new RegExp(`^lr-import: ${dir}: is not a file$`, 'm')],
    [['markdown', empty, '--project', 'demo'], new RegExp(`^lr-import: ${empty}: the backlog is empty$`, 'm')],
    // 200 000 bad bytes pass the size check but decode to 600 000 bytes of U+FFFD, which the app's check refuses.
    [['markdown', bad, '--project', 'demo'], new RegExp(`^lr-import: ${bad}: the backlog is larger than 256 KB$`, 'm')],
    [['markdown', big, '--project', 'demo'], new RegExp(`^lr-import: ${big} is larger than 256 KB$`, 'm')],
  ];
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const locked = join(dir, 'locked.md');
    writeFileSync(locked, BACKLOG);
    chmodSync(locked, 0o000);
    cases.push([['markdown', locked, '--project', 'demo'], new RegExp(`^lr-import: ${locked}: `, 'm')]);
  }
  for (const [args, why] of cases) {
    const r = await cli(args, no);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, why);
    assert.equal(r.out, '');
  }
  assert.deepEqual(listImports(db, 'p1'), []); // no import row was written
});

test('bad arguments exit 2, --help prints the usage', async () => {
  const { deps, file } = setup();
  assert.equal((await cli(['markdown', file], deps)).code, 2);
  assert.equal((await cli(['markdown', '--project', 'demo'], deps)).code, 2);
  assert.equal((await cli(['jira'], deps)).code, 2);
  assert.equal((await cli([], deps)).code, 2);
  const h = await cli(['--help'], deps);
  assert.equal(h.code, 0);
  assert.match(h.out, /^usage: pnpm lr-import markdown <file> --project <project> \[--json\]/);
});

test('an import another process is running is not waited on: exit 1 names it, nothing starts', async (t) => {
  const { db, deps, file } = setup();
  const other = recordImport(db, 'p1', 'markdown', new Date(), process.pid);
  t.after(() => finishImport(db, other.id, 'done')); // ends the start's own wait on it, even when an assertion fails
  const r = await cli(['markdown', file, '--project', 'demo'], { ...deps, import: { start: (async () => assert.fail('must not start a run')) as never, pollMs: 1 } });
  assert.equal(r.code, 1);
  assert.equal(r.err, `lr-import: an import of Demo App was already running (process ${process.pid}, import ${other.id}); yours was not started. Import again when it ends\n`);
  assert.equal(r.out, '');
  assert.equal(getImport(db, other.id)?.state, 'running'); // theirs is untouched
  assert.equal(listImports(db, 'p1').length, 1);
});

test('Ctrl+C marks our import failed, exits 130 and leaves the importer run going', async (t) => {
  const { db, deps, file } = setup();
  const signals = new EventEmitter();
  let starts = 0;
  const { look, release } = hold();
  t.after(release); // ends the importer's polling loop, even when an assertion fails
  const import_ = { start: async () => (starts++, { ok: true as const, name: 'run-1' }), look, pollMs: 5, maxMs: 60_000 };
  const running = cli(['markdown', file, '--project', 'demo'], { ...deps, import: import_, signals: signals as never });
  while (!listImports(db, 'p1').length) await sleep(2);
  await sleep(10); // the command is waiting by now
  signals.emit('SIGINT');
  const r = await running;
  assert.equal(r.code, 130);
  const [row] = listImports(db, 'p1');
  assert.deepEqual([row.state, row.error], ['failed', 'interrupted from the terminal']);
  assert.equal(starts, 1); // the importer's run was started once, and nothing stops it
  assert.equal(signals.listenerCount('SIGINT'), 0);
});

test('Ctrl+C does not overwrite an import that has just finished', async (t) => {
  const { db, deps, file } = setup();
  const signals = new EventEmitter();
  const { look, release } = hold();
  t.after(release); // ends the importer's polling loop, even when an assertion fails
  const running = cli(['markdown', file, '--project', 'demo'], { ...deps, import: { start: started, look, pollMs: 5, maxMs: 60_000 }, signals: signals as never });
  while (!listImports(db, 'p1').length) await sleep(2);
  await sleep(10);
  finishImport(db, listImports(db, 'p1')[0].id, 'done'); // the owner's `done` lands first
  signals.emit('SIGINT');
  assert.equal((await running).code, 130);
  assert.equal(listImports(db, 'p1')[0].state, 'done');
});

test('Ctrl+C that comes while the import is being started still marks it failed and exits 130', async (t) => {
  const { db, deps, file } = setup();
  const signals = new EventEmitter();
  const { look, release } = hold();
  t.after(release);
  // The claim is made by now, and the command has not reached its wait: the old window where Ctrl+C killed the process.
  const start = async () => (signals.emit('SIGINT'), { ok: true as const, name: 'run-1' });
  const r = await cli(['markdown', file, '--project', 'demo'], { ...deps, import: { start, look, pollMs: 5, maxMs: 60_000 }, signals: signals as never });
  assert.equal(r.code, 130);
  const [row] = listImports(db, 'p1');
  assert.deepEqual([row.state, row.error], ['failed', 'interrupted from the terminal']);
  assert.equal(signals.listenerCount('SIGINT'), 0);
});

// ---- jira-login and jira. No test reaches Jira: the transport is a fake. ----

const TOKEN = 'ATATT3x-the-secret-token';
const SITE = 'https://acme.atlassian.net';
const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '../../adapters/test/fixtures/jira/search-page1.json'), 'utf8')) as { issues: unknown[] };
const rovo = (payload: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(payload) }] });
/** A Jira that answers two pages (3 + 2 issues) and records what it was asked; `gate` holds the first answer; `fail` throws instead. */
function fakeJira(opts: { gate?: Promise<void>; fail?: Error } = {}) {
  const calls: string[] = [];
  const transport = (cred: { kind: string }): McpTransport => {
    calls.push(`built:${cred.kind}`);
    return {
      async callTool(_name, args) {
        calls.push(`call:${String(args.jql)}`);
        await opts.gate;
        if (opts.fail) throw opts.fail;
        return rovo(args.nextPageToken ? { issues: FIXTURE.issues.slice(3) } : { issues: FIXTURE.issues.slice(0, 3), next_page_token: 'page2' });
      },
      async listTools() {
        return [];
      },
      async close() {},
    };
  };
  return { calls, transport };
}
const jiraDeps = (d: ImportCliDeps, env: NodeJS.ProcessEnv = {}, more: Partial<ImportCliDeps> = {}): ImportCliDeps => ({ ...d, env, ...more });
const everything = (r: { out: string; err: string }) => r.out + r.err;
const login = (d: ImportCliDeps, more: string[] = []) => cli(['jira-login', '--base-url', SITE, '--email', 'a@acme.com', ...more], jiraDeps(d, { LAMPROOM_JIRA_TOKEN: TOKEN }));

test('jira-login saves the token from the environment at mode 0600, removes it from the environment and prints it nowhere', async () => {
  const { dataDir, deps } = setup();
  const env: NodeJS.ProcessEnv = { LAMPROOM_JIRA_TOKEN: ` ${TOKEN} `, OTHER: 'kept' };
  const r = await cli(['jira-login', '--base-url', `${SITE}/`, '--email', 'a@acme.com', '--jql', 'project = ACME'], jiraDeps(deps, env));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `-- Jira credentials saved for a@acme.com at ${SITE}\n`);
  assert.equal(r.err, '');
  assert.deepEqual(env, { OTHER: 'kept' }); // a child process of ours would not inherit the token
  const saved = JSON.parse(readFileSync(join(dataDir, 'jira.json'), 'utf8'));
  assert.deepEqual(saved, { credential: { kind: 'atlassian_api_token', baseUrl: SITE, email: 'a@acme.com', token: TOKEN }, defaultJql: 'project = ACME' });
  if (process.platform !== 'win32') assert.equal(statSync(join(dataDir, 'jira.json')).mode & 0o777, 0o600);
});

test('jira-logout removes the saved Jira credential, as the Jira page\'s Disconnect does, and keeps the default query', async () => {
  const { dataDir, deps } = setup();
  assert.equal((await login(deps, ['--jql', 'project = ACME'])).code, 0);
  const r = await cli(['jira-logout'], deps);
  assert.deepEqual([r.code, r.out, r.err], [0, '-- Jira credentials removed\n', '']);
  assert.deepEqual(JSON.parse(readFileSync(join(dataDir, 'jira.json'), 'utf8')), { defaultJql: 'project = ACME' });
  const again = await cli(['jira-logout'], deps);
  assert.deepEqual([again.code, again.out], [0, '-- no Jira credentials saved\n']);
  assert.equal((await cli(['jira-logout', 'extra'], deps)).code, 2);
});

test('the OAuth client secret is read from .env.local when nothing else has one, and never put in the environment', () => {
  const { dir } = setup();
  const file = join(dir, '.env.local');
  writeFileSync(file, 'OTHER=x\nATLASSIAN_CLIENT_SECRET="from-file"\n');
  const env = process.env.ATLASSIAN_CLIENT_SECRET;
  delete process.env.ATLASSIAN_CLIENT_SECRET;
  secretFromEnvLocal(file);
  try {
    assert.equal(resolveClientSecret({}), 'from-file');
    assert.equal(resolveClientSecret({ oauthClientSecret: 'saved' }), 'saved');
    assert.equal(process.env.ATLASSIAN_CLIENT_SECRET, undefined); // a child process inherits nothing
    assert.equal(process.env.OTHER, undefined);
    secretFromEnvLocal(join(dir, 'missing'));
    assert.equal(resolveClientSecret({}), undefined);
  } finally {
    secretFromEnvLocal(undefined);
    if (env !== undefined) process.env.ATLASSIAN_CLIENT_SECRET = env;
  }
});

test('jira-login with a terminal and no environment token asks at a masked prompt', async () => {
  const { dataDir, deps } = setup();
  const asked: unknown[] = [];
  const prompts = { password: async (config: unknown) => (asked.push(config), TOKEN) } as unknown as Prompts;
  const r = await cli(['jira-login', '--base-url', SITE, '--email', 'a@acme.com'], jiraDeps(deps, {}, { tty: true, prompts }));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(asked, [{ message: 'Jira API token', mask: true }]);
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'jira.json'), 'utf8')).credential.token, TOKEN);
  assert.ok(!everything(r).includes(TOKEN));
  // Ctrl+C at the prompt: 130, nothing saved.
  const other = setup();
  const quit = { password: async () => Promise.reject(Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' })) } as unknown as Prompts;
  const c = await cli(['jira-login', '--base-url', SITE, '--email', 'a@acme.com'], jiraDeps(other.deps, {}, { tty: true, prompts: quit }));
  assert.equal(c.code, 130);
  assert.equal(existsSync(join(other.dataDir, 'jira.json')), false);
});

test('jira-login with no terminal and no environment token exits 2 at once and never asks', async () => {
  const { dataDir, deps } = setup();
  const prompts = { password: async () => assert.fail('must not ask') } as unknown as Prompts;
  const r = await cli(['jira-login', '--base-url', SITE, '--email', 'a@acme.com'], jiraDeps(deps, { LAMPROOM_JIRA_TOKEN: '  ' }, { tty: false, prompts }));
  assert.equal(r.code, 2);
  assert.match(r.err, /^lr-import: no terminal to ask the Jira token in; set LAMPROOM_JIRA_TOKEN$/m);
  assert.equal(existsSync(join(dataDir, 'jira.json')), false);
});

test('jira-login refuses what the app refuses, and the token is in no line of output, on a refusal or a bad argument', async () => {
  const { dataDir, deps } = setup();
  const attempts: [string[], number][] = [
    [['--base-url', 'http://acme.atlassian.net', '--email', 'a@acme.com'], 1],
    [['--base-url', 'https://evil.example', '--email', 'a@acme.com'], 1],
    [['--base-url', 'https://x@evil.example', '--email', 'a@acme.com'], 1],
    [['--base-url', 'https://acme.atlassian.net@evil.example', '--email', 'a@acme.com'], 1],
    [['--base-url', 'https://evil.example/acme.atlassian.net', '--email', 'a@acme.com'], 1],
    [['--base-url', 'https://acme.atlassian.net.', '--email', 'a@acme.com'], 1],
    [['--base-url', SITE, '--email', `bad ${TOKEN}`], 1],
    [['--base-url', SITE], 2],
    [['--email', 'a@acme.com'], 2],
    [['--base-url', SITE, '--email', 'a@acme.com', '--token', TOKEN], 2], // the token is never a flag
    [['--base-url', SITE, '--email', 'a@acme.com', `--token=${TOKEN}`], 2],
    [['--base-url', SITE, '--email', 'a@acme.com', TOKEN], 2],
  ];
  for (const [args, code] of attempts) {
    const r = await cli(['jira-login', ...args], jiraDeps(deps, { LAMPROOM_JIRA_TOKEN: TOKEN }));
    assert.equal(r.code, code, args.join(' '));
    assert.ok(!everything(r).includes(TOKEN), `${args.join(' ')} printed the token`);
  }
  assert.equal(existsSync(join(dataDir, 'jira.json')), false); // none of them saved anything
  // An empty token at the prompt is refused with a fixed text.
  const none = await cli(['jira-login', '--base-url', SITE, '--email', 'a@acme.com'], jiraDeps(deps, {}, { tty: true, prompts: { password: async () => ' ' } as unknown as Prompts }));
  assert.equal(none.code, 1);
  assert.match(none.err, /token is required/);
});

test('jira with no saved credential exits 1 and says how to save one', async () => {
  const { deps, db } = setup();
  const r = await cli(['jira', '--project', 'demo', '--jql', 'project = ACME'], jiraDeps(deps));
  assert.equal(r.code, 1);
  assert.equal(r.err, 'lr-import: no Jira credentials saved; pnpm lr-import jira-login …, or connect Jira in the app\n');
  assert.deepEqual(listImports(db, 'p1'), []);
  // The project is checked first, and --project is required.
  assert.match((await cli(['jira', '--project', 'nope'], jiraDeps(deps))).err, /^lr-import: no project nope/m);
  assert.equal((await cli(['jira'], jiraDeps(deps))).code, 2);
  assert.equal((await cli(['jira', 'extra', '--project', 'demo'], jiraDeps(deps))).code, 2);
});

test('jira with no query and no saved default exits 1', async () => {
  const { deps, db } = setup();
  assert.equal((await login(deps)).code, 0);
  const jira = fakeJira();
  const r = await cli(['jira', '--project', 'demo', '--jql', '  '], jiraDeps(deps, {}, { jiraTransport: jira.transport }));
  assert.equal(r.code, 1);
  assert.match(r.err, /^lr-import: no JQL given and no default saved; add --jql <query>$/m);
  assert.deepEqual([jira.calls, listImports(db, 'p1')], [[], []]);
});

test('jira imports the issues, uses the saved default query, and a second run updates them', async () => {
  const { deps, db } = setup();
  assert.equal((await login(deps, ['--jql', 'project = DEFAULT'])).code, 0);
  const jira = fakeJira();
  const first = await cli(['jira', '--project', 'demo'], jiraDeps(deps, {}, { jiraTransport: jira.transport }));
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^-- importing Jira issues into demo \(import [0-9a-f-]{36}\); JQL: project = DEFAULT$/m);
  assert.match(first.out, /^-- imported: 5 created, 0 updated$/m);
  assert.deepEqual(jira.calls, ['built:atlassian_api_token', 'call:project = DEFAULT', 'call:project = DEFAULT']); // two pages
  assert.equal(listTasks(db, 'p1', {}).length, 5);
  assert.ok(!everything(first).includes(TOKEN));
  // --jql wins over the default; --json prints only the final row.
  const again = await cli(['jira', '--project', 'p1', '--jql', ' project = OTHER ', '--json'], jiraDeps(deps, {}, { jiraTransport: jira.transport }));
  assert.equal(again.code, 0, again.err);
  const row = JSON.parse(again.out);
  assert.deepEqual([row.state, row.created, row.updated, row.sourceId, row.projectId, row.pages], ['done', 0, 5, 'jira', 'p1', 2]);
  assert.doesNotMatch(again.out, /^-- /m);
  assert.ok(jira.calls.includes('call:project = OTHER'));
});

test('a Jira error that quotes the token fails the import with the token redacted', async () => {
  const { deps, db } = setup();
  assert.equal((await login(deps, ['--jql', 'project = ACME'])).code, 0);
  const jira = fakeJira({ fail: new Error(`jira REST: 401 unauthorized for ${TOKEN}`) });
  const r = await cli(['jira', '--project', 'demo'], jiraDeps(deps, {}, { jiraTransport: jira.transport }));
  assert.equal(r.code, 1);
  assert.match(r.err, /^lr-import: .*\[redacted\]/m);
  assert.ok(!everything(r).includes(TOKEN));
  const [row] = listImports(db, 'p1');
  assert.equal(row.state, 'failed');
  assert.ok(!JSON.stringify(row).includes(TOKEN));
});

test('a saved address that is not an Atlassian site is refused before any request', async () => {
  const { dataDir, deps, db } = setup();
  writeFileSync(join(dataDir, 'jira.json'), JSON.stringify({ credential: { kind: 'atlassian_api_token', baseUrl: 'https://x@evil.example', email: 'a@acme.com', token: TOKEN }, defaultJql: 'project = A' }));
  const r = await cli(['jira', '--project', 'demo'], jiraDeps(deps)); // the real transport: it must refuse, not send
  assert.equal(r.code, 1);
  assert.match(r.err, /atlassian\.net/);
  assert.ok(!everything(r).includes(TOKEN));
  assert.deepEqual(listImports(db, 'p1'), []);
});

test('jira does not wait on an import another process is running: exit 1 names it, no request is made', async (t) => {
  const { deps, db } = setup();
  assert.equal((await login(deps, ['--jql', 'project = ACME'])).code, 0);
  const other = recordImport(db, 'p1', 'jira', new Date(), process.pid);
  t.after(() => finishImport(db, other.id, 'done'));
  const jira = fakeJira();
  const r = await cli(['jira', '--project', 'demo'], jiraDeps(deps, {}, { jiraTransport: jira.transport }));
  assert.equal(r.code, 1);
  assert.equal(r.err, `lr-import: an import of Demo App was already running (process ${process.pid}, import ${other.id}); yours was not started. Import again when it ends\n`);
  assert.equal(r.out, '');
  assert.deepEqual(jira.calls, []);
  assert.equal(getImport(db, other.id)?.state, 'running');
  assert.equal(listImports(db, 'p1').length, 1);
});

test('Ctrl+C during a Jira import marks it failed and exits 130', async (t) => {
  const { deps, db } = setup();
  assert.equal((await login(deps, ['--jql', 'project = ACME'])).code, 0);
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  t.after(open); // lets the fetch in flight end, even when an assertion fails
  const signals = new EventEmitter();
  const running = cli(['jira', '--project', 'demo'], jiraDeps(deps, {}, { jiraTransport: fakeJira({ gate }).transport, signals: signals as never }));
  while (!listImports(db, 'p1').length) await sleep(2);
  await sleep(10);
  signals.emit('SIGINT');
  const r = await running;
  assert.equal(r.code, 130);
  const [row] = listImports(db, 'p1');
  assert.deepEqual([row.state, row.error], ['failed', 'interrupted from the terminal']);
  assert.equal(signals.listenerCount('SIGINT'), 0);
});

test('--help lists all four commands', async () => {
  const { deps } = setup();
  const h = await cli(['-h'], deps);
  assert.equal(h.code, 0);
  assert.match(h.out, /pnpm lr-import jira-login --base-url https:\/\/<site>\.atlassian\.net --email <email> \[--jql <default query>\]/);
  assert.match(h.out, /pnpm lr-import jira --project <project> \[--jql <query>\] \[--json\]/);
  assert.match(h.out, /pnpm lr-import jira-logout\n/);
  assert.ok(!h.out.includes('--token'));
});

/** Runs `fn` with `fetch` answering the OAuth refresh with `status`, and ATLASSIAN_CLIENT_SECRET unset. */
async function oauthRefreshFails<T>(status: number, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const env = process.env.ATLASSIAN_CLIENT_SECRET;
  delete process.env.ATLASSIAN_CLIENT_SECRET;
  globalThis.fetch = (async () => new Response('invalid_client', { status })) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
    if (env !== undefined) process.env.ATLASSIAN_CLIENT_SECRET = env;
  }
}

test('an OAuth refresh that fails with no client secret saved says where to save it; with one saved it adds no hint, and no secret is printed', async () => {
  const cred = { kind: 'atlassian_oauth', accessToken: 'acc-1', refreshToken: 'ref-1', expiresAt: '2000-01-01T00:00:00Z', cloudId: '11111111-2222-3333-4444-555555555555', siteName: 'acme' };
  const hint = /save it on the app's Jira page/;
  const none = setup();
  writeFileSync(join(none.dataDir, 'jira.json'), JSON.stringify({ credential: cred, defaultJql: 'project = A' }));
  const a = await oauthRefreshFails(401, () => cli(['jira', '--project', 'demo'], jiraDeps(none.deps)));
  assert.equal(a.code, 1);
  assert.match(a.err, /could not be refreshed \(status 401\)/);
  assert.match(a.err, hint);
  const saved = setup();
  writeFileSync(join(saved.dataDir, 'jira.json'), JSON.stringify({ credential: cred, defaultJql: 'project = A', oauthClientSecret: 'CLIENT-SECRET-VALUE' }));
  const b = await oauthRefreshFails(401, () => cli(['jira', '--project', 'demo'], jiraDeps(saved.deps)));
  assert.equal(b.code, 1);
  assert.match(b.err, /could not be refreshed \(status 401\)/);
  assert.doesNotMatch(b.err, hint);
  for (const r of [a, b]) for (const secret of ['CLIENT-SECRET-VALUE', 'acc-1', 'ref-1']) assert.ok(!everything(r).includes(secret), secret);
  assert.deepEqual([listImports(none.db, 'p1'), listImports(saved.db, 'p1')], [[], []]);
});

test('a refresh refused with a body that echoes the .env.local client secret prints a fixed text, never the body', async () => {
  const cred = { kind: 'atlassian_oauth', accessToken: 'acc-1', refreshToken: 'ref-1', expiresAt: '2000-01-01T00:00:00Z', cloudId: '11111111-2222-3333-4444-555555555555', siteName: 'acme' };
  const { dir, dataDir, deps, db } = setup();
  writeFileSync(join(dataDir, 'jira.json'), JSON.stringify({ credential: cred, defaultJql: 'project = A' }));
  writeFileSync(join(dir, '.env.local'), 'ATLASSIAN_CLIENT_SECRET=ENV-LOCAL-SECRET\n');
  secretFromEnvLocal(join(dir, '.env.local'));
  const real = globalThis.fetch;
  const env = process.env.ATLASSIAN_CLIENT_SECRET;
  delete process.env.ATLASSIAN_CLIENT_SECRET;
  globalThis.fetch = (async () => new Response('invalid_client: client_secret ENV-LOCAL-SECRET is not valid', { status: 401 })) as typeof fetch;
  try {
    const r = await cli(['jira', '--project', 'demo'], jiraDeps(deps));
    assert.equal(r.code, 1);
    assert.equal(r.err, 'lr-import: Jira: the Jira sign-in could not be refreshed (status 401); connect Jira again\n');
    assert.ok(!everything(r).includes('ENV-LOCAL-SECRET'));
    assert.deepEqual(listImports(db, 'p1'), []);
  } finally {
    globalThis.fetch = real;
    secretFromEnvLocal(undefined);
    if (env !== undefined) process.env.ATLASSIAN_CLIENT_SECRET = env;
  }
});

test('a wrong number of arguments exits 2 before the project is looked up', async () => {
  const { deps, file } = setup();
  for (const args of [['markdown', '--project', 'nope'], ['markdown', file, file, '--project', 'nope'], ['jira', 'extra', '--project', 'nope']]) {
    const r = await cli(args, jiraDeps(deps));
    assert.equal(r.code, 2, args.join(' '));
    assert.doesNotMatch(r.err, /no project/);
  }
  assert.equal((await cli(['markdown', file, '--project', 'nope'], deps)).code, 1); // a right call with an unknown project is still 1
});
