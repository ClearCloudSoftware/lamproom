/** Flow files and a temp project for the lr-run-flow tests. */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { loadFlow } from '../../src/flow-config.ts';
import { internalFlowText } from '../../src/internal-steps.ts';
import { modelRules } from '../../src/models.ts';
import { APP_DEFAULTS } from '../../src/settings.ts';

/** A recipe: each run gives it a folder and a task (RUN). */
export const DELIVERY = `
budget_usd: 0
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 30 } }
steps:
  plan: { prompt: prompts/plan.md, produces: [plan], gate: approval }
  implement: { prompt: prompts/implement.md, requires: [plan], produces: [notes], max_attempts: 2 }
  tests:
    adapter: opencode
    model: openrouter/deepseek/deepseek-v4.1-flash
    prompt: prompts/tests.md
    requires: [plan]
    produces: [test_notes]
    write_roots: [tests]
  check: { shell: pnpm test, produces: [check_output] }
  review: { prompt: prompts/review.md, requires: [notes, test_notes, check_output], produces: [review_notes] }
edges:
  - { from: plan, to: implement }
  - { from: plan, to: tests }
  - { from: implement, to: check }
  - { from: tests, to: check }
  - { from: check, to: review, condition: on_pass }
  - { from: check, to: implement, condition: on_fail }
  - { from: review, to: implement, condition: on_fail }
`;

/** What a run of a fixture flow adds: the folder `proj` and the task `task.md`, both in the temp base. */
export const RUN = ['--folder', 'proj', '--task', 'task.md'];
export const RUN_IN = { folder: 'proj', task: 'task.md' };

/**
 * A temp base holding proj/, task.md, prompts/<name>.md (each holding its name), flow.yaml and `extra` (path → text);
 * data/projects.json registers proj as a Trusted project, so its runs work on this machine.
 */
export function flowProject(yaml: string, extra: Record<string, string> = {}): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-flow-'))); // macOS's temp folder is a link
  mkdirSync(join(base, 'proj'));
  mkdirSync(join(base, 'prompts'));
  writeFileSync(join(base, 'task.md'), 'Build it.');
  for (const n of ['plan', 'implement', 'tests', 'review', 'x', 'a', 'c', 'd']) writeFileSync(join(base, 'prompts', `${n}.md`), n);
  writeFileSync(join(base, 'flow.yaml'), yaml);
  registerProject(base, join(base, 'proj'), 'trusted');
  for (const [path, text] of Object.entries(extra)) {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), text);
  }
  return base;
}

/** Writes `<base>/data/projects.json` holding one project for `repoPath` at `trust`, or none when `trust` is null. */
export function registerProject(base: string, repoPath: string, trust: 'trusted' | 'normal' | 'untrusted' | null): void {
  const project = { id: 'p-1', name: 'proj', slug: 'proj', repoPath, defaultFlow: null, baseBranch: null, createdAt: '2026-11-13T00:00:00.000Z', type: 'software', source: { kind: 'local' }, overrides: { trust } };
  mkdirSync(join(base, 'data'), { recursive: true });
  writeFileSync(join(base, 'data', 'projects.json'), JSON.stringify(trust === null ? [] : [project]));
}

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-analysis-')));

/** A repo-analyst run folder as lr-run-flow leaves it: its pin, its state, and its proposal when given. */
export function analystRun(runsDir: string, name: string, state: { status: string; costUsd?: number } | null, proposal?: string, host?: number) {
  const repo = temp();
  writeFileSync(join(repo, 'task.md'), 'Analyse this.\n');
  writeFileSync(join(repo, 'repo-analyst.yaml'), internalFlowText('repo-analyst', APP_DEFAULTS.internal['repo-analyst']));
  const loaded = loadFlow('repo-analyst.yaml', repo, { folder: repo, task: 'task.md' }, undefined, modelRules(temp()));
  assert.ok(loaded.ok, loaded.ok ? '' : loaded.errors.join('\n'));
  const dir = join(runsDir, name);
  const artifactsDir = join(repo, '.lamproom', name);
  mkdirSync(dir, { recursive: true });
  mkdirSync(artifactsDir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: loaded.config, artifactsDir }));
  if (state) writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: state.status, steps: {}, runs: state.costUsd === undefined ? [] : [{ id: 1, step: 'analyse', costUsd: state.costUsd }] }));
  if (host !== undefined) writeFileSync(join(dir, 'host.json'), JSON.stringify({ pid: host, page: true }));
  if (proposal !== undefined) writeFileSync(join(artifactsDir, 'proposal.md'), proposal);
}
