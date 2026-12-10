import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateOffer } from './stack-update.ts';

const at = { base: 'main', path: '/w/task-b' };
const WAITS = "builds on lr/task-a, which hasn't landed; land it first";

test('a branch that conflicts and builds on nothing is updated from the base, as before', () => {
  assert.deepEqual(updateOffer({ ...at, texts: [], conflicts: true }), { update: { label: 'Update the branch from main', command: 'git -C /w/task-b rebase main' } });
  assert.deepEqual(updateOffer({ ...at, texts: ['nothing uncommitted in the workspace'], conflicts: false }), {});
});

test('the refusal that says the parent landed offers Update onto the base, without a conflict', () => {
  const o = updateOffer({ ...at, on: 'lr/task-a', texts: ['lr/task-a landed; update this branch first'], conflicts: false });
  assert.match(o.update!.label, /own commits onto main/);
  assert.match(o.update!.command, /^git -C \/w\/task-b rebase --onto main </);
  assert.equal(o.landFirst, undefined);
});

test('a parent that is gone offers Update onto the base, also inside the pull request refusal that joins several checks', () => {
  const o = updateOffer({ ...at, texts: ['2 uncommitted file(s) in the workspace would not land; lr/task-a is gone; update this branch first'], conflicts: false });
  assert.equal(o.update!.label, 'Update: replay the branch onto main');
  assert.equal(o.update!.command, 'git -C /w/task-b rebase main');
});

test('a parent that has not landed offers no Update, only to land it first', () => {
  assert.deepEqual(updateOffer({ ...at, on: 'lr/task-a', texts: [WAITS], conflicts: false }), { landFirst: { branch: 'lr/task-a', id: 'a' } });
});

test('a conflict while the parent has not landed offers Update onto the parent, and still says to land it first', () => {
  const o = updateOffer({ ...at, on: 'lr/task-a', texts: [WAITS], conflicts: true });
  assert.equal(o.update!.label, 'Update the branch onto lr/task-a');
  assert.match(o.update!.command, /^git -C \/w\/task-b rebase --onto lr\/task-a </);
  assert.equal(o.landFirst!.id, 'a');
});

test('the refusal outranks a conflict: a landed parent is replayed onto the base', () => {
  const o = updateOffer({ ...at, on: 'lr/task-a', texts: ['lr/task-a landed; update this branch first'], conflicts: true });
  assert.match(o.update!.label, /onto main/);
});
