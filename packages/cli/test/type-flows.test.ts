import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, forgetProjectRows } from '../src/storage.ts';
import { readTypeFlows, writeTypeFlows } from '../src/type-flows.ts';

test('type flows: set per project and type, replaced, cleared by null, and forgotten with the project', async () => {
  const db = openDb(join(await mkdtemp(join(tmpdir(), 'lr-type-flows-')), 'lamproom.db'));
  writeTypeFlows(db, 'p1', { task: 'feature', bug: 'bugfix' });
  writeTypeFlows(db, 'p2', { task: 'delivery' });
  assert.deepEqual(readTypeFlows(db, 'p1'), { task: 'feature', bug: 'bugfix' });
  writeTypeFlows(db, 'p1', { bug: 'delivery' }); // the task's flow stays
  assert.deepEqual(readTypeFlows(db, 'p1'), { task: 'feature', bug: 'delivery' });
  writeTypeFlows(db, 'p1', { task: null, bug: '' });
  assert.deepEqual(readTypeFlows(db, 'p1'), {});
  forgetProjectRows(db, 'p2');
  assert.deepEqual(readTypeFlows(db, 'p2'), {});
});
