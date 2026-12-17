import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTask, moveTask, openDb, upsertTask } from '../../../packages/cli/src/storage.ts';
import { writeReadyStart } from '../../../packages/cli/src/ready-starts.ts';
import { writeTypeFlows } from '../../../packages/cli/src/type-flows.ts';
import type { StartInput } from '../../../packages/cli/src/flow-start.ts';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-dispatch-')));
process.env.LAMPROOM_DATA_DIR = data;
process.env.LAMPROOM_RUNS_DIR = join(data, 'runs');
const { dispatchPass } = await import('./dispatch.ts');
const { RETRY_MS } = await import('../../projects/board-model.ts');

const repo = join(data, 'repo');
mkdirSync(join(repo, '.git'), { recursive: true });
writeFileSync(join(data, 'projects.json'), JSON.stringify([
  { id: 'p1', slug: 'repo', name: 'repo', repoPath: repo, defaultFlow: 'delivery' },
  { id: 'p2', slug: 'other', name: 'other', repoPath: repo, defaultFlow: 'delivery' },
]));
const db = openDb(join(data, 'lamproom.db'));
const ready = async (project: string, key: string, type: 'task' | 'bug' | 'story' = 'task') => {
  upsertTask(db, project, 's', { importKey: key, title: `Title ${key}`, type, _hint: { titleSlug: key } }, new Date());
  moveTask(db, project, 's', key, 'ready-for-agent');
  await new Promise((r) => setTimeout(r, 5)); // moved in this order, a few ms apart
};
const started: StartInput[] = [];
// a run that is going: this process is its host, so the next pass doesn't settle its card
const ok = async (i: StartInput) => {
  started.push(i);
  const name = `run-${started.length}`;
  mkdirSync(join(data, 'runs', name), { recursive: true });
  writeFileSync(join(data, 'runs', name, 'flow.json'), '{}');
  writeFileSync(join(data, 'runs', name, 'host.json'), JSON.stringify({ pid: process.pid }));
  writeFileSync(join(data, 'runs', name, 'state.json'), JSON.stringify({ status: 'running', runs: [], steps: {} }));
  return { ok: true as const, name };
};

test('a pass starts the longest-waiting tasks and bugs of a project that starts by itself, up to its cap', async () => {
  writeReadyStart(db, 'p1', { auto: true, cap: 2 });
  writeTypeFlows(db, 'p1', { bug: 'bugfix' });
  await ready('p1', 'first');
  await ready('p1', 'a-story', 'story');
  await ready('p1', 'second', 'bug');
  await ready('p1', 'third');
  await ready('p2', 'waits'); // p2 has no row: its cards wait for Start
  await dispatchPass(db, data, ok, Date.now(), () => {});
  assert.deepEqual(started.map((i) => [i.flow, i.workspace, i.folder]), [['delivery', 'first', repo], ['bugfix', 'second', repo]]);
  assert.match(started[0].task, /^# Title first\n/);
  assert.deepEqual(['first', 'second', 'third', 'a-story'].map((k) => getTask(db, 'p1', 's', k)?.status), ['in progress', 'in progress', 'ready-for-agent', 'ready-for-agent']);
  assert.equal(getTask(db, 'p2', 's', 'waits')?.status, 'ready-for-agent');
  await dispatchPass(db, data, ok, Date.now(), () => {});
  assert.equal(started.length, 2, 'the cap is full while both runs go');
});

test('a refused start puts the card back, held with the reason, and it is tried again only after RETRY_MS', async () => {
  writeReadyStart(db, 'p1', { cap: 5 });
  const refuse = async () => ({ ok: false as const, error: 'Docker is not running' });
  await dispatchPass(db, data, refuse, Date.now(), () => {});
  const held = getTask(db, 'p1', 's', 'third');
  assert.deepEqual([held?.status, held?.held], ['ready-for-agent', 'Docker is not running']);
  const before = started.length;
  await dispatchPass(db, data, ok, Date.now(), () => {});
  assert.equal(started.length, before, 'too soon to try again');
  await dispatchPass(db, data, ok, Date.now() + RETRY_MS + 1000, () => {});
  assert.equal(getTask(db, 'p1', 's', 'third')?.status, 'in progress');
  assert.equal(getTask(db, 'p1', 's', 'third')?.held, null);
});
