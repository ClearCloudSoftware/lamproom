import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../flows/api.ts';
import { cloneJobQuery, cloneLost, foldRuns, doctorQuery, moveTaskMutation, projectTasksQuery } from './api.ts';

test('a clone is polled until it ends, through a passing error; only a 404 means Lamproom forgot it', () => {
  const q = cloneJobQuery('j');
  const every = q.refetchInterval as (query: { state: { data?: { phase: string }; error: Error | null } }) => number | false;
  assert.equal(every({ state: { data: { phase: 'cloning' }, error: null } }), 500);
  assert.equal(every({ state: { data: { phase: 'done' }, error: null } }), false);
  assert.equal(every({ state: { data: { phase: 'cloning' }, error: new ApiError(500, {}) } }), 500); // a recompile, a blip
  assert.equal(every({ state: { error: new ApiError(404, {}) } }), false);
  assert.equal(cloneLost(new ApiError(404, {})), true);
  assert.equal(cloneLost(new ApiError(500, {})), false);
  assert.equal(cloneLost(null), false);
});

test('doctorQuery: runs again every time the page opens, never on focus or a timer', () => {
  assert.equal(doctorQuery.refetchOnMount, 'always');
  assert.equal(doctorQuery.refetchOnWindowFocus, false);
  assert.equal(doctorQuery.staleTime, Infinity);
});

test('moveTaskMutation: whatever the outcome, the project\'s tasks are refreshed', async () => {
  const calls: unknown[] = [];
  const m = moveTaskMutation('p', { invalidateQueries: (f) => { calls.push(f); return Promise.resolve(); } });
  await (m.onSettled as () => Promise<void>)();
  assert.deepEqual(calls, [{ queryKey: ['project-tasks', 'p'] }]);
});


test('the board reads every page of tasks', async () => {
  const realFetch = globalThis.fetch;
  const urls: string[] = [];
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ importKey: `k${i}` }));
  globalThis.fetch = (async (url: string) => {
    urls.push(url);
    const offset = Number(new URL(url, 'http://x').searchParams.get('offset'));
    return Response.json({ tasks: rows(offset === 0 ? 500 : 3), offset, limit: 500 });
  }) as typeof fetch;
  try {
    const q = projectTasksQuery('p');
    const out = await (q.queryFn as (c: unknown) => Promise<{ tasks: unknown[] }>)({});
    assert.equal(out.tasks.length, 503);
    assert.equal(urls.length, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the Overview keeps the 5 newest runs, and any old run that is going or waits on you; the rest fold', () => {
  const st = ['done', 'running', 'failed', 'done', 'done', 'done', 'paused', 'failed', 'waiting', 'done'] as const;
  const { shown, older } = foldRuns(st.map((status, i) => ({ status, i })));
  assert.deepEqual(shown.map((r) => r.i), [0, 1, 2, 3, 4, 6, 8]);
  assert.deepEqual(older.map((r) => r.i), [5, 7, 9]);
  assert.deepEqual(foldRuns([{ status: 'done' }]).older, []);
});
