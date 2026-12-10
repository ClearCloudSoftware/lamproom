import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateOffer } from './stack-update.ts';

const at = { base: 'main', path: '/w/task-b', branch: 'lr/task-b' };
const WAITS = "builds on lr/task-a, which hasn't landed; land it first";
const UNSET = 'git -C /w/task-b branch --unset-upstream lr/task-b';

test('a branch that conflicts and builds on nothing is updated from the base, as before', () => {
  assert.deepEqual(updateOffer({ ...at, texts: [], conflicts: true }), { update: { label: 'Update the branch from main', commands: ['git -C /w/task-b rebase main'] } });
  assert.deepEqual(updateOffer({ ...at, texts: ['nothing uncommitted in the workspace'], conflicts: false }), {});
});

test('the refusal that says the parent landed offers Update onto the base with both commands, without a conflict', () => {
  const o = updateOffer({ ...at, on: 'lr/task-a', texts: ['lr/task-a landed; update this branch first'], conflicts: false });
  assert.match(o.update!.label, /own commits onto main/);
  assert.equal(o.update!.commands.length, 2);
  assert.match(o.update!.commands[0], /^git -C \/w\/task-b rebase --onto main </);
  assert.equal(o.update!.commands[1], UNSET, 'the step that takes the task off the stack is shown too');
  assert.equal(o.landFirst, undefined);
});

test('the same two commands inside the pull request refusal, which joins several checks', () => {
  const o = updateOffer({ ...at, texts: ['2 uncommitted file(s) would not land; lr/task-a landed; update this branch first'], conflicts: false });
  assert.match(o.update!.label, /own commits onto main/);
  assert.equal(o.update!.commands[1], UNSET);
});

test('a parent that is gone offers Update onto the base with both commands, also inside the joined pull request refusal', () => {
  const o = updateOffer({ ...at, texts: ['2 uncommitted file(s) in the workspace would not land; lr/task-a is gone; update this branch first'], conflicts: false });
  assert.equal(o.update!.label, 'Update: replay the branch onto main');
  assert.deepEqual(o.update!.commands, ['git -C /w/task-b rebase main', UNSET]);
});

test('a parent that has not landed offers no Update, only to land it first', () => {
  assert.deepEqual(updateOffer({ ...at, on: 'lr/task-a', texts: [WAITS], conflicts: false }), { landFirst: { branch: 'lr/task-a', id: 'a' } });
});

test('a conflict while the parent has not landed offers Update onto the parent, says it does not fix a conflict from the base, and still says to land it first', () => {
  const o = updateOffer({ ...at, on: 'lr/task-a', texts: [WAITS], conflicts: true });
  assert.equal(o.update!.label, 'Update the branch onto lr/task-a');
  assert.deepEqual(o.update!.commands.length, 1, 'it stays on the stack: no unset');
  assert.match(o.update!.commands[0], /^git -C \/w\/task-b rebase --onto lr\/task-a </);
  assert.deepEqual(o.landFirst, { branch: 'lr/task-a', id: 'a' });
  assert.match(o.note!, /does not fix a conflict that comes from main moving: land a first/);
});

test('the refusal outranks a conflict: a landed parent is replayed onto the base', () => {
  const o = updateOffer({ ...at, on: 'lr/task-a', texts: ['lr/task-a landed; update this branch first'], conflicts: true });
  assert.match(o.update!.label, /onto main/);
});

test('no Update where the server would refuse it: the reason is shown instead', () => {
  const landed = { ...at, on: 'lr/task-a', texts: ['lr/task-a landed; update this branch first'], conflicts: false };
  for (const state of ['running', 'dirty', 'broken']) {
    const o = updateOffer({ ...landed, state });
    assert.equal(o.update, undefined, state);
    assert.match(o.blocked!, /idle and clean/, state);
  }
  assert.match(updateOffer({ ...landed, state: 'dirty' }).blocked!, /holding uncommitted work/);
  const only = updateOffer({ ...landed, state: 'branch-only' });
  assert.equal(only.update, undefined);
  assert.match(only.blocked!, /needs the workspace's folder.*start a run with this task id/);
  assert.equal(updateOffer({ ...at, texts: [], conflicts: true, state: 'dirty' }).update, undefined, 'a plain conflict too');
  assert.equal(updateOffer({ ...at, texts: [], conflicts: false, state: 'dirty' }).blocked, undefined, 'nothing to update, nothing to explain');
  assert.ok(updateOffer({ ...landed, state: 'unmerged' }).update);
});

test('a workspace path with a space is quoted in every command Update shows', () => {
  const o = updateOffer({ ...at, path: '/my work/task-b', texts: ['lr/task-a landed; update this branch first'], conflicts: false });
  assert.ok(o.update!.commands.every((c) => c.startsWith("git -C '/my work/task-b' ")), o.update!.commands.join(' | '));
});
