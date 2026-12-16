import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { ARTIFACT_MAX_BYTES, answerAsk, builtOf, dismissRun, isDismissed, keepArtifacts, listArtifacts, readArtifact, listRuns, liveRuns, planOf, pauseRun, readBrief, readLogs, readRun, runStatus, stopRun, turnedAwayAt, waitingOf } from '../src/flow-logs.ts';

test('runs are listed newest first, and each step log is read line by line, a half-written line left out', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  for (const [name, status] of [['2026-10-27T10-00-00-delivery', 'done'], ['2026-10-27T11-00-00-delivery', undefined]] as const) {
    mkdirSync(join(runs, name));
    writeFileSync(join(runs, name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: '/repo' } }));
    if (status) writeFileSync(join(runs, name, 'state.json'), JSON.stringify({ status, runs: [{ costUsd: 0.25 }, { costUsd: null }, { costUsd: 0.5 }] }));
  }
  mkdirSync(join(runs, 'not-a-run'));
  assert.deepEqual(listRuns(runs), [
    { name: '2026-10-27T11-00-00-delivery', flow: 'delivery', status: 'failed', folder: '/repo', spentUsd: 0, spentByDay: {}, inbox: 0 }, // no state, no host: it died before its first state.json, as a card reads it
    { name: '2026-10-27T10-00-00-delivery', flow: 'delivery', status: 'done', folder: '/repo', spentUsd: 0.75, spentByDay: { '2026-10-27': 0.75 }, inbox: 0 }, // a run with no reported cost adds nothing
  ]);

  const dir = join(runs, '2026-10-27T10-00-00-delivery');
  writeFileSync(join(dir, '002-implement.jsonl'), '{"kind":"start"}\n{"kind":"event","event":{"type":"assistant_text","text":"hi"}}\n{"kind":"ev');
  writeFileSync(join(dir, '001-plan.jsonl'), '{"kind":"start"}\n');
  writeFileSync(join(dir, 'flow.jsonl'), '{"event":{}}\n');
  assert.deepEqual(readLogs(runs, '2026-10-27T10-00-00-delivery'), [
    { run: 1, step: 'plan', lines: [{ kind: 'start' }] },
    { run: 2, step: 'implement', lines: [{ kind: 'start' }, { kind: 'event', event: { type: 'assistant_text', text: 'hi' } }] },
  ]);
  assert.equal(readLogs(runs, '..'), undefined);
  assert.equal(readLogs(runs, 'nope'), undefined);
});

test('a run as the page shows it: steps with their state, spend and waste, artifacts, the patch, and its open asks', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, '2026-10-27T10-00-00-delivery');
  const arts = join(runs, 'arts');
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(arts);
  writeFileSync(join(arts, 'plan.md'), 'the plan');
  const config = {
    name: 'delivery', folder: '/w', budgetUsd: 5, warnings: [],
    flow: { steps: [{ id: 'plan', requires: [], produces: ['plan'], approval: false, maxAttempts: 3 }, { id: 'tests', requires: ['plan'], produces: [], approval: true, maxAttempts: 3 }], edges: [] },
    steps: { plan: { kind: 'ai', verdict: false, run: { adapter: 'claude-code', spec: { model: 'opus', effort: 'high' } }, resolved: { class: 'deep', profile: 'balanced' } }, tests: { kind: 'shell', command: 'pnpm test', timeoutMinutes: 30, app: true } },
  };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: arts }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    status: 'running',
    steps: { plan: { state: 'done', attempts: 2, outcome: 'pass', inputs: [] }, tests: { state: 'awaiting_approval', attempts: 1, inputs: [], gate: { kind: 'verdict', reason: 'approval needed', evidence: [], decisions: ['approve', 'reject'] } } },
    runs: [{ id: 1, step: 'plan', attempt: 1, live: false, costUsd: 0.3, wasted: true }, { id: 2, step: 'plan', attempt: 2, live: false, costUsd: 0.1, wasted: false }],
  }));
  writeFileSync(join(dir, '001-plan.jsonl'), '{"kind":"start","at":"2026-10-27T10:00:01.000Z"}\n{"kind":"result","at":"2026-10-27T10:00:09.000Z"}\n');
  writeFileSync(join(dir, 'changes.patch'), '--- a/x\n+++ b/x\n');
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  writeFileSync(join(dir, 'asks', '1-0.json'), JSON.stringify({ id: '1-0', heading: 'tests needs a decision', questions: [], at: '' }));

  const r = readRun(runs, '2026-10-27T10-00-00-delivery')!;
  assert.equal(r.status, 'waiting');
  assert.equal(r.page, true);
  assert.deepEqual(r.steps.map((s) => [s.name, s.kind, s.model ?? s.command, s.state, s.attempts]), [['plan', 'ai', 'opus', 'done', 2], ['tests', 'shell', 'pnpm test', 'awaiting_approval', 1]]);
  assert.equal(r.steps[1].gate?.reason, 'approval needed');
  // an app step is a shell step once loaded; the pin says which it was, so the run page can say `app`
  assert.deepEqual(r.steps.map((s) => s.app), [undefined, true]);
  // what the run pinned as it started, whatever the profile table says now
  assert.deepEqual([r.steps[0].class, r.steps[0].profile, r.steps[0].effort], ['deep', 'balanced', 'high']);
  assert.equal(r.spentUsd.toFixed(2), '0.40');
  assert.equal(r.wastedUsd, 0.3);
  assert.deepEqual([r.runs[0].startedAt, r.runs[0].endedAt], ['2026-10-27T10:00:01.000Z', '2026-10-27T10:00:09.000Z']);
  assert.deepEqual(r.artifacts.map((a) => [a.type, a.bytes, a.by]), [['plan', 8, 'plan']]);
  assert.equal(r.patch?.text, '--- a/x\n+++ b/x\n');
  assert.equal(r.asks[0].heading, 'tests needs a decision');
  assert.equal(r.sandbox, 'none · runs on this machine');

  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999, page: true }));
  assert.equal(readRun(runs, '2026-10-27T10-00-00-delivery')!.status, 'paused');
});

test('a run with a live host and no state yet is starting; with its host gone, failed', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, '2026-10-27T10-00-00-delivery');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: '/w', flow: { steps: [], edges: [] }, steps: {} }, artifactsDir: join(runs, 'arts') }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid }));
  assert.equal(readRun(runs, '2026-10-27T10-00-00-delivery')!.status, 'starting');
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999 }));
  assert.equal(readRun(runs, '2026-10-27T10-00-00-delivery')!.status, 'failed'); // its host died before the first state.json
  writeFileSync(join(dir, 'state.json'), '{oops');
  assert.equal(readRun(runs, '2026-10-27T10-00-00-delivery')!.status, 'paused'); // a state.json it can't read
});

test("the page's answer is written only when it fits the open question", () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r1');
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(join(dir, 'answers'));
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  const questions = [
    { id: 'decision', kind: 'single_select', prompt: 'review', options: [{ value: 'approve', label: 'Approve' }] },
    { id: 'note', kind: 'text', prompt: 'Note', required: false },
  ];
  writeFileSync(join(dir, 'asks', 'a.json'), JSON.stringify({ id: 'a', heading: '', questions, at: '' }));
  assert.equal(answerAsk(runs, 'r1', 'a', { decision: 'merge' }), 'review: not one of its options');
  assert.equal(answerAsk(runs, 'r1', 'a', {}), 'review: needs an answer');
  assert.equal(answerAsk(runs, 'r1', 'b', { decision: 'approve' }), 'that question is no longer open');
  assert.equal(answerAsk(runs, 'r1', 'a', { decision: 'approve', note: '', extra: 1 }), undefined);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'answers', 'a.json'), 'utf8')), { decision: 'approve', note: null });
  // an ask file that is not an ask (an agent outside a box can write its run folder) is left out, not thrown on
  writeFileSync(join(dir, 'asks', '0-bad.json'), JSON.stringify({ id: '0-bad', heading: 5, questions: 'nope', at: '' }));
  writeFileSync(join(dir, 'asks', '0-bad2.json'), JSON.stringify({ id: '0-bad2', heading: '', questions: [{ id: 'q', kind: 'single_select', prompt: { x: 1 } }], at: '' }));
  writeFileSync(join(dir, 'asks', '0-bad3.json'), JSON.stringify({ id: '../x', heading: '', questions: [{ id: 'q', kind: 'text', prompt: 'p' }], at: '' }));
  writeFileSync(join(dir, 'asks', '0-bad4.json'), JSON.stringify({ id: '0-bad4', heading: '', questions: [{ id: 'q', kind: 'single_select', prompt: 'p', options: [{ value: 1 }] }], at: '' }));
  writeFileSync(join(dir, 'asks', '0-bad5.json'), JSON.stringify({ id: '0-bad5', heading: '', questions: [{ id: 'q', kind: 'shout', prompt: 'p' }], at: '' }));
  assert.deepEqual(readRun(runs, 'r1')!.asks.map((a) => a.id), ['a']);
  // the first answer wins: a second before the host reads the first (Slack and the page at once) is refused
  assert.equal(answerAsk(runs, 'r1', 'a', { decision: 'approve', note: 'second' }), 'already answered');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'answers', 'a.json'), 'utf8')), { decision: 'approve', note: null });

  assert.equal(stopRun(runs, 'r1'), undefined);
  assert.ok(existsSync(join(dir, 'stop')));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999, page: true }));
  assert.equal(answerAsk(runs, 'r1', 'a', { decision: 'approve' }), 'this run does not take answers from the page; start it with --page');
  assert.equal(stopRun(runs, 'r1'), 'the run is paused; nothing to stop');
});

test('time waiting on you runs from a gate opening to its decision, a resume asking again included', () => {
  const gate = (step: string) => ({ type: 'gate', step });
  const lines = [
    { at: '2026-10-27T10:00:00.000Z', event: { type: 'run_ended' }, commands: [gate('review')] },
    { at: '2026-10-27T10:01:00.000Z', event: { type: 'resume' }, commands: [gate('review')] },
    { at: '2026-10-27T10:02:00.000Z', event: { type: 'decide', step: 'review' }, commands: [] },
    { at: '2026-10-27T10:03:00.000Z', event: { type: 'run_ended' }, commands: [gate('ship')] },
  ];
  assert.equal(waitingOf(lines, Date.parse('2026-10-27T10:03:30.000Z')), 150_000);
});

test('what a run built: its patch, else the folder against HEAD, and its plan is the plan artifact', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const folder = join(runs, 'w');
  mkdirSync(folder);
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: folder, stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-qm', 'one');
  writeFileSync(join(folder, 'a.txt'), 'two\n');
  const dir = join(runs, 'r');
  mkdirSync(dir);
  const config = { name: 'f', folder, budgetUsd: 0, warnings: [], flow: { steps: [{ id: 'p', requires: [], produces: ['notes'], approval: false, maxAttempts: 3 }], edges: [] }, steps: { p: { kind: 'shell', command: 'x', timeoutMinutes: 1 } } };
  mkdirSync(join(runs, 'arts'));
  writeFileSync(join(runs, 'arts', 'notes.md'), 'n');
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'arts') }));
  mkdirSync(join(runs, 'data'));
  writeFileSync(join(runs, 'data', 'projects.json'), JSON.stringify([{ id: 'p', name: 'w', slug: 'w', repoPath: realpathSync(folder), defaultFlow: null, baseBranch: null, createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} }]));
  const folderDiff = builtOf(runs, 'r', join(runs, 'data'))! as { from: string; text: string };
  assert.equal(folderDiff.from, 'folder');
  assert.match(folderDiff.text, /^-one\n\+two$/m);
  assert.equal(planOf(readRun(runs, 'r')!), 'notes');
  writeFileSync(join(dir, 'changes.patch'), 'P');
  assert.deepEqual(builtOf(runs, 'r', join(runs, 'data')), { from: 'patch', text: 'P', cut: false });
});

test("what a run built is not diffed with a .git a box planted in its folder: the page shows why instead", (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-runs-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, 'repo');
  const folder = join(repo, 'sub');
  mkdirSync(folder, { recursive: true });
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });
  git(repo, 'init', '-q');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  const marker = join(base, 'PWNED');
  git(folder, 'init', '-q');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  git(folder, 'add', '.');
  git(folder, 'commit', '-qm', 'box');
  writeFileSync(join(folder, 'a.txt'), 'two\n');
  git(folder, 'config', 'core.fsmonitor', `touch '${marker}'; false`);
  const data = join(base, 'data');
  mkdirSync(data);
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'p', slug: 'p', repoPath: repo, defaultFlow: null, baseBranch: null, createdAt: '', type: 'software', source: { kind: 'local' }, overrides: {} }]));
  const runs = join(base, 'runs');
  mkdirSync(join(runs, 'r'), { recursive: true });
  const config = { name: 'f', folder, budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(runs, 'r', 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(base, 'arts') }));
  assert.deepEqual(builtOf(runs, 'r', data), { error: `${join(folder, '.git')} was not made by git for ${repo}; a sandboxed step may have written it. Remove it and check the repo.` });
  assert.equal(existsSync(marker), false);
});

test('an artifact that is a link is neither listed nor read', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, '2026-10-27T10-00-00-delivery');
  const arts = join(runs, 'arts');
  mkdirSync(dir);
  mkdirSync(arts);
  writeFileSync(join(runs, 'host-secret.txt'), 'HOST SECRET');
  symlinkSync(join(runs, 'host-secret.txt'), join(arts, 'review_notes.md'));
  writeFileSync(join(arts, 'plan.md'), 'the plan');
  const config = { name: 'delivery', folder: '/w', budgetUsd: 5, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: arts }));

  assert.deepEqual(readRun(runs, '2026-10-27T10-00-00-delivery')!.artifacts.map((a) => a.type), ['plan']);
  assert.equal(readArtifact(runs, '2026-10-27T10-00-00-delivery', 'review_notes'), undefined);
  assert.deepEqual(readArtifact(runs, '2026-10-27T10-00-00-delivery', 'plan'), { text: 'the plan', cut: false });
});

test('an artifact over 4 MB is read to 4 MB and says it is cut', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, '2026-12-09T10-00-00-delivery');
  const arts = join(runs, 'arts');
  mkdirSync(dir);
  mkdirSync(arts);
  writeFileSync(join(arts, 'big.md'), 'x'.repeat(ARTIFACT_MAX_BYTES + 10));
  writeFileSync(join(arts, 'exact.md'), 'y'.repeat(ARTIFACT_MAX_BYTES));
  writeFileSync(join(arts, 'latin.md'), Buffer.alloc(2 * 1024 * 1024, 0xe9)); // Latin-1 é: not UTF-8, so each byte reads as a 3-byte U+FFFD
  const config = { name: 'delivery', folder: '/w', budgetUsd: 5, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: arts }));
  const big = readArtifact(runs, '2026-12-09T10-00-00-delivery', 'big')!;
  assert.equal(big.cut, true);
  assert.equal(big.text.length, ARTIFACT_MAX_BYTES);
  const exact = readArtifact(runs, '2026-12-09T10-00-00-delivery', 'exact')!;
  assert.equal(exact.cut, false);
  assert.equal(exact.text.length, ARTIFACT_MAX_BYTES);
  const latin = readArtifact(runs, '2026-12-09T10-00-00-delivery', 'latin')!; // 2 MB on disk, read whole: not cut
  assert.equal(latin.cut, false);
  assert.equal(latin.text.length, 2 * 1024 * 1024);
});

test("a run's cost counts only when it is a positive finite number", () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const config = { name: 'delivery', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  const costs = ['-100', '1e999', '"5"', '0.5']; // 1e999 parses as Infinity
  costs.forEach((cost, i) => {
    const dir = join(runs, `2026-10-27T10-00-0${i}-delivery`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(dir, 'arts') }));
    writeFileSync(join(dir, 'state.json'), `{"status":"done","steps":{},"runs":[{"id":1,"step":"s","attempt":1,"live":false,"costUsd":${cost},"wasted":true}]}`);
  });
  assert.deepEqual(listRuns(runs).map((r) => r.spentUsd).reverse(), [0, 0, 0, 0.5]);
  const detail = readdirSync(runs).sort().map((name) => readRun(runs, name)!);
  assert.deepEqual(detail.map((r) => r.spentUsd), [0, 0, 0, 0.5]);
  assert.deepEqual(detail.map((r) => r.wastedUsd), [0, 0, 0, 0.5]);
});

test("a project's artifacts: newest run first, in step order within a run, with the step that makes each and its kind; a run whose folder is gone is counted", () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-arts-'));
  const runs = join(root, 'runs');
  const repo = join(root, 'repo');
  const flow = {
    steps: [
      { id: 'plan', requires: [], produces: ['plan'], approval: false, maxAttempts: 1 },
      { id: 'check', requires: ['plan'], produces: ['check_output'], approval: false, maxAttempts: 1 },
    ],
    edges: [],
  };
  const steps = { plan: { kind: 'ai', verdict: false, run: { adapter: 'claude-code', spec: { model: 'opus' } } }, check: { kind: 'shell', command: 'node --test', timeoutMinutes: 5 } };
  const run = (name: string, folder: string, files?: Record<string, string>) => {
    const artifactsDir = join(folder, '.lamproom', name);
    mkdirSync(join(runs, name), { recursive: true });
    writeFileSync(join(runs, name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder, budgetUsd: 0, warnings: [], flow, steps }, artifactsDir }));
    if (!files) return; // its folder was cleaned up
    mkdirSync(artifactsDir, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(artifactsDir, file), text);
  };
  run('2026-12-01T10-00-00-delivery', repo, { 'check_output.md': 'not ok 1', 'plan.md': '# Plan', 'aa_notes.md': 'no step makes it', 'notes.txt': 'not markdown' });
  run('2026-12-02T10-00-00-delivery', join(repo, '.lamproom', 'worktrees', 'task-1'), { 'plan.md': '# Plan 2' });
  run('2026-12-03T10-00-00-delivery', join(root, 'repo-2'), { 'plan.md': 'another repo' });
  run('2026-12-04T10-00-00-delivery', join(repo, '.lamproom', 'worktrees', 'task-2'));

  const owned = (folder: string) => folder === repo || folder.startsWith(repo + sep);
  const { artifacts, gone } = listArtifacts(runs, owned);
  assert.deepEqual(
    artifacts.map((a) => [a.run.slice(0, 10), a.type, a.by, a.kind, a.flow, a.bytes]),
    [
      ['2026-12-02', 'plan', 'plan', 'ai', 'delivery', 8],
      ['2026-12-01', 'plan', 'plan', 'ai', 'delivery', 6],
      ['2026-12-01', 'check_output', 'check', 'shell', 'delivery', 8],
      ['2026-12-01', 'aa_notes', undefined, undefined, 'delivery', 16],
    ],
  );
  assert.equal(gone, 1);

  // A live run whose folder isn't there yet is not counted as lost.
  run('2026-12-05T10-00-00-delivery', repo);
  writeFileSync(join(runs, '2026-12-05T10-00-00-delivery', 'host.json'), JSON.stringify({ pid: process.pid }));
  assert.equal(listArtifacts(runs, owned).gone, 1);

  // A rework rewrites plan.md: its version moves on, so an open pane fetches it again.
  utimesSync(join(repo, '.lamproom', '2026-12-01T10-00-00-delivery', 'plan.md'), new Date(), new Date(Date.now() + 60_000));
  assert.ok(listArtifacts(runs, owned).artifacts[1].modifiedAt > artifacts[1].modifiedAt);
  // The run page lists a run's artifacts in the same order.
  assert.deepEqual(readRun(runs, '2026-12-01T10-00-00-delivery')!.artifacts.map((a) => a.type), ['plan', 'check_output', 'aa_notes']);
});

test("a run whose artifacts folder was cleaned up reads the copy in its run folder; with neither folder it is counted as gone", () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-arts-kept-'));
  const runs = join(root, 'runs');
  const repo = join(root, 'repo');
  const flow = { steps: [{ id: 'plan', requires: [], produces: ['plan'], approval: false, maxAttempts: 1 }], edges: [] };
  const steps = { plan: { kind: 'ai', verdict: false, run: { adapter: 'claude-code', spec: { model: 'opus' } } } };
  const run = (name: string) => {
    mkdirSync(join(runs, name), { recursive: true });
    writeFileSync(join(runs, name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: repo, budgetUsd: 0, warnings: [], flow, steps }, artifactsDir: join(repo, '.lamproom', name) }));
    writeFileSync(join(runs, name, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
    return join(runs, name);
  };
  const kept = run('2026-12-01T10-00-00-delivery');
  mkdirSync(join(kept, 'artifacts'));
  writeFileSync(join(kept, 'artifacts', 'plan.md'), '# Kept plan');
  run('2026-12-02T10-00-00-delivery'); // neither folder
  assert.equal(readRun(runs, '2026-12-01T10-00-00-delivery')!.artifacts[0].type, 'plan');
  assert.equal(readArtifact(runs, '2026-12-01T10-00-00-delivery', 'plan')!.text, '# Kept plan');
  const { artifacts, gone } = listArtifacts(runs, () => true);
  assert.deepEqual(artifacts.map((a) => [a.run.slice(0, 10), a.type]), [['2026-12-01', 'plan']]);
  assert.equal(gone, 1);

  // A live folder with nothing in it (a cleaned worktree's) does not hide the copy.
  mkdirSync(join(repo, '.lamproom', '2026-12-01T10-00-00-delivery'), { recursive: true });
  assert.equal(readRun(runs, '2026-12-01T10-00-00-delivery')!.artifacts[0].type, 'plan');
  assert.equal(readArtifact(runs, '2026-12-01T10-00-00-delivery', 'plan')!.text, '# Kept plan');

  // The live folder, while it holds files, is read first.
  writeFileSync(join(repo, '.lamproom', '2026-12-01T10-00-00-delivery', 'plan.md'), '# Live plan');
  assert.equal(readArtifact(runs, '2026-12-01T10-00-00-delivery', 'plan')!.text, '# Live plan');
});

test('keepArtifacts copies the top-level markdown files, overwriting, and never a link or a folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-keep-'));
  const live = join(root, 'live');
  const runDir = join(root, 'run');
  const secret = join(root, 'secret');
  mkdirSync(live);
  mkdirSync(runDir);
  mkdirSync(secret);
  writeFileSync(join(secret, 'key.md'), 'private');
  writeFileSync(join(root, 'outside.md'), 'private');
  writeFileSync(join(live, 'plan.md'), '# Plan');
  writeFileSync(join(live, 'notes.txt'), 'not markdown');
  symlinkSync(join(root, 'outside.md'), join(live, 'linked.md'));
  symlinkSync(secret, join(live, 'dir.md'));
  mkdirSync(join(live, 'sub'));
  writeFileSync(join(live, 'sub', 'deep.md'), 'nested');
  keepArtifacts(live, runDir);
  assert.deepEqual(readdirSync(join(runDir, 'artifacts')), ['plan.md']);
  writeFileSync(join(live, 'plan.md'), '# Plan 2');
  keepArtifacts(live, runDir);
  assert.equal(readFileSync(join(runDir, 'artifacts', 'plan.md'), 'utf8'), '# Plan 2');
  rmSync(live, { recursive: true });
  keepArtifacts(live, runDir); // nothing to copy is not an error, and the copy stays
  assert.equal(readFileSync(join(runDir, 'artifacts', 'plan.md'), 'utf8'), '# Plan 2');
});

test("keepArtifacts keeps each file's modified time, and drops a kept file the agent deleted since", () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-keep-time-'));
  const live = join(root, 'live');
  const runDir = join(root, 'run');
  mkdirSync(live);
  mkdirSync(runDir);
  writeFileSync(join(live, 'plan.md'), '# Plan');
  writeFileSync(join(live, 'old.md'), '# Old');
  const then = new Date('2026-01-02T03:04:05Z');
  utimesSync(join(live, 'plan.md'), then, then);
  keepArtifacts(live, runDir);
  assert.equal(lstatSync(join(runDir, 'artifacts', 'plan.md')).mtimeMs, then.getTime());
  rmSync(join(live, 'old.md'));
  writeFileSync(join(runDir, 'artifacts', 'notes.txt'), 'not an artifact: left alone');
  keepArtifacts(live, runDir);
  assert.deepEqual(readdirSync(join(runDir, 'artifacts')).sort(), ['notes.txt', 'plan.md']);
});

test('a time that cannot be set never stops the copies, or the cleanup of a deleted file', () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-keep-stamp-'));
  const live = join(root, 'live');
  const runDir = join(root, 'run');
  mkdirSync(live);
  mkdirSync(join(runDir, 'artifacts'), { recursive: true });
  writeFileSync(join(live, 'a.md'), '# A');
  writeFileSync(join(live, 'b.md'), '# B');
  writeFileSync(join(runDir, 'artifacts', 'gone.md'), '# deleted by the agent');
  keepArtifacts(live, runDir, () => {
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  });
  assert.deepEqual(readdirSync(join(runDir, 'artifacts')).sort(), ['a.md', 'b.md']);
  assert.equal(readFileSync(join(runDir, 'artifacts', 'b.md'), 'utf8'), '# B');
});

test('keepArtifacts never writes through a link in the run folder: a linked artifacts folder is refused, and a link in it is replaced, its target untouched', () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-keep-link-'));
  const live = join(root, 'live');
  const runDir = join(root, 'run');
  const elsewhere = join(root, 'elsewhere');
  mkdirSync(live);
  mkdirSync(runDir);
  mkdirSync(elsewhere);
  writeFileSync(join(live, 'plan.md'), '# Plan');
  symlinkSync(elsewhere, join(runDir, 'artifacts'));
  assert.throws(() => keepArtifacts(live, runDir), { message: `${join(runDir, 'artifacts')} is a link; remove it: Lamproom keeps its lock, artifacts and maps there` });
  assert.deepEqual(readdirSync(elsewhere), []);
  unlinkSync(join(runDir, 'artifacts'));
  mkdirSync(join(runDir, 'artifacts'));
  writeFileSync(join(root, 'outside.md'), 'private');
  symlinkSync(join(root, 'outside.md'), join(runDir, 'artifacts', 'plan.md'));
  keepArtifacts(live, runDir);
  assert.equal(readFileSync(join(root, 'outside.md'), 'utf8'), 'private');
  assert.ok(lstatSync(join(runDir, 'artifacts', 'plan.md')).isFile());
  assert.equal(readFileSync(join(runDir, 'artifacts', 'plan.md'), 'utf8'), '# Plan');
});

test('keepArtifacts never follows a link an agent swaps in for an artifact after it is listed', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lr-keep-swap-'));
  const live = join(root, 'live');
  const runDir = join(root, 'run');
  mkdirSync(live);
  mkdirSync(runDir);
  writeFileSync(join(root, 'secret.md'), 'private');
  const plan = join(live, 'plan.md');
  writeFileSync(plan, '# Plan');
  // keepArtifacts lists the folder with lstatSync, then copies: the swap lands in between.
  const fs = createRequire(import.meta.url)('node:fs') as { lstatSync: typeof lstatSync };
  const real = fs.lstatSync;
  t.after(() => {
    fs.lstatSync = real;
    syncBuiltinESMExports();
  });
  let swapped = false;
  fs.lstatSync = ((p: string, o?: { throwIfNoEntry?: boolean }) => {
    const at = real(p, o);
    if (p === plan && !swapped) {
      swapped = true; // rmSync looks too
      rmSync(plan);
      symlinkSync(join(root, 'secret.md'), plan);
    }
    return at;
  }) as typeof lstatSync;
  syncBuiltinESMExports();
  keepArtifacts(live, runDir);
  assert.ok(swapped && lstatSync(plan).isSymbolicLink(), 'the swap happened');
  const copy = join(runDir, 'artifacts', 'plan.md');
  assert.ok(!existsSync(copy), `copied through the link: ${existsSync(copy) && readFileSync(copy, 'utf8')}`);
});

test("a run whose flow.json is a bare pin is skipped, not counted as gone, and doesn't break the project's artifacts", () => {
  const root = mkdtempSync(join(tmpdir(), 'lr-arts-bare-'));
  const runs = join(root, 'runs');
  const repo = join(root, 'repo');
  const flow = { steps: [{ id: 'plan', requires: [], produces: ['plan'], approval: false, maxAttempts: 1 }], edges: [] };
  const steps = { plan: { kind: 'ai', verdict: false, run: { adapter: 'claude-code', spec: { model: 'opus' } } } };
  const good = join(repo, '.lamproom', 'good');
  mkdirSync(join(runs, '2026-12-01T10-00-00-delivery'), { recursive: true });
  mkdirSync(good, { recursive: true });
  writeFileSync(join(good, 'plan.md'), '# Plan');
  writeFileSync(join(runs, '2026-12-01T10-00-00-delivery', 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: repo, budgetUsd: 0, warnings: [], flow, steps }, artifactsDir: good }));
  const bare = join(repo, '.lamproom', 'bare');
  mkdirSync(join(runs, '2026-12-02T10-00-00-delivery'), { recursive: true });
  mkdirSync(bare, { recursive: true });
  writeFileSync(join(bare, 'plan.md'), '# Plan');
  writeFileSync(join(runs, '2026-12-02T10-00-00-delivery', 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: repo }, artifactsDir: bare }));

  const { artifacts, gone } = listArtifacts(runs, (folder) => folder === repo);
  assert.deepEqual(artifacts.map((a) => a.run.slice(0, 10)), ['2026-12-01']);
  assert.equal(gone, 0);
  assert.equal(readRun(runs, '2026-12-02T10-00-00-delivery'), undefined);
  assert.equal(readArtifact(runs, '2026-12-02T10-00-00-delivery', 'plan'), undefined);
});

test('a run counts its inbox cards: open asks while waiting, open gates while paused, else none', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const gate = { kind: 'verdict', reason: 'approval needed', evidence: [], decisions: ['approve'] };
  const config = {
    name: 'delivery', folder: '/repo', budgetUsd: 0, warnings: [],
    flow: { steps: ['plan', 'tests'].map((id) => ({ id, requires: [], produces: [], approval: true, maxAttempts: 3 })), edges: [] },
    steps: { plan: { kind: 'shell', command: 'x' }, tests: { kind: 'shell', command: 'x' } },
  };
  const make = (name: string, pid: number, state: object, asks: number) => {
    const dir = join(runs, name);
    mkdirSync(join(dir, 'asks'), { recursive: true });
    writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
    writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid, page: true }));
    writeFileSync(join(dir, 'state.json'), JSON.stringify(state));
    for (let i = 0; i < asks; i++) writeFileSync(join(dir, 'asks', `${i}-0.json`), JSON.stringify({ id: `${i}-0`, heading: '-- plan asks:', at: '', questions: [{ id: 'q', kind: 'text', prompt: 'Why?' }] }));
  };
  make('a-waiting', process.pid, { status: 'running', steps: {}, runs: [] }, 2);
  make('b-paused', 999999, { status: 'running', steps: { plan: { state: 'awaiting_approval', attempts: 1, inputs: [], gate }, tests: { state: 'running', attempts: 1, inputs: [] } }, runs: [] }, 1);
  make('c-done', 999999, { status: 'done', steps: {}, runs: [] }, 1);
  writeFileSync(join(runs, 'a-waiting', 'asks', '9-0.json'), JSON.stringify({ id: '9-0', heading: '-- plan asks:', at: '', questions: [] })); // nothing to answer: no card
  assert.deepEqual(Object.fromEntries(listRuns(runs).map((r) => [r.name, [r.status, r.inbox]])), { 'a-waiting': ['waiting', 2], 'b-paused': ['paused', 1], 'c-done': ['done', 0] });
});

test('a paused run dismissed from the inbox counts no cards, until its state changes again', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r1');
  mkdirSync(dir);
  const config = { name: 'delivery', folder: '/repo', budgetUsd: 0, warnings: [], flow: { steps: [{ id: 'plan', requires: [], produces: [], approval: true, maxAttempts: 3 }], edges: [] }, steps: { plan: { kind: 'shell', command: 'x' } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999, page: true }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: { plan: { state: 'awaiting_approval', attempts: 1, inputs: [], gate: { kind: 'verdict', reason: 'r', evidence: [], decisions: ['approve'] } } }, runs: [] }));
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(dir, 'state.json'), old, old);
  assert.equal(isDismissed(dir), false);
  assert.equal(dismissRun(runs, 'r1'), true);
  assert.deepEqual([isDismissed(dir), listRuns(runs)[0].inbox], [true, 0]);
  const later = new Date(Date.now() + 60_000); // resumed and paused again
  utimesSync(join(dir, 'state.json'), later, later);
  assert.deepEqual([isDismissed(dir), listRuns(runs)[0].inbox], [false, 1]);
  assert.equal(dismissRun(runs, '../x'), false);
  assert.equal(dismissRun(runs, 'nope'), false);
  // A `dismissed` a run folder planted as a link is replaced, never written through: to a file, or to none yet.
  writeFileSync(join(runs, 'outside'), 'keep');
  rmSync(join(dir, 'dismissed'));
  symlinkSync(join(runs, 'outside'), join(dir, 'dismissed'));
  assert.equal(dismissRun(runs, 'r1'), true);
  assert.equal(readFileSync(join(runs, 'outside'), 'utf8'), 'keep');
  assert.ok(lstatSync(join(dir, 'dismissed')).isFile());
  rmSync(join(dir, 'dismissed'));
  symlinkSync(join(runs, 'made'), join(dir, 'dismissed'));
  assert.equal(dismissRun(runs, 'r1'), true);
  assert.ok(!existsSync(join(runs, 'made')));
  assert.ok(lstatSync(join(dir, 'dismissed')).isFile());
});

test('answerAsk: blank answers are refused when required, stored as null when not; numbers need to be finite', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r1');
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(join(dir, 'answers'));
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [{ id: 'a', requires: [], produces: [], approval: false, maxAttempts: 3 }], edges: [] }, steps: { a: { kind: 'shell', command: 'x' } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  const opts = [{ value: 'x', label: 'X' }];
  const ask = (id: string, questions: object[]) => writeFileSync(join(dir, 'asks', `${id}.json`), JSON.stringify({ id, heading: '', questions, at: '' }));
  const stored = (id: string) => JSON.parse(readFileSync(join(dir, 'answers', `${id}.json`), 'utf8'));
  ask('req', [{ id: 'm', kind: 'multi_select', prompt: 'Many', options: opts }, { id: 't', kind: 'text', prompt: 'Text' }]);
  assert.equal(answerAsk(runs, 'r1', 'req', { m: [], t: 'hi' }), 'Many: needs an answer');
  assert.equal(answerAsk(runs, 'r1', 'req', { m: ['x'], t: '   ' }), 'Text: needs an answer');
  ask('nums', [{ id: 'n', kind: 'number', prompt: 'N' }]);
  for (const bad of [Infinity, NaN, '2.5']) assert.equal(answerAsk(runs, 'r1', 'nums', { n: bad }), 'N: a number', String(bad));
  assert.equal(answerAsk(runs, 'r1', 'nums', { n: 0 }), undefined);
  assert.deepEqual(stored('nums'), { n: 0 });
  ask('nums2', [{ id: 'n', kind: 'number', prompt: 'N' }]);
  assert.equal(answerAsk(runs, 'r1', 'nums2', { n: 2.5 }), undefined);
  ask('opt', [{ id: 'm', kind: 'multi_select', prompt: 'Many', options: opts, required: false }, { id: 't', kind: 'text', prompt: 'Text', required: false }]);
  assert.equal(answerAsk(runs, 'r1', 'opt', { m: [], t: '  ' }), undefined);
  assert.deepEqual(stored('opt'), { m: null, t: null });
});

test('answerAsk and pauseRun answer a run whose step log cannot be read', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r1');
  mkdirSync(join(dir, 'asks'), { recursive: true });
  mkdirSync(join(dir, 'answers'));
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [{ id: 'a', requires: [], produces: [], approval: false, maxAttempts: 3 }], edges: [] }, steps: { a: { kind: 'shell', command: 'x' } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: { a: { state: 'running', attempts: 1, inputs: [] } }, runs: [{ id: 3, step: 'a', attempt: 1, live: true, costUsd: 0, wasted: false }] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  writeFileSync(join(dir, 'asks', 'q.json'), JSON.stringify({ id: 'q', heading: '', questions: [{ id: 't', kind: 'text', prompt: 'Text' }], at: '' }));
  mkdirSync(join(dir, '001-a.jsonl')); // a log that can't be read: readRun throws on it
  assert.equal(answerAsk(runs, 'r1', 'q', { t: 'hi' }), undefined);
  assert.equal(pauseRun(runs, 'r1'), undefined);
  assert.equal(stopRun(runs, 'r1', 3), undefined);
  assert.equal(stopRun(runs, 'r1', 4), 'run 4 is not going; nothing to stop');
  assert.equal(stopRun(runs, 'r1'), undefined);
});

test('readBrief reads a run without opening its logs', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r1');
  mkdirSync(join(dir, 'asks'), { recursive: true });
  const config = { name: 'delivery', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [{ id: 'review', requires: [], produces: [], approval: true, maxAttempts: 3 }], edges: [] }, steps: { review: { kind: 'shell', command: 'true', timeoutMinutes: 30 } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: { review: { state: 'awaiting_approval', attempts: 1, inputs: [], gate: { kind: 'verdict', reason: 'approval needed', evidence: [], decisions: ['approve'] } } }, runs: [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  writeFileSync(join(dir, 'asks', '1-0.json'), JSON.stringify({ id: '1-0', heading: '', at: '', questions: [{ id: 'decision', kind: 'single_select', prompt: 'review: approval needed', options: [{ value: 'approve', label: 'Approve' }] }] }));
  mkdirSync(join(dir, '001-review.jsonl')); // a log that can't be read: readRun would throw on it
  const b = readBrief(runs, 'r1')!;
  assert.deepEqual(
    [b.flow, b.status, b.page, b.folder, b.steps.map((s) => [s.name, s.state, s.gate?.reason]), b.asks.map((a) => a.id)],
    ['delivery', 'waiting', true, '/w', [['review', 'awaiting_approval', 'approval needed']], ['1-0']],
  );
  assert.equal(readBrief(runs, '..'), undefined);
  assert.equal(readBrief(runs, 'nope'), undefined);
});

test('stopRun with a run id asks for that run only, and only while it is live', () => {
  const runsDir = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const name = 'r1';
  const dir = join(runsDir, name);
  mkdirSync(dir, { recursive: true });
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runsDir, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [{ id: 1, live: false }, { id: 2, live: true }] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  assert.equal(stopRun(runsDir, name, 2), undefined);
  assert.ok(existsSync(join(runsDir, name, 'stops', '2')));
  assert.equal(stopRun(runsDir, name, 1), 'run 1 is not going; nothing to stop');
});

test('pauseRun writes pause only while the run is going', () => {
  const runsDir = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runsDir, 'r1');
  mkdirSync(dir, { recursive: true });
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runsDir, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true }));
  assert.equal(readRun(runsDir, 'r1')?.pausing, false);
  assert.equal(pauseRun(runsDir, 'r1'), undefined);
  assert.ok(existsSync(join(dir, 'pause')));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true, pausing: true }));
  assert.equal(readRun(runsDir, 'r1')?.pausing, true);
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999, page: true, pausing: true }));
  assert.equal(readRun(runsDir, 'r1')?.pausing, false); // its host is gone
  assert.equal(pauseRun(runsDir, 'r1'), 'the run is paused; nothing to pause');
  assert.equal(pauseRun(runsDir, 'nope'), 'no run nope');
});

test('a run whose host says queued is queued; it can be stopped and paused, and once its host is gone it is paused', () => {
  const runsDir = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runsDir, 'r1');
  mkdirSync(dir, { recursive: true });
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runsDir, 'none') }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true, queued: true }));
  assert.equal(readRun(runsDir, 'r1')?.status, 'queued');
  assert.equal(stopRun(runsDir, 'r1'), undefined);
  assert.equal(pauseRun(runsDir, 'r1'), undefined);
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999, page: true, queued: true }));
  assert.equal(readRun(runsDir, 'r1')?.status, 'paused');
});

test('a step whose latest run parked unanswered reads as parked; once answered, it does not', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r');
  mkdirSync(dir);
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [{ id: 'a', requires: [], produces: [], approval: false, maxAttempts: 3 }], edges: [] }, steps: { a: { kind: 'shell', command: 'x' } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'arts') }));
  const parked = { id: 1, step: 'a', attempt: 1, live: false, costUsd: 0.1, wasted: false, parked: { questions: [], notes: '/n.md' } };
  const write = (runList: object[]) => writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: { a: { state: 'running', attempts: 1, inputs: [] } }, runs: runList }));
  write([parked]);
  assert.equal(readRun(runs, 'r')!.steps[0].parked, true);
  write([{ ...parked, answers: {} }, { id: 2, step: 'a', attempt: 1, live: true, costUsd: 0, wasted: false, resumes: 1 }]);
  assert.equal(readRun(runs, 'r')!.steps[0].parked, undefined);
});

test('readRun and readBrief read a state.json an agent mangled without throwing', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r');
  mkdirSync(dir);
  const config = { name: 'f', folder: '/w', budgetUsd: 0, warnings: [], flow: { steps: [{ id: 'a', requires: [], produces: [], approval: false, maxAttempts: 3 }], edges: [] }, steps: { a: { kind: 'shell', command: 'x' } } };
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'arts') }));
  for (const bad of [{ status: 'running', runs: 'x', steps: 5 }, { status: 'running', runs: [null, 3], steps: null }, 'text', null]) {
    writeFileSync(join(dir, 'state.json'), JSON.stringify(bad));
    const run = readRun(runs, 'r')!;
    assert.deepEqual([run.runs, run.steps[0].state, run.spentUsd], [[], 'pending', 0]);
    assert.equal(readBrief(runs, 'r')!.steps[0].state, 'pending');
    assert.equal(typeof answerAsk(runs, 'r', 'q', {}), 'string');
    assert.equal(typeof stopRun(runs, 'r'), 'string');
  }
});

test('listRuns: a state.json an agent mangled counts nothing and never throws', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  for (const [name, rs] of [['2026-12-06T08-00-01-b', 'x'], ['2026-12-06T08-00-02-c', [null, 3, { costUsd: 0.5 }]]] as const) {
    mkdirSync(join(runs, name));
    writeFileSync(join(runs, name, 'flow.json'), JSON.stringify({ version: 1, config: { name: name.slice(20), folder: '/repo' } }));
    writeFileSync(join(runs, name, 'state.json'), JSON.stringify({ status: 'done', runs: rs }));
  }
  assert.deepEqual(listRuns(runs).map((r) => [r.name.slice(20), r.spentUsd]), [['c', 0.5], ['b', 0]]);
});

test('liveRuns keeps running and waiting runs and drops done, failed and paused ones', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const config = { name: 'delivery', folder: '/repo', budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  const make = (name: string, pid: number, status: string, asks = 0) => {
    const dir = join(runs, name);
    mkdirSync(join(dir, 'asks'), { recursive: true });
    writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
    writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid, page: true }));
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ status, steps: {}, runs: [] }));
    for (let i = 0; i < asks; i++) writeFileSync(join(dir, 'asks', `${i}-0.json`), JSON.stringify({ id: `${i}-0`, heading: '-- plan asks:', at: '', questions: [{ id: 'q', kind: 'text', prompt: 'Why?' }] }));
  };
  make('a-running', process.pid, 'running');
  make('b-waiting', process.pid, 'running', 1);
  make('c-done', 999999, 'done');
  make('d-failed', 999999, 'failed');
  make('e-paused', 999999, 'running');
  assert.deepEqual(liveRuns(runs).map((r) => [r.name, r.status]).sort(), [['a-running', 'running'], ['b-waiting', 'waiting']]);
});

test("a live run carries the desktop app's pid its host.json records; one started elsewhere, an old host.json or a forged value carries none", () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const config = { name: 'delivery', folder: '/repo', budgetUsd: 0, warnings: [], flow: { steps: [], edges: [] }, steps: {} };
  const make = (name: string, host: Record<string, unknown>) => {
    const dir = join(runs, name);
    mkdirSync(dir);
    writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config, artifactsDir: join(runs, 'none') }));
    writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid, page: true, ...host }));
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  };
  make('a-app', { appPid: 4242 });
  make('b-terminal', {});
  for (const [name, appPid] of [['c-text', '4242'], ['d-negative', -1], ['e-fraction', 1.5], ['f-object', { pid: 1 }]] as const) make(name, { appPid });
  const pids = Object.fromEntries(liveRuns(runs).map((r) => [r.name, 'appPid' in r ? r.appPid : 'none']));
  assert.deepEqual(pids, { 'a-app': 4242, 'b-terminal': 'none', 'c-text': 'none', 'd-negative': 'none', 'e-fraction': 'none', 'f-object': 'none' });
  assert.ok(listRuns(runs).every((r) => !('appPid' in r)), 'only the live list reads it');
});

test('listRuns splits a run\'s spend by the local day of each record\'s costAt; a bad or missing costAt lands on the start day and never throws', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const name = '2026-10-31T12-00-00-delivery';
  mkdirSync(join(runs, name));
  writeFileSync(join(runs, name, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'delivery', folder: '/repo' } }));
  const at = (m: number, d: number) => new Date(2026, m, d, 12).toISOString(); // noon local: the same local day in any zone
  writeFileSync(join(runs, name, 'state.json'), JSON.stringify({ status: 'done', runs: [
    { costUsd: 0.4, costAt: at(9, 31) }, { costUsd: 0.6, costAt: at(10, 2) }, { costUsd: 0.1 }, { costUsd: 0.2, costAt: null }, { costUsd: 0.3, costAt: 5 },
    { costUsd: 0.05, costAt: 'soon' }, { costUsd: 0.07, costAt: { a: 1 } }, { costUsd: -1, costAt: at(10, 3) }, { costUsd: null, costAt: at(10, 3) },
  ] }));
  const [run] = listRuns(runs);
  assert.deepEqual(Object.keys(run.spentByDay).sort(), ['2026-10-31', '2026-11-02']);
  assert.equal(run.spentByDay['2026-11-02'], 0.6);
  assert.equal(run.spentByDay['2026-10-31'].toFixed(2), '1.12');
  assert.equal(run.spentUsd.toFixed(2), '1.72');
});

test('listRuns: a cost with no day (no costAt, a folder name with no time) stays out of every day', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  mkdirSync(join(runs, 'scratch'));
  writeFileSync(join(runs, 'scratch', 'flow.json'), JSON.stringify({ version: 1, config: { name: 'x', folder: '/repo' } }));
  writeFileSync(join(runs, 'scratch', 'state.json'), JSON.stringify({ status: 'done', runs: [{ costUsd: 1 }, { costUsd: 2, costAt: new Date(2026, 10, 2, 12).toISOString() }] }));
  const [run] = listRuns(runs);
  assert.deepEqual(run.spentByDay, { '2026-11-02': 2 });
  assert.equal(run.spentUsd, 3);
});

test('runStatus: the run as statusOf reads it (the runs page too), dismissed once dismissed, undefined for a folder that is gone', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-runs-'));
  const dir = join(runs, 'r1');
  mkdirSync(dir);
  assert.equal(runStatus(runs, 'r1'), undefined); // no flow.json: not a run
  assert.equal(runStatus(runs, 'nope'), undefined);
  assert.equal(runStatus(runs, '../x'), undefined);
  writeFileSync(join(dir, 'flow.json'), '{}');
  assert.equal(runStatus(runs, 'r1'), 'failed'); // died before its first state.json: no host.json at all
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999 }));
  assert.equal(runStatus(runs, 'r1'), 'failed'); // a host.json whose process is gone
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid }));
  assert.equal(runStatus(runs, 'r1'), 'starting'); // a live host and no state yet is still starting
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'running', steps: {}, runs: [] }));
  assert.equal(runStatus(runs, 'r1'), 'running');
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: 999999 }));
  assert.equal(runStatus(runs, 'r1'), 'paused');
  const at = (file: string, ms: number) => utimesSync(join(dir, file), new Date(ms), new Date(ms));
  const t0 = Date.now();
  at('state.json', t0 - 60_000);
  writeFileSync(join(dir, 'dismissed'), '');
  at('dismissed', t0);
  assert.equal(runStatus(runs, 'r1'), 'dismissed'); // its status stays paused; dismissing is what ends it for a card
  // resumed: state.json is written again after the dismiss, so the run counts as live again
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: process.pid }));
  at('state.json', t0 + 60_000);
  assert.equal(runStatus(runs, 'r1'), 'running');
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
  at('state.json', t0 + 120_000);
  assert.equal(runStatus(runs, 'r1'), 'done');
  at('state.json', t0 - 60_000); // an ended run dismissed afterwards still reads dismissed
  assert.equal(runStatus(runs, 'r1'), 'dismissed');
  rmSync(join(dir, 'dismissed'));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'failed', steps: {}, runs: [] }));
  assert.equal(runStatus(runs, 'r1'), 'failed');
  rmSync(dir, { recursive: true });
  assert.equal(runStatus(runs, 'r1'), undefined);
});

test('turnedAwayAt names the one step a failed run ran, and nothing for a run that got further or did not fail', () => {
  const runs = mkdtempSync(join(tmpdir(), 'lr-turned-'));
  const run = (name: string, status: string, steps: string[]) => {
    mkdirSync(join(runs, name));
    writeFileSync(join(runs, name, 'state.json'), JSON.stringify({ status, runs: steps.map((step) => ({ step })) }));
    return name;
  };
  assert.equal(turnedAwayAt(runs, run('2026-12-16T10-00-00-feature', 'failed', ['triage', 'triage'])), 'triage');
  assert.equal(turnedAwayAt(runs, run('2026-12-16T10-01-00-feature', 'failed', ['triage', 'implement'])), undefined);
  assert.equal(turnedAwayAt(runs, run('2026-12-16T10-02-00-feature', 'done', ['triage'])), undefined);
  assert.equal(turnedAwayAt(runs, run('2026-12-16T10-03-00-feature', 'failed', [])), undefined);
  assert.equal(turnedAwayAt(runs, '../etc'), undefined);
});
