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

test('an ask Slack answered first: the 409 names Slack', async () => {
  const dir = join(data, 'runs', RUN);
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(join(dir, 'answers'), { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: data, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} }, artifactsDir: join(data, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  writeFileSync(join(dir, 'asks', `${ASK.id}.json`), JSON.stringify(ASK));
  writeFileSync(join(dir, 'answers', `${ASK.id}.json`), JSON.stringify({ note: 'x' }));
  const at = new Date().toISOString();
  writeFileSync(join(data, 'escalations.json'), JSON.stringify({ asks: { [`${RUN}/${ASK.id}`]: { project: 'p', channel: '#c', ask: ASK, triedAt: at, closed: { by: 'Slack', at, painted: true } } }, budget: {}, problems: {} }));
  const res = await POST(new Request('http://localhost:3000/api/runs/x/answer', { method: 'POST', headers: { host: 'localhost:3000', 'content-type': 'application/json', cookie: `lamproom_key=${apiKey()}` }, body: JSON.stringify({ id: ASK.id, answers: { note: 'y' } }) }), { params: Promise.resolve({ run: RUN }) });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'Already answered in Slack.' });
});
