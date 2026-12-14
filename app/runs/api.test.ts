import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type RunDetail, startRun, timesOf } from './api.ts';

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

test("a manual step's wait counts as waiting on you, not as agent time", () => {
  const at = (s: number) => new Date(s * 1000).toISOString();
  const run = {
    steps: [{ name: 'build', kind: 'ai' }, { name: 'sign-off', kind: 'manual' }],
    runs: [
      { step: 'build', startedAt: at(0), endedAt: at(60) },
      { step: 'sign-off', startedAt: at(60), endedAt: at(317) },
      { step: 'sign-off', startedAt: at(400) }, // still waiting
    ],
    waitingMs: 5000, // a gate's wait, from the server
  } as unknown as RunDetail;
  assert.deepEqual(timesOf(run, 500_000), { agentMs: 60_000, waitingMs: 5000 + 257_000 + 100_000 });
});
