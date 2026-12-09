import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiKey } from '../../../flows/key.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-answer-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { POST } = await import('./route.ts');

const RUN = '2026-11-15T10-00-00-delivery';
const ASK = { id: '1700-0', heading: '', at: new Date().toISOString(), questions: [{ id: 'note', kind: 'text', prompt: 'Note?', required: false }] };

/** A live run with ASK open; `answers/` is made unless `answers` is false. */
const waiting = (run: string, answers = true) => {
  const dir = join(data, 'runs', run);
  mkdirSync(join(dir, 'asks'), { recursive: true });
  if (answers) mkdirSync(join(dir, 'answers'), { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: data, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir: join(data, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  writeFileSync(join(dir, 'asks', `${ASK.id}.json`), JSON.stringify(ASK));
  return dir;
};
const answer = (run: string) =>
  POST(new Request('http://localhost:3000/api/runs/x/answer', { method: 'POST', headers: { host: 'localhost:3000', 'content-type': 'application/json', cookie: `lamproom_key=${apiKey()}` }, body: JSON.stringify({ id: ASK.id, answers: { note: 'y' } }) }), { params: Promise.resolve({ run }) });

test('an ask Slack answered first: the 409 names Slack', async () => {
  const dir = waiting(RUN);
  writeFileSync(join(dir, 'answers', `${ASK.id}.json`), JSON.stringify({ note: 'x' }));
  const at = new Date().toISOString();
  writeFileSync(join(data, 'escalations.json'), JSON.stringify({ asks: { [`${RUN}/${ASK.id}`]: { project: 'p', channel: '#c', ask: ASK, triedAt: at, closed: { by: 'Slack', at, painted: true } } }, budget: {}, problems: {} }));
  const res = await answer(RUN);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'Already answered in Slack.' });
});

test("an answer that can't be written is a 500 that says why, not an empty one", async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  waiting('2026-11-15T11-00-00-delivery', false); // no answers/ folder, so the write fails
  const res = await answer('2026-11-15T11-00-00-delivery');
  assert.equal(res.status, 500);
  assert.match(((await res.json()) as { error: string }).error, /^ENOENT: .*answers/);
  assert.equal(logged.mock.callCount(), 1); // the server's log still gets the error
});
