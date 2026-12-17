import assert from 'node:assert/strict';
import test from 'node:test';
import type { StatusId, TaskType } from '../../packages/core/src/board.ts';
import { TASK_ID } from '../../packages/adapters/src/workspace/worktree.ts';
import type { TaskRow } from './api.ts';
import { countedKids, DISPATCH_MS, effectiveFilters, flowFix, flowReady, readyStrip, groupColumn, indexTasks, kidsWord, passAfter, pickups, prUrl, readyLine, RETRY_MS, runLine, taskText, workspaceIdOf } from './board-model.ts';

const t = (key: string, type: TaskType, status: StatusId, parent?: string): TaskRow => ({
  projectId: 'p',
  sourceId: 'md',
  importKey: key,
  title: key,
  body: null,
  labels: [],
  assignees: [],
  extras: {},
  type,
  parentKey: parent ?? null,
  status,
  acceptance: [],
  nonGoals: [],
  hint: { titleSlug: key },
  importedAt: '',
  updatedAt: '',
  workspace: null,
  run: null,
  pr: null,
  held: null,
});

const ix = indexTasks([
  t('e1', 'epic', 'backlog'),
  t('s1', 'story', 'backlog', 'e1'),
  t('a', 'task', 'backlog', 's1'),
  t('b', 'task', 'ready-for-agent', 's1'),
  t('s2', 'story', 'backlog', 'e1'),
  t('e2', 'epic', 'backlog'),
  t('s3', 'story', 'backlog', 'e2'),
  t('c', 'task', 'backlog', 's3'),
  t('x', 'task', 'backlog'),
]);

test('backlog groups epic → story → task, then loose cards; all folded at first', () => {
  const g = groupColumn('backlog', ix, { type: 'all', epic: '' }, new Set());
  assert.deepEqual(g.epics.map((e) => e.head.importKey), ['e1', 'e2']);
  assert.deepEqual(g.epics[0]!.stories.map((s) => s.head.importKey), ['s1']);
  assert.deepEqual(g.epics[0]!.cards.map((c) => c.importKey), ['s2']);
  assert.equal(g.epics[0]!.folded, true);
  assert.deepEqual(g.loose.map((c) => c.importKey), ['x']);
  assert.equal(g.count, 4);
});
test('an expanded key opens exactly that group in that column', () => {
  const g = groupColumn('backlog', ix, { type: 'all', epic: '' }, new Set(['backlog:md:e1']));
  assert.equal(g.epics[0]!.folded, false);
  assert.equal(g.epics[1]!.folded, true);
});
test('picking an epic drops the epic level and everything outside it, the epic itself included', () => {
  const g = groupColumn('backlog', ix, { type: 'all', epic: 'md:e1' }, new Set());
  assert.deepEqual(g.epics, []);
  assert.deepEqual(g.stories.map((s) => s.head.importKey), ['s1']);
  assert.deepEqual(g.loose.map((c) => c.importKey), ['s2']);
});
test('an epic or story whose group is in this column is not also a loose card', () => {
  const g = groupColumn('in tasks', ix, { type: 'all', epic: '' }, new Set());
  assert.ok(!g.loose.some((c) => c.importKey === 'e1' || c.importKey === 's1'));
  assert.deepEqual(g.epics.map((e) => e.head.importKey), ['e1', 'e2']);
});
test('a missing or wrong-type parent leaves the card loose', () => {
  const ix2 = indexTasks([t('y', 'task', 'backlog', 'gone'), t('z', 'task', 'backlog', 'x'), t('x', 'task', 'backlog')]);
  assert.deepEqual(groupColumn('backlog', ix2, { type: 'all', epic: '' }, new Set()).loose.map((c) => c.importKey).sort(), ['x', 'y', 'z']);
});
test('a picked epic that no longer exists falls back to all epics', () => {
  assert.equal(effectiveFilters({ type: 'all', epic: 'md:gone' }, ix).epic, '');
  assert.equal(effectiveFilters({ type: 'all', epic: 'md:e1' }, ix).epic, 'md:e1');
});
test('the type filter hides other types but keeps their groups as headers', () => {
  const g = groupColumn('backlog', ix, { type: 'task', epic: '' }, new Set());
  assert.deepEqual(g.loose.map((c) => c.importKey), ['x']);
  assert.equal(g.epics[0]!.cards.length, 0);
});
test('rollup: a group counts all its children, wherever they sit', () => {
  const s1 = groupColumn('backlog', ix, { type: 'all', epic: '' }, new Set()).epics[0]!.stories[0]!;
  assert.deepEqual([s1.done, s1.total], [0, 2]);
});
test('columns follow the children, as the server does', () => {
  assert.deepEqual(
    ['e1', 's1', 's2', 'e2', 's3'].map((k) => ix.column.get(`md:${k}`)),
    ['in tasks', 'in tasks', 'backlog', 'in tasks', 'in tasks'],
  );
});
test('a cyclic or upside-down parent is ignored', () => {
  const ix3 = indexTasks([t('e', 'epic', 'backlog', 's'), t('s', 'story', 'backlog', 'e')]);
  assert.deepEqual([...ix3.kids.keys()], ['md:e']); // the story links up; the epic's own parent is ignored
});
test('the story filter keeps split stories: they show as cards inside their epic group', () => {
  const g = groupColumn('in tasks', ix, { type: 'story', epic: '' }, new Set());
  assert.deepEqual(g.epics.map((e) => e.head.importKey), ['e1', 'e2']);
  assert.deepEqual(g.epics.map((e) => e.cards.map((c) => c.importKey)), [['s1'], ['s3']]);
  assert.deepEqual(g.loose, []);
});
test('the epic filter shows an epic with no visible content as a loose card', () => {
  const g = groupColumn('in tasks', ix, { type: 'epic', epic: '' }, new Set());
  assert.deepEqual(g.epics, []);
  assert.deepEqual(g.loose.map((c) => c.importKey), ['e1', 'e2']);
});
test('in tasks with every type: an epic group per epic holding its story as a card; count is 4', () => {
  const g = groupColumn('in tasks', ix, { type: 'all', epic: '' }, new Set());
  assert.deepEqual(g.epics.map((e) => e.cards.map((c) => c.importKey)), [['s1'], ['s3']]);
  assert.equal(g.count, 4);
});
test('a picked epic counts only the tasks inside it, not the epic', () => {
  assert.equal(groupColumn('in tasks', ix, { type: 'all', epic: 'md:e1' }, new Set()).count, 1);
});
test('a picked id that exists but is not an epic falls back to all epics, and groupColumn does not throw', () => {
  assert.equal(effectiveFilters({ type: 'all', epic: 'md:x' }, ix).epic, '');
  assert.equal(groupColumn('backlog', ix, { type: 'all', epic: 'md:gone' }, new Set()).count, 4);
  assert.equal(groupColumn('backlog', ix, { type: 'all', epic: 'md:s1' }, new Set()).epics.length, 2);
});

test('an epic counts its direct tasks', () => {
  const ep = indexTasks([t('e', 'epic', 'backlog'), t('a', 'task', 'done', 'e'), t('b', 'task', 'backlog', 'e')]);
  const g = groupColumn('backlog', ep, { type: 'all', epic: '' }, new Set()).epics[0];
  assert.deepEqual([g.done, g.total], [1, 2]);
  assert.equal(kidsWord(countedKids(g.head, ep)), 'tasks');
});

test('an epic of stories says stories; a mix says items', () => {
  const only = indexTasks([t('e', 'epic', 'backlog'), t('s', 'story', 'backlog', 'e')]);
  assert.equal(kidsWord(countedKids(only.byId.get('md:e')!, only)), 'stories');
  const mix = indexTasks([t('e', 'epic', 'backlog'), t('s', 'story', 'backlog', 'e'), t('a', 'task', 'backlog', 'e')]);
  assert.equal(kidsWord(countedKids(mix.byId.get('md:e')!, mix)), 'items');
});

test('taskText writes the title, body, acceptance criteria and non-goals as markdown', () => {
  const row = { ...t('a', 'task', 'backlog'), title: 'Add login', body: 'Use the <b>old</b> form.', acceptance: ['it logs in', 'it logs out'], nonGoals: ['no SSO'] };
  assert.equal(taskText(row), '# Add login\n\nUse the <b>old</b> form.\n\n## Acceptance criteria\n\n- it logs in\n- it logs out\n\n## Non-goals\n\n- no SSO\n');
});

test('taskText leaves out a section that is empty', () => {
  assert.equal(taskText({ ...t('a', 'task', 'backlog'), title: 'Only a title', body: '  \n' }), '# Only a title\n');
  const noGoals = taskText({ ...t('a', 'task', 'backlog'), title: 'T', acceptance: ['x'] });
  assert.ok(noGoals.includes('## Acceptance criteria') && !noGoals.includes('Non-goals') && !noGoals.includes('\n\n\n'));
});

test('workspaceIdOf always matches the workspace id rule, at most 40 characters', () => {
  const key = (k: string) => workspaceIdOf({ ...t(k, 'task', 'backlog'), importKey: k });
  assert.match(key('feat.login v2'), /^feat-login-v2-[0-9a-z]{1,7}$/);
  assert.equal(key('PROJ-123'), 'PROJ-123');
  assert.match(key('-leading'), /^leading-[0-9a-z]{1,7}$/);
  assert.match(key('._x'), /^x-[0-9a-z]{1,7}$/);
  assert.match(key('x'.repeat(100)), /^x+-[0-9a-z]{1,7}$/);
  assert.equal(key('x'.repeat(100)).length, 40, 'a cut key keeps as much of itself as fits');
  for (const k of ['feat.login v2', '-leading', '!!!', '...', '', 'é', '---', '_1', 'a'.repeat(100), '#'.repeat(100), '-' + 'a'.repeat(100), 'a'.repeat(41), `${'a'.repeat(38)}..`]) {
    const id = key(k);
    assert.match(id, TASK_ID, JSON.stringify(k));
    assert.ok(id.length <= 40, JSON.stringify(k));
  }
});

test('keys that clean or cut to the same text get different workspaces; a key that is already an id stays as it is', () => {
  const key = (k: string) => workspaceIdOf({ ...t(k, 'task', 'backlog'), importKey: k });
  assert.equal(key('feat-login'), 'feat-login');
  assert.notEqual(key('feat.login'), key('feat-login'));
  assert.notEqual(key('feat.login'), key('feat login'));
  const [a, b] = [`${'k'.repeat(40)}${'a'.repeat(10)}`, `${'k'.repeat(40)}${'b'.repeat(10)}`];
  assert.notEqual(key(a), key(b), 'two 50-character keys that share their first 40');
  assert.equal(key('x'.repeat(40)), 'x'.repeat(40), 'a clean key of 40 characters is its own id');
  assert.equal(key('PROJ_7-b'), 'PROJ_7-b');
  assert.equal(key('feat.login'), key('feat.login'), 'the same key always gives the same id');
  for (const k of ['feat.login', 'feat login', a, b]) assert.match(key(k), TASK_ID, k);
});

test('a key of only symbols gets a fallback that still matches, and different keys get different ones', () => {
  const key = (k: string) => workspaceIdOf({ ...t(k, 'task', 'backlog'), importKey: k });
  assert.match(key('!!!'), /^task-/);
  assert.notEqual(key('!!!'), key('???'));
  assert.equal(key('!!!'), key('!!!'));
});

test('runLine: a live run links to the run; a done one to Land; failed and dismissed to the run; closed cards show nothing', () => {
  const repo = '/home/me/my repo';
  const row = (runStatus?: TaskRow['runStatus'], status: StatusId = 'in progress'): TaskRow => ({ ...t('a', 'task', status), workspace: 'ws-1', run: '2026-12-09T10-00-00', ...(runStatus && { runStatus }) });
  const run = '/runs?run=2026-12-09T10-00-00';
  assert.deepEqual(runLine(row('running'), repo), { text: 'run running', href: run });
  assert.deepEqual(runLine(row('waiting'), repo), { text: 'run waiting on you', href: run });
  assert.deepEqual(runLine(row('failed', 'ready-for-human'), repo), { text: 'run failed', href: run });
  assert.deepEqual(runLine(row('dismissed', 'ready-for-human'), repo), { text: 'run dismissed', href: run });
  assert.deepEqual(runLine(row('done', 'ready-for-human'), repo), { text: 'run done: land it', href: '/workspaces/land?folder=%2Fhome%2Fme%2Fmy%20repo&id=ws-1' });
  assert.equal(runLine(row('done', 'done'), repo), undefined);
  assert.equal(runLine(row('failed', 'wontfix'), repo), undefined);
  assert.equal(runLine(t('a', 'task', 'backlog'), repo), undefined);
  assert.equal(runLine({ ...t('a', 'task', 'backlog'), run: 'r' }, repo), undefined); // no runStatus: the run folder is gone
  for (const [s, text] of [['starting', 'run starting'], ['queued', 'run queued'], ['paused', 'run paused']] as const) assert.deepEqual(runLine(row(s), repo), { text, href: run });
  // done with no workspace (a run started in the repo folder): nothing to land, so the line links to the run
  assert.deepEqual(runLine({ ...row('done', 'ready-for-human'), workspace: null }, repo), { text: 'run done: land it', href: run });
});

test('prUrl: only an https address is a link; stored data with any other scheme, or none, is not', () => {
  const pr = (v: string | null): TaskRow => ({ ...t('a', 'task', 'done'), pr: v });
  assert.equal(prUrl(pr('https://github.com/o/r/pull/7')), 'https://github.com/o/r/pull/7');
  assert.equal(prUrl(pr(null)), undefined);
  for (const bad of ['javascript:alert(1)', 'http://github.com/o/r/pull/7', 'data:text/html,x', 'HTTPS//x', ' https://x.com', '', 'https://']) assert.equal(prUrl(pr(bad)), undefined, bad);
});

test('flowReady: a flow the library holds and passes is ready; none, one gone, or one that fails the check says why', () => {
  const lib = [{ name: 'delivery', errors: 0, needsCheckCommand: false }, { name: 'sdlc', errors: 2, needsCheckCommand: false }, { name: 'feature', errors: 0, needsCheckCommand: true }];
  assert.deepEqual(flowReady('delivery', lib, null), { ok: true, flow: 'delivery' });
  assert.deepEqual(flowReady('delivery', undefined, null), { ok: true, flow: 'delivery' }); // library still loading: trust the project
  assert.deepEqual(flowReady(null, lib, null), { ok: false, why: 'this project has no flow', fix: 'pick' });
  assert.deepEqual(flowReady('old', lib, null), { ok: false, why: 'its flow, old, isn’t in the flow library', fix: 'pick' });
  assert.deepEqual(flowReady('sdlc', lib, null), { ok: false, why: 'its flow, sdlc, doesn’t pass the flow check', fix: 'designer', flow: 'sdlc' });
  assert.deepEqual(flowReady('feature', lib, null), { ok: false, why: 'its flow, feature, runs the project’s check command, and none is set', fix: 'check' });
  assert.deepEqual(flowReady('feature', lib, 'pnpm test'), { ok: true, flow: 'feature' });
  assert.deepEqual(flowFix({ ok: false, why: '', fix: 'designer', flow: 'sdlc' }, 'todo'), { href: '/flows?flow=sdlc', text: 'Fix in the designer' });
  assert.deepEqual(flowFix({ ok: false, why: '', fix: 'check' }, 'todo'), { href: '/p/todo/settings', text: 'Set a check command' });
  assert.deepEqual(flowFix({ ok: false, why: '', fix: 'pick' }, 'todo'), { href: '/p/todo/settings', text: 'Pick a flow' });
});

test('readyLine: a ready task waits for Start; no flow or a container says it won’t run', () => {
  const ok = { ok: true, flow: 'delivery' } as const;
  assert.deepEqual(readyLine('task', ok), { wants: false, text: 'Waits for Start · runs delivery', fix: 'start' });
  assert.deepEqual(readyLine('bug', { ok: false, why: 'this project has no flow', fix: 'pick' }), { wants: true, text: 'Won’t run: this project has no flow', fix: 'flow' });
  assert.deepEqual(readyLine('story', ok), { wants: true, text: 'Won’t run: a story runs no flow yet. Split it into tasks', fix: undefined });
  assert.deepEqual(readyLine('task', ok, 'auto'), { wants: false, text: 'Starts by itself · runs delivery', fix: 'start' });
  assert.deepEqual(readyLine('task', ok, 'full', 'Docker is not running'), { wants: true, text: 'Held: Docker is not running', fix: 'start' });
});

test('readyStrip: one line when tasks and bugs share a flow or a reason, a line per type when they differ', () => {
  const ok = (flow: string) => ({ ok: true, flow }) as const;
  const none = { ok: false, why: 'this project has no flow', fix: 'pick' } as const;
  assert.deepEqual(readyStrip(ok('delivery'), ok('delivery')), { ok: true, runs: [{ who: 'tasks and bugs', flow: 'delivery' }] });
  assert.deepEqual(readyStrip(ok('feature'), ok('bugfix')), { ok: true, runs: [{ who: 'tasks', flow: 'feature' }, { who: 'bugs', flow: 'bugfix' }] });
  assert.deepEqual(readyStrip(none, none), { ok: false, problems: [{ text: 'Nothing in ready-for-agent can run: this project has no flow', ready: none }] });
  const check = { ok: false, why: 'its flow, bugfix, runs the project’s check command, and none is set', fix: 'check' } as const;
  assert.deepEqual(readyStrip(ok('feature'), check), { ok: false, problems: [{ text: 'Bugs won’t run: its flow, bugfix, runs the project’s check command, and none is set', ready: check }] });
  const both = readyStrip(none, check);
  assert.deepEqual(both.ok ? [] : both.problems.map((x) => x.text.split(':')[0]), ['Tasks won’t run', 'Bugs won’t run']);
});

test('pickups: the longest waiting cards that run, as many as are free; a held card counts down to its retry', () => {
  const at = (key: string, updatedAt: string, held: string | null = null, type: TaskType = 'task') => ({ ...t(key, type, 'ready-for-agent'), updatedAt, held });
  const rows = [at('C', '2026-01-03'), at('A', '2026-01-01'), at('S', '2026-01-00', null, 'story'), at('H', '2026-01-02', 'Docker down'), at('B', '2026-01-02')];
  const got = pickups(rows, 2, (r) => r.type !== 'story');
  assert.deepEqual([...got], [['md:A', 0], ['md:H', Date.parse('2026-01-02') + RETRY_MS], ['md:B', 0]]);
  assert.equal(pickups(rows, 0, () => true).size, 1); // only the held card
  assert.equal(passAfter(0), DISPATCH_MS);
  assert.equal(passAfter(DISPATCH_MS - 1), DISPATCH_MS);
  assert.equal(passAfter(DISPATCH_MS), 2 * DISPATCH_MS);
});
