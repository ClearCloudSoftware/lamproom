import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRun } from './api.ts';

test('startRun sends the task to build on as `from`, and nothing for a start from the base', async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return Response.json({ name: 'r' });
  });
  await startRun({ flow: 'sdlc', folder: '/r', task: 't', workspace: 'b', from: 'a' });
  await startRun({ flow: 'sdlc', folder: '/r', task: 't', workspace: 'b' });
  assert.deepEqual(bodies, [{ flow: 'sdlc', folder: '/r', task: 't', workspace: 'b', from: 'a' }, { flow: 'sdlc', folder: '/r', task: 't', workspace: 'b' }]);
});
