import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { q } from '../src/knowledge.ts';
import type { FlowDef } from '@lamproom/core';
import { CLOSING } from '../src/config.ts';
import type { ModelRules } from '../src/config.ts';
import { agentNeeds, APP_CHECK, DRAFT_TIMEOUT_MINUTES, loadFlow, NEEDS, OUTCOME_CLOSING, toMermaid } from '../src/flow-config.ts';
import { updateAppSettings } from '../src/app-settings.ts';
import { modelRules } from '../src/models.ts';
import { APP_DEFAULTS, DRAFT_MODEL, FREE_WARNING, MODELS_PAGE } from '../src/settings.ts';
import { DELIVERY, flowProject, RUN_IN } from './fixtures/flow.ts';

/** DELIVERY with one piece of text replaced. */
const change = (from: string, to: string) => {
  assert.ok(DELIVERY.includes(from), from);
  return DELIVERY.replace(from, to);
};
const withEdge = (yaml: string, edge: string) => `${yaml}  - ${edge}\n`;

test('a flow file, run in a folder with a task, becomes a FlowDef plus one launch config per ai step', () => {
  const base = flowProject(DELIVERY);
  const r = loadFlow('flow.yaml', base, RUN_IN);
  assert.ok(r.ok, JSON.stringify(r));
  const { flow, steps, name, folder, budgetUsd, warnings } = r.config;
  assert.deepEqual([name, folder, budgetUsd, warnings], ['flow', join(base, 'proj'), 0, []]);
  assert.deepEqual(flow.steps.map((s) => [s.id, s.approval, s.maxAttempts]), [['plan', true, 3], ['implement', false, 2], ['tests', false, 3], ['check', false, 3], ['review', false, 3]]);
  assert.deepEqual(flow.edges, [
    { from: 'plan', to: 'implement', condition: 'always' }, { from: 'plan', to: 'tests', condition: 'always' },
    { from: 'implement', to: 'check', condition: 'always' }, { from: 'tests', to: 'check', condition: 'always' },
    { from: 'check', to: 'review', condition: 'on_pass' }, { from: 'check', to: 'implement', condition: 'on_fail' },
    { from: 'review', to: 'implement', condition: 'on_fail' },
  ]); // an edge without `condition` is `always`
  assert.deepEqual(steps.check, { kind: 'shell', command: 'pnpm test', timeoutMinutes: 30 });
  const tests = steps.tests.kind === 'ai' ? steps.tests.run : assert.fail();
  assert.equal(tests.adapter, 'opencode');
  assert.deepEqual(tests.spec.guards?.writeRoots, [join(base, 'proj', 'tests')]);
  assert.deepEqual([tests.spec.prompt.preamble, tests.spec.prompt.template, tests.spec.prompt.closing], ['Build it.', 'tests', CLOSING]);
  const review = steps.review.kind === 'ai' ? steps.review.run : assert.fail();
  assert.equal(review.spec.prompt.closing, `${CLOSING} ${OUTCOME_CLOSING}`);
  assert.deepEqual(review.spec.limits, { maxTurns: 30 });
  // set_outcome is offered, and the verdict asked for, where a route or a gate reads it
  assert.deepEqual(['plan', 'implement', 'tests', 'review'].map((n) => steps[n].kind === 'ai' && steps[n].verdict), [true, false, false, true]);
  const plan = steps.plan.kind === 'ai' ? steps.plan.run : assert.fail();
  assert.equal(plan.spec.prompt.closing, `${CLOSING} ${OUTCOME_CLOSING}`);
});

const NAME = 'name may only use lowercase letters, digits, - and _';
/** [what changed, the flow, the error line after `flow.yaml: ` (`<base>` is the temp base), whether it is the only line]. */
const ERRORS: [string, string, string, boolean][] = [
  ['an unknown step key', change('{ prompt: prompts/plan.md', '{ promt: prompts/plan.md'), 'steps.plan.promt: unknown key', true],
  ['a step name with path characters', change('  plan: {', '  ../evil: {'), `steps.../evil: ${NAME}`, true],
  ['a capitalised step name', change('  plan: {', '  Plan: {'), `steps.Plan: ${NAME}`, true],
  ['an artifact type with a slash', change('produces: [plan]', 'produces: [a/b]'), `steps.plan.produces.0: ${NAME}`, true],
  ['an input nothing produces', change('requires: [notes, test_notes, check_output]', 'requires: [notes, test_notes, check_output, summary]'), 'steps.review: requires "summary", and no step before it produces that', true],
  ['an opencode model without a provider', change('model: openrouter/deepseek/deepseek-v4.1-flash', 'model: deepseek'), 'steps.tests.model: opencode model must be "providerID/modelID"', true],
  ['a launch key on a shell step', change('{ shell: pnpm test,', '{ shell: pnpm test, model: sonnet,'), 'steps.check.model: not used by a shell step', true],
  ['write_roots on a shell step', change('{ shell: pnpm test,', '{ shell: pnpm test, write_roots: [src],'), 'steps.check.write_roots: not used by a shell step', true],
  ['an ai step with nothing to do', withEdge(change('  review: {', '  x: {}\n  review: {'), '{ from: review, to: x, condition: on_pass }'), 'steps.x: an ai step needs prompt, skill or system_prompt; set one on the step or in defaults', false],
  ['a write root outside the folder', change('write_roots: [tests]', 'write_roots: [../out]'), 'steps.tests.write_roots.0: must be a path inside the folder, relative to it', true],
  ['an absolute write root, which ties a recipe to one machine', change('write_roots: [tests]', 'write_roots: [/srv/app]'), 'steps.tests.write_roots.0: must be a path inside the folder, relative to it', true],
  ["yamlgraph's fan-out list", change('- { from: plan, to: implement }', '- { from: plan, to: [implement, tests] }'), 'edges.0.to: one step name; write one edge per pair of steps', true],
  ["a yamlgraph condition", change('condition: on_pass }', 'condition: critique.score < 0.8 }'), 'edges.4.condition: must be always, on_pass or on_fail', true],
  ["yamlgraph's START", withEdge(DELIVERY, '{ from: START, to: plan }'), 'edges.7.from: no START or END here; a flow starts at the step no edge points to (or the one entry: names) and ends when nothing is left to run', true],
  ['a step name YAML reads as a number', change('  check: {', '  007: {'), 'steps.007: a step name needs a letter; JavaScript would move it to the front', false],
  ['a step name YAML reads as a boolean', change('  check: {', '  true: {'), 'steps.true: YAML reads this name as a boolean; quote it: "true"', false],
  ['an all-digit step name, quoted', change('  check: {', '  "7": {'), 'steps.7: a step name needs a letter; JavaScript would move it to the front', false],
  ['an edge end YAML reads as a number', withEdge(DELIVERY, '{ from: review, to: 7 }'), 'edges.7.to: YAML reads 7 as a number; quote the step name', true],
  ['an entry naming no step', change('budget_usd: 0', 'budget_usd: 0\nentry: nope'), 'entry: unknown step "nope"', true],
  ['a rework route beside another on_fail route', withEdge(change('  review: {', '  notify: { shell: "true" }\n  review: {'), '{ from: check, to: notify, condition: on_fail }'),
    'steps.check: on a failure it would rework "implement" and also take the on_fail route to "notify"; a rework route must be its step\'s only on_fail route', false],
  ['max_attempts on a step no rework route reaches', change('produces: [review_notes] }', 'produces: [review_notes], max_attempts: 4 }'), 'steps.review.max_attempts: no rework route leads back to review, so nothing reads it', true],
  ['a second edge between the same steps', withEdge(DELIVERY, '{ from: check, to: review }'), 'edges.7: repeats the edge check → review; keep one and set its condition', true],
  ['an edge to an unknown step', withEdge(DELIVERY, '{ from: review, to: nope }'), 'edges.7: unknown step "nope"', true],
  ['a folder, which a run gives', change('budget_usd: 0', 'budget_usd: 0\nfolder: proj'), 'folder: not in a flow file: a flow is a reusable recipe, and each run gives its folder with --folder', true],
  ['a task, which a run gives', change('budget_usd: 0', 'budget_usd: 0\ntask: task.md'), 'task: not in a flow file: a flow is a reusable recipe, and each run gives its task with --task', true],
  ['no budget', change('budget_usd: 0\n', ''), 'budget_usd: required: the most the whole flow may spend, in dollars; 0 for no ceiling', true],
  ['a budget below 0', change('budget_usd: 0', 'budget_usd: -1'), 'budget_usd: must be 0 or more; 0 means no ceiling', true],
];

test('each problem in a flow file gives its own error line', () => {
  for (const [what, yaml, line, only] of ERRORS) {
    const base = flowProject(yaml);
    const r = loadFlow('flow.yaml', base);
    const want = `flow.yaml: ${line.replace('<base>', base)}`;
    assert.ok(!r.ok, `${what}: loaded`);
    if (only) assert.deepEqual(r.errors, [want], what);
    else assert.ok(r.errors.includes(want), `${what}: ${JSON.stringify(r.errors)}`);
  }
});

const load = (yaml: string) => loadFlow('flow.yaml', flowProject(yaml));

test('a manual step loads with its instructions and needs no prompt', () => {
  const r = load('budget_usd: 0\nsteps:\n  sign-off: { manual: Read the notes and sign them off, produces: [sign_off] }\n');
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.steps['sign-off'], { kind: 'manual', instructions: 'Read the notes and sign them off' });
  assert.ok(toMermaid(r.config.flow, r.config.steps).includes('"sign-off (manual)"'));
});

test('a manual step refuses launch keys, gate, timeout_minutes, write_roots, a second output and shell', () => {
  const one = (step: string, edges = '') => {
    const r = load(`budget_usd: 0\nsteps:\n  sign-off: { ${step} }\n  next: { shell: "true" }\nedges:\n  - { from: sign-off, to: next${edges} }\n`);
    return r.ok ? r.config.warnings : r.errors;
  };
  const at = (rest: string) => `flow.yaml: steps.sign-off${rest}`;
  assert.deepEqual(one('manual: Sign off, model: sonnet'), [at('.model: not used by a manual step')]);
  assert.deepEqual(one('manual: Sign off, write_roots: [src]'), [at('.write_roots: not used by a manual step')]);
  assert.deepEqual(one('manual: Sign off, timeout_minutes: 5'), [at('.timeout_minutes: not used by a manual step')]);
  assert.deepEqual(one('manual: Sign off, gate: approval'), [at('.gate: a manual step already waits for a person')]);
  assert.deepEqual(one('manual: Sign off, produces: [a, b]'), [at(".produces: a manual step writes one artifact, the person's note")]);
  assert.deepEqual(one('manual: Sign off, shell: "true"'), [at(': set shell or manual, not both')]);
  assert.deepEqual(one('manual: ""'), [at('.manual: say what the person does')]);
  assert.deepEqual(one('manual: Sign off'), ['steps.sign-off: "Not done" still goes on to next; give the route condition: on_pass to stop on it']);
  assert.deepEqual(one('manual: Sign off', ', condition: on_pass'), []);
});

test('warnings: a failed check that goes on ungated; no shipped flow gets it', () => {
  const check = (edges: string) => loadFlow('flow.yaml', flowProject(`
budget_usd: 0
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }
steps:
  check: { shell: "false" }
  review: { prompt: prompts/a.md }
  fix: { prompt: prompts/a.md }
edges:
  - { from: review, to: fix }
${edges}`));
  const WARN = 'steps.check: a failed check still goes on to review; give the route condition: on_pass to stop on a failure';
  const ungated = check('  - { from: check, to: review }\n');
  assert.deepEqual(ungated.ok ? ungated.config.warnings : ungated.errors, [WARN]);
  // a route that reads the verdict, or a step nothing follows, is no warning
  for (const edges of ['  - { from: check, to: review, condition: on_pass }\n', '  - { from: check, to: review }\n  - { from: check, to: fix, condition: on_fail }\n', '  - { from: review, to: check }\n']) {
    const r = check(edges);
    assert.ok(!r.ok || !r.config.warnings.includes(WARN), edges);
  }
  const gated = loadFlow('flow.yaml', flowProject(`
budget_usd: 0
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }
steps:
  check: { shell: "false", gate: approval }
  review: { prompt: prompts/a.md }
edges:
  - { from: check, to: review }
`));
  assert.deepEqual(gated.ok ? gated.config.warnings : gated.errors, []); // a person reads the failure first
  const root = join(import.meta.dirname, '../../..');
  for (const file of ['flows/delivery.yaml', 'flows/review-loop.yaml', 'flows/opencode-trial.yaml', 'internal/repo-analyst/flow.yaml', 'internal/backlog-importer/flow.yaml']) {
    const r = loadFlow(file, root);
    assert.ok(!r.ok || !r.config.warnings.some((w) => w.includes('a failed check')), file);
  }
});

test("a run's folder and task must exist; a recipe's own paths are relative to its file", () => {
  const base = flowProject(DELIVERY);
  const bad = loadFlow('flow.yaml', base, { folder: 'nope', task: 'none.md' });
  assert.deepEqual(bad.ok ? [] : bad.errors, [`flow.yaml: --folder: not a directory: ${join(base, 'nope')}`, `flow.yaml: --task: not a file: ${join(base, 'none.md')}`]);
  // Run from another folder, the recipe still finds prompts/ beside it; --folder and --task are the caller's.
  const r = loadFlow(join(base, 'flow.yaml'), join(base, 'proj'), { folder: '.', task: '../task.md' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.config.folder, join(base, 'proj'));
  const plan = r.config.steps.plan.kind === 'ai' ? r.config.steps.plan.run : assert.fail();
  assert.deepEqual([plan.spec.prompt.preamble, plan.spec.prompt.template], ['Build it.', 'plan']);
});

test('an empty write_roots leaves an agent step only its artifacts folder', () => {
  const r = loadFlow('flow.yaml', flowProject(change('write_roots: [tests]', 'write_roots: []')));
  assert.ok(r.ok, JSON.stringify(r));
  const tests = r.config.steps.tests.kind === 'ai' ? r.config.steps.tests.run : assert.fail();
  assert.deepEqual(tests.spec.guards?.writeRoots, []); // lr-run-flow adds the artifacts folder at launch
});

test('an agent step opted in to an unrestricted shell is a warning, so --check shows it too', () => {
  const base = flowProject(withEdge(change('  check: {', '  shell_agent: { prompt: prompts/x.md, permissions: { allow: [Bash], allow_unrestricted_shell: true } }\n  check: {'), '{ from: plan, to: shell_agent }'));
  const r = loadFlow('flow.yaml', base, RUN_IN);
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.config.warnings.includes(`steps.shell_agent: unrestricted shell: commands can write outside ${join(base, 'proj')}`), JSON.stringify(r.config.warnings));
  const alone = loadFlow('flow.yaml', base); // --check with no run: no folder to name
  assert.ok(alone.ok && alone.config.warnings.includes('steps.shell_agent: unrestricted shell: commands can write outside the folder'));
});

test('a flow that loops back to its first step names it with entry:', () => {
  const loop = `
budget_usd: 0
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }
steps:
  build: { prompt: prompts/plan.md, produces: [notes] }
  check: { shell: 'true', produces: [check_output] }
edges:
  - { from: build, to: check }
  - { from: check, to: build, condition: on_fail }
`;
  const without = loadFlow('flow.yaml', flowProject(loop));
  assert.deepEqual(without.ok ? [] : without.errors, ['flow.yaml: steps: no entry step: every step has a route into it; name the first one with entry:']);
  const named = loadFlow('flow.yaml', flowProject(loop.replace('budget_usd: 0', 'budget_usd: 0\nentry: build')));
  assert.ok(named.ok, JSON.stringify(named));
  assert.equal(named.config.flow.entry, 'build');
});

test('warnings: an ai step with no limits, and a join behind a conditional route', () => {
  const noLimits = loadFlow('flow.yaml', flowProject(change(', limits: { max_turns: 30 } }', ' }')));
  assert.ok(noLimits.ok, JSON.stringify(noLimits));
  const NONE = 'no limits.max_turns or limits.budget_usd, and the flow has no budget; nothing stops a looping agent';
  assert.deepEqual(noLimits.config.warnings, ['plan', 'implement', 'tests', 'review'].map((n) => `steps.${n}: ${NONE}`));
  // A flow budget stops a looping agent: each run may spend only what is left of it.
  const budgeted = loadFlow('flow.yaml', flowProject(change(', limits: { max_turns: 30 } }', ' }').replace('budget_usd: 0', 'budget_usd: 5')));
  assert.deepEqual(budgeted.ok && [budgeted.config.budgetUsd, budgeted.config.warnings], [5, []]);
  // --budget-usd is this run's ceiling, for the warning too
  const raised = loadFlow('flow.yaml', flowProject(change(', limits: { max_turns: 30 } }', ' }')), { ...RUN_IN, budgetUsd: 5 });
  assert.deepEqual(raised.ok && [raised.config.budgetUsd, raised.config.warnings], [5, []]);
  const join = loadFlow('flow.yaml', flowProject(`
budget_usd: 0
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }
steps:
  a: { prompt: prompts/a.md }
  c: { prompt: prompts/c.md }
  d: { prompt: prompts/d.md }
edges:
  - { from: a, to: d, condition: on_pass }
  - { from: a, to: c }
  - { from: c, to: d }
`));
  assert.ok(join.ok, JSON.stringify(join));
  assert.deepEqual(join.config.warnings, ['steps.d: waits for "a", whose route here is conditional; if it does not fire, d runs without it']);
  const placeholder = loadFlow('flow.yaml', flowProject(DELIVERY, { 'task.md': 'Fix {{issue}}.', 'prompts/plan.md': 'Plan {{issue}}.' }), RUN_IN);
  assert.ok(placeholder.ok, JSON.stringify(placeholder));
  assert.deepEqual(placeholder.config.warnings, ['--task: {{…}} is not filled in; the agent reads it as written', 'steps.plan.prompt: {{…}} is not filled in; the agent reads it as written']);
});

test('a plugin skill is checked when its plugin is in plugins:, and warned about when it is not', () => {
  const plan = (keys: string) => change('{ prompt: prompts/plan.md,', `{ prompt: prompts/plan.md, ${keys},`);
  const listed = (extra: Record<string, string>) => loadFlow('flow.yaml', flowProject(plan('plugins: [tools], skill: /tools:plan'), { 'tools/.keep': '', ...extra }));
  // Checked on the recipe alone, as the designer and the run sheet check it.
  const missing = listed({});
  assert.deepEqual(missing.ok ? [] : missing.errors, ['flow.yaml: steps.plan.skill: plugin "tools" has no skill or command "plan"']);
  assert.ok(listed({ 'tools/skills/plan/SKILL.md': 'x' }).ok);
  assert.ok(listed({ 'tools/commands/plan.md': 'x' }).ok);
  const unlisted = loadFlow('flow.yaml', flowProject(plan('skill: /tools:plan')));
  assert.ok(unlisted.ok, JSON.stringify(unlisted));
  assert.deepEqual(unlisted.config.warnings, ['steps.plan.skill: plugin "tools" is not in plugins:, so nothing checks it; the agent must already have it']);
});

test('toMermaid draws steps, routes and rework loops', () => {
  const f: FlowDef = {
    steps: [{ id: 'plan', requires: [], produces: [], approval: true, maxAttempts: 3 }, ...['check', 'fix', 'ship'].map((id) => ({ id, requires: [], produces: [], approval: false, maxAttempts: 3 }))],
    edges: [{ from: 'plan', to: 'check', condition: 'always' }, { from: 'check', to: 'ship', condition: 'on_pass' }, { from: 'check', to: 'fix', condition: 'on_fail' }, { from: 'fix', to: 'check', condition: 'always' }],
  };
  assert.equal(toMermaid(f), ['flowchart LR', '  n0["plan (approval)"]', '  n1["check"]', '  n2["fix"]', '  n3["ship"]', '  n0 --> n1', '  n1 -->|pass| n3', '  n1 -.->|fail ↺| n2', '  n2 --> n1'].join('\n'));
  const forward: FlowDef = { steps: [f.steps[1], f.steps[2]], edges: [{ from: 'check', to: 'fix', condition: 'on_fail' }] };
  assert.equal(toMermaid(forward).split('\n').at(-1), '  n0 -->|fail| n1');
});

test('sandbox: every step goes in the image', () => {
  const r = loadFlow('flow.yaml', flowProject(`sandbox: { image: alpine:latest, env: [CLAUDE_CODE_OAUTH_TOKEN] }\n${DELIVERY}`));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.sandbox, { runtime: 'docker', image: 'alpine:latest', env: ['CLAUDE_CODE_OAUTH_TOKEN'], egress: [] });
  const bad = loadFlow('flow.yaml', flowProject(`sandbox: { image: alpine, network: host }\n${DELIVERY}`));
  assert.ok(!bad.ok && bad.errors.some((e) => e.endsWith('sandbox.network: unknown key')), JSON.stringify(bad));
});

const osb = (extra = '') => flowProject(`sandbox: { runtime: opensandbox, image: lamproom:sandbox${extra} }\n${DELIVERY}`);

test('opensandbox derives egress and credentials from the steps adapters', () => {
  const r = loadFlow('flow.yaml', osb());
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.sandbox, {
    runtime: 'opensandbox',
    image: 'lamproom:sandbox',
    egress: ['api.anthropic.com', 'openrouter.ai'],
    credentials: ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENROUTER_API_KEY'],
  });
  assert.ok(r.config.warnings.includes("sandbox: agents' edits stay in the sandbox; the run ends with changes.patch to review"));
  assert.ok(!r.config.warnings.some((w) => w.includes('open network access')));
});

test('an explicit egress list replaces the defaults', () => {
  const r = loadFlow('flow.yaml', osb(', egress: [registry.npmjs.org, "*.anthropic.com"]'));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.sandbox?.runtime === 'opensandbox' && r.config.sandbox.egress, ['registry.npmjs.org', '*.anthropic.com']);
});

test('keys of the other runtime are errors', () => {
  const a = loadFlow('flow.yaml', osb(', env: [X]'));
  assert.ok(!a.ok && a.errors.some((e) => e.endsWith('sandbox.env: only for runtime docker')), JSON.stringify(a));
});

test('a docker sandbox takes egress hosts', () => {
  const r = loadFlow('flow.yaml', flowProject(`sandbox: { image: x, egress: [registry.npmjs.org] }\n${DELIVERY}`));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.sandbox, { runtime: 'docker', image: 'x', env: [], egress: ['registry.npmjs.org'] });
  const ip = loadFlow('flow.yaml', flowProject(`sandbox: { image: x, egress: ["10.0.0.1"] }\n${DELIVERY}`));
  assert.ok(!ip.ok && ip.errors.some((e) => e.endsWith('sandbox.egress.0: a host name or *.domain; IP addresses are not supported')), JSON.stringify(ip));
});

test('a docker sandbox still refuses credentials', () => {
  const r = loadFlow('flow.yaml', flowProject(`sandbox: { image: x, credentials: [OPENROUTER_API_KEY] }\n${DELIVERY}`));
  assert.ok(!r.ok && r.errors.some((e) => e.endsWith('sandbox.credentials: only for runtime opensandbox')), JSON.stringify(r));
});

test("sandbox.env names other than the agents' keys get a warning, and no step is called online", () => {
  const r = loadFlow('flow.yaml', flowProject(`sandbox: { image: x, env: [GITHUB_TOKEN, CLAUDE_CODE_OAUTH_TOKEN] }\n${DELIVERY}`));
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.config.warnings.includes("sandbox: GITHUB_TOKEN goes into agents' boxes as it is; the proxy keeps out only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY"));
  assert.ok(!r.config.warnings.some((w) => w.includes('CLAUDE_CODE_OAUTH_TOKEN goes') || w.includes('open network access')));
});

test('an IP in egress is an error', () => {
  const r = loadFlow('flow.yaml', osb(', egress: ["10.0.0.1"]'));
  assert.ok(!r.ok && r.errors.some((e) => e.endsWith('sandbox.egress.0: a host name or *.domain; IP addresses are not supported')), JSON.stringify(r));
});

test('a credential OpenSandbox cannot inject is an error, not silently dropped', () => {
  const r = loadFlow('flow.yaml', osb(', credentials: [GITHUB_TOKEN]'));
  assert.ok(!r.ok && r.errors.some((e) => e.endsWith('sandbox.credentials.0: OpenSandbox injects only CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY')), JSON.stringify(r));
});

test("an empty shell: runs the project's check_command, and a run in a folder without one is refused", () => {
  const empty = change('{ shell: pnpm test,', '{ shell: null,');
  const alone = loadFlow('flow.yaml', flowProject(empty));
  assert.ok(alone.ok, JSON.stringify(alone)); // a recipe alone has no project yet
  assert.deepEqual(alone.config.steps.check, { kind: 'shell', command: '', timeoutMinutes: 30, fromProject: true });
  assert.deepEqual(alone.config.warnings, ["steps.check.shell: empty, so it runs the check_command in .lamproom.yaml of the folder it runs in; a run where none is set is refused"]);

  const none = loadFlow('flow.yaml', flowProject(empty), RUN_IN);
  assert.ok(!none.ok && none.errors.some((l) => /steps\.check\.shell: empty, so it runs the project's check_command, and .*proj\/\.lamproom\.yaml sets none/.test(l)), JSON.stringify(none));

  const r = loadFlow('flow.yaml', flowProject(empty, { 'proj/.lamproom.yaml': 'check_command: node --test\n' }), RUN_IN);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.steps.check, { kind: 'shell', command: 'node --test', timeoutMinutes: 30, fromProject: true });
});

test("the analysis's check and app commands run where .lamproom.yaml sets none, and the file's own override them", () => {
  const empty = change('{ shell: pnpm test,', '{ shell: null,');
  const proposed = { checkCommand: 'pnpm lint', appCommand: 'pnpm dev --port $PORT' };
  const fromAnalysis = loadFlow('flow.yaml', flowProject(empty), { ...RUN_IN, proposed });
  assert.ok(fromAnalysis.ok, JSON.stringify(fromAnalysis));
  assert.deepEqual(fromAnalysis.config.steps.check, { kind: 'shell', command: 'pnpm lint', timeoutMinutes: 30, fromProject: true });
  const own = loadFlow('flow.yaml', flowProject(empty, { 'proj/.lamproom.yaml': 'check_command: node --test\n' }), { ...RUN_IN, proposed });
  assert.ok(own.ok, JSON.stringify(own));
  assert.deepEqual(own.config.steps.check, { kind: 'shell', command: 'node --test', timeoutMinutes: 30, fromProject: true });
  const app = loadFlow('flow.yaml', flowProject(APP_FLOW()), { ...RUN_IN, proposed });
  assert.ok(app.ok, JSON.stringify(app));
  assert.deepEqual(decode((app.config.steps.run_app as { appArg: string }).appArg), { command: 'pnpm dev --port $PORT', paths: ['/'] });
});

// --- app: true, a step that runs the project's app check (app-check.ts)

const APP_FLOW = (step = '{ app: true, produces: [app_output] }') => `budget_usd: 0\nsteps:\n  run_app: ${step}\n`;
const b64 = (app: object) => Buffer.from(JSON.stringify(app)).toString('base64url');
const decode = (arg: string) => JSON.parse(Buffer.from(arg, 'base64url').toString('utf8'));
const loadApp = (step: string, project?: string) => loadFlow('flow.yaml', flowProject(APP_FLOW(step), project === undefined ? {} : { 'proj/.lamproom.yaml': project }), RUN_IN);

test("an app step becomes a shell step that runs app-check on the project's app:", () => {
  const r = loadApp('{ app: true, produces: [app_output] }', 'app: { command: "pnpm dev --port $PORT", paths: ["/", "/about"] }\n');
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(existsSync(APP_CHECK) && APP_CHECK.endsWith('app-check.ts'), APP_CHECK);
  const appArg = b64({ command: 'pnpm dev --port $PORT', paths: ['/', '/about'] });
  assert.deepEqual(r.config.steps.run_app, { kind: 'shell', command: `node ${q(APP_CHECK)} ${q(appArg)}`, timeoutMinutes: 30, app: true, appArg });
  assert.deepEqual(r.config.warnings, []);
  const dflt = loadApp('{ app: true }', 'app: { command: "node server.js" }\n');
  const step = dflt.ok ? dflt.config.steps.run_app : assert.fail(JSON.stringify(dflt));
  assert.deepEqual(decode(step.kind === 'shell' ? step.appArg! : ''), { command: 'node server.js', paths: ['/'] });
});

test("app-check's argument is one word of A-Za-z0-9_- that decodes to the project's app, whatever its command holds", () => {
  const command = `.\\server.js --port $PORT; it's "quoted" \\ back\\slash 'x'; echo $(not run) \`no\``;
  const r = loadApp('{ app: true }', `app: { command: ${JSON.stringify(command)}, paths: ["/a b", "/it's"] }\n`);
  assert.ok(r.ok, JSON.stringify(r));
  const step = r.config.steps.run_app;
  assert.ok(step.kind === 'shell' && step.appArg !== undefined);
  assert.match(step.appArg, /^[A-Za-z0-9_-]+$/, 'nothing a shell or Windows quoting can change');
  assert.deepEqual(decode(step.appArg), { command, paths: ['/a b', "/it's"] });
  // quoted once: the path, then the argument, each as one word; the shell hands node the argument as it is
  const head = `node ${q(APP_CHECK)} `;
  assert.equal(step.command, `${head}${q(step.appArg)}`);
  assert.equal(spawnSync('sh', ['-c', `printf %s ${step.command.slice(head.length)}`], { encoding: 'utf8' }).stdout, step.appArg);
});

test('an app step in a project with no app: echoes that it did not run, passes, and the load warns', () => {
  // an empty file, or one of comments, is what removing the only key leaves: no settings, as a missing file
  for (const project of [undefined, 'check_command: pnpm test\n', '', '\n', '# the app: was here\n', '---\n', 'null\n']) {
    const r = loadApp('{ app: true, produces: [app_output] }', project);
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(r.config.steps.run_app, { kind: 'shell', command: "echo 'no app: in .lamproom.yaml; not run'", timeoutMinutes: 30 });
    assert.deepEqual(r.config.warnings, ['steps.run_app.app: no app: in .lamproom.yaml of the folder it runs in, so this step does not run the app']);
    assert.equal(spawnSync('sh', ['-c', (r.config.steps.run_app as { command: string }).command], { encoding: 'utf8' }).stdout, 'no app: in .lamproom.yaml; not run\n');
  }
});

test('a recipe checked alone has no project: an app step waits for the folder it runs in, with a warning', () => {
  const r = loadFlow('flow.yaml', flowProject(APP_FLOW()));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.steps.run_app, { kind: 'shell', command: '', timeoutMinutes: 30, app: true });
  assert.deepEqual(r.config.warnings, ['steps.run_app.app: runs the app: in .lamproom.yaml of the folder it runs in; a run where none is set skips it']);
});

test('an app step takes no shell, manual or agent keys, and app is only ever true', () => {
  const none = 'app: { command: x }\n';
  const cases: [string, string][] = [
    ['{ app: true, shell: pnpm test }', 'steps.run_app: set app or shell, not both'],
    ['{ app: true, shell: null }', 'steps.run_app: set app or shell, not both'],
    ['{ app: true, manual: Look at it }', 'steps.run_app: set app or manual, not both'],
    ['{ app: true, model: sonnet }', 'steps.run_app.model: not used by an app step'],
    ['{ app: true, prompt: prompts/x.md }', 'steps.run_app.prompt: not used by an app step'],
    ['{ app: true, write_roots: [src] }', 'steps.run_app.write_roots: not used by an app step'],
    ['{ app: true, produces: [a, b] }', 'steps.run_app.produces: an app step writes one artifact'],
  ];
  for (const [step, line] of cases) {
    const r = loadApp(step, none);
    assert.ok(!r.ok && r.errors.some((e) => e.endsWith(`flow.yaml: ${line}`)), `${step}: ${JSON.stringify(r)}`);
  }
  const off = loadApp('{ app: false }', none);
  assert.ok(!off.ok && off.errors.some((e) => e.includes('steps.run_app.app')), JSON.stringify(off));
});

test('an app step is refused under runtime: opensandbox, and runs under docker', () => {
  const yaml = (runtime: string) => `sandbox: { runtime: ${runtime}, image: x }\n${APP_FLOW()}`;
  const files = { 'proj/.lamproom.yaml': 'app: { command: x }\n' };
  const os = loadFlow('flow.yaml', flowProject(yaml('opensandbox'), files), RUN_IN);
  assert.ok(!os.ok && os.errors.some((e) => e.endsWith("flow.yaml: steps.run_app.app: not available under runtime: opensandbox; its box does not mount Lamproom's code")), JSON.stringify(os));
  const docker = loadFlow('flow.yaml', flowProject(yaml('docker'), files), RUN_IN);
  assert.ok(docker.ok, JSON.stringify(docker));
});

// --- classes: the profile in use picks a step's model

/** balanced: standard → claude-code sonnet · high; deep → no opencode model. Sonnet takes low and high. */
const RULES: ModelRules = {
  problem: () => undefined,
  warning: () => undefined,
  resolveClass: (cls, cli) => (cls === 'standard' && cli === 'claude-code' ? { model: 'sonnet', effort: 'high', profile: 'balanced' } : { error: `no ${cli} model for ${cls} in balanced` }),
  efforts: (cli, model) => (cli === 'claude-code' && model === 'sonnet' ? ['low', 'high'] : undefined),
};
const classFlow = (step: string, defaults = 'adapter: claude-code') => `budget_usd: 1\ndefaults: { ${defaults} }\nsteps:\n  x: { prompt: prompts/x.md${step} }\n`;
const loadClass = (yaml: string, rules?: ModelRules) => loadFlow('flow.yaml', flowProject(yaml), RUN_IN, undefined, rules);

test('a step with no model asks for standard, and the profile in use picks its model and effort', () => {
  const r = loadClass(classFlow(''), RULES);
  assert.ok(r.ok, JSON.stringify(r));
  const x = r.config.steps.x.kind === 'ai' ? r.config.steps.x : assert.fail();
  assert.deepEqual([x.run.spec.model, x.run.spec.effort, x.resolved, r.config.warnings], ['sonnet', 'high', { class: 'standard', profile: 'balanced' }, []]);
  // a step's own effort beats the cell's
  const low = loadClass(classFlow(', effort: low'), RULES);
  assert.ok(low.ok && low.config.steps.x.kind === 'ai' && low.config.steps.x.run.spec.effort === 'low', JSON.stringify(low));
});

test('a class is refused before launch when its cell is empty, or its effort is one the model does not take', () => {
  assert.deepEqual(loadClass(classFlow(', adapter: opencode, class: deep'), RULES), { ok: false, errors: ['flow.yaml: steps.x.class: no opencode model for deep in balanced'] });
  assert.deepEqual(loadClass(classFlow(', effort: max'), RULES), { ok: false, errors: ['flow.yaml: steps.x.effort: sonnet has no max effort; it takes low, high'] });
  // a model named directly is checked the same way
  assert.deepEqual(loadClass(classFlow(', model: sonnet, effort: max'), RULES), { ok: false, errors: ['flow.yaml: steps.x.effort: sonnet has no max effort; it takes low, high'] });
});

test('class and model on one level is an error; a step names a model directly with a warning', () => {
  assert.deepEqual(loadClass(classFlow(', class: fast, model: sonnet'), RULES), { ok: false, errors: ['flow.yaml: steps.x: set class or model, not both'] });
  assert.deepEqual(loadClass(classFlow('', 'adapter: claude-code, class: fast, model: sonnet'), RULES), { ok: false, errors: ['flow.yaml: defaults: set class or model, not both'] });
  // the step's own model beats the class in defaults
  const r = loadClass(classFlow(', model: opus', 'adapter: claude-code, class: standard'), RULES);
  assert.ok(r.ok, JSON.stringify(r));
  const x = r.config.steps.x.kind === 'ai' ? r.config.steps.x : assert.fail();
  assert.deepEqual([x.run.spec.model, x.run.spec.effort, x.resolved], ['opus', undefined, undefined]);
  assert.deepEqual(r.config.warnings, ['steps.x.model: names a model directly; class: lets the profile in use pick it']);
});

test('an effort beside a model in defaults does not carry over to a class the step asks for; a step\'s class beats a model in defaults', () => {
  const r = loadClass(classFlow(', class: standard', 'adapter: claude-code, model: opus, effort: low'), RULES);
  assert.ok(r.ok, JSON.stringify(r));
  const x = r.config.steps.x.kind === 'ai' ? r.config.steps.x : assert.fail();
  assert.deepEqual([x.run.spec.model, x.run.spec.effort, x.resolved, r.config.warnings], ['sonnet', 'high', { class: 'standard', profile: 'balanced' }, []]);
  // an effort beside the class in defaults still beats the cell's
  const both = loadClass(classFlow('', 'adapter: claude-code, class: standard, effort: low'), RULES);
  assert.ok(both.ok && both.config.steps.x.kind === 'ai' && both.config.steps.x.run.spec.effort === 'low', JSON.stringify(both));
});

test("the app's table: an empty cell and a saved effort the model no longer lists refuse the run, as does a named model's effort", () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'lr-classes-')));
  const balanced = { ...APP_DEFAULTS.modelClasses.profiles.balanced, deep: { 'claude-code': null, opencode: null } };
  assert.ok(updateAppSettings(data, { modelClasses: { ...APP_DEFAULTS.modelClasses, profiles: { ...APP_DEFAULTS.modelClasses.profiles, balanced } } }).ok);
  // listed after the table was saved: sonnet no longer takes high, the effort balanced's standard cell holds
  mkdirSync(join(data, 'agent-models'));
  writeFileSync(join(data, 'agent-models', 'claude-code.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), models: [{ id: 'sonnet', name: 'Sonnet', efforts: ['low', 'medium'] }] }));
  const rules = modelRules(data);
  assert.deepEqual(loadClass(classFlow(', class: deep'), rules), { ok: false, errors: ['flow.yaml: steps.x.class: no claude-code model for deep in balanced'] });
  assert.deepEqual(loadClass(classFlow(''), rules), { ok: false, errors: ['flow.yaml: steps.x.class: sonnet has no high effort; it takes low, medium'] });
  assert.deepEqual(loadClass(classFlow(', model: sonnet, effort: max'), rules), { ok: false, errors: ['flow.yaml: steps.x.effort: sonnet has no max effort; it takes low, medium'] });
});

test('without the model rules, a step with no model keeps today\'s error', () => {
  assert.deepEqual(loadClass(classFlow('')), { ok: false, errors: ['flow.yaml: steps.x.model: required'] });
});

test("an effort from defaults that a step's own model does not take is dropped with a warning; the step's own is refused", () => {
  // R12; sonnet takes low and high
  for (const defaults of ['adapter: claude-code, model: opus, effort: max', 'adapter: claude-code, class: standard, effort: max']) {
    const r = loadClass(classFlow(', model: sonnet', defaults), RULES);
    assert.ok(r.ok, `${defaults}: ${JSON.stringify(r)}`);
    const x = r.config.steps.x.kind === 'ai' ? r.config.steps.x : assert.fail();
    assert.equal(x.run.spec.effort, undefined);
    assert.ok(r.config.warnings.includes('steps.x.effort: sonnet has no max effort; the max from defaults is dropped'), JSON.stringify(r.config.warnings));
  }
  // a listed inherited effort still carries over
  const low = loadClass(classFlow(', model: sonnet', 'adapter: claude-code, model: opus, effort: low'), RULES);
  assert.ok(low.ok && low.config.steps.x.kind === 'ai' && low.config.steps.x.run.spec.effort === 'low', JSON.stringify(low));
  // the step's own unlisted effort is still refused, as is one beside a model in defaults
  assert.deepEqual(loadClass(classFlow(', model: sonnet, effort: max', 'adapter: claude-code, effort: low'), RULES), { ok: false, errors: ['flow.yaml: steps.x.effort: sonnet has no max effort; it takes low, high'] });
  assert.deepEqual(loadClass(classFlow('', 'adapter: claude-code, model: sonnet, effort: max'), RULES), { ok: false, errors: ['flow.yaml: steps.x.effort: sonnet has no max effort; it takes low, high'] });
});

test('a model in defaults warns once, naming defaults.model', () => {
  const yaml = 'budget_usd: 1\ndefaults: { adapter: claude-code, model: opus }\nsteps:\n  x: { prompt: prompts/x.md }\n  y: { prompt: prompts/x.md }\nedges: [{ from: x, to: y }]\n';
  const r = loadClass(yaml, RULES);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.config.warnings, ['defaults.model: names a model directly; class: lets the profile in use pick it']);
});

// --- draft mode: every ai step on OpenCode and OpenRouter's free router (specs/2026-11-30-draft-mode-free-router-design.md)

const DRAFT_IN = { ...RUN_IN, draft: true };

test('draft mode puts every ai step on OpenCode and the free router, whatever it names; a shell step stays', () => {
  // deep has no claude-code cell in RULES, and tests names a paid model: draft mode overrides both
  const yaml = change('defaults: { adapter: claude-code, model: sonnet,', 'defaults: { adapter: claude-code, class: deep, effort: max,');
  const r = loadFlow('flow.yaml', flowProject(yaml), DRAFT_IN, undefined, RULES);
  assert.ok(r.ok, JSON.stringify(r));
  const ai = Object.entries(r.config.steps).flatMap(([n, s]) => (s.kind === 'ai' ? [[n, s.run.adapter, s.run.spec.model, s.run.spec.effort, s.resolved, s.draft]] : []));
  assert.deepEqual(ai, ['plan', 'implement', 'tests', 'review'].map((n) => [n, 'opencode', DRAFT_MODEL, undefined, undefined, true]));
  assert.deepEqual(r.config.steps.check, { kind: 'shell', command: 'pnpm test', timeoutMinutes: 30 });
  assert.deepEqual(agentNeeds(r.config.steps), [NEEDS.openrouter]);
  assert.ok(!r.config.warnings.some((w) => w.includes('names a model directly')), r.config.warnings.join('\n'));
});

test("a draft run gives an ai step a 30 minute limit unless the step sets its own, higher or lower; outside draft mode there is none", () => {
  const limits = (r: ReturnType<typeof loadFlow>) => {
    assert.ok(r.ok, JSON.stringify(r));
    return Object.fromEntries(Object.entries(r.config.steps).map(([n, s]) => [n, s.kind === 'manual' ? undefined : s.timeoutMinutes]));
  };
  const own = change('plan: { prompt: prompts/plan.md,', 'plan: { prompt: prompts/plan.md, timeout_minutes: 90,');
  assert.equal(DRAFT_TIMEOUT_MINUTES, 30);
  assert.deepEqual(limits(loadFlow('flow.yaml', flowProject(DELIVERY), DRAFT_IN)), { plan: 30, implement: 30, tests: 30, check: 30, review: 30 });
  assert.deepEqual(limits(loadFlow('flow.yaml', flowProject(own), DRAFT_IN)), { plan: 90, implement: 30, tests: 30, check: 30, review: 30 });
  assert.deepEqual(limits(loadFlow('flow.yaml', flowProject(own), RUN_IN)), { plan: 90, implement: undefined, tests: undefined, check: 30, review: undefined });
  // a step's own limit wins below the draft one too
  const low = change('plan: { prompt: prompts/plan.md,', 'plan: { prompt: prompts/plan.md, timeout_minutes: 5,');
  assert.deepEqual(limits(loadFlow('flow.yaml', flowProject(low), DRAFT_IN)), { plan: 5, implement: 30, tests: 30, check: 30, review: 30 });
});

test('a draft run is refused when the free router is not approved, and warned of as a free model when it is', () => {
  const base = flowProject(classFlow(''));
  const data = join(base, 'data');
  assert.deepEqual(loadFlow('flow.yaml', base, DRAFT_IN, undefined, modelRules(data)), {
    ok: false,
    errors: [`flow.yaml: steps.x.model: ${DRAFT_MODEL} is not an approved model; approve it in ${MODELS_PAGE}`],
  });
  assert.ok(updateAppSettings(data, { opencodeModels: [{ id: DRAFT_MODEL, free: true, price: { in: 0, out: 0 }, approvedAt: '2026-11-30T00:00:00.000Z' }] }).ok);
  const r = loadFlow('flow.yaml', base, DRAFT_IN, undefined, modelRules(data));
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.config.warnings.includes(`steps.x.model: ${DRAFT_MODEL} is ${FREE_WARNING}`), r.config.warnings.join('\n'));
});

test("a flow's own sandbox lists get what the free router needs in a draft run, and keep their own", () => {
  const os = loadFlow('flow.yaml', osb(', egress: [registry.npmjs.org], credentials: [CLAUDE_CODE_OAUTH_TOKEN]'), DRAFT_IN);
  assert.ok(os.ok, JSON.stringify(os));
  assert.deepEqual(os.config.sandbox?.runtime === 'opensandbox' && [os.config.sandbox.egress, os.config.sandbox.credentials], [['registry.npmjs.org', 'openrouter.ai'], ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENROUTER_API_KEY']]);
  const dk = loadFlow('flow.yaml', flowProject(`sandbox: { image: alpine, env: [FOO] }\n${DELIVERY}`), DRAFT_IN);
  assert.ok(dk.ok, JSON.stringify(dk));
  assert.deepEqual(dk.config.sandbox?.runtime === 'docker' && dk.config.sandbox.env, ['FOO', 'OPENROUTER_API_KEY']);
});

test("a plugin command, which only Claude Code runs, refuses a draft run instead of running without it", () => {
  const yaml = change('{ prompt: prompts/plan.md,', '{ prompt: prompts/plan.md, plugins: [tools], skill: /tools:plan,');
  const base = flowProject(yaml, { 'tools/.keep': '', 'tools/commands/plan.md': 'x' });
  assert.ok(loadFlow('flow.yaml', base, RUN_IN).ok);
  assert.deepEqual(loadFlow('flow.yaml', base, DRAFT_IN), { ok: false, errors: ['flow.yaml: steps.plan.skill: "plan" is a command of plugin "tools", and OpenCode loads only skills (SKILL.md)'] });
});

test('a skill the library holds mounts its installed commit; a plugin nowhere is refused when the library is asked', () => {
  const lib = (dirs: Record<string, string>): ModelRules => ({ problem: () => undefined, warning: () => undefined, libraryPlugin: (n) => dirs[n] });
  const audit = { 'store/audit/abc123/.claude-plugin/plugin.json': '{"name":"audit"}', 'store/audit/abc123/skills/deps/SKILL.md': '---\nname: deps\n---\nAudit.\n' };
  const load = (keys: string, extra: Record<string, string> = audit) => {
    const base = flowProject(change('{ prompt: prompts/plan.md,', `{ prompt: prompts/plan.md, ${keys},`), extra);
    return { base, r: loadFlow('flow.yaml', base, undefined, undefined, lib({ audit: join(base, 'store/audit/abc123') })) };
  };
  const { base, r } = load('skill: /audit:deps');
  assert.ok(r.ok, JSON.stringify(r));
  const plan = r.config.steps.plan;
  assert.ok(plan.kind === 'ai');
  assert.deepEqual(plan.run.spec.capabilities, [{ id: 'audit', provider: 'claude-code', mount: { kind: 'plugin_dir', path: join(base, 'store/audit/abc123'), skills: ['skills'] } }]);
  assert.equal(plan.run.spec.prompt.invocation, '/audit:deps');
  assert.ok(!r.config.warnings.some((w) => w.includes('.skill')), r.config.warnings.join('\n'));

  const nope = load('skill: /audit:nope').r;
  assert.deepEqual(nope.ok ? [] : nope.errors, ['flow.yaml: steps.plan.skill: plugin "audit" has no skill or command "nope"']);
  const ghost = load('skill: /ghost:x').r;
  assert.deepEqual(ghost.ok ? [] : ghost.errors, ['flow.yaml: steps.plan.skill: no plugin "ghost" in plugins: or in the library; install it on the Library page']);

  // A plugins: folder of that name wins over the library.
  const listed = load('plugins: [tools], skill: /audit:deps', { ...audit, 'tools/.claude-plugin/plugin.json': '{"name":"audit"}', 'tools/skills/deps/SKILL.md': 'x' });
  assert.ok(listed.r.ok, JSON.stringify(listed.r));
  const step = listed.r.config.steps.plan;
  assert.ok(step.kind === 'ai');
  assert.deepEqual(step.run.spec.capabilities?.map((c) => c.mount.kind === 'plugin_dir' && c.mount.path), [join(listed.base, 'tools')]);

  // /local:<name> is still a skills: folder: the library is never asked for local.
  const local = load('skills: [mine/echo], skill: /local:echo', { 'mine/echo/SKILL.md': '---\nname: echo\n---\nEcho.\n' }).r;
  assert.ok(local.ok, JSON.stringify(local));
  const typo = load('skills: [mine/echo], skill: /local:typo', { 'mine/echo/SKILL.md': '---\nname: echo\n---\nEcho.\n' }).r;
  assert.deepEqual(typo.ok ? [] : typo.errors, ['flow.yaml: steps.plan.skill: no skill "typo" in skills']);
});

test('the shipped SDLC flow runs the app between the check and the review', () => {
  const file = fileURLToPath(new URL('../../../flows/sdlc.yaml', import.meta.url));
  const r = loadFlow(file, dirname(file), undefined, undefined, { ...RULES, resolveClass: () => ({ model: 'sonnet', effort: 'high', profile: 'balanced' }) });
  assert.ok(r.ok, JSON.stringify(r));
  const { flow, steps } = r.config;
  assert.equal(steps.run_app.kind, 'shell');
  assert.deepEqual(flow.steps.find((s) => s.id === 'run_app')?.produces, ['app_output']);
  assert.ok(flow.steps.find((s) => s.id === 'review')?.requires.includes('app_output'));
  const edges = flow.edges.filter((e) => e.from === 'run_app' || e.to === 'run_app').map((e) => `${e.from}>${e.to}:${e.condition}`);
  assert.deepEqual(edges, ['check>run_app:on_pass', 'run_app>review:on_pass', 'run_app>implement:on_fail']);
  assert.ok(!flow.edges.some((e) => e.from === 'check' && e.to === 'review'), 'the review comes only after the app step');
});

test('the shipped feature, bugfix and plan flows load, each agent step invoking its own skill', () => {
  for (const name of ['feature', 'bugfix', 'plan']) {
    const file = fileURLToPath(new URL(`../../../flows/${name}.yaml`, import.meta.url));
    const r = loadFlow(file, dirname(file), undefined, undefined, { ...RULES, resolveClass: () => ({ model: 'sonnet', effort: 'high', profile: 'balanced' }) });
    assert.ok(r.ok, `${name}: ${JSON.stringify(r.ok ? '' : r.errors)}`);
    for (const [id, step] of Object.entries(r.config.steps)) {
      if (step.kind === 'ai') assert.match(step.run.spec.prompt.invocation ?? '', /^\/local:[a-z-]+$/, `${name}.${id}`);
    }
  }
});
