import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { DELIVERY } from '../../packages/cli/test/fixtures/flow.ts';
import {
  addStep,
  connect,
  edgesOf,
  egressError,
  effortText,
  fromFlowValues,
  fromValues,
  layout,
  modelText,
  nextCondition,
  remove,
  renameStep,
  reworked,
  setCondition,
  shape,
  stepNameError,
  stepsOf,
  target,
  toDraft,
  toFlowValues,
  toValues,
  upstream,
  isMapping,
} from './draft.ts';
import type { Draft } from './draft.ts';

const delivery = () => toDraft(parse(DELIVERY)) as Draft;
const pairs = (d: Draft) => edgesOf(d).map((e) => `${e.from}>${e.to}${e.condition ? ` ${e.condition}` : ''}`);

test('a parsed flow file becomes a draft, or the reason the canvas cannot draw it', () => {
  assert.deepEqual(stepsOf(toDraft(parse('budget_usd: 0\nsteps:\n  a:\n')) as Draft), { a: {} });
  assert.deepEqual(
    ['- a', 'steps: [a]', 'steps: { a: 1 }', 'edges: {}', 'edges: [{ from: a, to: [b, c] }]'].map((y) => toDraft(parse(y))),
    ['the file is not a mapping of keys', 'steps: not a mapping of step names', 'steps.a: not a mapping of keys', 'edges: not a list', 'edges.0: needs one from step and one to step'],
  );
});

test('a step name needs a letter, as the loader says', () => {
  assert.equal(stepNameError('step-6'), undefined);
  assert.equal(stepNameError('7a'), undefined);
  assert.equal(stepNameError('7'), 'a step name needs a letter; JavaScript would move it to the front');
  assert.equal(stepNameError('Plan'), 'lowercase letters, digits, - and _ only');
});

test('steps are added, renamed and removed with their routes and entry', () => {
  const [added, id] = addStep(delivery(), 'review');
  assert.equal(id, 'step-6');
  assert.deepEqual(pairs(added).at(-1), 'review>step-6');
  assert.equal(addStep(added)[1], 'step-7');

  const renamed = renameStep({ ...delivery(), entry: 'plan' }, 'plan', 'design');
  assert.deepEqual(Object.keys(stepsOf(renamed)), ['design', 'implement', 'tests', 'check', 'review']);
  assert.deepEqual([renamed.entry, pairs(renamed).slice(0, 2)], ['design', ['design>implement', 'design>tests']]);
  const taken = delivery();
  assert.equal(renameStep(taken, 'plan', 'tests'), taken); // a name another step has is refused

  const removed = remove({ ...delivery(), entry: 'plan' }, ['plan'], [6]);
  assert.deepEqual([Object.keys(stepsOf(removed)).length, removed.entry], [4, undefined]);
  assert.deepEqual(pairs(removed), ['implement>check', 'tests>check', 'check>review on_pass', 'check>implement on_fail']);
});

test('a drawn route starts as always, or as a failure route back when it closes a loop', () => {
  const d = delivery();
  assert.deepEqual(pairs(connect(d, 'tests', 'review')).at(-1), 'tests>review');
  assert.deepEqual(pairs(connect(d, 'review', 'plan')).at(-1), 'review>plan on_fail');
  assert.deepEqual(pairs(connect(d, 'check', 'check')).at(-1), 'check>check on_fail');
  assert.equal(connect(d, 'plan', 'tests'), d); // already there
  // The label cycles always → on_pass → on_fail; always is written by leaving condition out.
  assert.deepEqual([nextCondition('always'), nextCondition('on_pass'), nextCondition('on_fail')], ['on_pass', 'on_fail', 'always']);
  assert.deepEqual(edgesOf(setCondition(d, 4, 'always'))[4], { from: 'check', to: 'review' });
  assert.deepEqual(edgesOf(setCondition(d, 0, 'on_pass'))[0], { from: 'plan', to: 'implement', condition: 'on_pass' });
});

test('what the inspector reads off the graph: types from upstream, steps that rework leads back to', () => {
  const d = delivery();
  assert.deepEqual([...upstream(d, 'review')].sort(), ['check_output', 'notes', 'plan', 'test_notes']);
  assert.deepEqual([...upstream(d, 'implement')], ['plan']); // review's notes come back by rework, not from upstream
  assert.deepEqual([...reworked(d)], ['implement']);
});

test('the layout puts a step one column past its longest forward path, and leaves rework out', () => {
  assert.deepEqual(layout(delivery()), {
    plan: { x: 0, y: 0 },
    implement: { x: 200, y: -52 },
    tests: { x: 200, y: 52 },
    check: { x: 400, y: 0 },
    review: { x: 600, y: 0 },
  });
  // A forward loop is an error the check reports. While it is there, the steps keep their places: here, turning
  // check → review into a fail route makes review → implement forward, closing implement → check → review.
  const looped = setCondition(delivery(), 4, 'on_fail');
  assert.deepEqual(layout(looped), layout(delivery()));
  const pair = toDraft(parse('steps: { a: {}, b: {} }\nedges: [{ from: a, to: b }, { from: b, to: a }]')) as Draft;
  assert.deepEqual(layout(pair), { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } });
});

test('the library glyph comes from the graph', () => {
  const e = (from: string, to: string, condition = 'always') => ({ from, to, condition });
  const abc = ['a', 'b', 'c'];
  assert.deepEqual(
    [
      shape(abc, [e('a', 'b'), e('b', 'c')]),
      shape(abc, [e('a', 'b'), e('a', 'c')]),
      shape(abc, [e('a', 'b'), e('b', 'c'), e('c', 'b', 'on_fail')]),
      shape(['a', 'b', 'c', 'd'], [e('a', 'b'), e('a', 'c'), e('b', 'd'), e('c', 'd'), e('d', 'a', 'on_fail')]),
      shape(abc, [e('a', 'b', 'on_pass'), e('a', 'c', 'on_fail')]),
    ],
    ['linear', 'fan', 'loop', 'fanloop', 'branch'],
  );
});

test("the inspector's fields map onto the step's keys and back, changing only what was edited", () => {
  const d = delivery();
  for (const [id, s] of Object.entries(stepsOf(d))) assert.deepEqual(fromValues(toValues(id, s), s), s, id);

  const tests = stepsOf(d).tests;
  const edited = fromValues({ ...toValues('tests', tests), budget: '1.5', model: '', write_roots: [], gate: true }, tests);
  assert.deepEqual(edited, {
    adapter: 'opencode',
    prompt: 'prompts/tests.md',
    requires: ['plan'],
    produces: ['test_notes'],
    limits: { budget_usd: 1.5 },
    gate: 'approval',
  });
  // A shell step takes no agent keys, so a step that becomes one drops them; one that stops being one drops `shell`.
  const asShell = fromValues({ ...toValues('tests', { ...tests, guards: { deny_paths: ['x'] } }), kind: 'shell', shell: 'pnpm test' }, { ...tests, guards: { deny_paths: ['x'] } });
  assert.deepEqual(asShell, { requires: ['plan'], produces: ['test_notes'], shell: 'pnpm test' });
  assert.deepEqual(fromValues({ ...toValues('check', stepsOf(d).check), kind: 'agent', prompt: 'p.md' }, stepsOf(d).check), { produces: ['check_output'], prompt: 'p.md' });
});

test("the flow's own fields: an emptied one leaves, and a new or refilled one goes where the reference writes it", () => {
  const d = delivery();
  assert.deepEqual(fromFlowValues(toFlowValues(d), d), d);
  const out = fromFlowValues({ ...toFlowValues(d), budget: '2', entry: 'plan', max_turns: '', adapter: '' }, d);
  assert.deepEqual(Object.keys(out), ['budget_usd', 'entry', 'defaults', 'steps', 'edges']);
  assert.deepEqual([out.budget_usd, out.entry, out.defaults], [2, 'plan', { model: 'sonnet' }]);
  // Typing a new budget over the old one: for a moment there is none, then it comes back, at the top.
  const emptied = fromFlowValues({ ...toFlowValues(d), budget: '' }, d);
  assert.equal('budget_usd' in emptied, false);
  assert.deepEqual(Object.keys(fromFlowValues({ ...toFlowValues(d), budget: '7' }, emptied)), ['budget_usd', 'defaults', 'steps', 'edges']);
});

test('a check line points at its step, its route, or the flow', () => {
  assert.deepEqual(
    [
      'steps.review: requires "summary", and no step before it produces that',
      'steps.tests.write_roots.0: must be a path inside the folder, relative to it',
      'edges.3: repeats the edge a → b; keep one and set its condition',
      'entry: unknown step "x"',
      'steps: no entry step: every step has a route into it; name the first one with entry:',
      'budget_usd: required: the most the whole flow may spend, in dollars; 0 for no ceiling',
    ].map(target),
    [{ step: 'review' }, { step: 'tests' }, { edge: 3 }, { flow: true }, { flow: true }, { flow: true }],
  );
});

test('class: what picks the model is shown, a model typed in removes the class on its level, and the class is kept otherwise', () => {
  const d: Draft = { defaults: { adapter: 'claude-code', class: 'deep' }, steps: { a: { prompt: 'a.md' }, b: { prompt: 'b.md', class: 'fast' }, c: { prompt: 'c.md', model: 'opus' } } };
  const { a, b, c } = stepsOf(d);
  assert.deepEqual([modelText(d, a), modelText(d, b), modelText(d, c), modelText({}, {})], ['deep class', 'fast class', 'opus', 'standard class']);
  assert.equal(modelText({ defaults: { model: 'sonnet' } }, b), 'fast class'); // a step's class beats a model in defaults
  // round trips keep the class
  assert.deepEqual(fromValues(toValues('b', b), b), b);
  assert.deepEqual(fromFlowValues(toFlowValues(d), d), d);
  // a model set at a level drops that level's class, so the designer never writes both
  assert.deepEqual(fromValues({ ...toValues('b', b), model: 'opus' }, b), { prompt: 'b.md', model: 'opus' });
  assert.deepEqual(fromFlowValues({ ...toFlowValues(d), model: 'sonnet' }, d).defaults, { adapter: 'claude-code', model: 'sonnet' });
  // a shell step takes no class
  assert.deepEqual(fromValues({ ...toValues('b', b), kind: 'shell', shell: 'true' }, b), { shell: 'true' });
});

test('a manual step keeps manual: and drops agent and shell keys', () => {
  const s = { prompt: 'p.md', model: 'opus', gate: 'approval' as const, timeout_minutes: 5, produces: ['x'] };
  assert.deepEqual(fromValues({ ...toValues('a', s), kind: 'manual', manual: 'Sign it off' }, s), { manual: 'Sign it off', produces: ['x'] });
  assert.equal(toValues('a', { manual: 'Sign it off' }).kind, 'manual');
});

test('an app step round-trips as app: true, drops agent, shell and manual keys, and the other kinds drop app:', () => {
  const s = { prompt: 'p.md', model: 'opus', shell: 'true', manual: 'x', write_roots: ['src'], gate: 'approval' as const, timeout_minutes: 5, produces: ['app_output'], requires: ['notes'] };
  assert.equal(toValues('a', { app: true, produces: ['app_output'] }).kind, 'app');
  const asApp = fromValues({ ...toValues('a', s), kind: 'app' }, s);
  assert.deepEqual(asApp, { app: true, gate: 'approval', timeout_minutes: 5, produces: ['app_output'], requires: ['notes'] });
  assert.deepEqual(fromValues(toValues('a', asApp), asApp), asApp);
  // an app step takes the checks' timeout and gate, as a shell step does
  assert.deepEqual(fromValues({ ...toValues('a', asApp), timeout: '10', gate: false }, asApp), { app: true, timeout_minutes: 10, produces: ['app_output'], requires: ['notes'] });
  // another kind drops app: so the loader never sees two kinds
  assert.deepEqual(fromValues({ ...toValues('a', asApp), kind: 'shell', shell: 'pnpm test' }, asApp), { shell: 'pnpm test', gate: 'approval', timeout_minutes: 5, produces: ['app_output'], requires: ['notes'] });
  assert.deepEqual(fromValues({ ...toValues('a', asApp), kind: 'manual', manual: 'Look' }, asApp), { manual: 'Look', produces: ['app_output'], requires: ['notes'] });
  assert.deepEqual(fromValues({ ...toValues('a', asApp), kind: 'agent', prompt: 'p.md' }, asApp), { prompt: 'p.md', gate: 'approval', timeout_minutes: 5, produces: ['app_output'], requires: ['notes'] });
  // a step the form knows nothing about keeps its other keys
  assert.deepEqual(fromValues(toValues('a', { app: true, extra: 1 }), { app: true, extra: 1 }), { app: true, extra: 1 });
});

test("the defaults form keeps the flow's class when a model is typed and cleared; a step's class drops the defaults' effort", () => {
  const d: Draft = { defaults: { adapter: 'claude-code', class: 'deep', effort: 'high' }, steps: { a: { prompt: 'a.md' } } };
  const v = toFlowValues(d);
  const d1 = fromFlowValues({ ...v, model: 'opus' }, d);
  assert.deepEqual(fromFlowValues(v, d1, d.defaults).defaults, d.defaults);
  assert.equal(effortText(d, { class: 'fast' }), undefined);
  assert.equal(effortText(d, {}), 'high');
  assert.equal(effortText(d, { class: 'fast', effort: 'low' }), 'low');
});

test('on a step, a class picked drops its model, and a model typed drops its class', () => {
  const m = { prompt: 'p.md', model: 'opus' };
  assert.deepEqual(fromValues({ ...toValues('a', m), class: 'deep', model: '' }, m), { prompt: 'p.md', class: 'deep' });
  const c = { prompt: 'p.md', class: 'fast' };
  assert.deepEqual(fromValues({ ...toValues('a', c), class: '', model: 'sonnet' }, c), { prompt: 'p.md', model: 'sonnet' });
});

test('the permissions fields write permissions:, and emptying them removes it', () => {
  const s = { prompt: 'p.md' };
  const v = { ...toValues('a', s), mode: 'plan', allow: ['Read', 'Bash(pnpm *)'], deny: ['WebFetch'] };
  assert.deepEqual(fromValues(v, s).permissions, { mode: 'plan', allow: ['Read', 'Bash(pnpm *)'], deny: ['WebFetch'] });
  const p = { prompt: 'p.md', permissions: { mode: 'plan', allow_unrestricted_shell: true } };
  assert.equal(fromValues({ ...toValues('a', p), mode: '', unrestricted: false }, p).permissions, undefined);
});

test('skill folders and plugin folders write skills: and plugins:', () => {
  const s = { prompt: 'p.md', skill: '/grill' };
  assert.deepEqual(fromValues({ ...toValues('a', s), skills: ['skills/grill'], plugins: ['plugins/review'] }, s), { prompt: 'p.md', skill: '/grill', skills: ['skills/grill'], plugins: ['plugins/review'] });
});

test("the sandbox fields write sandbox: with only its runtime's keys, and the project's isolation removes it", () => {
  const d = { budget_usd: 1, steps: {} };
  const docker = fromFlowValues({ ...toFlowValues(d), sandbox: 'docker', image: 'lamproom:cli', env: ['CLAUDE_CODE_OAUTH_TOKEN'], egress: ['x.dev'], credentials: ['OPENROUTER_API_KEY'] }, d);
  // docker takes egress hosts too (its proxy lets them through); credentials are opensandbox's only
  assert.deepEqual(docker.sandbox, { runtime: 'docker', image: 'lamproom:cli', env: ['CLAUDE_CODE_OAUTH_TOKEN'], egress: ['x.dev'] });
  assert.deepEqual(Object.keys(docker), ['budget_usd', 'sandbox', 'steps']);
  const box = fromFlowValues({ ...toFlowValues(d), sandbox: 'opensandbox', image: 'lamproom:cli', egress: ['registry.npmjs.org'], credentials: ['OPENROUTER_API_KEY'] }, d);
  assert.deepEqual(box.sandbox, { runtime: 'opensandbox', image: 'lamproom:cli', egress: ['registry.npmjs.org'], credentials: ['OPENROUTER_API_KEY'] });
  assert.equal(fromFlowValues({ ...toFlowValues(docker), sandbox: '' }, docker).sandbox, undefined);
});

test('a class picked in the defaults drops the defaults model', () => {
  const d = { budget_usd: 1, defaults: { adapter: 'claude-code', model: 'opus' }, steps: {} };
  assert.deepEqual(fromFlowValues({ ...toFlowValues(d), class: 'deep', model: '' }, d).defaults, { adapter: 'claude-code', class: 'deep' });
});

test('guards survive a designer round trip, also after another field is edited', () => {
  const s = { prompt: 'p.md', guards: { deny_paths: ['secrets/'] } };
  assert.deepEqual(fromValues(toValues('a', s), s), s);
  assert.deepEqual(fromValues({ ...toValues('a', s), model: 'opus' }, s), { ...s, model: 'opus' });
});

test('a sandbox host is a name or *.domain, never an address or a URL', () => {
  const bad = 'a host name or *.domain; IP addresses are not supported';
  assert.deepEqual(['registry.npmjs.org', '*.github.com'].map(egressError), [undefined, undefined]);
  assert.deepEqual(['1.2.3.4', '', 'a b', 'http://x'].map(egressError), [bad, bad, bad, bad]);
});

test('a docker sandbox keeps its egress through an edit of another field', () => {
  const d = { budget_usd: 1, steps: {}, sandbox: { runtime: 'docker' as const, image: 'x', egress: ['registry.npmjs.org'] } };
  assert.deepEqual(fromFlowValues({ ...toFlowValues(d), budget: '2' }, d).sandbox, d.sandbox);
});

test("a sandbox: that isn't a mapping is kept as written, for the check to name, when another field is edited", () => {
  const d = { budget_usd: 1, steps: {}, sandbox: 'docker' } as unknown as Draft;
  assert.equal(toFlowValues(d).sandbox, '');
  assert.equal(fromFlowValues({ ...toFlowValues(d), budget: '2' }, d).sandbox, 'docker');
  // picking a runtime replaces it with a mapping
  assert.deepEqual(fromFlowValues({ ...toFlowValues(d), sandbox: 'docker', image: 'x' }, d).sandbox, { runtime: 'docker', image: 'x' });
});

test('a sandbox: written as a list is kept as written too, not read as docker', () => {
  const d = { budget_usd: 1, steps: {}, sandbox: ['docker'] } as unknown as Draft;
  assert.equal(toFlowValues(d).sandbox, '');
  assert.deepEqual(fromFlowValues({ ...toFlowValues(d), budget: '2' }, d).sandbox, ['docker']);
  assert.equal(isMapping(d.sandbox), false);
});

test('a sandbox with no runtime loads as docker', () => {
  assert.equal(toFlowValues({ budget_usd: 1, steps: {}, sandbox: { image: 'x' } }).sandbox, 'docker');
});
