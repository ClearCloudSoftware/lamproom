import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ImportInput } from '../../../packages/cli/src/backlog-import.ts';
import { openDb } from '../../../packages/cli/src/db.ts';
import type { Project } from '../../../packages/cli/src/projects.ts';
import { readTaskSource, setTaskSource } from '../../../packages/cli/src/task-sources.ts';
import { applyTaskChoice, applyThenAnalyse, cloneFollowUp, type TaskChoiceDeps } from './task-choice.ts';
import type { buildThenAnalyse } from '../../../packages/cli/src/knowledge-run.ts';

const project = { id: 'p1', source: { kind: 'github', repo: 'acme/shop' } } as Project;
const now = new Date('2026-12-14T10:00:00Z');
const JQL = 'project = ING AND statusCategory != Done';

function setup(jira: ReturnType<TaskChoiceDeps['jira']> = Promise.resolve({ ok: true, importId: 'imp-2', reused: false })) {
  const db = openDb(join(mkdtempSync(join(tmpdir(), 'lr-task-choice-')), 'lamproom.db'));
  const calls = { markdown: [] as ImportInput[], jira: [] as string[][], github: [] as string[][] };
  const deps: TaskChoiceDeps = {
    db,
    markdown: async (_p, i) => (calls.markdown.push(i), { ok: true, importId: 'imp-1', finished: Promise.resolve(), reused: false }),
    jira: (id, jql) => (calls.jira.push([id, jql]), jira),
    github: async (id, repo) => (calls.github.push([id, repo]), { ok: true, importId: 'imp-3', reused: false }),
  };
  const lines: string[] = [];
  return { db, calls, deps, lines, say: (l: string) => lines.push(l) };
}

test('a repo backlog: saved as the source, imported by path, and said', async () => {
  const { db, calls, deps, lines, say } = setup();
  const r = await applyTaskChoice(project, { kind: 'markdown', path: 'planning/q1-backlog.md' }, say, deps);
  assert.equal(r.importId, 'imp-1');
  assert.deepEqual(calls.markdown, [{ path: 'planning/q1-backlog.md' }]);
  assert.deepEqual(readTaskSource(db, project.id), { kind: 'markdown', label: 'planning/q1-backlog.md', lastSyncAt: null });
  assert.deepEqual(lines, ['-- import started: planning/q1-backlog.md (import imp-1)']);
});

test('a file on this machine is imported from its content with its name', async () => {
  const { db, calls, deps, lines, say } = setup();
  const r = await applyTaskChoice(project, { kind: 'markdown', fileName: 'ingest-q1-plan.md', content: '- [ ] a task' }, say, deps);
  assert.equal(r.importId, 'imp-1');
  assert.deepEqual(calls.markdown, [{ content: '- [ ] a task', fileName: 'ingest-q1-plan.md' }]);
  assert.deepEqual(readTaskSource(db, project.id), { kind: 'markdown', label: 'ingest-q1-plan.md', fromMachine: true, lastSyncAt: null });
  assert.deepEqual(lines, ['-- import started: ingest-q1-plan.md (import imp-1)']);
});

test('Jira on a schedule: saved, marked synced, imported', async () => {
  const { db, calls, deps, lines, say } = setup();
  const r = await applyTaskChoice(project, { kind: 'jira', jiraProject: 'ING', jql: JQL, sync: 'auto', everyMin: 60, importNow: false }, say, deps, now);
  assert.deepEqual(r, { importId: 'imp-2', reused: false });
  assert.deepEqual(calls.jira, [['p1', JQL]]);
  assert.deepEqual(readTaskSource(db, project.id), { kind: 'jira', label: 'ING', jql: JQL, sync: 'auto', everyMin: 60, lastSyncAt: now.toISOString() });
  assert.deepEqual(lines, ['-- import started: Jira ING (import imp-2)']);
});

test('Jira by hand without importNow: saved, not imported; with importNow it is', async () => {
  const { db, calls, deps, lines, say } = setup();
  const choice = { kind: 'jira', jiraProject: 'ING', jql: JQL, sync: 'manual', everyMin: 15, importNow: false } as const;
  assert.deepEqual(await applyTaskChoice(project, choice, say, deps, now), {});
  assert.deepEqual(calls.jira, []);
  assert.deepEqual(lines, []);
  assert.deepEqual(readTaskSource(db, project.id), { kind: 'jira', label: 'ING', jql: JQL, sync: 'manual', everyMin: 15, lastSyncAt: null });
  assert.deepEqual(await applyTaskChoice(project, { ...choice, importNow: true }, say, deps, now), { importId: 'imp-2', reused: false });
  assert.equal(readTaskSource(db, project.id)!.lastSyncAt, now.toISOString());
});

test('an import already running is said, and its id comes back as reused', async () => {
  const { deps, lines, say } = setup(Promise.resolve({ ok: true, importId: 'imp-9', reused: true }));
  const r = await applyTaskChoice(project, { kind: 'jira', jiraProject: 'ING', jql: JQL, sync: 'auto', everyMin: 15, importNow: true }, say, deps, now);
  assert.deepEqual(r, { importId: 'imp-9', reused: true });
  assert.deepEqual(lines, ['-- import not started: an import of this project was already running (import imp-9); import again when it ends']);
});

test('an import that cannot start is said; the source stays', async () => {
  const { db, deps, lines, say } = setup(Promise.resolve({ ok: false, status: 400, error: 'no Jira credentials configured' }));
  const r = await applyTaskChoice(project, { kind: 'jira', jiraProject: 'ING', jql: JQL, sync: 'auto', everyMin: 15, importNow: true }, say, deps, now);
  assert.deepEqual(r, {});
  assert.deepEqual(lines, ['-- import not started: no Jira credentials configured']);
  assert.equal(readTaskSource(db, project.id)?.kind, 'jira');
});

test('a start that throws is said, never thrown', async () => {
  const { deps, lines, say } = setup();
  deps.markdown = async () => { throw new Error('disk full'); };
  assert.deepEqual(await applyTaskChoice(project, { kind: 'markdown', path: 'a.md' }, say, deps), {});
  assert.deepEqual(lines, ['-- import not started: disk full']);
});

test('later: a saved source is cleared, nothing imported, nothing said', async () => {
  const { db, calls, deps, lines, say } = setup();
  setTaskSource(db, project.id, { kind: 'markdown', label: 'old.md' }, now);
  assert.deepEqual(await applyTaskChoice(project, { kind: 'later' }, say, deps), {});
  assert.equal(readTaskSource(db, project.id), undefined);
  assert.deepEqual([calls.markdown, calls.jira, lines], [[], [], []]);
});

test('a database write that throws is said, never thrown', async () => {
  const { db, deps, lines, say } = setup();
  (db as unknown as { $client: { close(): void } }).$client.close();
  assert.deepEqual(await applyTaskChoice(project, { kind: 'markdown', path: 'a.md' }, say, deps), {});
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^-- import not started: .+/);
});

test('after a clone, the analysis waits for a Markdown import to end (its run holds the folder), and a failed one never stops it', async () => {
  const { deps, say, lines } = setup();
  let end!: () => void;
  deps.markdown = async () => ({ ok: true, importId: 'imp-1', finished: new Promise<void>((r) => (end = r)), reused: false });
  const order: string[] = [];
  const analyse = async () => (order.push('analyse'), { ok: true as const, run: 'a-run' });
  const done = applyThenAnalyse(project, { kind: 'markdown', path: 'a.md' }, say, deps, analyse);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(order, []);
  end();
  assert.deepEqual(await done, { ok: true, run: 'a-run' });

  deps.markdown = async () => ({ ok: true, importId: 'imp-2', finished: Promise.reject(new Error('database is closed')), reused: false });
  assert.deepEqual(await applyThenAnalyse(project, { kind: 'markdown', path: 'a.md' }, say, deps, analyse), { ok: true, run: 'a-run' });
  assert.deepEqual(order, ['analyse', 'analyse']);
  assert.equal(lines.at(-1), '-- import failed: database is closed');
});

test('GitHub issues: the project’s own repo is saved and imported; by hand without importNow, only saved', async () => {
  const { db, calls, deps, lines, say } = setup();
  const r = await applyTaskChoice(project, { kind: 'github', sync: 'auto', everyMin: 60, importNow: false }, say, deps, now);
  assert.equal(r.importId, 'imp-3');
  assert.deepEqual(calls.github, [['p1', 'acme/shop']]);
  assert.deepEqual(readTaskSource(db, project.id), { kind: 'github', label: 'acme/shop', sync: 'auto', everyMin: 60, lastSyncAt: now.toISOString() });
  assert.deepEqual(lines, ['-- import started: GitHub issues of acme/shop (import imp-3)']);
  await applyTaskChoice(project, { kind: 'github', sync: 'manual', everyMin: 60, importNow: false }, say, deps, now);
  assert.equal(calls.github.length, 1, 'by hand: nothing imported until Sync now');
});

test('GitHub issues for a project whose repo is not on GitHub: nothing saved, and said', async () => {
  const { db, calls, deps, lines, say } = setup();
  const local = { id: 'p1', source: { kind: 'local' } } as Project;
  assert.deepEqual(await applyTaskChoice(local, { kind: 'github', sync: 'auto', everyMin: 60, importNow: true }, say, deps), {});
  assert.equal(readTaskSource(db, 'p1'), undefined);
  assert.deepEqual(calls.github, []);
  assert.deepEqual(lines, ["-- import not started: this project's repo is not on GitHub, so it has no GitHub issues to import"]);
});

test("a clone's follow-up passes the wizard's analyse box on: unticked skips the analysis, ticked runs it", async () => {
  const { deps, say } = setup();
  const skips: (boolean | undefined)[] = [];
  const then: typeof buildThenAnalyse = async (_data, _runs, _p, _say, o) => (skips.push(o?.skipAnalysis), { ok: true, run: 'r' });
  assert.deepEqual(await cloneFollowUp({ kind: 'later' }, true, deps, then)(project, say), { ok: true, run: 'r' });
  await cloneFollowUp({ kind: 'later' }, false, deps, then)(project, say);
  assert.deepEqual(skips, [false, true]);
});
