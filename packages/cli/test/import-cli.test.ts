import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunLook } from '../src/backlog-import.ts';
import { importCli, type ImportCliDeps } from '../src/import-cli.ts';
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
  return { dir, dataDir, file, db: openDb(join(dataDir, 'lamproom.db')), deps: { cwd: dir, dataDir, runsDir: join(dir, 'runs'), import: { start: started, look: lookDone(AGENT), pollMs: 1 } } as ImportCliDeps };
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
