import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WorkspaceRow } from '../workspaces/api.ts';
import { buildsOn } from './builds-on.ts';

const row = (id: string, o: Partial<WorkspaceRow> = {}): WorkspaceRow => ({ id, path: `/w/${id}`, branch: `lr/task-${id}`, state: 'unmerged', ahead: 1, behind: 0, uncommitted: [], ...o });
const rows = [
  row('ok', { ahead: 2 }),
  row('empty', { state: 'merged', ahead: 0 }),
  row('landed', { landed: true }),
  row('busy', { state: 'running' }),
  row('wip', { state: 'dirty' }),
  row('bad', { state: 'broken' }),
  row('gone', { state: 'branch-only' }),
];

test('Builds on lists workspaces with commits that have not landed; running, dirty and broken ones are disabled with the reason', () => {
  const { options, locked } = buildsOn(rows, 'new-task', '');
  assert.equal(locked, undefined);
  assert.deepEqual(options.map((o) => [o.id, o.disabled]), [
    ['ok', undefined],
    ['busy', 'a run is working in it'],
    ['wip', 'it has uncommitted changes'],
    ['bad', 'its workspace is broken'],
    ['gone', undefined], // folder removed, branch kept: the branch is all a new task needs
  ]);
  assert.equal(options[0].label, 'ok · 2 commits');
});

test('the typed task is never its own option', () => {
  assert.ok(!buildsOn(rows, 'ok', '').options.some((o) => o.id === 'ok'));
});

test('a typed task whose workspace exists locks the select and sends no start point', () => {
  const r = buildsOn(rows, 'ok', 'gone');
  assert.equal(r.locked, 'the workspace exists; it keeps its own start');
  assert.equal(r.from, '');
});

test('a pick that is no longer there or is disabled is not sent', () => {
  assert.equal(buildsOn(rows, 'new-task', 'ok').from, 'ok');
  for (const p of ['busy', 'landed', 'empty', 'nobody', '']) assert.equal(buildsOn(rows, 'new-task', p).from, '', p);
});
