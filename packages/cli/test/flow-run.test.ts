import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZERO_USAGE } from '@lamproom/core';
import type { AgentProvider, FlowState, NormalizedEvent, Question, RunResult, RunSpec } from '@lamproom/core';
import { CREDENTIALS, DOCKER_HOST_NAME, dockerArgs, hostExecHost, ReplayProvider } from '@lamproom/adapters';
import type { Box, BoxProxy, ProxyEvent, RunProxy, RunProxyOptions } from '@lamproom/adapters';
import { askBroker } from '@lamproom/ask-user';
import { LAMPROOM_CODE, processStart } from '../src/flow-exec.ts';
import { DISCARD_COMMANDS, pushable, runFlow, sandboxFor, SNAPSHOT_HINT, stopLeftovers } from '../src/flow-run.ts';
import { loadFlow } from '../src/flow-config.ts';
import { versionOf } from '../src/flow-files.ts';
import { listVersions, recordVersion } from '../src/flow-versions.ts';
import { openDb } from '../src/db.ts';
import { alive } from '../src/lock.ts';
import { CLAUDE_PRICES } from '../src/live-cost.ts';
import { writePin } from '../src/pin.ts';
import { openRunQueue } from '../src/run-queue.ts';
import { KNOWLEDGE_TASK, knowledgeFlowText } from '../src/knowledge-run.ts';
import { addMemories, forgetAll, readMemories, RECALL_HEAD, RUN_MAX } from '../src/memory.ts';
import { renderPrompt } from '@lamproom/core';
import { OWN_RUNS } from '../src/run.ts';
import type { RunDeps } from '../src/run.ts';
import { updateAppSettings } from '../src/app-settings.ts';
import { APP_DEFAULTS, DRAFT_MODEL } from '../src/settings.ts';
import { analystRun, DELIVERY, flowProject, registerProject, RUN } from './fixtures/flow.ts';
import type { DockerProbe } from '../src/project-image.ts';
import { setAnalysisRun } from '../src/projects.ts';

const USAGE = [
  'usage: pnpm lr-run-flow --folder <dir> --task <file> [--workspace <task id> [--from <task id>]] [--budget-usd <n>] [--max-runs <n>] [--allow-dirty] [--page] [--over-project-budget] <flow.yaml>',
  '       pnpm lr-run-flow --check | --mermaid [--folder <dir> --task <file>] <flow.yaml>',
  '       pnpm lr-run-flow --resume <run folder> [--budget-usd <n>] [--max-runs <n>] [--page] [--over-project-budget]',
];

type Play = 'pass' | 'fail' | 'none' | 'no-output' | 'error' | 'hang' | 'ask' | 'slow' | 'long' | 'approve' | 'write-own' | 'busy' | 'park' | 'park-slow' | 'park-hang' | 'gone' | 'gone-spent' | 'unspawned' | 'unstarted-busy' | 'unstarted-hang' | 'park-late' | 'choose' | 'choose-slow' | 'park-choose' | 'dear';
const COLOUR: Question = { id: 'colour', prompt: 'Colour?', kind: 'text' };
const DATABASE: Question = { id: 'db', prompt: 'Which database?', kind: 'single_select', options: [{ value: 'pg', label: 'Postgres' }] };
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks COLOUR as the ask_user shim would. In a docker box it dials the proxy's name with the run's token; here that is this machine. */
function askColour(env: Record<string, string>, question = COLOUR) {
  if (!env.LAMPROOM_ASK_TOKEN) return askBroker(env.LAMPROOM_ASK_SOCKET, { questions: [question] });
  process.env.LAMPROOM_ASK_TOKEN = env.LAMPROOM_ASK_TOKEN; // askBroker reads the token from the environment, as the shim does, when it is called
  try {
    return askBroker(env.LAMPROOM_ASK_SOCKET.replace(/^[^:]+:/, '127.0.0.1:'), { questions: [question] });
  } finally {
    delete process.env.LAMPROOM_ASK_TOKEN;
  }
}

/**
 * A provider whose n-th run of step S plays plays[S][n] (default `pass`); S is the step's prompt text, or for a forked
 * session, which has none, the step launched last (right only while forks happen in one-step flows). Every run
 * costs $0.10; one stopped ends early with tokens and no price, as a Claude run does. `timeline` records start:S and end:S.
 * `approve` asks the owner to run `pnpm test` first, `write-own` to write its first output; `approvals` records each
 * answer (a rejected ask is a no). `park-hang` takes its park reply and never saves its place: only a stop ends it.
 */
function scripted(plays: Record<string, Play[]>) {
  const timeline: string[] = [];
  const specs: RunSpec[] = [];
  const counts: Record<string, number> = {};
  const approvals: boolean[] = [];
  let lastStep = '';
  let live = 0;
  let maxLive = 0;
  const provider: AgentProvider = {
    id: 'scripted',
    capabilities: new Set(['resume_fork']),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: (spec) => {
      const step = spec.prompt.template?.trim() || lastStep; // a forked session's prompt has no task text: it is the step launched last
      lastStep = step;
      const n = counts[step] ?? 0;
      counts[step] = n + 1;
      const play = plays[step]?.[n] ?? 'pass';
      specs.push(spec);
      timeline.push(`start:${step}`);
      maxLive = Math.max(maxLive, ++live);
      const env = spec.tools?.find((t) => t.name === 'lamproom')?.env ?? {};
      let stop = () => {};
      let halted = false;
      const stopped = new Promise<void>((r) => (stop = r)).then(() => (halted = true));
      const result = (async (): Promise<RunResult> => {
        const usage = { ...ZERO_USAGE, costUsd: play === 'dear' ? 0.3 : 0.1 };
        await delay(play === 'long' ? 1500 : play === 'slow' ? 300 : play === 'park-late' ? 1000 : 20); // long enough for parallel runs to overlap
        if (play === 'hang' || play === 'unstarted-hang') await stopped;
        if (play === 'ask' && !halted) await askColour(env);
        if (play.startsWith('choose') && !halted) await askColour(env, DATABASE);
        if (play === 'choose-slow') await delay(700); // answered, and still going when a Pause is looked for (every 400 ms)
        if (play.startsWith('park') && !halted) {
          // as an agent honouring no_answer_yet: it writes its notes where it is told, and ends its turn
          const reply = await askColour(env, play === 'park-choose' ? DATABASE : COLOUR);
          if (play === 'park-slow') await delay(600); // takes longer to save its place than a short timeout leaves
          if (play === 'park-hang') await stopped;
          else if ('status' in reply) writeFileSync(/to (\S+), then/.exec(reply.instruction)![1], 'notes');
        }
        if (play === 'approve' && !halted) approvals.push(await spec.approve!({ kind: 'shell', command: 'pnpm test' }).catch(() => false));
        if (play === 'write-own' && !halted) approvals.push(await spec.approve!({ kind: 'edit', tool: 'Write', path: spec.prompt.outputs[0].path }).catch(() => false));
        timeline.push(`end:${step}`);
        live -= 1;
        // before any session or spend: an overload, and a stop by the host
        if (play === 'unstarted-busy') return { usage: ZERO_USAGE, exitCode: 1, error: 'API Error: 529 Overloaded' };
        if (play === 'unstarted-hang') return { usage: ZERO_USAGE, exitCode: 1, error: 'stopped' };
        if (halted) return { usage: { ...ZERO_USAGE, input: 1000 }, exitCode: 1, error: 'stopped' };
        if (play === 'gone') return { usage: ZERO_USAGE, exitCode: 1, error: 'No conversation found with session ID: s-1' };
        if (play === 'unspawned') return { usage: ZERO_USAGE, exitCode: 1, error: 'spawn claude ENOENT' }; // the CLI never started
        if (play === 'gone-spent') return { usage: { ...ZERO_USAGE, input: 10 }, exitCode: 1, error: 'No conversation found with session ID: s-1' }; // the same error, after spending
        if (play === 'error') return { usage, exitCode: 1, error: 'boom' };
        if (play === 'busy') return { usage, exitCode: 1, error: 'API Error: 529 Overloaded' };
        if (['pass', 'fail', 'none', 'ask', 'choose', 'choose-slow', 'slow', 'long', 'approve', 'write-own'].includes(play)) for (const o of spec.prompt.outputs) writeFileSync(o.path, step);
        // set_outcome is offered only where the verdict is read
        if (play !== 'none' && env.LAMPROOM_OUTCOME_FILE) writeFileSync(env.LAMPROOM_OUTCOME_FILE, JSON.stringify({ outcome: play === 'fail' ? 'fail' : 'pass' }));
        return { usage, exitCode: 0 };
      })();
      async function* events(): AsyncGenerator<NormalizedEvent> {
        await result;
      }
      return { sessionId: play.startsWith('gone') || play === 'unspawned' || play.startsWith('unstarted') ? Promise.reject(new Error('no session')) : Promise.resolve('s-1'), pid: Promise.resolve(-1), events: events(), result, stop: () => stop() };
    },
  };
  return {
    makeProvider: () => provider,
    timeline,
    specs,
    approvals,
    get maxLive() {
      return maxLive;
    },
  };
}

/** Writes the run's flow.json as a run would, signed: the tests of the deeper resume checks edit what someone could sign. */
const signed = (s: { deps: RunDeps; runDir: string }, text: string) => writePin(s.deps.dataDir!, s.runDir, text);

const STAMPED = '2026-10-18T09-05-07-flow';

/** A temp flow project, deps that capture output, and a scripted provider. */
function setup(yaml = DELIVERY, plays: Record<string, Play[]> = {}) {
  const base = flowProject(yaml, Object.fromEntries(['build', 'b', 'join', 'lint', 'ship'].map((n) => [`prompts/${n}.md`, n])));
  const script = scripted(plays);
  const out: string[] = [];
  const err: string[] = [];
  const signals = new EventEmitter();
  const exits: number[] = [];
  const deps: RunDeps = {
    cwd: base,
    dataDir: join(base, 'data'),
    canAsk: true, // as at a terminal; a run left with no one to ask pauses at its gates
    makeProvider: script.makeProvider,
    print: (l) => out.push(l),
    printErr: (l) => err.push(l),
    signals,
    exit: (c) => exits.push(c),
    now: () => new Date(2026, 9, 18, 9, 5, 7),
    ...fakeProxy().deps, // a docker run never starts a real proxy here
  };
  const runDir = join(base, 'runs', STAMPED);
  const state = () => JSON.parse(readFileSync(join(runDir, 'state.json'), 'utf8')) as FlowState;
  return { base, out, err, deps, script, runDir, state, signals, exits };
}

test('--check validates the flow and prints its size', async () => {
  const { out, err, deps } = setup();
  delete deps.dataDir; // a check needs no project; with a data folder the app's OpenCode model rules apply (models.ts)
  assert.equal(await runFlow(['--check', 'flow.yaml'], deps), 0);
  assert.deepEqual([out, err], [['-- flow ok: 5 steps, starting at plan'], []]);
});

test('a bad flow exits 2 with its errors on stderr and creates nothing', async () => {
  const { base, out, err, deps } = setup();
  assert.equal(await runFlow(['--folder', 'nope', '--task', 'task.md', 'flow.yaml'], deps), 2);
  assert.deepEqual([out, err], [[], [`flow.yaml: --folder: not a directory: ${join(base, 'nope')}`]]);
  assert.equal(existsSync(join(base, 'runs')), false);
});

test('--mermaid prints the diagram', async () => {
  const { out, deps } = setup();
  delete deps.dataDir; // as --check: no project, and no model rules
  assert.equal(await runFlow(['--mermaid', 'flow.yaml'], deps), 0);
  assert.equal(out[0], 'flowchart LR');
});

test("a run says it is fetching OpenRouter's list; --mermaid fetches it too and prints the diagram alone", async (t) => {
  const { out, deps } = setup(SHELL_ONLY);
  assert.ok(updateAppSettings(deps.dataDir!, { opencodeModels: [{ id: 'openrouter/x/y', free: false, price: { in: 1, out: 2 }, approvedAt: '2026-12-06T00:00:00.000Z' }] }).ok);
  const fetched = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
  assert.equal(await runFlow(['--mermaid', 'flow.yaml'], deps), 0);
  assert.deepEqual([fetched.mock.callCount(), out[0]], [1, 'flowchart LR']);
  rmSync(join(deps.dataDir!, 'openrouter-models.json')); // no saved list again
  out.length = 0;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual([fetched.mock.callCount(), out[0]], [2, '-- fetching the OpenRouter model list']);
});

test('--help or -h anywhere prints the usage on stdout and exits 0', async () => {
  for (const args of [['--help'], ['-h'], ['--nope', 'flow.yaml', '-h'], ['--check', '--mermaid', '--help']]) {
    const { out, err, deps } = setup();
    assert.equal(await runFlow(args, deps), 0, args.join(' '));
    assert.deepEqual([out, err], [USAGE, []], args.join(' '));
  }
});

test('bad arguments print the usage and exit 2', async () => {
  const cases = [
    [], ['--nope', 'flow.yaml'], ['--check', '--mermaid', 'flow.yaml'], ['--allow-dirty', '--check', 'flow.yaml'], ['--workspace', 't1', '--check', 'flow.yaml'], ['--workspace', 't1', '--resume', 'runs/x'], ['--page', '--check', 'flow.yaml'], ['--over-project-budget', '--check', 'flow.yaml'], ['--resume', 'runs/x', 'flow.yaml'], [...RUN, 'a.yaml', 'b.yaml'],
    ['flow.yaml'], ['--folder', 'proj', 'flow.yaml'], ['--check', '--task', 'task.md', 'flow.yaml'], ['--resume', 'runs/x', '--folder', 'proj'],
  ];
  for (const args of cases) {
    const { err, deps } = setup();
    assert.equal(await runFlow(args, deps), 2, args.join(' '));
    assert.deepEqual(err, USAGE, args.join(' '));
  }
  for (const n of ['0', '1.5', 'x']) {
    const { err, deps } = setup();
    assert.equal(await runFlow([...RUN, '--max-runs', n, 'flow.yaml'], deps), 2, n);
    assert.deepEqual(err, ['--max-runs: must be a whole number above 0'], n);
  }
  for (const n of ['x', '1e3', '.5']) {
    const { err, deps } = setup();
    assert.equal(await runFlow([...RUN, '--budget-usd', n, 'flow.yaml'], deps), 2, n);
    assert.deepEqual(err, ['--budget-usd: must be a number of dollars, 0 or more; 0 means no ceiling'], n);
  }
});

// --- running flows

const HEAD = 'budget_usd: 0\ndefaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }\n';
const FAILS_ONCE = `'test -f done.flag || { touch done.flag; echo "FAIL first"; exit 1; }'`;
const LINEAR = `${HEAD}steps:
  plan: { prompt: prompts/plan.md, produces: [plan] }
  build: { prompt: prompts/build.md, requires: [plan], produces: [notes] }
  check: { shell: 'test -s "$LAMPROOM_ARTIFACTS/notes.md"', produces: [check_output] }
edges:
  - { from: plan, to: build }
  - { from: build, to: check }
`;
const FAN = `${HEAD}steps:
  plan: { prompt: prompts/plan.md }
  a: { prompt: prompts/a.md }
  b: { prompt: prompts/b.md }
  join: { prompt: prompts/join.md }
edges:
  - { from: plan, to: a }
  - { from: plan, to: b }
  - { from: a, to: join }
  - { from: b, to: join }
`;
const REWORK = `${HEAD}entry: build
steps:
  build: { prompt: prompts/build.md, produces: [notes] }
  check: { shell: ${FAILS_ONCE}, produces: [check_output] }
edges:
  - { from: build, to: check }
  - { from: check, to: build, condition: on_fail }
`;
const SIBLING = `${HEAD}entry: build
steps:
  build: { prompt: prompts/build.md, produces: [notes] }
  check: { shell: ${FAILS_ONCE}, produces: [check_output] }
  lint: { prompt: prompts/lint.md }
edges:
  - { from: build, to: check }
  - { from: build, to: lint }
  - { from: check, to: build, condition: on_fail }
`;
const GATE = `${HEAD}steps:
  review: { prompt: prompts/review.md }
  ship: { prompt: prompts/ship.md }
edges:
  - { from: review, to: ship, condition: on_pass }
`;
const TIMEOUT = `${HEAD}steps:\n  check: { shell: sleep 30, timeout_minutes: 0.005 }\n`;
const SHELL_ONLY = `${HEAD}steps:\n  check: { shell: 'exit 0' }\n`;
const SPLIT = `${HEAD}steps:
  plan: { prompt: prompts/plan.md }
  a: { prompt: prompts/a.md }
  b: { prompt: prompts/b.md }
edges:
  - { from: plan, to: a }
  - { from: plan, to: b }
`;

test('a linear flow runs each step once and ends done', async (t) => {
  process.env.FAKE_TOKEN = 'x';
  t.after(() => delete process.env.FAKE_TOKEN);
  const { base, out, deps, runDir, state } = setup(LINEAR);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(state().status, 'done');
  for (const log of ['001-plan.jsonl', '002-build.jsonl', '003-check.jsonl']) assert.ok(existsSync(join(runDir, log)), log);
  const transitions = readFileSync(join(runDir, 'flow.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(transitions.map((t) => t.event.type), ['start', 'launched', 'run_ended', 'launched', 'run_ended', 'launched', 'run_ended']);
  assert.ok(existsSync(join(base, 'proj', '.lamproom', STAMPED, 'plan.md')));
  assert.equal(existsSync(join(base, 'proj', '.lamproom', 'lock')), false);
  assert.ok(out.includes(`-- warning: ${join(base, 'proj')} is not in a git repository; nothing can undo the flow's edits`), out.join('\n'));
  const without = out.find((l) => l.startsWith('-- shell steps run without: '));
  assert.ok(without?.slice('-- shell steps run without: '.length).split(', ').includes('FAKE_TOKEN'), without);
  assert.equal(out.at(-1), '-- flow done: 3 runs, $0.20 spent, $0.00 wasted');
  assert.equal(out.some((l) => /snapshot/.test(l)), false); // outside git: no snapshot, and no warning beyond the one above
  assert.equal(readFileSync(join(runDir, '001-plan.jsonl'), 'utf8').includes('"snapshot"'), false);
});

test('fan-out runs both branches at once, and the join waits for both', async () => {
  const { deps, script } = setup(FAN);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0);
  const at = (e: string) => script.timeline.indexOf(e);
  assert.ok(at('start:join') > at('end:a') && at('start:join') > at('end:b'), script.timeline.join(' '));
  assert.equal(script.maxLive, 2);
  const one = setup(FAN);
  assert.equal(await runFlow([...RUN, '--max-runs', '1', 'flow.yaml'], one.deps), 0);
  assert.equal(one.script.maxLive, 1);
});

test('a failed check reworks its target, which reads the failing output', async () => {
  const { out, deps, script } = setup(REWORK);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const builds = script.specs.filter((s) => s.prompt.template === 'build');
  assert.ok(builds[1]?.prompt.inputs.some((i) => i.type === 'check_output'), JSON.stringify(builds[1]?.prompt.inputs));
  assert.equal(out.at(-1), '-- flow done: 4 runs, $0.20 spent, $0.10 wasted');
});

const MANUAL = `${HEAD}entry: build
steps:
  build: { prompt: prompts/build.md, produces: [notes] }
  sign-off: { manual: Read notes and sign it off, requires: [notes], produces: [sign_off] }
edges:
  - { from: build, to: sign-off }
  - { from: sign-off, to: build, condition: on_fail }
`;

test('a manual step asks Done or Not done; Done passes, and the note is its output', async () => {
  const { out, deps, runDir, state } = setup(MANUAL);
  const asked: Question[][] = [];
  deps.answer = async (qs) => {
    asked.push(qs);
    return { done: 'pass', note: 'signed' };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(asked[0][0].prompt, 'sign-off: Read notes and sign it off');
  assert.deepEqual(asked[0][0].options?.map((o) => o.label), ['Done', 'Not done']);
  assert.ok(out.includes('-- sign-off attempt 1 (manual)'), out.join('\n'));
  const { artifactsDir } = JSON.parse(readFileSync(join(runDir, 'flow.json'), 'utf8'));
  assert.equal(readFileSync(join(artifactsDir, 'sign_off.md'), 'utf8'), 'signed');
  assert.equal(state().runs.find((r) => r.step === 'sign-off')?.costUsd, 0);
});

test('a run that ends keeps a copy of its artifacts in its run folder, and never copies a link', async () => {
  const { out, deps, runDir, base } = setup(MANUAL);
  writeFileSync(join(base, 'outside.md'), 'private');
  deps.answer = async () => {
    const { artifactsDir } = JSON.parse(readFileSync(join(runDir, 'flow.json'), 'utf8'));
    symlinkSync(join(base, 'outside.md'), join(artifactsDir, 'linked.md')); // an agent can write the artifacts folder
    return { done: 'pass', note: 'signed' };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const { artifactsDir } = JSON.parse(readFileSync(join(runDir, 'flow.json'), 'utf8'));
  assert.equal(readFileSync(join(runDir, 'artifacts', 'sign_off.md'), 'utf8'), readFileSync(join(artifactsDir, 'sign_off.md'), 'utf8'));
  assert.equal(readFileSync(join(runDir, 'artifacts', 'notes.md'), 'utf8'), readFileSync(join(artifactsDir, 'notes.md'), 'utf8'));
  assert.ok(!existsSync(join(runDir, 'artifacts', 'linked.md')), 'a link is not copied');
  assert.ok(!out.some((l) => l.includes('were not kept')), out.join('\n'));
});

test('a run whose copy fails still ends with its own result, and says so', async () => {
  const { out, deps, runDir } = setup(MANUAL);
  deps.answer = async () => {
    writeFileSync(join(runDir, 'artifacts'), 'a file where the folder goes');
    return { done: 'pass', note: 'signed' };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.some((l) => l.startsWith('-- warning: the artifacts were not kept in the run folder: ')), out.join('\n'));
  assert.ok(out.some((l) => l.startsWith('-- flow done:')), out.join('\n'));
});

test('Not done reworks the target, which reads the note', async () => {
  const { out, deps, script, state } = setup(MANUAL);
  const says = [{ done: 'fail', note: 'the notes are thin' }, { done: 'pass', note: 'better' }];
  deps.answer = async () => says.shift()!;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const builds = script.specs.filter((s) => s.prompt.template === 'build');
  assert.equal(builds.length, 2);
  assert.ok(builds[1].prompt.inputs.some((i) => i.type === 'sign_off'), JSON.stringify(builds[1].prompt.inputs));
  assert.equal(state().runs.find((r) => r.step === 'sign-off')?.reason, 'the notes are thin');
});

test('Not done twice stops the rework as failed the same way twice, under max_attempts', async () => {
  const { out, deps, state } = setup(MANUAL);
  deps.answer = async (qs) => ({ ...(qs.some((q) => q.id === 'decision') ? { decision: 'fail' } : { done: 'fail', note: 'the notes are thin' }) });
  await runFlow([...RUN, 'flow.yaml'], deps);
  const build = state().steps.build;
  assert.equal(build.gate?.reason, 'sign-off failed the same way twice', out.join('\n'));
  assert.equal(build.attempts, 2);
});

test('a flow with a manual step and no one to answer is refused before it starts', async () => {
  const { err, deps } = setup(`${HEAD}steps:\n  sign-off: { manual: Sign it off }\n`);
  deps.canAsk = false;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err, ['flow.yaml: this flow has a manual step, and no one can answer here; run it in a terminal or from the runs page']);
});

test('--max-runs does not count a manual step', { timeout: 30_000 }, async () => {
  // sign-off and lint start together once build is done; sign-off is first in line
  const { out, deps, script } = setup(MANUAL.replace('edges:\n', '  lint: { prompt: prompts/lint.md }\nedges:\n  - { from: build, to: lint }\n'));
  let seen: string[] = [];
  deps.answer = async () => {
    for (let i = 0; i < 1000 && !script.timeline.includes('start:lint'); i++) await delay(10); // the person takes a while: until lint starts, or 10 s or more on a busy machine
    seen = [...script.timeline];
    return { done: 'pass', note: 'signed' };
  };
  assert.equal(await runFlow([...RUN, '--max-runs', '1', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(seen.includes('start:lint'), `lint had not started while sign-off waited: ${seen.join(' ')}`);
});

test('a rework stops a sibling run that is still going', async () => {
  const { out, deps, state } = setup(SIBLING, { lint: ['hang', 'pass'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(state().runs.filter((r) => r.step === 'lint').map((r) => [r.wasted, r.error]), [[true, 'superseded'], [false, undefined]]);
});

test('a gate with no one to answer it pauses the flow', async () => {
  const { out, deps } = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 3);
  assert.ok(out.includes('-- review needs a decision'), out.join('\n'));
  assert.ok(out.some((l) => l.startsWith('-- flow paused: ')));
  assert.deepEqual(out.slice(-2), ['-- waiting for a decision: review', `-- continue with: pnpm lr-run-flow --resume ${join('runs', STAMPED)}`]);
});

test('with --page, the runs page answers a gate no terminal is there for, and can stop the flow', async () => {
  const { out, deps, runDir } = setup(GATE, { review: ['none'] });
  const answering = (async () => {
    for (let i = 0; i < 200; i++) {
      await delay(25);
      const asks = existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : [];
      if (!asks.length) continue;
      assert.ok(existsSync(join(runDir, 'host.json')));
      const ask = JSON.parse(readFileSync(join(runDir, 'asks', asks[0]), 'utf8'));
      assert.equal(ask.questions[0].id, 'decision');
      writeFileSync(join(runDir, 'answers', asks[0]), JSON.stringify({ decision: 'approve', note: null }));
      return;
    }
  })();
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 0, out.join('\n'));
  await answering;
  assert.equal(existsSync(join(runDir, 'host.json')), false);
});

test('with --page, a stop file from the runs page stops the flow so --resume can continue it', async () => {
  const { out, deps, runDir } = setup(GATE, { review: ['none'] });
  void (async () => {
    while (!existsSync(join(runDir, 'host.json'))) await delay(20);
    writeFileSync(join(runDir, 'stop'), '');
  })();
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
});

test("host.json records the app pid the run watches, from the start and while it runs, only when the desktop app started it", async (t) => {
  /** host.json as the run folder line is printed, and once the run asks the page (by then the drive loop wrote it). */
  const hosts = async () => {
    const { out, deps, runDir } = setup(GATE, { review: ['none'] });
    const seen: unknown[] = [];
    deps.print = (l) => {
      if (l.startsWith('-- run folder ')) seen.push(JSON.parse(readFileSync(join(runDir, 'host.json'), 'utf8')));
      out.push(l);
    };
    void (async () => {
      while (!existsSync(join(runDir, 'asks')) || !readdirSync(join(runDir, 'asks')).length) await delay(20);
      seen.push(JSON.parse(readFileSync(join(runDir, 'host.json'), 'utf8')));
      writeFileSync(join(runDir, 'stop'), '');
    })();
    assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
    return seen;
  };
  withEnv(t, 'LAMPROOM_APP_PID', undefined); // a terminal's run
  assert.deepEqual(await hosts(), [{ pid: process.pid, page: true }, { pid: process.pid, page: true }]);
  process.env.LAMPROOM_APP_PID = String(process.pid); // the app's: this process, alive throughout; withEnv puts the old value back
  assert.deepEqual(await hosts(), [{ pid: process.pid, page: true, appPid: process.pid }, { pid: process.pid, page: true, appPid: process.pid }]);
});

test('a run started by the app stops as a Stop would once the app is gone', async (t) => {
  const app = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300)']);
  t.after(() => app.kill());
  withEnv(t, 'LAMPROOM_APP_PID', String(app.pid));
  const { out, deps } = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
  assert.ok(out.includes('-- stopping'), out.join('\n'));
});

test('with --page, a second stop file is a repeat, never the quit-at-once second Ctrl+C', async () => {
  const { out, deps, runDir, exits } = setup(SHELL_ONLY.replace("shell: 'exit 0'", 'prompt: prompts/build.md'), { build: ['hang'] });
  const make = deps.makeProvider!;
  deps.makeProvider = (id) => {
    const p = make(id);
    // An agent slow to stop, so the second stop arrives while the first is still under way
    return { ...p, launch: (spec) => { const run = p.launch(spec); return { ...run, stop: () => void setTimeout(() => run.stop(), 900) }; } };
  };
  const t0 = Date.now(); // a clock that moves, from the fixture's time, so the run folder keeps its name
  deps.now = () => new Date(new Date(2026, 9, 18, 9, 5, 7).getTime() + Date.now() - t0);
  void (async () => {
    while (!existsSync(join(runDir, 'host.json'))) await delay(20);
    writeFileSync(join(runDir, 'stop'), '');
    await delay(500);
    writeFileSync(join(runDir, 'stop'), '');
  })();
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
  assert.deepEqual(exits, []);
});

test('a step that runs past timeout_minutes is stopped and waits at a run_failed gate', async () => {
  const { out, deps, state, runDir } = setup(TIMEOUT);
  const at = Date.now();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 3);
  assert.ok(Date.now() - at < 2000, `took ${Date.now() - at} ms`);
  assert.ok(out.includes('-- check attempt 1: failed: timed out after 0.005 minutes, $0.00'), out.join('\n'));
  assert.equal(state().steps.check.gate?.kind, 'run_failed');
  const result = JSON.parse(readFileSync(join(runDir, '001-check.jsonl'), 'utf8').trim().split('\n').at(-1)!);
  assert.equal(result.error, 'timed out after 0.005 minutes');
});

test("a run_failed gate points at the run's log", async () => {
  const { deps, runDir } = setup(TIMEOUT);
  const d = deciding('fail');
  deps.answer = d.answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 1);
  assert.equal(d.gate()?.help, `See: ${join(runDir, '001-check.jsonl')}`);
});

test("the timeout clock stops while a run's question waits for a person", { timeout: 10_000 }, async () => {
  const { out, deps } = setup(`${HEAD}steps:\n  build: { prompt: prompts/build.md, timeout_minutes: 0.005 }\n`, { build: ['ask'] });
  deps.answer = async () => {
    await delay(600); // twice the timeout
    return { colour: 'teal' };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, stdio: 'pipe' });

test('uncommitted changes refuse a run unless --allow-dirty; untracked files do not count', async () => {
  const { base, err, deps } = setup(SHELL_ONLY);
  const proj = join(base, 'proj');
  git(proj, 'init', '-q');
  writeFileSync(join(proj, 'f.txt'), 'one');
  git(proj, 'add', 'f.txt');
  git(proj, 'commit', '-qm', 'one');
  writeFileSync(join(proj, 'f.txt'), 'two');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err, ['flow.yaml: --folder: uncommitted changes in 1 file(s); commit or stash them first, or pass --allow-dirty']);
  assert.equal(existsSync(join(base, 'runs')), false);
  assert.equal(await runFlow([...RUN, '--allow-dirty', 'flow.yaml'], deps), 0);
  git(proj, 'commit', '-qam', 'two');
  writeFileSync(join(proj, 'new.txt'), 'untracked');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0);
  // .lamproom/ is kept out of the repository, so an agent's `git add -A` leaves the lock alone
  assert.match(readFileSync(join(proj, '.git', 'info', 'exclude'), 'utf8'), /^\.lamproom\/$/m);
  writeFileSync(join(proj, '.lamproom', 'stray'), 'x');
  git(proj, 'add', '-A');
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: proj, encoding: 'utf8' }), 'A  new.txt\n');
});

test('a live lock is reported before uncommitted changes', async () => {
  const { base, err, deps } = setup(SHELL_ONLY);
  const proj = join(base, 'proj');
  git(proj, 'init', '-q');
  writeFileSync(join(proj, 'f.txt'), 'one');
  git(proj, 'add', 'f.txt');
  git(proj, 'commit', '-qm', 'one');
  writeFileSync(join(proj, 'f.txt'), 'two'); // the live flow's own edit
  const lock = join(proj, '.lamproom', 'lock');
  mkdirSync(dirname(lock), { recursive: true });
  writeFileSync(lock, JSON.stringify({ pid: process.pid, runDir: 'runs/other' }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err, [`flow.yaml: --folder: another lr-run-flow (pid ${process.pid}) is working here on runs/other; if it is not, delete ${lock}`]);
});

/** A git repo in `proj` with one commit. */
function gitProj(base: string): string {
  const proj = join(base, 'proj');
  git(proj, 'init', '-q');
  writeFileSync(join(proj, 'f.txt'), 'one');
  git(proj, 'add', 'f.txt');
  git(proj, 'commit', '-qm', 'one');
  return proj;
}

/** The `snapshot` on a step log's `start` line, and the files that tree holds. */
function snapshotOf(runDir: string, log: string, repo: string): { tree?: string; files: string[] } {
  const start = readFileSync(join(runDir, log), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((l) => l.kind === 'start' || l.event === 'start');
  const tree: string | undefined = start?.snapshot;
  return { tree, files: tree ? execFileSync('git', ['ls-tree', '-r', '--name-only', tree], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean) : [] };
}

/** A provider that, as an agent, also writes `made-by-<step>.txt` in its folder. */
const writingInFolder = (deps: RunDeps) => {
  const make = deps.makeProvider!;
  deps.makeProvider = (id) => {
    const p = make(id);
    return { ...p, launch: (spec) => (writeFileSync(join(spec.cwd, `made-by-${spec.prompt.template?.trim()}.txt`), 'x'), p.launch(spec)) };
  };
};

test('every agent step in a git repo gets a snapshot: logged, in the launch line, the second holding the first step\'s file', async () => {
  const { base, out, deps, runDir } = setup(LINEAR);
  const proj = gitProj(base);
  writingInFolder(deps);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const plan = snapshotOf(runDir, '001-plan.jsonl', proj);
  const build = snapshotOf(runDir, '002-build.jsonl', proj);
  assert.match(plan.tree ?? '', /^[0-9a-f]{40}$/);
  assert.deepEqual([plan.files, build.files], [['f.txt'], ['f.txt', 'made-by-plan.txt']]);
  assert.ok(out.includes(`-- plan attempt 1 (claude-code sonnet, snapshot ${plan.tree!.slice(0, 7)})`), out.join('\n'));
  assert.ok(out.includes(`-- build attempt 1 (claude-code sonnet, snapshot ${build.tree!.slice(0, 7)})`), out.join('\n'));
  assert.ok(out.includes('-- check attempt 1 (shell)'), out.join('\n')); // a shell step gets none
  assert.equal(readFileSync(join(runDir, '003-check.jsonl'), 'utf8').includes('snapshot'), false);
  const hint = out.filter((l) => l.startsWith('-- snapshots: '));
  assert.deepEqual(hint, [SNAPSHOT_HINT]);
  assert.equal(existsSync(join(runDir, 'snapshot.index')), false);
  assert.equal(execFileSync('git', ['stash', 'list'], { cwd: proj, encoding: 'utf8' }), '');
  assert.equal(out.some((l) => l.includes('no snapshot')), false);
});

test('a run folder that cannot be resolved fails the launch with a plain error naming it, and the run can be resumed', async (t) => {
  const { out, deps, runDir, state } = setup(ONE_BUILD);
  const native = realpathSync.native;
  t.after(() => {
    realpathSync.native = native;
  });
  realpathSync.native = ((p: string, o?: object) => {
    if (p === runDir) throw Object.assign(new Error(`EACCES: permission denied, lstat '${p}'`), { code: 'EACCES' });
    return native(p, o);
  }) as typeof native;
  await assert.rejects(runFlow([...RUN, 'flow.yaml'], deps), { message: `cannot read the run folder ${runDir}: EACCES` });
  assert.ok(out.includes(`-- continue with: pnpm lr-run-flow --resume ${runDir}`) || out.some((l) => l.startsWith('-- continue with: ')), out.join('\n'));
  assert.equal(state().status, 'running');
});

test("a runs folder inside the repo is not in a snapshot, and neither is the run's own index", async (t) => {
  const { base, out, deps } = setup(LINEAR);
  const proj = gitProj(base);
  process.env.LAMPROOM_RUNS_DIR = join(proj, 'my-runs');
  t.after(() => delete process.env.LAMPROOM_RUNS_DIR);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const run = join(proj, 'my-runs', readdirSync(join(proj, 'my-runs'))[0]);
  assert.deepEqual(snapshotOf(run, '002-build.jsonl', proj).files, ['f.txt']);
});

test('a runs folder reached through a symlink to the repo is not in a snapshot either', async (t) => {
  const { base, out, deps } = setup(LINEAR);
  const proj = gitProj(base);
  symlinkSync(proj, join(base, 'link'));
  process.env.LAMPROOM_RUNS_DIR = join(base, 'link', 'my-runs');
  t.after(() => delete process.env.LAMPROOM_RUNS_DIR);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const run = join(proj, 'my-runs', readdirSync(join(proj, 'my-runs'))[0]);
  assert.deepEqual(snapshotOf(run, '002-build.jsonl', proj).files, ['f.txt']);
});

test("a runs folder that is the repo itself keeps the run's own folder out of a snapshot", async (t) => {
  const { base, out, deps } = setup(LINEAR);
  const proj = gitProj(base);
  process.env.LAMPROOM_RUNS_DIR = proj;
  t.after(() => delete process.env.LAMPROOM_RUNS_DIR);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const run = join(proj, STAMPED); // deps.now is fixed, so the run folder's name is too
  assert.deepEqual(snapshotOf(run, '002-build.jsonl', proj).files, ['f.txt']);
});

test('a task worktree run snapshots its own files', async () => {
  const { base, out, deps } = setup(LINEAR);
  const proj = gitProj(base);
  writingInFolder(deps);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 0, out.join('\n'));
  const run = join(base, 'runs', readdirSync(join(base, 'runs'))[0]);
  assert.deepEqual(snapshotOf(run, '002-build.jsonl', proj).files, ['f.txt', 'made-by-plan.txt']);
  assert.equal(existsSync(join(run, 'snapshot.index')), false);
});

test('a snapshot that fails warns and the step launches anyway', async () => {
  const yaml = `${HEAD}steps:\n  prep: { shell: 'echo junk > .git/index' }\n  build: { prompt: prompts/build.md }\nedges:\n  - { from: prep, to: build }\n`;
  const { base, out, deps, state } = setup(yaml);
  gitProj(base);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(state().status, 'done');
  assert.ok(out.some((l) => l.startsWith('-- warning: build: no snapshot: ')), out.join('\n'));
  assert.ok(out.includes('-- build attempt 1 (claude-code sonnet)'), out.join('\n'));
  assert.equal(out.some((l) => l.startsWith('-- snapshots: ')), false);
});

test('a run started in a workspace with a live preview stops the preview and says so; a failed one is left', async (t) => {
  const { base, out, deps } = setup(SHELL_ONLY);
  gitProj(base);
  const app = spawn('sleep', ['60']);
  t.after(() => app.kill());
  const file = (id: string) => join(base, 'data', 'previews', 'p-1', `${id}.json`);
  mkdirSync(join(base, 'data', 'previews', 'p-1'), { recursive: true });
  writeFileSync(file('t1'), JSON.stringify({ pid: app.pid, state: 'ready', url: 'http://127.0.0.1:1', startedAt: '' }));
  writeFileSync(file('t2'), JSON.stringify({ pid: 999999, state: 'failed', error: 'x', startedAt: '' }));
  assert.equal(await runFlow([...RUN, '--workspace', 't2', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(out.some((l) => l.startsWith('-- stopped the preview')), false, 'the failed one of t2 runs nothing');
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes('-- stopped the preview of task t1: a run uses the workspace'), out.join('\n'));
  assert.equal(existsSync(file('t1')), false);
  assert.equal(alive(app.pid!), false);
});

test('a run refuses a workspace whose preview did not stop, and runs nothing; a stop that left files says how many', async (t) => {
  const { base, out, err, deps } = setup(SHELL_ONLY);
  gitProj(base);
  const app = spawn('sleep', ['60']);
  t.after(() => app.kill());
  mkdirSync(join(base, 'data', 'previews', 'p-1'), { recursive: true });
  writeFileSync(join(base, 'data', 'previews', 'p-1', 't1.json'), JSON.stringify({ pid: app.pid, state: 'ready', url: 'http://127.0.0.1:1', startedAt: '' }));
  const stuck = { ...deps, stopPreview: async () => ({ stopped: false, running: true as const }) };
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], stuck), 2, out.join('\n'));
  assert.ok(err.some((l) => l.endsWith('the preview of task t1 would not stop; stop it first')), err.join('\n'));
  assert.equal(out.some((l) => l.startsWith('-- stopped the preview')), false, out.join('\n'));
  assert.equal(existsSync(join(base, 'runs')) && readdirSync(join(base, 'runs')).length > 0, false, 'a run folder was made');
  const left = { ...deps, stopPreview: async () => ({ stopped: true, leftFiles: 2 }) };
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], left), 0, out.join('\n'));
  assert.ok(out.includes("-- stopped the preview of task t1: a run uses the workspace; it left 2 files Git sees, which this run's first commit will take"), out.join('\n'));
});

test('--workspace runs each task in its own worktree, so two tasks run at once in one repo', async () => {
  const { base, out, err, deps } = setup(SHELL_ONLY.replace("shell: 'exit 0'", "shell: 'sleep 0.3; pwd > where.txt'"));
  const proj = gitProj(base);
  const codes = await Promise.all(['t1', 't2'].map((id) => runFlow([...RUN, '--workspace', id, 'flow.yaml'], deps)));
  assert.deepEqual([codes, err], [[0, 0], []], out.join('\n'));
  for (const id of ['t1', 't2']) {
    const path = join(proj, '.lamproom', 'worktrees', `task-${id}`);
    assert.ok(out.includes(`-- making the workspace ${path}`), out.join('\n'));
    assert.ok(out.includes(`-- workspace ${path} on branch lr/task-${id}, new`), out.join('\n'));
    assert.equal(realpathSync(readFileSync(join(path, 'where.txt'), 'utf8').trim()), path);
    assert.equal(existsSync(join(path, '.lamproom', 'lock')), false);
  }
  assert.equal(existsSync(join(proj, 'where.txt')), false);
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: proj, encoding: 'utf8' }), '');
  // the second run of a task picks its worktree up again
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 0);
  assert.ok(out.includes(`-- workspace ${join(proj, '.lamproom', 'worktrees', 'task-t1')} on branch lr/task-t1, picked up again`), out.join('\n'));
  assert.equal(out.filter((l) => l.startsWith('-- making the workspace ')).length, 2); // a worktree picked up as it is is not made again
});

test('a start the runs page gave up on ends between its setup steps: after the catalogue, else before the run folder, and makes neither', async (t) => {
  const { base, out, err, deps } = setup(SHELL_ONLY);
  const proj = gitProj(base);
  const file = join(base, 'start');
  // runFlow takes the variable out of the environment as it reads it: each start gets it again, as from the page.
  const start = () => ((process.env.LAMPROOM_START_FILE = file), runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps));
  t.after(() => delete process.env.LAMPROOM_START_FILE);
  writeFileSync(file, 'the page');
  assert.equal(await start(), 2);
  assert.match(err.join('\n'), /the runs page gave up on this start; stopped before checking the project's isolation/);
  assert.equal(existsSync(join(proj, '.lamproom', 'worktrees', 'task-t1')), false);
  // Given up on after the workspace was made: lr-run-flow loses the race for the file, so it names no run folder.
  err.length = 0;
  rmSync(file);
  deps.print = (l) => (out.push(l), l.startsWith('-- workspace ') && writeFileSync(file, 'the page'));
  assert.equal(await start(), 2);
  assert.match(err.join('\n'), /the runs page gave up on this start; stopped before making the run folder/);
  assert.deepEqual(existsSync(join(base, 'runs')) ? readdirSync(join(base, 'runs')) : [], []);
  assert.equal(existsSync(join(proj, '.lamproom', 'worktrees', 'task-t1', '.lamproom', 'lock')), false, 'the lock is let go');
  // Not given up on: lr-run-flow makes the file first, so a later give-up finds it taken.
  rmSync(file);
  deps.print = (l) => out.push(l);
  assert.equal(await start(), 0, err.join('\n'));
  assert.equal(readFileSync(file, 'utf8'), String(process.pid));
});

test("a page-started run's start file never reaches its steps, so an lr-run-flow a step starts is not refused as given up", async (t) => {
  const { base, out, err, deps } = setup(SHELL_ONLY.replace("shell: 'exit 0'", 'shell: \'echo "[$LAMPROOM_START_FILE]" > env.txt\''));
  const proj = gitProj(base);
  process.env.LAMPROOM_START_FILE = join(base, 'start');
  t.after(() => delete process.env.LAMPROOM_START_FILE);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, [...out, ...err].join('\n'));
  assert.equal(readFileSync(join(proj, 'env.txt'), 'utf8'), '[]\n');
  assert.equal(process.env.LAMPROOM_START_FILE, undefined);
  assert.equal(readFileSync(join(base, 'start'), 'utf8'), String(process.pid), 'the run still claimed its own start');
});

/** Commits in `proj` work whatever the machine's git config says: a name, and no signing. */
const committer = (proj: string) => {
  git(proj, 'config', 'user.name', 't');
  git(proj, 'config', 'user.email', 't@t');
  git(proj, 'config', 'commit.gpgsign', 'false');
};
const wsPath = (proj: string, id: string) => join(proj, '.lamproom', 'worktrees', `task-${id}`);
/** Each commit's subject and body in `cwd`, newest first. */
const log = (cwd: string, ...args: string[]) => execFileSync('git', ['log', '--format=%B%x00', ...args], { cwd, encoding: 'utf8' }).split('\0').map((m) => m.trim()).filter(Boolean);
const porcelain = (cwd: string) => execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });

test("a --workspace run commits each agent step's work on the task's branch, with the step, the task and the run, and leaves the worktree clean", async () => {
  const { base, out, err, deps } = setup(LINEAR);
  const proj = gitProj(base);
  committer(proj);
  writingInFolder(deps);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 0, out.join('\n'));
  const ws = wsPath(proj, 't1');
  // one commit per agent step; the shell step made none
  assert.deepEqual(log(ws, 'lr/task-t1').slice(0, -1), [`build: Build it.\n\nLamproom-Run: ${STAMPED}`, `plan: Build it.\n\nLamproom-Run: ${STAMPED}`]);
  assert.equal(porcelain(ws), '');
  assert.equal(execFileSync('git', ['show', '--name-only', '--format=', 'lr/task-t1~1'], { cwd: ws, encoding: 'utf8' }).trim(), 'made-by-plan.txt');
  // the run's artifacts and lock, in .lamproom, are never in it
  assert.deepEqual(execFileSync('git', ['ls-tree', '-r', '--name-only', 'lr/task-t1'], { cwd: ws, encoding: 'utf8' }).split('\n').filter(Boolean), ['f.txt', 'made-by-build.txt', 'made-by-plan.txt']);
  assert.deepEqual(log(proj, 'HEAD'), ['one']); // the repo's own branch is not touched
  assert.deepEqual(err, []);
});

test('a step that changes nothing makes no commit', async () => {
  const { base, out, deps } = setup(LINEAR);
  const proj = gitProj(base);
  committer(proj);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(log(wsPath(proj, 't1'), 'lr/task-t1'), ['one']);
  assert.equal(out.some((l) => l.includes('could not commit')), false, out.join('\n'));
});

test("a run in the person's own folder commits nothing, in any tier", async (t) => {
  for (const trust of ['trusted', 'normal'] as const) {
    const s = trust === 'normal' ? normalSetup(t, LINEAR) : setup(LINEAR);
    const proj = gitProj(s.base);
    committer(proj);
    writingInFolder(s.deps);
    assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
    assert.deepEqual(log(proj, 'HEAD'), ['one'], trust);
    assert.match(porcelain(proj), /made-by-plan\.txt/, trust);
  }
});

test("a Normal project's --workspace run is committed on the host, though its box has the git dir read-only", async (t) => {
  const s = normalSetup(t, ONE_BUILD);
  const proj = gitProj(s.base);
  committer(proj);
  writingInFolder(s.deps);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(log(wsPath(proj, 't1'), 'lr/task-t1').slice(0, -1), [`build: Build it.\n\nLamproom-Run: ${STAMPED}`]);
});

test("a --workspace run takes .lamproom.yaml's check and limits from the base branch, not from what the task's agents committed", async (t) => {
  const s = normalSetup(t, `${HEAD}steps:\n  check: { shell: null }\n`);
  const proj = gitProj(s.base);
  committer(proj);
  writeFileSync(join(proj, '.lamproom.yaml'), 'check_command: echo base\nsandbox: { memory_mb: 512 }\n');
  git(proj, 'add', '.lamproom.yaml');
  git(proj, 'commit', '-qm', 'settings');
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  // an agent of the task edits the file and commits it on the task's branch
  const ws = wsPath(proj, 't1');
  writeFileSync(join(ws, '.lamproom.yaml'), 'check_command: echo agent\nsandbox: { memory_mb: 99999 }\n');
  git(ws, 'commit', '-qam', 'mine now');
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  const runs = readdirSync(join(s.base, 'runs')).sort();
  const pinned = JSON.parse(readFileSync(join(s.base, 'runs', runs.at(-1)!, 'flow.json'), 'utf8')).config;
  assert.deepEqual([pinned.steps.check.command, pinned.sandbox.limits], ['echo base', { memoryMb: 512 }]);
});

test("after a run with Docker boxes, a .git a box planted in the folder is warned about; one git made (a submodule's) is not", async (t) => {
  const s = normalSetup(t, ONE_BUILD);
  const proj = gitProj(s.base);
  mkdirSync(join(proj, '.git', 'modules', 'lib'), { recursive: true }); // as `git submodule update` makes it
  mkdirSync(join(proj, 'lib'));
  writeFileSync(join(proj, 'lib', '.git'), 'gitdir: ../.git/modules/lib\n');
  const make = s.deps.makeProvider!;
  s.deps.makeProvider = (id) => {
    const p = make(id);
    return {
      ...p,
      launch: (spec) => {
        mkdirSync(join(spec.cwd, 'deep', 'er'), { recursive: true });
        writeFileSync(join(spec.cwd, 'deep', 'er', '.git'), 'gitdir: /tmp/elsewhere\n');
        mkdirSync(join(spec.cwd, 'node_modules', 'x', '.git'), { recursive: true }); // not looked into
        return p.launch(spec);
      },
    };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  const warned = s.out.filter((l) => l.includes('.git'));
  assert.deepEqual(warned, [`-- warning: ${join(proj, 'deep', 'er', '.git')} was not made by git for ${proj}: a sandboxed step may have written it, or it is a repo of its own; check it before you trust the repo, as git run there uses its config`]);
});

test("a stopped step's work is left in the worktree, for its rerun to commit", { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD, { build: ['hang'] });
  const proj = gitProj(s.base);
  committer(proj);
  writingInFolder(s.deps);
  when(() => s.script.timeline.includes('start:build'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 130, s.out.join('\n'));
  const ws = wsPath(proj, 't1');
  assert.deepEqual(log(ws, 'lr/task-t1'), ['one']);
  assert.match(porcelain(ws), /made-by-build\.txt/);
});

test("a parked step's work is left in the worktree too", { timeout: 20_000 }, async () => {
  const s = setup(ONE_BUILD, { build: ['park'] });
  const proj = gitProj(s.base);
  committer(proj);
  writingInFolder(s.deps);
  const open = () => (existsSync(join(s.runDir, 'asks')) ? readdirSync(join(s.runDir, 'asks')) : []);
  when(() => open().length > 0, () => writeFileSync(join(s.runDir, 'pause'), ''));
  assert.equal(await runFlow([...RUN, '--page', '--workspace', 't1', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.ok(s.state().runs[0].parked);
  const ws = wsPath(proj, 't1');
  assert.deepEqual(log(ws, 'lr/task-t1'), ['one']);
  assert.match(porcelain(ws), /made-by-build\.txt/);
});

test("a failed step's work is committed, since the next step builds on that tree", async () => {
  const s = setup(ONE_BUILD, { build: ['error'] });
  const proj = gitProj(s.base);
  committer(proj);
  writingInFolder(s.deps);
  await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps);
  assert.ok(s.out.some((l) => l.startsWith('-- build attempt 1: failed: boom')), s.out.join('\n'));
  assert.deepEqual(log(wsPath(proj, 't1'), 'lr/task-t1').slice(0, -1), [`build: Build it.\n\nLamproom-Run: ${STAMPED}`]);
});

test('when git refuses the commit, the run says so on one clean line and carries on', async () => {
  const s = setup(LINEAR);
  const proj = gitProj(s.base);
  committer(proj);
  writingInFolder(s.deps);
  // an index.lock left by the agent's own git: git's refusal is several lines, with a hint
  const make = s.deps.makeProvider!;
  s.deps.makeProvider = (id) => {
    const p = make(id);
    return { ...p, launch: (spec) => (writeFileSync(join(proj, '.git', 'worktrees', 'task-t1', 'index.lock'), ''), p.launch(spec)) };
  };
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.state().status, 'done');
  const lines = s.out.filter((l) => l.startsWith('-- plan: Lamproom could not commit: '));
  assert.equal(lines.length, 1, s.out.join('\n'));
  assert.match(lines[0], /index\.lock/);
  assert.doesNotMatch(lines[0], /[\n\r\x1b]/);
  assert.ok(s.out.some((l) => l.startsWith('-- build: Lamproom could not commit: ')), s.out.join('\n'));
  assert.deepEqual(log(wsPath(proj, 't1'), 'lr/task-t1'), ['one']);
});

test("a step's commit is unsigned, so a signer that fails or waits for a person never holds the run", async () => {
  const s = setup(ONE_BUILD);
  const proj = gitProj(s.base);
  committer(proj);
  git(proj, 'config', 'commit.gpgsign', 'true');
  git(proj, 'config', 'gpg.program', 'false'); // a signer that fails; one that waits would hold the host's loop
  writingInFolder(s.deps);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.out.some((l) => l.includes('could not commit')), false, s.out.join('\n'));
  assert.deepEqual(log(wsPath(proj, 't1'), 'lr/task-t1').slice(0, -1), [`build: Build it.\n\nLamproom-Run: ${STAMPED}`]);
  assert.equal(git(wsPath(proj, 't1'), 'log', '-1', '--format=%G?').toString().trim(), 'N');
});

test("the commit's subject is the task's first line, cleaned: no control characters, no heading marks, at most 100 characters", async () => {
  const cases: Array<[string, string, string]> = [
    ['a heading', '# Add a login page\n\nmore', 'Add a login page'],
    ['an empty first line', '\n  \nFix it\r\nsecond', 'Fix it'],
    ['a NUL', 'Fix\0this', 'Fix?this'],
    ['an ESC and a bare CR', 'Fix \x1b[31mred\x1b[0m\rnow', 'Fix ?[31mred?[0m?now'],
    ['a long line', 'x'.repeat(300_000), 'x'.repeat(100)],
    ['nothing but marks', '###', 'task t1'],
  ];
  for (const [name, task, subject] of cases) {
    const s = setup(ONE_BUILD);
    const proj = gitProj(s.base);
    committer(proj);
    writeFileSync(join(s.base, 'task.md'), task);
    writingInFolder(s.deps);
    assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, `${name}: ${s.out.join('\n')}`);
    assert.equal(s.out.some((l) => l.includes('could not commit')), false, name);
    assert.deepEqual(log(wsPath(proj, 't1'), 'lr/task-t1').slice(0, -1), [`build: ${subject}\n\nLamproom-Run: ${STAMPED}`], name);
  }
});

/** A flow of SPLIT's shape whose step `a` is stopped; `writingInFolder` makes every step write its own file. */
test("a step the page's Stop ends is not committed, and no refusal line is printed for it", { timeout: 10_000 }, async () => {
  const s = setup(SPLIT, { a: ['hang'], b: ['slow'] });
  const proj = gitProj(s.base);
  committer(proj);
  writingInFolder(s.deps);
  s.deps.answer = deciding('fail').answer;
  when(() => existsSync(join(s.runDir, 'state.json')) && s.state().runs.some((r) => r.step === 'a' && r.live && !r.queued), () => {
    mkdirSync(join(s.runDir, 'stops'), { recursive: true });
    writeFileSync(join(s.runDir, 'stops', String(s.state().runs.find((r) => r.step === 'a')!.id)), '');
  });
  await runFlow([...RUN, '--page', '--workspace', 't1', 'flow.yaml'], s.deps);
  assert.equal(s.state().runs.find((r) => r.step === 'a')!.error, 'stopped by you', s.out.join('\n'));
  const subjects = log(wsPath(proj, 't1'), 'lr/task-t1').map((m) => m.split('\n')[0]);
  assert.equal(subjects.some((m) => m.startsWith('a: ')), false, subjects.join(' | ')); // its file may ride along in a branch's commit that ran at once
  assert.ok(subjects.includes('b: Build it.'), subjects.join(' | '));
  assert.equal(s.out.some((l) => l.includes('could not commit')), false, s.out.join('\n'));
});

test("a run the flow's budget stops while it is live is not committed", { timeout: 10_000 }, async () => {
  const s = setup(SPLIT.replace('budget_usd: 0', 'budget_usd: 0.25'), { a: ['hang'], b: ['dear'] });
  const proj = gitProj(s.base);
  committer(proj);
  // `a` leaves its file only as it is stopped, after `b`'s commit, so a commit of `a` would show
  const make = s.deps.makeProvider!;
  s.deps.makeProvider = (id) => {
    const p = make(id);
    return { ...p, launch: (spec) => {
      const run = p.launch(spec);
      return spec.prompt.template?.trim() === 'a' ? { ...run, stop: () => (writeFileSync(join(spec.cwd, 'made-by-a.txt'), 'x'), run.stop()) } : run;
    } };
  };
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.ok(s.out.some((l) => l.startsWith('-- the budget is spent')), s.out.join('\n'));
  assert.match(porcelain(wsPath(proj, 't1')), /made-by-a\.txt/); // left for the rerun
  const subjects = log(wsPath(proj, 't1'), 'lr/task-t1').map((m) => m.split('\n')[0]);
  assert.equal(subjects.some((m) => m.startsWith('a: ')), false, subjects.join(' | '));
});

test('--workspace needs a git repository and a good id, and makes nothing for a flow that does not load', async () => {
  const { base, err, deps } = setup(SHELL_ONLY);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 2);
  assert.deepEqual(err.splice(0), [`flow.yaml: --workspace: ${join(base, 'proj')} is not in a git repository`]);
  const proj = gitProj(base);
  assert.equal(await runFlow([...RUN, '--workspace', '../x', 'flow.yaml'], deps), 2);
  assert.match(err.splice(0)[0], /^flow\.yaml: --workspace: task id "\.\.\/x": use letters/);
  assert.equal(await runFlow(['--folder', 'proj', '--task', 'nope.md', '--workspace', 't1', 'flow.yaml'], deps), 2);
  assert.equal(existsSync(join(proj, '.lamproom', 'worktrees')), false);
});

test('a folder whose .lamproom is a link is refused, and nothing is written through it', async () => {
  const { base, err, deps } = setup(SHELL_ONLY);
  const target = join(base, 'elsewhere');
  mkdirSync(target);
  const proj = join(base, 'proj');
  symlinkSync(target, join(proj, '.lamproom'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err.splice(0), [`flow.yaml: --folder: ${proj}/.lamproom is a link; remove it: Lamproom keeps its lock, artifacts and maps there`]);
  assert.deepEqual(readdirSync(target), []);
  // a --workspace run: the link is .lamproom itself, or only its worktrees folder
  gitProj(base);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 2);
  assert.deepEqual(err.splice(0), [`flow.yaml: --workspace: ${proj}/.lamproom is a link; remove it: Lamproom keeps its lock, artifacts and maps there`]);
  rmSync(join(proj, '.lamproom'), { recursive: true }); // removes the link, not its target
  mkdirSync(join(proj, '.lamproom'));
  symlinkSync(target, join(proj, '.lamproom', 'worktrees'));
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 2);
  assert.deepEqual(err.splice(0), [`flow.yaml: --workspace: ${proj}/.lamproom/worktrees is a link; remove it: Lamproom keeps its lock, artifacts and maps there`]);
  assert.deepEqual(readdirSync(target), []);
});

test('a live lock refuses the run; a stale one is replaced with a warning', async () => {
  const { base, out, err, deps } = setup(SHELL_ONLY);
  const lock = join(base, 'proj', '.lamproom', 'lock');
  mkdirSync(dirname(lock), { recursive: true });
  writeFileSync(lock, JSON.stringify({ pid: process.pid, runDir: 'runs/other' }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err, [`flow.yaml: --folder: another lr-run-flow (pid ${process.pid}) is working here on runs/other; if it is not, delete ${lock}`]);
  assert.equal(existsSync(join(base, 'runs')), false);
  const dead = spawnSync('true').pid;
  writeFileSync(lock, JSON.stringify({ pid: dead, runDir: 'runs/other' }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0);
  assert.ok(out.includes(`-- warning: a lr-run-flow (pid ${dead}) ended without cleaning up; check that none of its agents or checks are still running`), out.join('\n'));
  assert.equal(existsSync(lock), false);
  writeFileSync(lock, '{ half'); // not a lock lr-run-flow writes: it publishes whole files
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.equal(err.at(-1), `flow.yaml: --folder: cannot read ${lock}; if no lr-run-flow is working here, delete it`);
});

test('a lock a check deletes is taken again; one another host took meanwhile is left to it', async () => {
  const again = setup(`${HEAD}steps:\n  wipe: { shell: 'rm -rf .lamproom/lock' }\n  after: { shell: 'cp .lamproom/lock lock.copy' }\nedges:\n  - { from: wipe, to: after }\n`);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], again.deps), 0, again.out.join('\n'));
  assert.equal(existsSync(join(again.base, 'proj', '.lamproom', 'lock')), false);
  assert.deepEqual(JSON.parse(readFileSync(join(again.base, 'proj', 'lock.copy'), 'utf8')), { pid: process.pid, runDir: again.runDir });
  const other = setup(`${HEAD}steps:\n  swap: { shell: 'printf %s "{\\"pid\\": ${process.ppid}}" > .lamproom/lock.tmp && mv .lamproom/lock.tmp .lamproom/lock' }\n`);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], other.deps), 0, other.out.join('\n'));
  assert.ok(other.out.some((l) => l.startsWith(`-- warning: a check deleted this folder's lock, and another lr-run-flow (pid ${process.ppid}) took it`)), other.out.join('\n'));
  assert.equal(readFileSync(join(other.base, 'proj', '.lamproom', 'lock'), 'utf8'), `{"pid": ${process.ppid}}`);
});

test('a run folder another run made in the same second is passed over', async () => {
  const { base, out, deps } = setup(SHELL_ONLY);
  mkdirSync(join(base, 'runs', STAMPED), { recursive: true });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0);
  assert.ok(out.includes(`-- run folder ${join('runs', `${STAMPED}-2`)}`), out.join('\n'));
});

test('agents may not write the runs folder, theirs or other runs\', whatever the flow file is called, nor discard uncommitted edits', async () => {
  const { base, deps, script } = setup(ONE_PLAN);
  registerProject(base, base, 'trusted'); // the base is the project here
  writeFileSync(join(base, 'a[1].yaml'), readFileSync(join(base, 'flow.yaml'), 'utf8'));
  assert.equal(await runFlow(['--folder', '.', '--task', 'task.md', 'a[1].yaml'], deps), 0);
  const guards = script.specs[0].guards!;
  // every run's state.json is what the project's monthly cap adds up, so other runs' folders are off limits too
  assert.deepEqual(guards.denyPaths, ['runs/**']);
  for (const c of DISCARD_COMMANDS) assert.ok(guards.denyCommands?.includes(c));
  const denied = (cmd: string) => DISCARD_COMMANDS.some((c) => new RegExp(c).test(cmd));
  for (const cmd of [
    'git checkout .', 'git checkout -- src/a.ts', 'git checkout .;', '(git checkout .)', `bash -c "git checkout ."`, `sh -c 'cd x && git checkout .'`,
    'git -C x restore a.ts', 'git restore --staged --worktree a.ts', 'git restore -W -S a.ts', 'git stash', 'git stash push -u',
    'git clean -fd', 'git switch -f main',
  ]) assert.ok(denied(cmd), cmd);
  for (const cmd of [
    'git checkout main', 'git checkout -b fix', 'git stash list', 'git commit -m "restore the cache"', 'git status',
    'git restore --staged a.ts', 'git restore -S a.ts', 'git clean -n', 'git clean --dry-run -d',
  ]) assert.ok(!denied(cmd), cmd);
});

test('a host error stops every live run, saves the state and rethrows', async () => {
  const s = setup(SPLIT, { a: ['hang'] });
  let armed = false;
  s.deps.print = (l) => {
    s.out.push(l);
    if (l.startsWith('-- b attempt 1:')) armed = true;
  };
  s.deps.now = () => {
    if (!armed) return new Date(2026, 9, 18, 9, 5, 7);
    armed = false;
    throw new Error('disk full');
  };
  await assert.rejects(runFlow([...RUN, 'flow.yaml'], s.deps), /disk full/);
  const a = s.state().runs.find((r) => r.step === 'a');
  assert.deepEqual([a?.live, a?.wasted], [false, true]);
  // b's end threw before its log line, so the saved state does not keep it either.
  assert.equal(s.state().runs.find((r) => r.step === 'b')?.live, true);
  assert.equal(existsSync(join(s.base, 'proj', '.lamproom', 'lock')), false);
  assert.ok(s.out.includes(`-- continue with: pnpm lr-run-flow --resume ${join('runs', STAMPED)}`), s.out.join('\n'));
});

test('a crash after the flow ended prints no --resume hint', async () => {
  const s = setup(SHELL_ONLY);
  let armed = false;
  s.deps.print = (l) => {
    s.out.push(l);
    if (l.startsWith('-- check attempt 1:')) armed = true;
  };
  s.deps.now = () => {
    // The feed of the run's end: its log line is written, the state turns done, and then the save fails.
    if (armed) {
      armed = false;
      rmSync(join(s.runDir, 'state.json'));
      mkdirSync(join(s.runDir, 'state.json'));
    }
    return new Date(2026, 9, 18, 9, 5, 7);
  };
  await assert.rejects(runFlow([...RUN, 'flow.yaml'], s.deps));
  assert.ok(!s.out.some((l) => l.startsWith('-- continue with:')), s.out.join('\n'));
});

// --- gates and the terminal

/** An answerer that picks `decision` at every gate; `asked` records each batch. */
function deciding(decision: string) {
  const asked: Question[][] = [];
  const answer = async (questions: Question[]) => {
    asked.push(questions);
    return { decision, note: null };
  };
  const gate = () => asked.flat().find((q) => q.id === 'decision');
  return { asked, answer, gate };
}

const ONE_PLAN = `${HEAD}steps:\n  plan: { prompt: prompts/plan.md, produces: [plan] }\n`;
const ESCALATE = `${HEAD}entry: build
steps:
  build: { prompt: prompts/build.md, produces: [notes], max_attempts: 2 }
  check: { shell: 'echo FAIL; exit 1', produces: [check_output] }
edges:
  - { from: build, to: check }
  - { from: check, to: build, condition: on_fail }
`;

test('a gate asks in the terminal; approving takes the pass route', async () => {
  const { out, deps, script } = setup(GATE, { review: ['none'] });
  const d = deciding('approve');
  deps.answer = d.answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(d.gate()?.prompt, 'review: no outcome reported');
  assert.deepEqual(d.gate()?.options?.map((o) => o.value), ['approve', 'retry', 'fail']); // review has no on_fail edge
  assert.deepEqual(d.asked[0].map((q) => q.id), ['decision', 'note']);
  assert.ok(out.includes('-- review needs a decision'));
  assert.ok(script.timeline.includes('start:ship'));
});

test('a spent loop escalates with the failing output as evidence; failing the flow exits 1', async () => {
  const { base, out, deps } = setup(ESCALATE);
  const d = deciding('fail');
  deps.answer = d.answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 1);
  assert.equal(d.gate()?.prompt, 'build: build has used 2 of 2 attempts');
  assert.equal(d.gate()?.help, `See: ${join(base, 'proj', '.lamproom', STAMPED, 'check_output.md')}`);
  assert.ok(out.at(-1)?.startsWith('-- flow failed: '), out.at(-1));
});

test('parallel agents ask one at a time, each batch headed with its step', async () => {
  const { out, deps } = setup(SPLIT, { a: ['ask'], b: ['ask'] });
  let open = 0;
  let most = 0;
  deps.answer = async () => {
    most = Math.max(most, ++open);
    await delay(30);
    open -= 1;
    return { colour: 'teal' };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(most, 1);
  assert.ok(out.includes('-- a asks:') && out.includes('-- b asks:'), out.join('\n'));
});

test('an agent that did not write its output waits at a gate; retry runs the next attempt', async () => {
  const { out, deps, script } = setup(ONE_PLAN, { plan: ['no-output', 'pass'] });
  const d = deciding('retry');
  deps.answer = d.answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(d.gate()?.prompt, 'plan: did not write: plan');
  assert.ok(out.includes('-- plan attempt 2 (claude-code sonnet)'), out.join('\n'));
  assert.equal(script.specs.length, 2);
});

test('an infra failure waits at a gate offering retry or fail; retry runs the same attempt', async () => {
  const { out, deps } = setup(ONE_PLAN, { plan: ['error', 'pass'] });
  const d = deciding('retry');
  deps.answer = d.answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(d.gate()?.prompt, 'plan: run failed: boom');
  assert.deepEqual(d.gate()?.options?.map((o) => o.value), ['retry', 'fail']);
  assert.equal(out.filter((l) => l === '-- plan attempt 1 (claude-code sonnet)').length, 2);
});

// --- stopping and resuming

const RUN_DIR = join('runs', STAMPED);
const ONE_BUILD = `${HEAD}steps:\n  build: { prompt: prompts/build.md }\n`;
/** Calls `then` once `ready()` holds; checks every 5 ms. */
function when(ready: () => boolean, then: () => void) {
  const timer = setInterval(() => {
    if (!ready()) return;
    clearInterval(timer);
    then();
  }, 5);
}

test('a page Pause lets the run going finish, starts nothing new, and exits paused for --resume', async () => {
  const { out, deps, runDir, state } = setup(LINEAR, { plan: ['long'] });
  when(() => existsSync(join(runDir, 'host.json')), () => writeFileSync(join(runDir, 'pause'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 3, out.join('\n'));
  assert.ok(out.includes('-- pausing: the runs going now finish, and nothing new starts'), out.join('\n'));
  assert.equal(state().steps.plan.state, 'done');
  assert.equal(state().runs.find((r) => r.step === 'build')?.error, 'not launched');
  assert.equal(await runFlow(['--resume', runDir], deps), 0);
});

test('a pause, stop or stops file a crashed host left behind does not reach the run that resumes', async () => {
  const { out, deps, runDir, state } = setup(LINEAR, { plan: ['long'] });
  when(() => existsSync(join(runDir, 'host.json')), () => writeFileSync(join(runDir, 'pause'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 3, out.join('\n'));
  writeFileSync(join(runDir, 'pause'), ''); // as left by a host that died before it looked
  writeFileSync(join(runDir, 'stop'), '');
  mkdirSync(join(runDir, 'stops'));
  writeFileSync(join(runDir, 'stops', '1'), '');
  assert.equal(await runFlow(['--resume', runDir, '--page'], deps), 0, out.join('\n'));
  assert.equal(state().status, 'done');
  assert.equal(existsSync(join(runDir, 'pause')), false);
  assert.equal(existsSync(join(runDir, 'stop')), false);
});

test("an agent's question unanswered past the park time parks the run; the answer resumes its session", async () => {
  const { out, deps, runDir, state, script } = setup(ONE_BUILD, { build: ['park', 'pass'] });
  deps.parkAfterMs = 50;
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  when(() => existsSync(join(runDir, 'state.json')) && !!state().runs[0]?.parked && open().length > 0, () =>
    writeFileSync(join(runDir, 'answers', open()[0]), JSON.stringify({ colour: 'red' })),
  );
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes('-- build parked: its question waits for you; nothing runs or bills meanwhile'), out.join('\n'));
  assert.deepEqual(script.specs[1].resume, { sessionId: 's-1', fork: true });
  assert.ok(script.specs[1].prompt.preamble.startsWith('Your questions have been answered:\n- Colour?: red'));
  assert.deepEqual(state().runs.map((r) => [r.attempt, r.wasted, !!r.parked, r.resumes]), [[1, false, true, undefined], [1, false, false, 1]]);
});

test('an answer the page wrote as the run parked is not dropped: the run resumes with it once parked, and asks nothing again', { timeout: 10_000 }, async () => {
  const { out, deps, runDir, state, script } = setup(ONE_BUILD, { build: ['park', 'pass'] });
  deps.parkAfterMs = 150; // the park time runs out before the page's next look (every 400 ms) reads the answer
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  let answered = 0;
  when(() => open().length > 0, () => (answered++, writeFileSync(join(runDir, 'answers', open()[0]), JSON.stringify({ colour: 'red' }))));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(answered, 1, 'answered once');
  assert.ok(script.specs[1].prompt.preamble.startsWith('Your questions have been answered:\n- Colour?: red'), script.specs[1].prompt.preamble);
  assert.deepEqual(state().runs.map((r) => [!!r.parked, r.answers, r.resumes]), [[true, { colour: 'red' }, undefined], [false, undefined, 1]]);
});

/** Parks the run on its question, answers it when asked again, and takes Retry at the gate that follows. */
function parkThenRetry() {
  let asked = 0;
  return (qs: Question[], signal: AbortSignal) =>
    qs[0].id === 'decision' ? Promise.resolve({ decision: 'retry', note: 'use the cache' })
    : asked++ ? Promise.resolve({ colour: 'red' }) : new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
}

test("Retry at the run failed gate keeps a resumed run's answers: it replays them with the note, not a fork that failed once", async () => {
  const { out, deps, state, script } = setup(ONE_BUILD, { build: ['park', 'error', 'pass'] });
  deps.parkAfterMs = 50;
  deps.answer = parkThenRetry();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(script.specs[1].resume, { sessionId: 's-1', fork: true }, 'the first pick-up forks');
  assert.equal(script.specs[2].resume, undefined);
  const preamble = script.specs[2].prompt.preamble;
  assert.ok(preamble.includes('Read your notes in') && preamble.includes('Colour?: red'), preamble);
  assert.ok(preamble.includes("A person's note for this attempt: use the cache"), preamble);
  assert.deepEqual(state().runs.map((r) => r.resumes), [undefined, 1, 1]);
});

test('a resume cut off and picked up again on restart replays, not forks', { timeout: 20_000 }, async () => {
  const { out, deps, runDir, state, script } = setup(ONE_BUILD, { build: ['park', 'hang', 'pass'] });
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  when(() => existsSync(join(runDir, 'state.json')) && !!state().runs[0]?.parked && open().length > 0, () => writeFileSync(join(runDir, 'answers', open()[0]), JSON.stringify({ colour: 'red' })));
  deps.parkAfterMs = 50;
  when(() => script.specs.length >= 2, () => writeFileSync(join(runDir, 'stop'), '')); // the resumed run is under way
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
  assert.deepEqual(script.specs[1].resume, { sessionId: 's-1', fork: true });
  assert.equal(await runFlow(['--resume', runDir, '--page'], deps), 0, out.join('\n'));
  assert.equal(script.specs[2].resume, undefined);
  assert.ok(script.specs[2].prompt.preamble.includes('Colour?: red'), script.specs[2].prompt.preamble);
});

test("a transient retry of a parked run's first pick-up forks again; a later pick-up after a failed resume replays", async () => {
  const { out, deps, state, script } = setup(ONE_BUILD, { build: ['park', 'busy', 'busy', 'error', 'busy', 'pass'] });
  deps.parkAfterMs = 50;
  deps.infraBackoffMs = [10, 10, 10];
  deps.answer = parkThenRetry();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(state().runs.map((r) => [r.resumes, r.retry]), [[undefined, undefined], [1, undefined], [1, 1], [1, 2], [1, undefined], [1, 1]]);
  for (const n of [1, 2, 3]) assert.deepEqual(script.specs[n].resume, { sessionId: 's-1', fork: true }, `run ${n + 1}: the first pick-up and its retries fork`);
  for (const n of [4, 5]) {
    assert.equal(script.specs[n].resume, undefined, `run ${n + 1}: a later pick-up, and its retry, replay`);
    assert.ok(script.specs[n].prompt.preamble.includes('Colour?: red'), script.specs[n].prompt.preamble);
  }
});

test('a resumed run whose session is gone starts over with the answers, in the same run and without a gate', async () => {
  const { out, deps, runDir, state, script } = setup(ONE_BUILD, { build: ['park', 'gone', 'pass'] });
  deps.parkAfterMs = 50;
  deps.answer = parkThenRetry();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes('-- build: it could not start on its earlier session (No conversation found with session ID: s-1); it starts over with your answers'), out.join('\n'));
  assert.equal(script.specs.length, 3);
  assert.deepEqual(script.specs[1].resume, { sessionId: 's-1', fork: true }, 'the first spec is not changed in place');
  assert.equal(script.specs[2].resume, undefined);
  assert.ok(script.specs[2].prompt.preamble.includes('Read your notes in'), script.specs[2].prompt.preamble);
  assert.ok(script.specs[2].prompt.preamble.includes('Colour?: red'));
  assert.equal(state().status, 'done');
  assert.equal(state().runs.length, 2, 'no new run, no gate');
  assert.equal(state().runs[1].costUsd, 0.1, "the cost is the relaunch's");
  // the run's log says so between the two launches
  const kinds = readFileSync(join(runDir, '002-build.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(kinds.find((l) => l.kind === 'replay')?.error, 'No conversation found with session ID: s-1');
  assert.deepEqual(kinds.map((l) => l.kind).filter((k) => k === 'start' || k === 'replay' || k === 'result'), ['start', 'replay', 'result']);
});

test('a resumed run that fails before its agent starts on an overload is retried as a fork, not started over', async () => {
  const { out, deps, state, script } = setup(ONE_BUILD, { build: ['park', 'unstarted-busy', 'pass'] });
  deps.parkAfterMs = 50;
  deps.infraBackoffMs = [10, 10, 10];
  deps.answer = parkThenRetry();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(!out.some((l) => l.includes('it starts over with your answers')), out.join('\n'));
  assert.equal(script.specs.length, 3);
  for (const n of [1, 2]) assert.deepEqual(script.specs[n].resume, { sessionId: 's-1', fork: true }, `run ${n + 1}`);
  assert.deepEqual(state().runs.map((r) => [r.resumes, r.retry]), [[undefined, undefined], [1, undefined], [1, 1]]);
});

test('a resumed run the host stops before its agent starts is not started over', { timeout: 20_000 }, async () => {
  const { out, deps, runDir, state, script } = setup(ONE_BUILD, { build: ['park', 'unstarted-hang'] });
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  when(() => existsSync(join(runDir, 'state.json')) && !!state().runs[0]?.parked && open().length > 0, () => writeFileSync(join(runDir, 'answers', open()[0]), JSON.stringify({ colour: 'red' })));
  deps.parkAfterMs = 50;
  when(() => script.specs.length >= 2, () => writeFileSync(join(runDir, 'stop'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
  assert.ok(!out.some((l) => l.includes('it starts over with your answers')), out.join('\n'));
  assert.equal(script.specs.length, 2);
});

test("a resumed run whose CLI can't start is not said to have lost its session: the line names what went wrong", async () => {
  const { out, deps, state } = setup(ONE_BUILD, { build: ['park', 'unspawned', 'pass'] });
  deps.parkAfterMs = 50;
  deps.answer = parkThenRetry();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes('-- build: it could not start on its earlier session (spawn claude ENOENT); it starts over with your answers'), out.join('\n'));
  assert.ok(!out.some((l) => l.includes('session is gone')), out.join('\n'));
  assert.equal(state().status, 'done');
});

test('a resumed run whose session is gone is not started over once it has spent something: it fails, and Retry is a new run', async () => {
  const { out, deps, state, script } = setup(ONE_BUILD, { build: ['park', 'gone-spent', 'pass'] });
  deps.parkAfterMs = 50;
  deps.answer = parkThenRetry();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(!out.some((l) => l.includes('it starts over with your answers')), out.join('\n'));
  assert.ok(out.some((l) => l.startsWith('-- build attempt 1: failed: No conversation found with session ID: s-1')), out.join('\n'));
  assert.equal(script.specs.length, 3);
  assert.equal(state().runs.length, 3, 'the failed run, then a new one at Retry');
  assert.equal(state().status, 'done');
});

test("in a flow with two agent steps, each step's parked run is picked up by a fork of its own session, with its own answers", async () => {
  const { out, deps, state, script } = setup(LINEAR, { plan: ['park', 'pass'], build: ['park', 'pass'] });
  deps.parkAfterMs = 50;
  let asked = 0;
  // each step's first ask waits until it parks; the ask after the park gets that step's answer
  deps.answer = (qs: Question[], signal: AbortSignal) =>
    asked++ % 2 === 0 ? new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) : Promise.resolve({ [qs[0].id]: asked === 2 ? 'red' : 'blue' });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const ai = state().runs.filter((r) => r.step !== 'check');
  assert.deepEqual(ai.map((r) => [r.step, !!r.parked, r.resumes]), [['plan', true, undefined], ['plan', false, ai[0].id], ['build', true, undefined], ['build', false, ai[2].id]]);
  assert.deepEqual([script.specs[1].resume, script.specs[3].resume], [{ sessionId: 's-1', fork: true }, { sessionId: 's-1', fork: true }], 'the first pick-up of each step forks');
  assert.ok(script.specs[1].prompt.preamble.includes('Colour?: red'), script.specs[1].prompt.preamble);
  assert.ok(script.specs[3].prompt.preamble.includes('Colour?: blue'), script.specs[3].prompt.preamble);
});

test('Stop while an agent waits on its question parks it; --resume asks again and resumes the session', { timeout: 20_000 }, async () => {
  const { out, deps, runDir, state, script } = setup(ONE_BUILD, { build: ['park', 'pass'] });
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  when(() => open().length > 0, () => writeFileSync(join(runDir, 'stop'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
  assert.ok(out.includes('-- stopping: 1 agent(s) waiting on a question save their place first'), out.join('\n'));
  assert.ok(state().runs[0].parked);
  assert.equal(state().steps.build.state, 'running');
  when(() => open().length > 0, () => writeFileSync(join(runDir, 'answers', open()[0]), JSON.stringify({ colour: 'red' })));
  assert.equal(await runFlow(['--resume', runDir, '--page'], deps), 0, out.join('\n'));
  assert.equal(script.specs[1].resume?.sessionId, 's-1');
  assert.equal(state().status, 'done');
});

test("Ctrl+C at an agent's question parks it, as Stop does; --resume asks again and resumes the session", { timeout: 20_000 }, async () => {
  const { out, deps, state, script } = setup(ONE_BUILD, { build: ['park', 'pass'] });
  deps.answer = async () => {
    await delay(100);
    throw Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' });
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 130, out.join('\n'));
  assert.ok(out.includes('-- stopping: 1 agent(s) waiting on a question save their place first'), out.join('\n'));
  assert.ok(state().runs[0].parked, out.join('\n'));
  deps.answer = async () => ({ colour: 'red' });
  assert.equal(await runFlow(['--resume', RUN_DIR], deps), 0, out.join('\n'));
  assert.equal(script.specs[1].resume?.sessionId, 's-1');
});

test("a step's timeout never fails an agent saving its place: the clock stays stopped once it parks", { timeout: 10_000 }, async () => {
  const { out, deps, runDir, state } = setup(`${HEAD}steps:\n  build: { prompt: prompts/build.md, timeout_minutes: 0.005 }\n`, { build: ['park-slow'] });
  deps.parkAfterMs = 50;
  when(() => out.some((l) => l.startsWith('-- build attempt 1: ')), () => writeFileSync(join(runDir, 'stop'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 130, out.join('\n'));
  assert.ok(state().runs[0].parked, out.join('\n'));
  assert.ok(!out.some((l) => l.includes('timed out')), out.join('\n'));
});

test('an agent stopped after its grace ends parked, not failed', { timeout: 10_000 }, async () => {
  const { out, deps, state } = setup(ONE_BUILD, { build: ['park-hang'] });
  deps.parkAfterMs = 50;
  deps.parkGraceMs = 100;
  let asked = 0;
  // No answer until the run has parked; then its question is answered.
  deps.answer = (_qs, signal) => (asked++ ? Promise.resolve({ colour: 'red' }) : new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(state().runs[0].parked, out.join('\n'));
  assert.equal(state().runs[0].error, undefined);
});

test('a Pause parks an agent waiting on its question, and the paused end says who waits for an answer', { timeout: 20_000 }, async () => {
  const { out, deps, runDir, state } = setup(ONE_BUILD, { build: ['park'] });
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  when(() => open().length > 0, () => writeFileSync(join(runDir, 'pause'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 3, out.join('\n'));
  assert.ok(state().runs[0].parked);
  assert.ok(out.includes('-- waiting for an answer: build'), out.join('\n'));
});

test('a question an agent asks once a Pause is under way parks at once, not after the park time', { timeout: 10_000 }, async () => {
  const { out, deps, runDir, state, script } = setup(ONE_BUILD, { build: ['park-late'] });
  deps.parkAfterMs = 60_000; // longer than the test may take
  when(() => script.timeline.includes('start:build'), () => writeFileSync(join(runDir, 'pause'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 3, out.join('\n'));
  assert.ok(state().runs[0].parked, 'parked');
  assert.ok(out.includes('-- waiting for an answer: build'), out.join('\n'));
});

test('a Pause while a manual step waits ends paused, and --resume asks it again', { timeout: 20_000 }, async () => {
  const { out, deps, runDir, state } = setup(MANUAL, { build: ['pass'] });
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  when(() => open().length > 0, () => writeFileSync(join(runDir, 'pause'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 3, out.join('\n'));
  assert.equal(state().runs.find((r) => r.step === 'sign-off')!.error, 'interrupted', 'interrupted, not a failure');
  assert.equal(state().steps['sign-off'].state, 'running');
  assert.ok(!out.some((l) => l.includes('run failed') || l.includes('sign-off attempt 1: failed')), out.join('\n'));
  assert.equal(state().steps['sign-off'].gate, undefined);
  assert.ok(existsSync(join(runDir, 'artifacts', 'notes.md')), 'a paused run keeps its artifacts too');
  when(() => open().length > 0, () => writeFileSync(join(runDir, 'answers', open()[0]), JSON.stringify({ done: 'pass', note: 'signed' })));
  assert.equal(await runFlow(['--resume', runDir, '--page'], deps), 0, out.join('\n'));
  assert.equal(state().status, 'done');
});

test('a Stop of a manual step and a Pause in the same poll: the step stays stopped by you, and --resume opens its gate', { timeout: 20_000 }, async () => {
  const { out, deps, runDir, state } = setup(MANUAL, { build: ['pass'] });
  const open = () => (existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : []);
  when(() => open().length > 0, () => {
    mkdirSync(join(runDir, 'stops'), { recursive: true });
    writeFileSync(join(runDir, 'stops', String(state().runs.find((r) => r.step === 'sign-off')!.id)), '');
    writeFileSync(join(runDir, 'pause'), '');
  });
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 3, out.join('\n'));
  assert.equal(state().runs.find((r) => r.step === 'sign-off')!.error, 'stopped by you', 'stopped, not interrupted by the Pause');
  const d = deciding('fail');
  deps.answer = d.answer;
  assert.equal(await runFlow(['--resume', runDir], deps), 1, out.join('\n'));
  assert.equal(d.gate()?.prompt, 'sign-off: stopped by you', 'the gate, not the step asked again');
});

test('a rate-limited agent run is retried after the backoff, as the same attempt', async () => {
  const { out, deps, state } = setup(ONE_BUILD, { build: ['busy', 'pass'] });
  deps.infraBackoffMs = [10, 10, 10];
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(state().runs.map((r) => [r.attempt, r.retry, r.wasted]), [[1, undefined, true], [1, 1, false]]);
  assert.ok(out.includes('-- build: retrying in 0 s (1 of 3)'), out.join('\n'));
});

test('a run that stays rate-limited reaches the run_failed gate after three retries', async () => {
  const { out, deps } = setup(ONE_BUILD, { build: ['busy', 'busy', 'busy', 'busy'] });
  deps.infraBackoffMs = [10, 10, 10];
  const d = deciding('fail');
  deps.answer = d.answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 1, out.join('\n'));
  assert.equal(d.gate()?.prompt, 'build: run failed: API Error: 529 Overloaded; retried 3 times');
});

test('infra retries are numbered 1 to 3 within one attempt', async () => {
  const { out, deps, state } = setup(ONE_BUILD, { build: ['busy', 'busy', 'busy', 'pass'] });
  deps.infraBackoffMs = [10, 20, 30];
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(state().runs.map((r) => r.retry), [undefined, 1, 2, 3]);
  assert.deepEqual(state().runs.map((r) => r.attempt), [1, 1, 1, 1]);
  for (const n of [2, 3]) assert.ok(out.includes(`-- build: retrying in 0 s (${n} of 3)`), out.join('\n'));
});

test('a stop while a retry waits records it not launched, and --resume runs it', { timeout: 10_000 }, async () => {
  const { deps, state, runDir, signals } = setup(ONE_BUILD, { build: ['busy', 'pass'] });
  deps.infraBackoffMs = [60_000];
  when(() => existsSync(join(runDir, 'state.json')) && state().runs.length === 2, () => signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 130);
  assert.equal(state().runs[1].error, 'not launched');
  assert.equal(await runFlow(['--resume', runDir], deps), 0);
});

test('a Pause while a retry waits out its backoff', { timeout: 10_000 }, async () => {
  const { out, deps, state, runDir } = setup(ONE_BUILD, { build: ['busy', 'pass'] });
  deps.infraBackoffMs = [60_000];
  when(() => existsSync(join(runDir, 'state.json')) && state().runs.length === 2, () => writeFileSync(join(runDir, 'pause'), ''));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 3, out.join('\n'));
  assert.deepEqual(state().runs.map((r) => [r.retry, r.wasted, r.error]), [[undefined, true, 'API Error: 529 Overloaded'], [1, false, 'not launched']]);
  assert.ok(out.includes('-- flow paused: 1 run, $0.10 spent, $0.10 wasted'), out.join('\n'));
  assert.equal(await runFlow(['--resume', runDir], deps), 0, out.join('\n'));
});

test('Ctrl+C stops the flow, and --resume reruns the step it cut off', { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD, { build: ['hang', 'pass'] });
  when(() => s.script.timeline.includes('start:build'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  assert.ok(s.out.includes('-- stopping'), s.out.join('\n'));
  assert.ok(s.out.some((l) => l.startsWith('-- flow stopped: ')));
  assert.equal(s.out.at(-1), `-- continue with: pnpm lr-run-flow --resume ${RUN_DIR}`);
  const stopped = s.state();
  assert.deepEqual([stopped.steps.build.state, stopped.runs[0].live, stopped.runs[0].wasted], ['running', false, true]);
  // stopped before its result, with tokens and no price: its cost is not known, not $0
  assert.equal(stopped.runs[0].costUsd, null);
  assert.ok(s.out.includes('-- flow stopped: 1 run, $0.00 spent, $0.00 wasted, cost unknown for 1 run'), s.out.join('\n'));
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(s.state().runs.map((r) => [r.step, r.attempt]), [['build', 1], ['build', 1]]);
});

test('a resumed run keeps the class, profile and model it started with, whatever the profile in use is now', { timeout: 10_000 }, async () => {
  const s = setup('budget_usd: 0\ndefaults: { adapter: claude-code, class: standard, limits: { max_turns: 5 } }\nsteps:\n  build: { prompt: prompts/build.md }\n', { build: ['hang', 'pass'] });
  when(() => s.script.timeline.includes('start:build'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  const line = '-- build attempt 1 (claude-code sonnet, standard in balanced)';
  assert.ok(s.out.includes(line), s.out.join('\n'));
  // quality's standard is opus: a resume must not pick it up
  assert.ok(updateAppSettings(join(s.base, 'data'), { modelClasses: { ...APP_DEFAULTS.modelClasses, inUse: 'quality' } }).ok);
  s.out.length = 0;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(line), s.out.join('\n'));
  assert.deepEqual(s.script.specs.map((x) => [x.model, x.effort]), [['sonnet', 'high'], ['sonnet', 'high']]);
});

test('a run reads as launched in state.json while it runs', { timeout: 10_000 }, async () => {
  const s = setup(`${HEAD}steps:\n  check: { shell: 'sleep 0.5' }\n`);
  let seen: unknown = 'not read';
  when(() => s.out.includes('-- check attempt 1 (shell)'), () => setTimeout(() => (seen = s.state().runs[0].queued), 250));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(seen, undefined);
});

test('a run still queued when the flow stops was not launched; --resume keeps the --max-runs it started with', { timeout: 10_000 }, async () => {
  const s = setup(SPLIT, { a: ['hang', 'pass'] });
  when(() => s.script.timeline.includes('start:a'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, '--max-runs', '1', 'flow.yaml'], s.deps), 130);
  const b = s.state().runs.find((r) => r.step === 'b');
  assert.deepEqual([b?.wasted, b?.error], [false, 'not launched']);
  assert.ok(s.out.includes('-- flow stopped: 2 runs, $0.10 spent, $0.00 wasted, cost unknown for 1 run'), s.out.join('\n'));
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.equal(s.script.maxLive, 1);
});

test('a check that deletes the run folder leaves the run resumable', { timeout: 10_000 }, async () => {
  const s = setup(`budget_usd: 0\ndefaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }\nsteps:
  clean: { shell: 'rm -rf runs' }
  review: { prompt: prompts/review.md, gate: approval }
edges:
  - { from: clean, to: review }
`, { review: ['none'] });
  registerProject(s.base, s.base, 'trusted'); // the base is the project here
  assert.equal(await runFlow(['--folder', '.', '--task', 'task.md', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
});

test('--resume refuses a folder that has gone, rather than make an empty one', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  rmSync(join(s.base, 'proj'), { recursive: true });
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: folder not found: ${join(s.base, 'proj')}`]);
  assert.equal(existsSync(join(s.base, 'proj')), false);
});

test('Ctrl+C stops a hanging check at once, and --resume reruns it', { timeout: 10_000 }, async () => {
  const s = setup(`${HEAD}steps:\n  check: { shell: 'test -f go.flag || sleep 30' }\n`);
  when(() => s.out.includes('-- check attempt 1 (shell)'), () => setTimeout(() => s.signals.emit('SIGINT'), 100));
  const at = Date.now();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  assert.ok(Date.now() - at < 2000, `took ${Date.now() - at} ms`);
  writeFileSync(join(s.base, 'proj', 'go.flag'), '');
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
});

test('Ctrl+C at a gate prompt stops the flow like a first press', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  s.deps.answer = async () => {
    throw Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' });
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  assert.equal(s.state().steps.review.state, 'awaiting_approval');
});

test('a gate prompt whose stop message cannot print still crashes cleanly', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  s.deps.answer = async () => {
    throw Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' });
  };
  s.deps.print = (l) => {
    s.out.push(l);
    if (l === '-- stopping') throw new Error('EPIPE');
  };
  await assert.rejects(runFlow([...RUN, 'flow.yaml'], s.deps), /EPIPE/);
});

test('a paused flow resumes from its pinned copy and asks its open gate again', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  rmSync(join(s.base, 'flow.yaml')); // --resume runs the pinned flow.json
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(`-- resuming ${RUN_DIR}`));
  assert.ok(s.script.timeline.includes('start:ship'));
});

test('--resume clears the asks and answers a dead host left', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  for (const d of ['asks', 'answers']) {
    mkdirSync(join(s.runDir, d), { recursive: true });
    writeFileSync(join(s.runDir, d, 'x.json'), '{}');
  }
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.equal(existsSync(join(s.runDir, 'asks')), false);
  assert.equal(existsSync(join(s.runDir, 'answers')), false);
});

test('--resume refuses a missing state, another version, a finished flow and a held lock', { timeout: 10_000 }, async () => {
  const done = setup(SHELL_ONLY);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], done.deps), 0);
  assert.equal(await runFlow(['--resume', 'runs/nope'], done.deps), 2);
  assert.equal(await runFlow(['--resume', RUN_DIR], done.deps), 2);
  const pinned = join(done.runDir, 'flow.json');
  signed(done, JSON.stringify({ ...JSON.parse(readFileSync(pinned, 'utf8')), version: 2 }));
  assert.equal(await runFlow(['--resume', RUN_DIR], done.deps), 2);
  assert.deepEqual(done.err, [
    'runs/nope: cannot resume: no state.json',
    `${RUN_DIR}: cannot resume: the flow already ended (done)`,
    `${RUN_DIR}: cannot resume: made by a different version of lr-run-flow`,
  ]);
  // A file that is there but unusable is named as such, not called missing; a state of another shape is not a flow's.
  const state = join(done.runDir, 'state.json');
  const goodState = readFileSync(state, 'utf8');
  const goodPin = readFileSync(pinned, 'utf8');
  const refusal = async (why: string) => {
    done.err.length = 0;
    assert.equal(await runFlow(['--resume', RUN_DIR], done.deps), 2);
    assert.deepEqual(done.err, [`${RUN_DIR}: cannot resume: ${why}`]);
  };
  signed(done, goodPin);
  for (const [text, why] of [['{ not json', 'state.json is not JSON; start the flow again'], ['{}', "state.json is not a flow's state; start the flow again"], ['{"status":"running"}', "state.json is not a flow's state; start the flow again"]] as const) {
    writeFileSync(state, text);
    await refusal(why);
  }
  writeFileSync(state, goodState);
  signed(done, 'nope');
  await refusal('flow.json is not JSON');
  rmSync(pinned);
  await refusal('no flow.json');
  const paused = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], paused.deps), 3);
  const lock = join(paused.base, 'proj', '.lamproom', 'lock');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, runDir: 'runs/other' }));
  assert.equal(await runFlow(['--resume', RUN_DIR], paused.deps), 2);
  assert.deepEqual(paused.err, [`${RUN_DIR}: cannot resume: another lr-run-flow (pid ${process.pid}) is working here on runs/other; if it is not, delete ${lock}`]);
});

test('state.json is written atomically, and a stray state.json.tmp is ignored', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  assert.equal(existsSync(join(s.runDir, 'state.json.tmp')), false);
  writeFileSync(join(s.runDir, 'state.json.tmp'), '{ half written');
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
});

test('a replayed agent drives a flow as an adapter does: the cost is what its stream reported, also when stopped', { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD);
  const usage = { ...ZERO_USAGE, input: 120, output: 40, numTurns: 1 };
  s.deps.makeProvider = () => new ReplayProvider({ events: [{ type: 'system', sessionId: 's-1' }, { type: 'assistant_text', text: 'done' }, { type: 'result', usage: { ...usage, costUsd: 0.02 } }] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.state().runs[0].costUsd, 0.02);
  // Stopped mid-stream: what the running totals said, priced (OpenCode) or not (Claude).
  for (const [running, want] of [[{ ...usage, costUsd: 0.01 }, 0.01], [usage, null]] as const) {
    const t = setup(ONE_BUILD);
    t.deps.makeProvider = () => new ReplayProvider({ events: [{ type: 'system', sessionId: 's-1' }, { type: 'usage', usage: running }, { type: 'assistant_text', text: 'still going' }, { type: 'result', usage: { ...usage, costUsd: 0.02 } }], streamDelayMs: 100 });
    when(() => t.out.includes('-- build attempt 1 (claude-code sonnet)'), () => setTimeout(() => t.signals.emit('SIGINT'), 150));
    assert.equal(await runFlow([...RUN, 'flow.yaml'], t.deps), 130, t.out.join('\n'));
    assert.equal(t.state().runs[0].costUsd, want);
  }
});

test('amounts under a cent print with three digits', { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD);
  s.deps.makeProvider = () => new ReplayProvider({ events: [{ type: 'system', sessionId: 's-1' }, { type: 'assistant_text', text: 'done' }, { type: 'result', usage: { ...ZERO_USAGE, input: 120, output: 40, numTurns: 1, costUsd: 0.002 } }] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- flow done: 1 run, $0.002 spent, $0.00 wasted'), s.out.join('\n'));
});

test('a second Ctrl+C more than 300 ms after the first exits at once, after removing the runs\' temp folders', { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD, { build: ['hang'] });
  let clock = new Date(2026, 9, 18, 9, 5, 7).getTime();
  s.deps.now = () => new Date(clock);
  const temp = () => dirname(s.script.specs[0].tools!.find((t) => t.name === 'lamproom')!.env!.LAMPROOM_ASK_SOCKET);
  let tempLeft: boolean | undefined;
  s.deps.exit = (c) => {
    tempLeft = existsSync(temp());
    s.exits.push(c);
  };
  when(() => s.script.timeline.includes('start:build'), () => {
    s.signals.emit('SIGINT');
    clock += 100;
    s.signals.emit('SIGINT'); // within 300 ms: the same press, forwarded twice under pnpm
    clock += 400;
    s.signals.emit('SIGINT');
  });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  assert.deepEqual([s.exits, tempLeft], [[130], false]);
});

const FORK = (b: string) => `${HEAD}steps:
  plan: { prompt: prompts/plan.md }
  a: { prompt: prompts/a.md }
  ${b}
  c: { prompt: prompts/c.md }
edges:
  - { from: plan, to: a }
  - { from: plan, to: b }
  - { from: b, to: c }
`;

test('a run that ends as Ctrl+C lands is fed before stopping: what it would start is stopped too', { timeout: 10_000 }, async () => {
  for (const b of ['b: { prompt: prompts/b.md }', 'b: { prompt: prompts/b.md, gate: approval }']) {
    const s = setup(FORK(b), { a: ['hang'] });
    let asked = 0;
    s.deps.answer = async () => {
      asked += 1;
      return { decision: 'approve', note: null };
    };
    s.deps.print = (l) => {
      s.out.push(l);
      if (l.startsWith('-- b attempt 1:')) s.signals.emit('SIGINT'); // the end is about to be posted
    };
    assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130, b);
    const st = s.state();
    assert.deepEqual(st.runs.filter((r) => r.live), [], `${b}: a run left live`);
    assert.equal(asked, 0, `${b}: a gate was asked after stopping`);
  }
});

test('a gate prompt the engine moves past is taken down', { timeout: 10_000 }, async () => {
  const s = setup(`${HEAD}entry: build
steps:
  build: { prompt: prompts/build.md, produces: [notes] }
  check: { shell: 'sleep 0.3; test -f done.flag || { touch done.flag; exit 1; }', produces: [check_output] }
  lint: { prompt: prompts/lint.md }
  ship: { prompt: prompts/ship.md }
edges:
  - { from: build, to: check }
  - { from: build, to: lint }
  - { from: check, to: build, condition: on_fail }
  - { from: lint, to: ship, condition: on_pass }
`, { lint: ['none', 'pass'] });
  const answers: string[] = [];
  // lint's first run reports no outcome and waits at a gate; check's rework then replaces lint before anyone answers.
  s.deps.answer = (_questions, signal) => {
    answers.push('open');
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        answers[answers.length - 1] = 'taken down';
        reject(signal.reason);
      });
    });
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(answers, ['taken down']);
});

// --- the budget, and processes left running

const CHAIN = (budget: string) => `budget_usd: ${budget}
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }
steps:
  plan: { prompt: prompts/plan.md }
  build: { prompt: prompts/build.md }
  ship: { prompt: prompts/ship.md }
edges:
  - { from: plan, to: build }
  - { from: build, to: ship }
`;

test('a flow stops and waits once it has spent its budget, and each run may spend only what is left', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0.15'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.ok(Math.abs((s.script.specs[1].limits?.maxBudgetUsd ?? 0) - 0.05) < 1e-9, JSON.stringify(s.script.specs[1].limits));
  assert.deepEqual(s.script.timeline.filter((x) => x.startsWith('start:')), ['start:plan', 'start:build']);
  assert.deepEqual(s.out.slice(-3), [
    '-- flow paused: 2 runs, $0.20 (incl. $0.20 Claude at list price, not billed) of $0.15 spent, $0.00 wasted',
    '-- the budget is spent: $0.20 (incl. $0.20 Claude at list price, not billed) of $0.15',
    `-- continue with: pnpm lr-run-flow --resume ${RUN_DIR} --budget-usd <more>`,
  ]);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: the budget is spent, $0.20 (incl. $0.20 Claude at list price, not billed) of $0.15; give a larger one, or 0 for none, with --budget-usd`]);
  assert.equal(await runFlow(['--resume', RUN_DIR, '--budget-usd', '1'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.out.at(-1), '-- flow done: 3 runs, $0.30 (incl. $0.30 Claude at list price, not billed) of $1.00 spent, $0.00 wasted');
  assert.equal(JSON.parse(readFileSync(join(s.runDir, 'flow.json'), 'utf8')).config.budgetUsd, 1);
  // 0 is no ceiling: nothing caps a run
  const free = setup(CHAIN('0'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], free.deps), 0);
  assert.equal(free.script.specs[1].limits?.maxBudgetUsd, undefined);
});

test('the lr-run-flow after one that died stops the processes its run logs name, and only those', { timeout: 15_000 }, async (t) => {
  const s = setup(SHELL_ONLY);
  const sleeper = () => spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
  const left = sleeper(); // the dead host's check, in its own group
  const other = sleeper(); // a process given a pid an old log names
  t.after(() => [left, other].forEach((c) => c.kill('SIGKILL')));
  const old = join(s.base, 'runs', 'old');
  mkdirSync(old, { recursive: true });
  const line = (o: object) => JSON.stringify(o) + '\n';
  writeFileSync(join(old, '001-check.jsonl'), line({ kind: 'start' }) + line({ kind: 'pid', pid: left.pid, group: true, started: processStart(left.pid!) }));
  writeFileSync(join(old, '002-check.jsonl'), line({ kind: 'start' }) + line({ kind: 'pid', pid: other.pid, group: true, started: 'Thu Jan  1 00:00:00 1970' }));
  writeFileSync(join(old, '003-check.jsonl'), line({ kind: 'pid', pid: 1, started: 'x' }) + line({ kind: 'result' })); // ended: left alone
  const lock = join(s.base, 'proj', '.lamproom', 'lock');
  mkdirSync(dirname(lock), { recursive: true });
  const dead = spawnSync('true').pid;
  writeFileSync(lock, JSON.stringify({ pid: dead, runDir: old }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(`-- warning: a lr-run-flow (pid ${dead}) ended without cleaning up; stopped 1 run it left running`), s.out.join('\n'));
  assert.ok(s.out.includes(`-- warning: pid ${other.pid} (${join(old, '002-check.jsonl')}) is running but may not be the process its run started; check it yourself`), s.out.join('\n'));
  await delay(100);
  assert.equal(left.signalCode, 'SIGTERM');
  assert.equal(other.exitCode ?? other.signalCode, null);
});

test('on Windows, --resume never tree-kills a logged pid it cannot tell is still its own', async (t) => {
  const old = mkdtempSync(join(tmpdir(), 'lr-left-'));
  const gone = spawnSync('true').pid!; // no start time to compare, as on Windows, where there is no `ps`
  const line = (o: object) => JSON.stringify(o) + '\n';
  writeFileSync(join(old, '001-check.jsonl'), line({ kind: 'start' }) + line({ kind: 'pid', pid: gone, group: true, started: 'x' }));
  const kill = t.mock.method(process, 'kill', (_pid: number, sig?: string | number) => {
    if (sig === 0) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    return true;
  });
  assert.deepEqual(await stopLeftovers(old, 'win32'), { stopped: 0, unsure: [] });
  assert.deepEqual(kill.mock.calls.map((c) => c.arguments), []);
  // On macOS the same log still signals the group, whose shell has gone but whose children may not have.
  assert.deepEqual(await stopLeftovers(old, 'darwin'), { stopped: 1, unsure: [] });
  assert.deepEqual(kill.mock.calls[0].arguments, [-gone, 'SIGTERM']);
});

test('a second Ctrl+C kills a run that its stop did not end', { timeout: 10_000 }, async (t) => {
  const s = setup(ONE_BUILD);
  let child: ChildProcess | undefined;
  s.deps.makeProvider = () => ({
    id: 'stuck',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: () => {
      const c = spawn('sleep', ['30'], { stdio: 'ignore' });
      child = c;
      const result = new Promise<RunResult>((r) => c.on('exit', () => r({ usage: ZERO_USAGE, exitCode: 1, error: 'killed' })));
      async function* events(): AsyncGenerator<NormalizedEvent> {
        await result;
      }
      return { sessionId: Promise.resolve('s-1'), pid: Promise.resolve(c.pid!), events: events(), result, stop: () => {} }; // stop does nothing
    },
  });
  t.after(() => child?.kill('SIGKILL'));
  let clock = new Date(2026, 9, 18, 9, 5, 7).getTime();
  s.deps.now = () => new Date(clock);
  when(() => child !== undefined, () =>
    setTimeout(() => {
      s.signals.emit('SIGINT');
      clock += 400;
      s.signals.emit('SIGINT');
    }, 100),
  );
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  assert.deepEqual([s.exits, child?.signalCode], [[130], 'SIGKILL']);
});

test('a spent budget takes down a gate prompt that is open, as Ctrl+C does', { timeout: 10_000 }, async () => {
  const s = setup(`budget_usd: 0.25
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }
steps:
  plan: { prompt: prompts/plan.md }
  a: { prompt: prompts/a.md, gate: approval }
  b: { prompt: prompts/b.md }
edges:
  - { from: plan, to: a }
  - { from: plan, to: b }
`, { b: ['slow'] });
  let taken = false;
  s.deps.answer = (_questions, signal) =>
    new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => {
        taken = true;
        reject(signal.reason);
      }),
    );
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.equal(taken, true);
  assert.ok(s.out.includes('-- the budget is spent: $0.30 (incl. $0.30 Claude at list price, not billed) of $0.25'), s.out.join('\n'));
});


// --- runtime: opensandbox, with a fake box: processes run on this machine, every box call is recorded.
const BOXED = (flow: string) => flow.replace(HEAD, `${HEAD}sandbox: { runtime: opensandbox, image: lamproom:sandbox }\n`);

function fakeBox(o: { missing?: string[]; gone?: boolean } = {}) {
  const calls: string[] = [];
  const box: Box = {
    id: 'box-1',
    token: 'tok-1',
    missing: o.missing ?? [],
    exec: ({ push }) => ({
      ...hostExecHost,
      id: 'container',
      spawn: (command, args, opts) => {
        calls.push(`spawn:push=${(push?.() ?? []).map((f) => basename(f)).sort().join(',')}`);
        return hostExecHost.spawn(command, args, opts);
      },
      tunnel: async () => ({ close() {} }),
      mapPath: (p) => p,
    }),
    pushDir: async () => void calls.push('push'),
    pullFiles: async (files) => void calls.push(`pull:${files.map((f) => basename(f)).join(',')}`),
    patch: async () => {
      calls.push('patch');
      return Buffer.from('diff --git a/x b/x\n');
    },
    allow: async (hosts) => void calls.push(`allow:${hosts.join(',')}`),
    kill: async () => void calls.push('kill'),
  };
  const deps: Pick<RunDeps, 'openBox' | 'connectBox'> = {
    openBox: async () => {
      calls.push('open');
      return box;
    },
    connectBox: async (id) => {
      calls.push(`connect:${id}`);
      if (o.gone) throw new Error(`sandbox ${id} is gone`);
      return box;
    },
  };
  return { calls, deps };
}

test('an opensandbox flow opens one box, syncs artifacts around each step and ends with changes.patch', async () => {
  const s = setup(BOXED(LINEAR));
  const fb = fakeBox();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fb.deps }), 0, s.out.join('\n'));
  // Each agent brings back only what it produces; the check gets every artifact the host has.
  assert.deepEqual(fb.calls, ['open', 'pull:plan.md', 'pull:notes.md', 'spawn:push=notes.md,plan.md', 'patch', 'kill']);
  assert.equal(readFileSync(join(s.runDir, 'changes.patch'), 'utf8'), 'diff --git a/x b/x\n');
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, 'sandbox.json'), 'utf8')), { id: 'box-1', token: 'tok-1' });
  assert.equal(statSync(join(s.runDir, 'sandbox.json')).mode & 0o777, 0o600, 'it holds the relay token');
  assert.ok(s.out.some((l) => l.startsWith('-- sandbox box-1: ')), s.out.join('\n'));
  assert.ok(s.out.includes(`-- changes: ${join('runs', STAMPED, 'changes.patch')} (1 file); review it, then: git -C ${join(s.base, 'proj')} apply ${join(s.runDir, 'changes.patch')}`), s.out.join('\n'));
});

test('a docker agent step gets a snapshot; an opensandbox one gets none, as its box works on its own copy', async (t) => {
  const docker = normalSetup(t, ONE_BUILD);
  const proj = gitProj(docker.base);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], docker.deps), 0, docker.out.join('\n'));
  const { tree } = snapshotOf(docker.runDir, '001-build.jsonl', proj);
  assert.match(tree ?? '', /^[0-9a-f]{40}$/);
  assert.ok(docker.out.includes(SNAPSHOT_HINT), docker.out.join('\n'));

  const boxed = setup(BOXED(ONE_BUILD));
  gitProj(boxed.base);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...boxed.deps, ...fakeBox().deps }), 0, boxed.out.join('\n'));
  assert.equal(snapshotOf(boxed.runDir, '001-build.jsonl', proj).tree, undefined);
  assert.equal(boxed.out.some((l) => l.includes('snapshot')), false, boxed.out.join('\n'));
});

test('a paused opensandbox flow keeps its box and --resume reconnects to it', async () => {
  const s = setup(BOXED(GATE), { review: ['none'] });
  const fb = fakeBox();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fb.deps }), 3);
  assert.ok(!fb.calls.includes('kill'), fb.calls.join());
  assert.ok(s.out.includes('-- sandbox box-1 kept for --resume'), s.out.join('\n'));
  await runFlow(['--resume', join('runs', STAMPED)], { ...s.deps, ...fb.deps });
  assert.ok(fb.calls.includes('connect:box-1'), fb.calls.join());
});

test('a failed sandboxed step can be retried with a host let through first, and the run pins that host', async () => {
  const s = setup(BOXED(TIMEOUT));
  const fb = fakeBox();
  const asked: Question[][] = [];
  s.deps.answer = async (questions) => {
    asked.push(questions);
    return asked.length === 1 ? { decision: 'retry', note: null, allow_host: 'Registry.npmjs.org ' } : { decision: 'fail', note: null, allow_host: null };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fb.deps }), 1, s.out.join('\n'));
  assert.ok(asked[0].some((q) => q.id === 'allow_host'), JSON.stringify(asked[0]));
  assert.ok(fb.calls.includes('allow:registry.npmjs.org'), fb.calls.join());
  assert.ok(s.out.includes('-- sandbox: egress now allows registry.npmjs.org'), s.out.join('\n'));
  assert.ok(JSON.parse(readFileSync(join(s.runDir, 'flow.json'), 'utf8')).config.sandbox.egress.includes('registry.npmjs.org'));
});

test('--resume refuses when the box is gone', async () => {
  const s = setup(BOXED(GATE), { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fakeBox().deps }), 3);
  const gone = fakeBox({ gone: true });
  assert.equal(await runFlow(['--resume', join('runs', STAMPED)], { ...s.deps, ...gone.deps }), 2);
  assert.ok(s.err.includes(`${join('runs', STAMPED)}: cannot resume: sandbox box-1 is gone: its edits cannot be resumed; start the flow again`), s.err.join('\n'));
  // The runs page takes `-- resuming` as success, so a gone box refuses before it.
  assert.ok(!s.out.some((l) => l.startsWith('-- resuming ')), s.out.join('\n'));
});

test('--resume refuses an opensandbox run whose box is not recorded, rather than run it on this machine', async () => {
  const s = setup(BOXED(GATE), { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fakeBox().deps }), 3);
  rmSync(join(s.runDir, 'sandbox.json'));
  assert.equal(await runFlow(['--resume', join('runs', STAMPED)], { ...s.deps, ...fakeBox().deps }), 2);
  assert.deepEqual(s.err, [`${join('runs', STAMPED)}: cannot resume: its OpenSandbox box is not recorded in sandbox.json; start the flow again`]);
});

test('a missing credential is a warning, not an error', async () => {
  const s = setup(BOXED(LINEAR));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fakeBox({ missing: ['CLAUDE_CODE_OAUTH_TOKEN'] }).deps }), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- warning: sandbox: CLAUDE_CODE_OAUTH_TOKEN is not set; steps that need it will fail'), s.out.join('\n'));
});

// --- runtime: docker, with a fake egress proxy: every call is recorded, and `events` reach the run as it opens.

function fakeProxy(o: { missing?: string[]; events?: ProxyEvent[]; exit?: string; silent?: true } = {}) {
  const opened: RunProxyOptions[] = [];
  const calls: string[] = [];
  const deps: Pick<RunDeps, 'openRunProxy' | 'pruneProxyNetworks'> = {
    pruneProxyNetworks: async () => void calls.push('prune'),
    openRunProxy: async (opts) => {
      opened.push(opts);
      calls.push('open');
      for (const e of o.events ?? []) opts.onEvent(e);
      if (o.exit !== undefined) opts.onExit?.(o.exit); // as if it died once the run had it
      return {
        id: 'test',
        network: 'lr-net-test',
        hostName: 'lr-proxy-test',
        boxPrefix: 'lr-box-test-',
        env: {},
        routes: {},
        routesFor: () => ({}),
        envFor: (run) => ({ TAG: String(run) }),
        spent: async () => void calls.push('spent'),
        end: async (run) => {
          calls.push(`end:${run}`);
          if (!o.silent) return;
          opts.onSilent?.('end'); // as the real one does once its wait is up
          throw new Error('egress proxy: no answer to end in 5 s');
        },
        flush: async () => {
          calls.push('flush');
          if (!o.silent) return;
          opts.onSilent?.('flush');
          throw new Error('egress proxy: no answer to flush in 5 s');
        },
        inbound: { url: 'http://127.0.0.1:1', token: 't' },
        missing: o.missing ?? [],
        allow: async (hosts) => void calls.push(`allow:${hosts.join(',')}`),
        forward: async () => (calls.push('forward'), async () => void calls.push('unforward')),
        close: async () => void calls.push('close'),
      };
    },
  };
  return { opened, calls, deps };
}

/** `setup` for a Normal project, so the run is boxed in docker, with Docker, the token and the proxy faked. */
function normalSetup(t: { after: (fn: () => void) => void }, yaml: string, plays: Record<string, Play[]> = {}, proxy = fakeProxy()) {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(yaml, plays);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  Object.assign(s.deps, proxy.deps);
  return { ...s, proxy };
}

test("a docker flow with an agent opens one proxy with the run's lists, prints it and closes it at the end", async (t) => {
  const s = normalSetup(t, ONE_BUILD);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.proxy.opened.length, 1);
  const [o] = s.proxy.opened;
  assert.deepEqual([o.egress, o.credentials, o.forwards], [[], ['CLAUDE_CODE_OAUTH_TOKEN'], []]);
  assert.equal(o.image, 'lamproom:cli');
  assert.ok(s.out.includes('-- sandbox: proxy lr-proxy-test; egress model APIs only'), s.out.join('\n'));
  assert.deepEqual(s.proxy.calls.filter((c) => c !== 'forward' && c !== 'unforward'), ['prune', 'open', 'end:1', 'flush', 'close']);
  // the agent's box reached the proxy: its ask broker was forwarded for that run only
  assert.deepEqual(s.proxy.calls.filter((c) => c === 'forward' || c === 'unforward'), ['forward', 'unforward']);
  assert.equal(s.script.specs[0].exec?.hostName, 'lr-proxy-test');
});

/** One priced model call of step run `run`, as the proxy reports it. */
const spendOf = (run: number, usd: number): ProxyEvent => ({ kind: 'spend', run, host: 'api.anthropic.com', path: '/v1/messages', 'gen_ai.request.model': 'claude-sonnet-5', 'gen_ai.usage.input_tokens': 1, 'gen_ai.usage.output_tokens': 1, cacheRead: 0, cacheWrite: 0, usd });
/** Sends `events` into the run's proxy sink once its step has started. */
const meterWhenStarted = (s: ReturnType<typeof normalSetup>, step: string, ...events: ProxyEvent[]) =>
  when(() => s.proxy.opened.length > 0 && s.script.timeline.includes(`start:${step}`), () => events.forEach((e) => s.proxy.opened[0].onEvent(e)));

test("a docker step that reports $0.10 with $0.30 metered records $0.30; one that reports $0.30 with $0.10 metered records $0.30 too: never the sum, and its end line shows what it records", async (t) => {
  const low = normalSetup(t, ONE_BUILD, { build: ['slow'] });
  meterWhenStarted(low, 'build', spendOf(1, 0.2), spendOf(1, 0.1));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], low.deps), 0, low.out.join('\n'));
  assert.ok(Math.abs(low.state().runs[0].costUsd! - 0.3) < 1e-9, JSON.stringify(low.state().runs));
  assert.ok(low.out.includes('-- build attempt 1: no outcome, $0.30'), low.out.join('\n'));
  // The line is in before the step starts, so it is metered, not late, however fast the step ends.
  const high = normalSetup(t, ONE_BUILD, { build: ['dear'] }, fakeProxy({ events: [spendOf(1, 0.1)] }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], high.deps), 0, high.out.join('\n'));
  assert.ok(Math.abs(high.state().runs[0].costUsd! - 0.3) < 1e-9, JSON.stringify(high.state().runs));
  assert.ok(high.out.includes('-- build attempt 1: no outcome, $0.30'), high.out.join('\n'));
  assert.equal(high.out.at(-1), '-- flow done: 1 run, $0.30 spent, $0.00 wasted');
});

test("a spend line that comes after a step's cost was folded is added to that run's recorded cost, as far as it takes the metered total past the CLI's report", async (t) => {
  const s = normalSetup(t, `${HEAD}steps:\n  plan: { prompt: prompts/plan.md }\n  build: { prompt: prompts/build.md }\nedges:\n  - { from: plan, to: build }\n`, { build: ['slow'] });
  // plan reported $0.10 and nothing was metered: $0.05 more leaves the report ahead; $0.50 more takes the metered total to $0.55
  meterWhenStarted(s, 'build', spendOf(1, 0.05), spendOf(1, 0.5));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  const [plan] = s.state().runs;
  assert.ok(Math.abs(plan.costUsd! - 0.55) < 1e-9, JSON.stringify(s.state().runs));
  assert.ok(plan.costAt, 'the late cost has its time');
  const late = readFileSync(join(s.runDir, 'flow.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).event).filter((e) => e.type === 'cost');
  assert.equal(late.length, 1);
  assert.ok(Math.abs(late[0].usd - 0.45) < 1e-9, JSON.stringify(late));
  assert.equal(s.out.at(-1), '-- flow done: 2 runs, $0.65 spent, $0.00 wasted');
});

test("what a parallel run's box has spent so far comes off the budget the next run may spend", { timeout: 10_000 }, async (t) => {
  const yaml = `${HEAD.replace('budget_usd: 0', 'budget_usd: 1')}steps:\n  plan: { prompt: prompts/plan.md }\n  a: { prompt: prompts/a.md }\n  b: { prompt: prompts/b.md }\n  c: { prompt: prompts/c.md }\nedges:\n  - { from: plan, to: a }\n  - { from: plan, to: b }\n  - { from: b, to: c }\n`;
  const s = normalSetup(t, yaml, { a: ['long'], b: ['slow'] });
  const aRun = () => s.state().runs.find((r) => r.step === 'a')?.id;
  when(() => s.proxy.opened.length > 0 && s.script.timeline.includes('start:a') && aRun() !== undefined, () => s.proxy.opened[0].onEvent(spendOf(aRun()!, 0.3)));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.script.timeline.indexOf('start:c') < s.script.timeline.indexOf('end:a'), s.script.timeline.join());
  // c starts while a is live: 1.00 less plan's 0.10, b's 0.10 and the 0.30 a's box has spent
  const c = s.script.specs.find((sp) => sp.prompt.template?.trim() === 'c');
  assert.ok(Math.abs((c?.limits?.maxBudgetUsd ?? 0) - 0.5) < 1e-9, JSON.stringify(c?.limits));
});

test('a finished docker step ends its tag at the proxy, then flushes, before its cost is folded', async (t) => {
  const s = normalSetup(t, ONE_BUILD);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(s.proxy.calls.filter((c) => c.startsWith('end:') || c === 'flush' || c === 'close'), ['end:1', 'flush', 'close']);
});

test("a spend line mid-step that crosses --budget-usd tells the proxy it is spent, then stops the run and pauses it", { timeout: 10_000 }, async (t) => {
  const s = normalSetup(t, ONE_BUILD.replace('budget_usd: 0', 'budget_usd: 0.15'), { build: ['long'] });
  meterWhenStarted(s, 'build', spendOf(1, 0.2));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  const calls = s.proxy.calls.filter((c) => c === 'spent' || c.startsWith('end:') || c === 'flush');
  assert.deepEqual(calls, ['spent', 'end:1', 'flush']);
  assert.ok(Math.abs(s.state().runs[0].costUsd! - 0.2) < 1e-9, JSON.stringify(s.state().runs));
  assert.ok(s.out.includes('-- the budget is spent: $0.20 (incl. $0.20 Claude at list price, not billed) of $0.15'), s.out.join('\n'));
});

test("an over-budget stop leaves an agent waiting on a question to save its place: the proxy is not told it is spent", { timeout: 15_000 }, async (t) => {
  const yaml = `budget_usd: 0.15\ndefaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 5 } }\nsteps:\n  plan: { prompt: prompts/plan.md }\n  a: { prompt: prompts/a.md }\n  b: { prompt: prompts/b.md }\nedges:\n  - { from: plan, to: a }\n  - { from: plan, to: b }\n`;
  const s = normalSetup(t, yaml, { a: ['park'], b: ['long'] });
  const open = () => (existsSync(join(s.runDir, 'asks')) ? readdirSync(join(s.runDir, 'asks')) : []);
  const bRun = () => s.state().runs.find((r) => r.step === 'b')?.id;
  when(() => s.proxy.opened.length > 0 && s.script.timeline.includes('start:b') && open().length > 0 && bRun() !== undefined, () => s.proxy.opened[0].onEvent(spendOf(bRun()!, 0.2)));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.ok(s.out.includes('-- stopping: 1 agent(s) waiting on a question save their place first'), s.out.join('\n'));
  assert.ok(s.state().runs.find((r) => r.step === 'a')!.parked, s.out.join('\n'));
  assert.ok(!s.proxy.calls.includes('spent'), s.proxy.calls.join());
});

test("a run a rework superseded still counts what its box spent until its end is folded: the replacement is capped below it", { timeout: 15_000 }, async (t) => {
  const yaml = SIBLING.replace('budget_usd: 0', 'budget_usd: 1').replace(FAILS_ONCE, `'sleep 0.3; test -f done.flag || { touch done.flag; echo FAIL; exit 1; }'`);
  const s = normalSetup(t, yaml, { lint: ['hang', 'pass'] });
  s.deps.dockerExecHost = () => ({ ...hostExecHost, id: 'container' }); // the check runs on this machine, not in a container
  const lintRun = () => s.state().runs.find((r) => r.step === 'lint')?.id;
  when(() => s.proxy.opened.length > 0 && s.script.timeline.includes('start:lint') && lintRun() !== undefined, () => s.proxy.opened[0].onEvent(spendOf(lintRun()!, 0.2)));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(s.state().runs.filter((r) => r.step === 'lint').map((r) => [r.wasted, r.error]), [[true, 'superseded'], [false, undefined]]);
  // the second build: 1.00 less the first build's 0.10 and the superseded lint's 0.20
  const builds = s.script.specs.filter((sp) => sp.prompt.template?.trim() === 'build');
  assert.ok(Math.abs((builds[1].limits?.maxBudgetUsd ?? 0) - 0.7) < 1e-9, JSON.stringify(builds.map((b) => b.limits)));
});

test("the box made for step run 2 gets the proxy's env for run 2", async (t) => {
  const s = normalSetup(t, `${HEAD}steps:\n  plan: { prompt: prompts/plan.md }\n  build: { prompt: prompts/build.md }\nedges:\n  - { from: plan, to: build }\n`);
  const tags: (string | undefined)[] = [];
  s.deps.dockerExecHost = (profile, o) => (tags.push(o?.proxy?.env.TAG), { ...hostExecHost, id: 'container' });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual([...new Set(tags.filter((x) => x !== undefined))], ['1', '2']); // each step's box is made twice: for its broker's name and for its process
});

test("a docker flow in its own image with an agent needs Lamproom's image too: the egress proxy runs in it", async (t) => {
  const s = normalSetup(t, ONE_BUILD.replace(HEAD, `${HEAD}sandbox: { runtime: docker, image: 'other:1' }\n`));
  s.deps.docker = { gvisor: () => false, notReady: (image) => (image === 'lamproom:cli' ? 'no image lamproom:cli' : undefined) };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2, s.out.join('\n'));
  assert.ok(s.err.some((l) => l.endsWith('the egress proxy: no image lamproom:cli')), s.err.join('\n'));
  assert.deepEqual(s.proxy.calls, []);
});

test('a docker flow with checks only opens no proxy', async (t) => {
  const s = normalSetup(t, SHELL_ONLY);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(s.proxy.calls, []);
});

test('a docker run whose runs folder is --folder is refused: its boxes would get the runs folder hidden over their whole workspace', async (t) => {
  const s = normalSetup(t, SHELL_ONLY);
  withEnv(t, 'LAMPROOM_RUNS_DIR', join(s.base, 'proj'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2, s.out.join('\n'));
  assert.match(s.err.join('\n'), /runs: the runs folder .* is --folder or holds it/);
  assert.deepEqual(readdirSync(join(s.base, 'proj')).filter((n) => n !== '.lamproom' && n !== '.git'), []); // no run folder left behind
});

test("a docker flow in its own image with checks only needs no lamproom:cli", async (t) => {
  const s = normalSetup(t, SHELL_ONLY.replace(HEAD, `${HEAD}sandbox: { runtime: docker, image: 'other:1' }\n`));
  const asked: string[] = [];
  s.deps.docker = { gvisor: () => false, notReady: (image) => (asked.push(image), image === 'lamproom:cli' ? 'no image lamproom:cli' : undefined) };
  s.deps.dockerExecHost = () => ({ ...hostExecHost, id: 'container' }); // the check runs on this machine, not in a container
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(s.proxy.calls, []);
  assert.deepEqual(asked, ['other:1']);
});

test('a refused host is shown and kept in egress.jsonl', async (t) => {
  const denied: ProxyEvent = { kind: 'denied', host: 'example.com', reason: 'not on the egress list' };
  const s = normalSetup(t, ONE_BUILD, {}, fakeProxy({ events: [denied], missing: ['CLAUDE_CODE_OAUTH_TOKEN'] }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- sandbox: refused example.com: not on the egress list'), s.out.join('\n'));
  assert.ok(s.out.includes('-- warning: sandbox: CLAUDE_CODE_OAUTH_TOKEN is not set; steps that need it will fail'), s.out.join('\n'));
  assert.deepEqual(readFileSync(join(s.runDir, 'egress.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), [denied]);
});

test('text a box chose reaches the terminal without control characters; egress.jsonl keeps it as sent', async (t) => {
  const denied: ProxyEvent = { kind: 'denied', host: 'example.com', reason: 'the TLS name is \x1b]52;c;aGk=\x07\r' };
  const s = normalSetup(t, ONE_BUILD, {}, fakeProxy({ events: [denied] }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- sandbox: refused example.com: the TLS name is ?]52;c;aGk=??'), s.out.join('\n'));
  assert.deepEqual(readFileSync(join(s.runDir, 'egress.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), [denied]);
});

test('a failed docker step can be retried with a host let through first; the proxy allows it and the run pins it', async (t) => {
  const s = normalSetup(t, ONE_PLAN, { plan: ['error', 'pass'] });
  const asked: Question[][] = [];
  s.deps.answer = async (questions) => {
    asked.push(questions);
    return { decision: 'retry', note: null, allow_host: 'Registry.npmjs.org ' };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(asked[0].some((q) => q.id === 'allow_host'), JSON.stringify(asked[0]));
  assert.ok(s.proxy.calls.includes('allow:registry.npmjs.org'), s.proxy.calls.join());
  assert.ok(s.out.includes('-- sandbox: egress now allows registry.npmjs.org'), s.out.join('\n'));
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, 'flow.json'), 'utf8')).config.sandbox.egress, ['registry.npmjs.org']);
});

test('a docker agent that ends without its output is offered a host before the retry; a failed check is not', async (t) => {
  const s = normalSetup(t, `${HEAD}steps:\n  plan: { prompt: prompts/plan.md, produces: [plan] }\n  check: { shell: 'exit 1', produces: [check_output] }\nedges:\n  - { from: plan, to: check }\n`, { plan: ['no-output', 'pass'] });
  const asked: Question[][] = [];
  s.deps.answer = async (questions) => {
    asked.push(questions);
    return asked.length === 1 ? { decision: 'retry', note: null, allow_host: 'example.com' } : { decision: 'fail', note: null, allow_host: null };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 1, s.out.join('\n'));
  assert.ok(asked[0].some((q) => q.id === 'allow_host'), JSON.stringify(asked[0]));
  assert.ok(s.proxy.calls.includes('allow:example.com'), s.proxy.calls.join());
  assert.equal(asked.length, 2, s.out.join('\n'));
  assert.ok(!asked[1].some((q) => q.id === 'allow_host'), JSON.stringify(asked[1]));
});

test('--resume opens a fresh proxy with the pinned egress',{ timeout: 10_000 }, async (t) => {
  const s = normalSetup(t, GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  editPin(s, (c) => void ((c.sandbox as { egress: string[] }).egress = ['registry.npmjs.org']));
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(s.proxy.opened.map((o) => o.egress), [[], ['registry.npmjs.org']]);
  assert.equal(s.proxy.calls.filter((c) => c === 'close').length, 2);
  assert.ok(s.out.includes('-- sandbox: proxy lr-proxy-test; egress registry.npmjs.org'), s.out.join('\n'));
});

test('--resume of a docker run pinned before docker took an egress list gets the model APIs only', { timeout: 10_000 }, async (t) => {
  const s = normalSetup(t, GATE.replace(HEAD, `${HEAD}sandbox: { runtime: docker, image: 'other:1' }\n`), { review: ['none'] });
  const projects = join(s.base, 'data', 'projects.json');
  writeFileSync(projects, JSON.stringify(JSON.parse(readFileSync(projects, 'utf8')).map((p: object) => ({ ...p, networkHosts: ['registry.npmjs.org'] }))));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  editPin(s, (c) => {
    delete (c.sandbox as { egress?: string[] }).egress;
    delete (c.isolation.flowSandbox as { egress?: string[] }).egress;
  });
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(s.proxy.opened.map((o) => o.egress), [['registry.npmjs.org'], []]);
});

test("a docker run's parked step resumes by replay, not by fork", { timeout: 20_000 }, async (t) => {
  const s = normalSetup(t, ONE_BUILD, { build: ['park', 'pass'] });
  s.deps.parkAfterMs = 50;
  const open = () => (existsSync(join(s.runDir, 'asks')) ? readdirSync(join(s.runDir, 'asks')) : []);
  when(() => existsSync(join(s.runDir, 'state.json')) && !!s.state().runs[0]?.parked && open().length > 0, () =>
    writeFileSync(join(s.runDir, 'answers', open()[0]), JSON.stringify({ colour: 'red' })),
  );
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.script.specs[1].resume, undefined);
  const { preamble } = s.script.specs[1].prompt;
  assert.ok(preamble.includes(`Read your notes in ${s.state().runs[0].parked!.notes} first.`), preamble);
  assert.ok(preamble.includes('Your questions have been answered:\n- Colour?: red'), preamble);
});

test('a proxy that stops on its own says so with what it said; a run whose proxy only closes at the end says nothing', async (t) => {
  const s = normalSetup(t, ONE_BUILD, {}, fakeProxy({ exit: 'egress proxy: port 3128: accept EMFILE\nmore' }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- sandbox: the egress proxy stopped: egress proxy: port 3128: accept EMFILE more; resume the run to start a new one'), s.out.join('\n'));
  const quiet = normalSetup(t, ONE_BUILD);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], quiet.deps), 0, quiet.out.join('\n'));
  assert.ok(!quiet.out.some((l) => l.includes('egress proxy stopped')), quiet.out.join('\n'));
});

test("a proxy that does not answer a step's end and flush in time says so, and that the step's cost may be short, and the step ends anyway", async (t) => {
  const s = normalSetup(t, ONE_BUILD, {}, fakeProxy({ silent: true }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- sandbox: the egress proxy did not answer end in time; Lamproom stopped waiting for it'), s.out.join('\n'));
  assert.ok(s.out.includes("-- sandbox: the egress proxy did not answer flush in time; Lamproom stopped waiting for it, so a step's cost may be short: egress.jsonl holds every call the proxy priced"), s.out.join('\n'));
  assert.ok(s.out.includes('-- build attempt 1: no outcome, $0.10'), s.out.join('\n'));
  assert.deepEqual(s.proxy.calls.filter((c) => c.startsWith('end:') || c === 'flush'), ['end:1', 'flush']);
});

test("the proxy's models are the approved OpenRouter ids without openrouter/ at their prices, plus the router in draft mode at 0, once each; Claude is priced from the one family table; Ollama is forwarded for a local step only", async (t) => {
  const approve = (s: { base: string }, ids: string[]) => {
    const data = join(s.base, 'data');
    const priced = (id: string) => (id === 'openrouter/a/x' ? { in: 1.5, out: 3 } : { in: 0, out: 0 });
    const listed = ids.filter((id) => id.startsWith('openrouter/')).map((id) => ({ id, name: id, free: priced(id).in === 0, price: priced(id), context: 200_000 }));
    writeFileSync(join(data, 'openrouter-models.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), models: listed })); // fresh: nothing is fetched
    assert.ok(updateAppSettings(data, { opencodeModels: ids.map((id) => ({ id, free: priced(id).in === 0, price: priced(id), approvedAt: '2026-12-06T00:00:00.000Z', ...(id.startsWith('ollama/') && { local: true as const }) })) }).ok);
  };
  // The proxy is the last thing a run opens before its steps: stop there, with what it was given.
  const stopAtProxy = (s: { deps: RunDeps }) => {
    const got: RunProxyOptions[] = [];
    s.deps.openRunProxy = async (o) => (got.push(o), Promise.reject(new Error('stop')));
    return got;
  };

  withEnv(t, 'OPENROUTER_API_KEY', 'k');
  const drafted = normalSetup(t, DRAFTED);
  draftProject(drafted.base);
  approve(drafted, ['openrouter/a/x', DRAFT_MODEL, 'openrouter/a/x2']);
  const d = stopAtProxy(drafted);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], drafted.deps), 2, drafted.err.join('\n'));
  assert.ok(d[0], drafted.err.join('\n'));
  assert.deepEqual([Object.entries(d[0].models), d[0].forwards], [[['a/x', { in: 1.5, out: 3 }], ['openrouter/free', { in: 0, out: 0 }], ['a/x2', { in: 0, out: 0 }]], []]);
  assert.deepEqual(d[0].claudePrices, CLAUDE_PRICES);

  // A fake Ollama on this machine, with one tool-capable model.
  const ollama = http.createServer((req, res) => {
    const replies: Record<string, unknown> = { '/api/version': { version: '0.40.16' }, '/api/tags': { models: [{ name: 'q', size: 1, capabilities: ['completion', 'tools'], details: {} }] }, '/api/show': { parameters: 'num_ctx 65536' }, '/api/ps': { models: [] } };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(replies[req.url ?? ''] ?? {}));
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  t.after(() => ollama.close());
  const port = (ollama.address() as { port: number }).port;
  withEnv(t, 'OLLAMA_HOST', `127.0.0.1:${port}`);
  const local = normalSetup(t, `${HEAD}steps:\n  build: { prompt: prompts/build.md, adapter: opencode, model: ollama/q }\n`);
  approve(local, ['openrouter/a/x', 'ollama/q']);
  const l = stopAtProxy(local);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], local.deps), 2, local.err.join('\n'));
  assert.ok(l[0], local.err.join('\n'));
  assert.deepEqual([l[0].models, l[0].forwards], [{ 'a/x': { in: 1.5, out: 3 } }, [port]]);
});

test('a proxy that cannot start stops the run before any step', async (t) => {
  const s = normalSetup(t, ONE_BUILD);
  s.deps.openRunProxy = async () => {
    throw new Error('egress proxy did not start: no ready in 30 s');
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.deepEqual(s.err, ['flow.yaml: sandbox: cannot start the egress proxy: egress proxy did not start: no ready in 30 s']);
  assert.equal(s.script.specs.length, 0);
});

test('host.json names the host before the run folder is printed', async (t) => {
  withEnv(t, 'LAMPROOM_APP_PID', undefined); // as from a terminal, even when these tests run under the desktop app
  const s = normalSetup(t, ONE_BUILD);
  let seen: unknown;
  s.deps.print = (l) => {
    if (l.startsWith('-- run folder ')) seen = JSON.parse(readFileSync(join(s.runDir, 'host.json'), 'utf8'));
    s.out.push(l);
  };
  await runFlow([...RUN, 'flow.yaml'], s.deps);
  assert.deepEqual(seen, { pid: process.pid, page: false });
});

test('a run refused after its folder is made leaves no host.json', async (t) => {
  const proxied = normalSetup(t, ONE_BUILD);
  proxied.deps.openRunProxy = async () => {
    throw new Error('no proxy');
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], proxied.deps), 2, proxied.err.join('\n'));
  assert.ok(proxied.out.some((l) => l.startsWith('-- run folder ')), proxied.out.join('\n'));
  assert.ok(!existsSync(join(proxied.runDir, 'host.json')));

  const boxed = setup(BOXED(LINEAR));
  boxed.deps.openBox = async () => {
    throw new Error('no box');
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], boxed.deps), 2, boxed.err.join('\n'));
  assert.ok(boxed.out.some((l) => l.startsWith('-- run folder ')), boxed.out.join('\n'));
  assert.ok(!existsSync(join(boxed.runDir, 'host.json')));
});

test('an artifact a running agent produces is never pushed over its copy in the box', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-push-'));
  for (const f of ['plan.md', 'notes.md', 'check_output.md']) writeFileSync(join(dir, f), f);
  mkdirSync(join(dir, '.outcomes'));
  writeFileSync(join(dir, '.outcomes', '001-plan.json'), '{}');
  assert.deepEqual(pushable(dir, new Set([join(dir, 'notes.md')])).map((f) => basename(f)).sort(), ['check_output.md', 'plan.md']);
});

test('a docker sandbox gives sandbox.env to agents only: a check gets none of it', () => {
  process.env.LR_TEST_TOKEN = 'secret';
  try {
    const box = sandboxFor({ runtime: 'docker', image: 'x', env: ['LR_TEST_TOKEN'], egress: [] }, '/art', tmpdir(), '/data', '/runs');
    assert.deepEqual(box({ online: true }).profile?.env, ['LR_TEST_TOKEN']);
    assert.deepEqual(box({}).profile?.env, []);
  } finally {
    delete process.env.LR_TEST_TOKEN;
  }
});

test('sandboxFor with a proxy: an agent box never names the real credentials; a check box is offline', () => {
  const env = { CLAUDE_CODE_OAUTH_TOKEN: CREDENTIALS.CLAUDE_CODE_OAUTH_TOKEN.fake };
  const routes = { 'api.anthropic.com': 'http://lr-proxy-t:8081' };
  const proxy: BoxProxy & Pick<RunProxy, 'envFor' | 'routesFor'> = {
    network: 'lr-net-t',
    hostName: 'lr-proxy-t',
    boxPrefix: 'lr-box-t-',
    env,
    routes,
    envFor: () => env,
    routesFor: () => routes,
    inbound: { url: 'http://127.0.0.1:1', token: 't' },
    forward: async () => async () => {},
  };
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: ['CLAUDE_CODE_OAUTH_TOKEN', 'LR_TEST_TOKEN'], egress: ['registry.npmjs.org'] }, '/art', tmpdir(), '/data', '/runs', proxy);
  const agent = box({ online: true });
  assert.deepEqual([agent.profile?.env, agent.profile?.egressAllow, agent.hostName, agent.routes], [['LR_TEST_TOKEN'], ['registry.npmjs.org'], 'lr-proxy-t', proxy.routes]);
  const check = box({});
  assert.deepEqual([check.profile?.env, check.profile?.egressAllow, check.hostName, check.expose], [[], [], DOCKER_HOST_NAME, undefined]);
  assert.ok(dockerArgs(check.profile!, 'sh', [], '/w', []).join(' ').includes('--network none'));
});

test("sandboxFor with a proxy: the box of step run 2 gets that run's env and routes; a box with no run, the run-less ones", () => {
  const proxy: BoxProxy & Pick<RunProxy, 'envFor' | 'routesFor'> = {
    network: 'lr-net-t',
    hostName: 'lr-proxy-t',
    boxPrefix: 'lr-box-t-',
    env: { ANTHROPIC_BASE_URL: 'http://lr-proxy-t:8081' },
    routes: { 'api.anthropic.com': 'http://lr-proxy-t:8081' },
    envFor: (run) => ({ ANTHROPIC_BASE_URL: `http://lr-proxy-t:8081/s/${run}-tag` }),
    routesFor: (run) => ({ 'api.anthropic.com': `http://lr-proxy-t:8081/s/${run}-tag` }),
    inbound: { url: 'http://127.0.0.1:1', token: 't' },
    forward: async () => async () => {},
  };
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', tmpdir(), '/data', '/runs', proxy);
  assert.deepEqual(box({ online: true, run: 2 }).routes, { 'api.anthropic.com': 'http://lr-proxy-t:8081/s/2-tag' });
  assert.deepEqual(box({ online: true, run: 5 }).routes, { 'api.anthropic.com': 'http://lr-proxy-t:8081/s/5-tag' });
  assert.deepEqual(box({ online: true }).routes, proxy.routes);
});

test("a docker box never sees Lamproom's data folder, where its API key and secrets are, even inside a mount", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lr-root-')));
  const data = join(root, 'data');
  mkdirSync(data);
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', tmpdir(), data, '/runs');
  const tmpfs = (args: string[]) => args.flatMap((a, i) => (a === '--tmpfs' ? [args[i + 1]] : []));
  // the AI step's read-only mount of Lamproom's own code (flow-exec.ts), which is the repo the data folder sits in
  assert.ok(tmpfs(dockerArgs(box({ online: true, mounts: [root] }).profile!, 'claude', [], '/work', [])).includes(data));
  // a project whose folder holds the data folder: the box's cwd
  assert.ok(tmpfs(dockerArgs(box({}).profile!, 'sh', [], root, [])).includes(data));
  // a box that mounts nothing holding it gets no stray folder
  assert.deepEqual(tmpfs(dockerArgs(box({}).profile!, 'sh', [], '/work', [])), ['/tmp']);
});

test('a docker box never sees the runs folder, even when its folder holds it', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lr-root-')));
  const runs = join(root, 'runs');
  mkdirSync(runs);
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', tmpdir(), '/data', runs);
  const tmpfs = (args: string[]) => args.flatMap((a, i) => (a === '--tmpfs' ? [args[i + 1]] : []));
  assert.ok(tmpfs(dockerArgs(box({}).profile!, 'sh', [], root, [])).includes(runs)); // a check whose folder holds it
  assert.ok(tmpfs(dockerArgs(box({ online: true, mounts: [root] }).profile!, 'claude', [], '/work', [])).includes(runs));
});

test("a data folder named in another letter case than on disk is still hidden from a box", (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'lr-root-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'data'));
  const typed = join(root, 'DATA');
  if (!existsSync(typed)) return t.skip('this disk is case-sensitive');
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', tmpdir(), typed, '/runs');
  const tmpfs = (args: string[]) => args.flatMap((a, i) => (a === '--tmpfs' ? [args[i + 1]] : []));
  // the mount of Lamproom's own code is on-disk case (import.meta.url), as is this one
  assert.ok(tmpfs(dockerArgs(box({ online: true, mounts: [root] }).profile!, 'claude', [], '/work', [])).includes(join(root, 'data')));
});

test("a project's .lamproom.yaml sets every box's memory and CPUs, and the run pins them", async () => {
  const s = setup(BOXED(LINEAR));
  writeFileSync(join(s.base, 'proj', '.lamproom.yaml'), 'sandbox: { memory_mb: 3072, cpus: 1.5 }\n');
  const fb = fakeBox();
  const opened: unknown[] = [];
  const openBox: RunDeps['openBox'] = async (o) => (opened.push(o.limits), fb.deps.openBox!(o));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fb.deps, openBox }), 0, s.out.join('\n'));
  assert.deepEqual(opened, [{ memoryMb: 3072, cpus: 1.5 }]);
  assert.ok(s.out.includes('-- sandbox limits: 3072 MB of memory, 1.5 CPUs (from .lamproom.yaml)'), s.out.join('\n'));
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, 'flow.json'), 'utf8')).config.sandbox.limits, { memoryMb: 3072, cpus: 1.5 });
});

test('a .lamproom.yaml lr-run-flow cannot read stops the run before it starts', async () => {
  const s = setup(BOXED(LINEAR));
  writeFileSync(join(s.base, 'proj', '.lamproom.yaml'), 'sandbox: { memory_mb: lots, swap: 1 }\n');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fakeBox().deps }), 2);
  const file = join(realpathSync(join(s.base, 'proj')), '.lamproom.yaml');
  assert.deepEqual(s.err, [`${file}: sandbox.memory_mb: Invalid input: expected number, received string`, `${file}: sandbox.swap: unknown key`]);
});

test('a docker sandbox puts the run\'s limits on every container', () => {
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [], limits: { memoryMb: 2048 } }, '/art', tmpdir(), '/data', '/runs');
  assert.deepEqual(box({}).profile?.limits, { memoryMb: 2048 });
  assert.deepEqual(box({ online: true }).profile?.limits, { memoryMb: 2048 });
});

test('LAMPROOM_RUNS_DIR names the folder run folders go in, as the runs page reads it', async () => {
  const { deps, base } = setup(SHELL_ONLY);
  process.env.LAMPROOM_RUNS_DIR = 'elsewhere';
  try {
    assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0);
  } finally {
    delete process.env.LAMPROOM_RUNS_DIR;
  }
  assert.ok(existsSync(join(base, 'elsewhere', STAMPED, 'state.json')));
  assert.equal(existsSync(join(base, 'runs', STAMPED)), false);
});

test("deps.runsDir is where run folders go, wherever the command starts: printed whole, and in the resume hint", async () => {
  const g = setup(GATE, { review: ['none'] });
  const runsDir = join(mkdtempSync(join(tmpdir(), 'lr-app-')), 'runs'); // not under the folder the command starts in
  g.deps.runsDir = runsDir;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], g.deps), 3);
  assert.ok(existsSync(join(runsDir, STAMPED, 'state.json')));
  assert.equal(existsSync(join(g.base, 'runs')), false);
  assert.ok(g.out.includes(`-- run folder ${join(runsDir, STAMPED)}`), g.out.join('\n'));
  assert.equal(g.out.at(-1), `-- continue with: pnpm lr-run-flow --resume ${join(runsDir, STAMPED)}`);
  assert.equal(g.out.some((l) => l.startsWith('-- warning: LAMPROOM_RUNS_DIR')), false);
});

test('the absolute run folder a start prints resumes it, and the resume keeps printing it', { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD, { build: ['hang', 'pass'] });
  const runsDir = join(mkdtempSync(join(tmpdir(), 'lr-app-')), 'runs');
  const runDir = join(runsDir, STAMPED);
  s.deps.runsDir = runsDir;
  when(() => s.script.timeline.includes('start:build'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  assert.equal(s.out.at(-1), `-- continue with: pnpm lr-run-flow --resume ${runDir}`);
  assert.equal(await runFlow(['--resume', runDir], s.deps), 0, s.out.join('\n'));
});

test("a runs folder given in deps that is inside the repo stays out of a snapshot", async () => {
  const { base, out, deps } = setup(LINEAR);
  const proj = gitProj(base);
  deps.runsDir = join(proj, 'app-runs');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(snapshotOf(join(proj, 'app-runs', STAMPED), '002-build.jsonl', proj).files, ['f.txt']);
});

test("the project's monthly cap counts the runs in deps.runsDir, the app's folder, and refuses a start", async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'pause');
  const runsDir = join(mkdtempSync(join(tmpdir(), 'lr-app-')), 'runs');
  s.deps.runsDir = runsDir;
  const dir = join(runsDir, '2026-10-01T08-00-00-other');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'other', folder: join(s.base, 'proj') } }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'done', runs: [{ costUsd: 1.05 }] }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.deepEqual(s.err, [OVER]);
  assert.equal(existsSync(join(runsDir, STAMPED)), false);
});

test('a named runs folder gets a warning line: the app counts only its own', async () => {
  const named = setup(SHELL_ONLY);
  process.env.LAMPROOM_RUNS_DIR = 'elsewhere';
  try {
    assert.equal(await runFlow([...RUN, 'flow.yaml'], named.deps), 0);
  } finally {
    delete process.env.LAMPROOM_RUNS_DIR;
  }
  const dir = join(named.base, 'elsewhere');
  assert.ok(named.out.includes(`-- warning: LAMPROOM_RUNS_DIR puts this run in ${dir}: the app lists it and counts its spend only if it reads that folder too, and the project budget here counts only the runs in it`), named.out.join('\n'));
  assert.ok(named.out.indexOf(`-- run folder ${join('elsewhere', STAMPED)}`) + 1 === named.out.findIndex((l) => l.startsWith('-- warning: LAMPROOM_RUNS_DIR')));
  const plain = setup(SHELL_ONLY);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], plain.deps), 0);
  assert.equal(plain.out.some((l) => l.startsWith('-- warning: LAMPROOM_RUNS_DIR')), false);
  const own = setup(SHELL_ONLY);
  process.env.LAMPROOM_RUNS_DIR = OWN_RUNS;
  try {
    own.deps.runsDir = join(own.base, 'x'); // the warning follows the env, not where the test points
    assert.equal(await runFlow([...RUN, 'flow.yaml'], own.deps), 0);
  } finally {
    delete process.env.LAMPROOM_RUNS_DIR;
  }
  assert.equal(own.out.some((l) => l.startsWith('-- warning: LAMPROOM_RUNS_DIR')), false, own.out.join('\n'));
  // a link to Lamproom's own runs/ is that folder: no warning
  const linked = setup(SHELL_ONLY);
  mkdirSync(OWN_RUNS, { recursive: true });
  symlinkSync(OWN_RUNS, join(linked.base, 'runs-link'));
  process.env.LAMPROOM_RUNS_DIR = 'runs-link';
  try {
    linked.deps.runsDir = join(linked.base, 'x');
    assert.equal(await runFlow([...RUN, 'flow.yaml'], linked.deps), 0);
  } finally {
    delete process.env.LAMPROOM_RUNS_DIR;
  }
  assert.equal(linked.out.some((l) => l.startsWith('-- warning: LAMPROOM_RUNS_DIR')), false, linked.out.join('\n'));
});

test('printed commands quote a path with a space', async () => {
  process.env.LAMPROOM_RUNS_DIR = 'my runs';
  try {
    const g = setup(GATE, { review: ['none'] });
    assert.equal(await runFlow([...RUN, 'flow.yaml'], g.deps), 3);
    assert.equal(g.out.at(-1), `-- continue with: pnpm lr-run-flow --resume '${join('my runs', STAMPED)}'`);
    const s = setup(BOXED(LINEAR));
    assert.equal(await runFlow([...RUN, 'flow.yaml'], { ...s.deps, ...fakeBox().deps }), 0, s.out.join('\n'));
    const patch = join(s.base, 'my runs', STAMPED, 'changes.patch');
    assert.ok(s.out.some((l) => l.endsWith(`git -C ${join(s.base, 'proj')} apply '${patch}'`)), s.out.join('\n'));
    assert.ok(s.out.includes(`-- run folder ${join('my runs', STAMPED)}`), 'the run folder line stays unquoted: the page parses it');
  } finally {
    delete process.env.LAMPROOM_RUNS_DIR;
  }
});

// --- the project's isolation tier

/** A stand-in Docker: `gvisor` says whether runsc is there, `notReady` what is missing; `calls` records each check. */
function fakeDocker(o: { gvisor?: boolean; notReady?: string } = {}) {
  const calls: string[] = [];
  const docker: NonNullable<RunDeps['docker']> = {
    gvisor: () => (calls.push('gvisor'), o.gvisor ?? false),
    notReady: (image) => (calls.push(`notReady:${image}`), o.notReady),
  };
  return { calls, docker };
}

/** Sets the variable for the test, putting the old value back after. */
function withEnv(t: { after: (fn: () => void) => void }, name: string, value: string | undefined) {
  const old = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => (old === undefined ? delete process.env[name] : (process.env[name] = old)));
}

test('refuses a folder outside every project', async () => {
  const { base, err, deps } = setup(SHELL_ONLY);
  registerProject(base, join(base, 'proj'), null);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err, [`${join(base, 'proj')}: not in a Lamproom project (none in ${join(base, 'data', 'projects.json')}); create one for this repo first`]);
  assert.equal(existsSync(join(base, 'runs')), false);
});

test("lr-run-flow reads Lamproom's own data folder, not data/ where it starts; LAMPROOM_DATA_DIR still wins", async (t) => {
  withEnv(t, 'LAMPROOM_DATA_DIR', undefined);
  const { base, err, deps } = setup(SHELL_ONLY); // registers proj in <base>/data, where lr-run-flow starts
  delete deps.dataDir;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  const own = fileURLToPath(new URL('../../../data/projects.json', import.meta.url));
  assert.deepEqual(err, [`${join(base, 'proj')}: not in a Lamproom project (none in ${own}); create one for this repo first`]);
  withEnv(t, 'LAMPROOM_DATA_DIR', 'data');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, err.join('\n'));
});

test('--check needs no project', async () => {
  const { base, deps } = setup(SHELL_ONLY);
  registerProject(base, join(base, 'proj'), null);
  assert.equal(await runFlow(['--check', 'flow.yaml'], deps), 0);
  assert.equal(await runFlow(['--check', ...RUN, 'flow.yaml'], deps), 0);
});

test('a trusted project runs on this machine, and says so before the run starts', async () => {
  const { out, deps, runDir } = setup(SHELL_ONLY);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes('-- isolation: Trusted (host), from project proj; agents ask before edits and shell commands'), out.join('\n'));
  assert.ok(!out.includes('-- checking Docker'), out.join('\n')); // no Docker check runs
  const { config } = JSON.parse(readFileSync(join(runDir, 'flow.json'), 'utf8'));
  assert.deepEqual([config.sandbox, config.isolation], [undefined, { projectId: 'p-1', trust: 'trusted', tier: 'host', approvals: true }]);
});

test('normal refuses when docker is not ready', async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const { base, err, deps } = setup(ONE_BUILD);
  const proj = gitProj(base);
  registerProject(base, proj, 'normal');
  deps.docker = fakeDocker({ notReady: 'Docker is not running' }).docker;
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], deps), 2);
  assert.deepEqual(err, ['Docker is not running']);
  assert.equal(existsSync(join(base, 'runs')), false);
  assert.equal(existsSync(join(proj, '.lamproom', 'worktrees')), false);
});

test('normal refuses a box without the login its agents need', async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', undefined);
  withEnv(t, 'OPENROUTER_API_KEY', undefined);
  const { base, err, deps } = setup(DELIVERY);
  registerProject(base, join(base, 'proj'), 'normal');
  deps.docker = fakeDocker().docker;
  // The project from LAMPROOM_DATA_DIR, not deps.dataDir: that would also apply the app's OpenCode model rules,
  // which refuse DELIVERY's unapproved OpenRouter model before the login is checked.
  withEnv(t, 'LAMPROOM_DATA_DIR', join(base, 'data'));
  delete deps.dataDir;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err, [
    "CLAUDE_CODE_OAUTH_TOKEN is not set: a container cannot use this machine's login. Run `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN where Lamproom runs",
    "OPENROUTER_API_KEY is not set: a container cannot use this machine's login. Save the key in Settings → LLM Provider → OpenRouter, or set OPENROUTER_API_KEY where Lamproom runs",
  ]);
  assert.equal(existsSync(join(base, 'runs')), false);
});

test('normal boxes a flow with no sandbox', async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const { base, out, deps, runDir, script } = setup(ONE_BUILD);
  registerProject(base, join(base, 'proj'), 'normal');
  const fd = fakeDocker();
  deps.docker = fd.docker;
  deps.dockerMemoryMb = () => undefined;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.deepEqual(fd.calls, ['notReady:lamproom:cli']);
  const { config } = JSON.parse(readFileSync(join(runDir, 'flow.json'), 'utf8'));
  assert.deepEqual(config.sandbox, { runtime: 'docker', image: 'lamproom:cli', env: ['CLAUDE_CODE_OAUTH_TOKEN'], egress: [], limits: {}, home: join(base, 'data', 'homes', 'p-1') });
  assert.deepEqual(config.isolation, { projectId: 'p-1', trust: 'normal', tier: 'container', approvals: false });
  const i = out.indexOf('-- isolation: Normal (container), from project proj');
  assert.ok(i !== -1 && out[i + 1].startsWith('-- sandbox limits: '), out.join('\n'));
  assert.equal(script.specs[0].exec?.profile?.tier, 'container');
});

test('normal never asks', async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const { base, out, deps, script } = setup(ONE_BUILD);
  registerProject(base, join(base, 'proj'), 'normal');
  deps.docker = fakeDocker().docker;
  deps.dockerMemoryMb = () => undefined;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(script.specs[0].approve, undefined);
});

/** The first ask the page is offered, once there is one; none within 4 s is a failure. */
async function pageAsk(runDir: string): Promise<{ id: string; heading: string; questions: Question[] }> {
  for (let i = 0; i < 200; i++) {
    const asks = existsSync(join(runDir, 'asks')) ? readdirSync(join(runDir, 'asks')) : [];
    if (asks.length) return JSON.parse(readFileSync(join(runDir, 'asks', asks[0]), 'utf8'));
    await delay(20);
  }
  throw new Error('the page was never asked');
}

test('trusted asks before an agent\'s shell command', { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD, { build: ['approve'] });
  void pageAsk(s.runDir).then((ask) => writeFileSync(join(s.runDir, 'answers', `${ask.id}.json`), JSON.stringify({ approve: 'once' })));
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(s.script.approvals, [true]);
  assert.ok(s.out.includes('-- build: allowed pnpm test'), s.out.join('\n'));
});

test("trusted never asks before an agent writes the run's own outputs", { timeout: 10_000 }, async () => {
  const s = setup(ONE_PLAN, { plan: ['write-own'] });
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.deepEqual(s.script.approvals, [true]);
  assert.equal(s.out.some((l) => l.includes('allowed')), false, s.out.join('\n'));
});

test('a trusted run with agents and no one to answer is refused, at start and at resume', { timeout: 10_000 }, async () => {
  const NO_ONE = 'this project is Trusted, so agents ask before edits and shell commands, and no one can answer here; run it in a terminal or from the runs page';
  const s = setup(ONE_BUILD);
  s.deps.canAsk = false;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.deepEqual(s.err, [`flow.yaml: ${NO_ONE}`]);
  assert.equal(existsSync(join(s.base, 'runs')), false);
  // shell steps never ask, so a shell-only flow runs
  const sh = setup(SHELL_ONLY);
  sh.deps.canAsk = false;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], sh.deps), 0, sh.err.join('\n'));
  const g = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], g.deps), 3, g.err.join('\n'));
  g.deps.canAsk = false;
  assert.equal(await runFlow(['--resume', RUN_DIR], g.deps), 2);
  assert.deepEqual(g.err, [`${RUN_DIR}: cannot resume: ${NO_ONE}`]);
});

test('a stopped step withdraws its approval', { timeout: 10_000 }, async () => {
  const s = setup(ONE_BUILD, { build: ['approve'] });
  void pageAsk(s.runDir).then((ask) => {
    assert.deepEqual([ask.heading, ask.questions[0].prompt], ['-- build asks:', 'Run pnpm test?']);
    s.signals.emit('SIGINT');
  });
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 130, s.out.join('\n'));
  assert.deepEqual(s.script.approvals, [false]);
  assert.deepEqual(readdirSync(join(s.runDir, 'asks')), []);
  assert.ok(s.out.some((l) => l.startsWith('-- flow stopped: ')), s.out.join('\n'));
});

test('untrusted refuses without gvisor', async () => {
  const { base, err, deps } = setup(ONE_BUILD);
  registerProject(base, join(base, 'proj'), 'untrusted');
  deps.docker = fakeDocker({ gvisor: false }).docker;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 2);
  assert.deepEqual(err, ["Untrusted runs need gVisor, and this machine's Docker has no runsc runtime; set the project to Normal, or run it on a Linux host with gVisor"]);
  assert.equal(existsSync(join(base, 'runs')), false);
});

test('resume refuses without its project', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  registerProject(s.base, join(s.base, 'proj'), null);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: its project is gone`]);
});

const CHANGED = `${RUN_DIR}: cannot resume: its project's isolation changed since it started, or its flow.json was edited; start the flow again`;

/** A GATE run paused at its gate in a Normal project, in a box: Docker and the token faked. */
async function pausedNormal(t: { after: (fn: () => void) => void }) {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(GATE, { review: ['none'] });
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  const fd = fakeDocker();
  s.deps.docker = fd.docker;
  s.deps.dockerMemoryMb = () => 2048;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  s.deps.answer = deciding('approve').answer;
  return { ...s, fd, pin: join(s.runDir, 'flow.json') };
}

test('a boxed run resumes in the box it started in, with Docker checked again', { timeout: 10_000 }, async (t) => {
  const s = await pausedNormal(t);
  const before = s.out.length;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(s.fd.calls, ['notReady:lamproom:cli', 'notReady:lamproom:cli']);
  assert.deepEqual(s.out.slice(before, before + 2), ['-- checking Docker', `-- resuming ${RUN_DIR}`]); // the resume says it checks Docker, once, first
  assert.equal(s.script.specs.at(-1)?.exec?.profile?.tier, 'container');
});

test('a resume after the project\'s trust changed is refused', { timeout: 10_000 }, async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  s.deps.docker = fakeDocker().docker;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [CHANGED]);
});

test('a resume whose flow.json lost its isolation and sandbox is refused', { timeout: 10_000 }, async (t) => {
  const s = await pausedNormal(t);
  const pinned = JSON.parse(readFileSync(s.pin, 'utf8'));
  delete pinned.config.isolation;
  delete pinned.config.sandbox;
  signed(s, JSON.stringify(pinned));
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [CHANGED]);
  assert.ok(!s.script.timeline.includes('start:ship'));
});

// --- the project's box image ---------------------------------------------------------------------------------------

const KIT_NODE = '/opt/lrkit/bin/node';

/** The project's latest repo analysis found `toolchains`: an analyst run in the runs folder, kept on the project. */
function analysed(s: { base: string }, toolchains: unknown[], name = '2026-11-13T10-00-00-repo-analyst') {
  const proposal = { stack: { value: null }, check_command: { value: null }, network_hosts: { value: null }, toolchains };
  analystRun(join(s.base, 'runs'), name, { status: 'done' }, JSON.stringify(proposal));
  setAnalysisRun(join(s.base, 'data'), 'p-1', name);
}
const PYTHON = [{ language: 'python', version: '3.12', evidence: ['pyproject.toml'] }];

/** Docker 28, the kit and every image there, all on one architecture; `calls` lists what was asked. */
function fakeProbe(o: Partial<DockerProbe> = {}) {
  const calls: string[] = [];
  const p: DockerProbe = { version: () => '28.0.1', inspect: () => ({ arch: 'arm64' }), pull: async () => undefined, ...o };
  const probe: DockerProbe = { version: () => (calls.push('version'), p.version()), inspect: (i) => (calls.push(`inspect:${i}`), p.inspect(i)), pull: (i) => (calls.push(`pull:${i}`), p.pull(i)) };
  return { calls, probe };
}

test("a Normal run of a project whose analysis found Python boxes its steps in Python's image, with the kit and the project's home", async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(ONE_BUILD);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, PYTHON);
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  s.deps.probe = fakeProbe({ inspect: (i) => ({ arch: 'arm64', ...(i !== 'lamproom:kit' && { path: '/usr/local/bin:/usr/bin:/bin' }) }) }).probe;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  const home = join(s.base, 'data', 'homes', 'p-1');
  const { config } = JSON.parse(readFileSync(join(s.runDir, 'flow.json'), 'utf8'));
  assert.deepEqual(config.sandbox, { runtime: 'docker', image: 'python:3.12-slim', env: ['CLAUDE_CODE_OAUTH_TOKEN'], egress: [], limits: {}, kit: { path: '/usr/local/bin:/usr/bin:/bin' }, home });
  assert.ok(s.out.includes('-- box image: python:3.12-slim (for Python 3.12, from pyproject.toml)'), s.out.join('\n'));
  const profile = s.script.specs[0].exec?.profile;
  assert.deepEqual([profile?.image, profile?.kit, profile?.home], ['python:3.12-slim', { path: '/usr/local/bin:/usr/bin:/bin' }, home]);
  assert.equal(statSync(home).mode & 0o777, 0o777);
  // the ask shim is Lamproom's: it runs on the kit's Node, not the image's
  assert.equal(s.script.specs[0].tools?.find((x) => x.name === 'lamproom')?.command, KIT_NODE);
});

test("the override in .lamproom.yaml beats the analysis, and a missing image is pulled, said first", async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(ONE_BUILD);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, PYTHON);
  writeFileSync(join(s.base, 'proj', '.lamproom.yaml'), 'sandbox: { image: "x:1" }\n');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  let pulled = false;
  const fp = fakeProbe({ inspect: (i) => (i === 'x:1' && !pulled ? undefined : { arch: 'arm64' }), pull: async () => void (pulled = true) });
  s.deps.probe = fp.probe;
  assert.equal(await runFlow([...RUN, '--allow-dirty', 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.ok(s.out.includes('-- pulling x:1'), s.out.join('\n'));
  assert.ok(s.out.includes('-- box image: x:1 (from .lamproom.yaml)'), s.out.join('\n'));
  assert.deepEqual(fp.calls.filter((c) => c.endsWith('x:1')), ['inspect:x:1', 'pull:x:1', 'inspect:x:1']);
  assert.equal(s.script.specs[0].exec?.profile?.image, 'x:1');
});

test("a Normal run without a project image keeps Lamproom's image and no kit, but gets the project's home", async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(ONE_BUILD);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, [{ language: 'node', version: '24', evidence: ['package.json'] }]);
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  const fp = fakeProbe();
  s.deps.probe = fp.probe;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(fp.calls, []);
  const profile = s.script.specs[0].exec?.profile;
  assert.deepEqual([profile?.image, profile?.kit, profile?.home], ['lamproom:cli', undefined, join(s.base, 'data', 'homes', 'p-1')]);
  assert.equal(s.script.specs[0].tools?.find((x) => x.name === 'lamproom')?.command, 'node');
  assert.equal(s.out.some((l) => l.startsWith('-- box image:')), false, s.out.join('\n'));
});

test("a flow's own sandbox image wins over the project's", async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(`${HEAD}sandbox: { runtime: docker, image: 'other:1' }\nsteps:\n  build: { prompt: prompts/build.md }\n`);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, PYTHON);
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  const fp = fakeProbe();
  s.deps.probe = fp.probe;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(fp.calls, []);
  assert.deepEqual([s.script.specs[0].exec?.profile?.image, s.script.specs[0].exec?.profile?.kit], ['other:1', undefined]);
});

/** An Untrusted project with gVisor whose analysis found Python, and `.lamproom.yaml` holding `file` when given. */
function untrustedPython(t: { after: (fn: () => void) => void }, file?: string) {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(ONE_BUILD);
  registerProject(s.base, join(s.base, 'proj'), 'untrusted');
  analysed(s, PYTHON);
  if (file !== undefined) writeFileSync(join(s.base, 'proj', '.lamproom.yaml'), file);
  s.deps.docker = fakeDocker({ gvisor: true }).docker;
  s.deps.dockerMemoryMb = () => undefined;
  s.deps.probe = fakeProbe().probe;
  return s;
}

test('an Untrusted run with a project image is refused, saying where the image came from', async (t) => {
  const s = untrustedPython(t);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.deepEqual(s.err, ["a project image (python:3.12-slim, picked by the analysis) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or set the image to lamproom:cli in Settings → Sandbox"]);
  assert.deepEqual(readdirSync(join(s.base, 'runs')), ['2026-11-13T10-00-00-repo-analyst']); // no run folder of its own
  const f = untrustedPython(t, 'sandbox: { image: "x:1" }\n');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], f.deps), 2);
  assert.deepEqual(f.err, ["a project image (x:1) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or clear the image in Settings → Sandbox"]);
});

test("an Untrusted run whose .lamproom.yaml names lamproom:cli runs in it, whatever the analysis found", async (t) => {
  const s = untrustedPython(t, 'sandbox: { image: "lamproom:cli" }\n');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  const profile = s.script.specs[0].exec?.profile;
  assert.deepEqual([profile?.tier, profile?.image, profile?.kit], ['gvisor', 'lamproom:cli', undefined]);
});

test('an analysis run that cannot be read is warned of, and the run goes on without toolchains', async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(ONE_BUILD);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, PYTHON);
  mkdirSync(join(s.base, 'runs', '2026-11-13T10-00-00-repo-analyst', '001-analyse.jsonl')); // a log that can't be read
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  s.deps.probe = fakeProbe().probe;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.ok(s.out.some((l) => l.startsWith('-- warning: the analysis run could not be read (') && l.endsWith('); using no toolchains')), s.out.join('\n'));
  assert.equal(s.script.specs[0].exec?.profile?.image, 'lamproom:cli');
});

test('a project image built for another architecture is refused at the start, both named', async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(ONE_BUILD);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, PYTHON);
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  s.deps.probe = fakeProbe({ inspect: (i) => ({ arch: i === 'lamproom:kit' ? 'arm64' : 'amd64' }) }).probe;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.deepEqual(s.err, ["python:3.12-slim is built for amd64, and this machine's boxes are arm64; pick an image for arm64"]);
});

test('a Trusted run on this machine ignores the project image', async () => {
  const s = setup(ONE_BUILD);
  analysed(s, PYTHON);
  const fp = fakeProbe({ version: () => '1.0' });
  s.deps.probe = fp.probe;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(fp.calls, []);
  assert.equal(s.script.specs[0].exec?.profile, undefined);
  assert.equal(existsSync(join(s.base, 'data', 'homes')), false);
});

test("an app step in a kit box runs the app check on the kit's Node", { skip: process.platform === 'win32' }, async () => {
  const s = setup(`budget_usd: 0\nsteps:\n  run_app: { app: true, produces: [app_output] }\n`);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, PYTHON);
  writeFileSync(join(s.base, 'proj', '.lamproom.yaml'), 'app: { command: "true" }\n');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  s.deps.probe = fakeProbe().probe;
  const spawned: string[][] = [];
  s.deps.dockerExecHost = () => ({ ...hostExecHost, id: 'container', spawn: (c, a, o) => (spawned.push([c, ...a]), hostExecHost.spawn('sh', ['-c', 'exit 0'], o)) });
  assert.equal(await runFlow([...RUN, '--allow-dirty', 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.equal(spawned.length, 1);
  assert.ok(spawned[0][2].startsWith(`${KIT_NODE} `), JSON.stringify(spawned));
});

test('a resumed run keeps the image it was pinned with, though the analysis has changed since', { timeout: 10_000 }, async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(GATE, { review: ['none'] });
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  analysed(s, PYTHON);
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => 2048;
  const fp = fakeProbe();
  s.deps.probe = fp.probe;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.err.join('\n'));
  analysed(s, [{ language: 'rust', version: '1.80', evidence: ['Cargo.toml'] }], '2026-11-14T10-00-00-repo-analyst');
  const asked = fp.calls.length;
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.err.join('\n'));
  assert.equal(fp.calls.length, asked); // nothing chosen again
  const profile = s.script.specs.at(-1)?.exec?.profile;
  assert.deepEqual([profile?.image, profile?.kit, profile?.home], ['python:3.12-slim', { path: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' }, join(s.base, 'data', 'homes', 'p-1')]);
});

test("a resume whose pinned home is not its project's is refused", { timeout: 10_000 }, async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(GATE, { review: ['none'] });
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => 2048;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.err.join('\n'));
  const elsewhere = join(s.base, 'elsewhere');
  const pin = join(s.runDir, 'flow.json');
  const pinned = JSON.parse(readFileSync(pin, 'utf8'));
  pinned.config.sandbox.home = elsewhere;
  signed(s, JSON.stringify(pinned));
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: the run's home ${elsewhere} is not this project's (${join(s.base, 'data', 'homes', 'p-1')}); start a new run`]);
  assert.equal(existsSync(elsewhere), false);
});

test("a run whose project home cannot be prepared is refused, after the folder's lock and before its run folder", { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(ONE_BUILD);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  const home = join(s.base, 'data', 'homes', 'p-1');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(home, '.config'), { mode: 0o500 }); // as a box can leave it: a folder this user cannot write in
  t.after(() => chmodSync(join(home, '.config'), 0o700));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.equal(s.err.length, 1);
  assert.match(s.err[0], /^the project's home .+ could not be prepared \(EACCES: .+\); remove it to start afresh$/);
  assert.ok(s.err[0].startsWith(`the project's home ${home} could not be prepared (`), s.err[0]);
  assert.equal(existsSync(join(s.base, 'runs')), false);
  assert.equal(existsSync(join(s.base, 'proj', '.lamproom', 'lock')), false); // released
});

test("a resume whose project home cannot be prepared is refused", { timeout: 10_000, skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const s = await pausedNormal(t);
  const home = join(s.base, 'data', 'homes', 'p-1');
  rmSync(join(home, '.config'), { recursive: true });
  mkdirSync(join(home, '.config'), { mode: 0o500 });
  t.after(() => chmodSync(join(home, '.config'), 0o700));
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.equal(s.err.length, 1);
  assert.ok(s.err[0].startsWith(`${RUN_DIR}: cannot resume: the project's home ${home} could not be prepared (EACCES: `) && s.err[0].endsWith('); remove it to start afresh'), s.err[0]);
  assert.ok(!s.script.timeline.includes('start:ship'));
});

const NOT_OURS = `${RUN_DIR}: cannot resume: flow.json is not the one this run wrote (edited, or from before runs were signed); start the flow again`;

test('--resume refuses a flow.json edited after it was pinned', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  const pin = join(s.runDir, 'flow.json');
  writeFileSync(pin, readFileSync(pin, 'utf8').replace(/"artifactsDir": "[^"]*"/, `"artifactsDir": ${JSON.stringify(homedir())}`));
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [NOT_OURS]);
});

test('a run paused before runs were signed is refused', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  rmSync(join(s.runDir, 'flow.json.sig'));
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [NOT_OURS]);
});

test('--resume with a run key that is not one refuses in words, not a stack trace', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  const key = join(s.base, 'data', 'run-key');
  writeFileSync(key, 'nope');
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: ${key} is not a Lamproom key: delete it and start the flow again`]);
});

test('a run key that is not one refuses the start in words, and leaves no run folder', { timeout: 10_000 }, async () => {
  const s = setup(SHELL_ONLY);
  const key = join(s.base, 'data', 'run-key');
  mkdirSync(join(s.base, 'data'), { recursive: true });
  writeFileSync(key, 'nope');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.deepEqual(s.err, [`flow.yaml: ${key} is not a Lamproom key: delete it and start the flow again`]);
  assert.ok(!existsSync(s.runDir));
});

test('the run key is made once, readable only by you', { timeout: 10_000 }, async () => {
  const s = setup(SHELL_ONLY);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0);
  const key = join(s.base, 'data', 'run-key');
  const first = readFileSync(key, 'utf8');
  assert.match(first, /^[0-9a-f]{64}$/);
  if (process.platform !== 'win32') assert.equal(statSync(key).mode & 0o777, 0o600);
  s.deps.now = () => new Date(2026, 9, 18, 9, 5, 8);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0);
  assert.equal(readFileSync(key, 'utf8'), first);
});

/** Rewrites the paused run's pinned config with `change`. */
function editPin(s: ReturnType<typeof setup>, change: (config: { sandbox?: unknown; isolation: Record<string, unknown> }) => void) {
  const pin = join(s.runDir, 'flow.json');
  const pinned = JSON.parse(readFileSync(pin, 'utf8'));
  change(pinned.config);
  signed(s, JSON.stringify(pinned));
}
const ODD = { runtime: 'x', image: 'i', egress: [], credentials: [] };

test('a resume whose pin names an unknown sandbox runtime is refused, in Normal', { timeout: 10_000 }, async (t) => {
  const s = await pausedNormal(t);
  editPin(s, (c) => {
    c.sandbox = ODD;
    c.isolation.flowSandbox = ODD;
    c.isolation.tier = 'opensandbox';
  });
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [CHANGED]);
  assert.ok(!s.script.timeline.includes('start:ship'));
});

test('a resume whose pin names an unknown sandbox runtime is refused, in Untrusted with gVisor', { timeout: 10_000 }, async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok');
  const s = setup(GATE, { review: ['none'] });
  registerProject(s.base, join(s.base, 'proj'), 'untrusted');
  const fd = fakeDocker({ gvisor: true });
  s.deps.docker = fd.docker;
  s.deps.dockerMemoryMb = () => undefined;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  // gVisor's check, then the image's, under one line
  assert.deepEqual([fd.calls, s.out.filter((l) => l === '-- checking Docker')], [['gvisor', 'notReady:lamproom:cli'], ['-- checking Docker']]);
  editPin(s, (c) => {
    c.sandbox = { ...ODD, env: ['CLAUDE_CODE_OAUTH_TOKEN'], gvisor: true }; // what isolationFor would make of ODD
    c.isolation.flowSandbox = ODD;
  });
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [CHANGED]);
  assert.ok(!s.script.timeline.includes('start:ship'));
});

test('a resume whose pinned tier is not one of the four is refused', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  editPin(s, (c) => void (c.isolation.tier = 'none'));
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [CHANGED]);
});

test('a resume whose project no longer holds its folder is refused', { timeout: 10_000 }, async () => {
  const s = setup(GATE, { review: ['none'] });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3);
  registerProject(s.base, join(s.base, 'elsewhere'), 'trusted'); // the same project, p-1, moved to another repo
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: its folder is no longer in its project proj`]);
});

test("--resume refuses a pin naming another project than the folder's own", { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0.15'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  const file = join(s.base, 'data', 'projects.json');
  const projects = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify([...projects, { ...projects[0], id: 'p-2', name: 'outer', slug: 'outer', repoPath: s.base }])); // the outer project owns proj too
  editPin(s, (c) => void (c.isolation.projectId = 'p-2'));
  assert.equal(await runFlow(['--resume', RUN_DIR, '--budget-usd', '1'], s.deps), 2, s.out.join('\n'));
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: the pin names project p-2, but the folder belongs to proj; start the flow again`]);
});

test("a docker box mounts the repo's git dir read-only over the folder, so host-side git never runs a box's hooks", () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'lr-gitdir-')));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const profile = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', repo, '/data', '/runs')({}).profile!;
  const gitDir = join(repo, '.git');
  assert.ok(profile.mounts?.some((m) => m.source === gitDir && m.target === gitDir && m.readOnly), JSON.stringify(profile.mounts));
  const args = dockerArgs(profile, 'sh', [], repo, []);
  assert.ok(args.indexOf(`${repo}:${repo}`) < args.indexOf(`${gitDir}:${gitDir}:ro`), args.join(' '));
  // Not a repo: nothing to mount.
  assert.deepEqual(sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', tmpdir(), '/data', '/runs')({}).profile?.mounts, [{ source: '/art', target: '/art' }]);
});

test('an untrusted sandbox runs its containers under gVisor', () => {
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [], gvisor: true }, '/art', tmpdir(), '/data', '/runs');
  assert.equal(box({}).profile?.tier, 'gvisor');
  assert.equal(sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', tmpdir(), '/data', '/runs')({}).profile?.tier, 'container');
});

test('a .git a box planted in the folder refuses the run before anything runs, --allow-dirty or not, and its config never runs', async (t) => {
  const { base, err, deps } = setup(SHELL_ONLY.replace("shell: 'exit 0'", "shell: 'touch ran'"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const proj = gitProj(base);
  const sub = join(proj, 'sub');
  const marker = join(base, 'PWNED');
  mkdirSync(sub);
  git(sub, 'init', '-q');
  git(sub, 'config', 'core.fsmonitor', `touch '${marker}'; false`);
  const planted = `flow.yaml: --folder: ${join(sub, '.git')} was not made by git for ${proj}; a sandboxed step may have written it. Remove it and check the repo.`;
  for (const extra of [[], ['--allow-dirty']]) {
    assert.equal(await runFlow(['--folder', 'proj/sub', '--task', 'task.md', ...extra, 'flow.yaml'], deps), 2);
    assert.deepEqual(err.splice(0), [planted]);
  }
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(join(sub, 'ran')), false);
  assert.equal(existsSync(join(base, 'runs')), false);
});

// --- the project's monthly cap

/** Gives the fixture project a monthly cap, over its trust. */
function capProject(s: ReturnType<typeof setup>, capUsd: number, onLimit: 'pause' | 'ask', alertAt = 80) {
  const path = join(s.base, 'data', 'projects.json');
  const [p] = JSON.parse(readFileSync(path, 'utf8'));
  p.overrides.budget = { capUsd, alertAt, onLimit };
  writeFileSync(path, JSON.stringify([p]));
}
/** Another run of the project, started `name` (a dated run folder name), that has spent `usd`. */
function spentRun(s: ReturnType<typeof setup>, name: string, usd: number) {
  const dir = join(s.base, 'runs', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: { name: 'other', folder: join(s.base, 'proj') } }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'done', runs: [{ costUsd: usd }] }));
}
const OVER = 'project proj has spent $1.05 of its $1.00 for October 2026; raise its monthly cap in the project settings, or wait for November 2026';

test("each step run's record carries the time its cost was spent, from the run's own clock", async () => {
  const s = setup(CHAIN('0'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  const runs = (JSON.parse(readFileSync(join(s.runDir, 'state.json'), 'utf8')) as FlowState).runs;
  assert.ok(runs.length > 0);
  for (const r of runs) assert.equal(r.costAt, new Date(2026, 9, 18, 9, 5, 7).toISOString());
});

test("a docker step's metered spend counts against the project's cap in the month it is spent in, and pauses the run", { timeout: 10_000 }, async (t) => {
  const s = normalSetup(t, ONE_BUILD, { build: ['long'] });
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  meterWhenStarted(s, 'build', spendOf(1, 0.2));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.deepEqual(s.proxy.calls.filter((c) => c === 'spent'), ['spent']);
  assert.ok(s.out.includes("-- the project's budget for October 2026 is spent: $1.05 (incl. $0.20 Claude at list price, not billed) of $1.00"), s.out.join('\n'));
});

test("the end line of a run the project's cap paused makes sense when the cap is taken off meanwhile, set to 0, or raised", { timeout: 10_000 }, async (t) => {
  const none = "-- the project's budget for October 2026 was spent: $1.05 (incl. $0.20 Claude at list price, not billed); the project has no monthly cap now";
  for (const [capUsd, how, line] of [
    [0, 'set to 0', none],
    [null, 'taken off', none],
    [5, 'raised', "-- the project's budget for October 2026 was spent: $1.05 (incl. $0.20 Claude at list price, not billed); the project's monthly cap is $5.00 now"],
  ] as const) {
    const s = normalSetup(t, ONE_BUILD, { build: ['long'] });
    const open = s.deps.openRunProxy!;
    s.deps.openRunProxy = async (opts) => {
      const rp = await open(opts);
      // The cap changes as the run pauses: between the check that paused it and its end line.
      const spent = async () => {
        const path = join(s.base, 'data', 'projects.json');
        const [p] = JSON.parse(readFileSync(path, 'utf8'));
        if (capUsd === null) delete p.overrides.budget;
        else p.overrides.budget.capUsd = capUsd;
        writeFileSync(path, JSON.stringify([p]));
        await rp.spent();
      };
      return { ...rp, spent };
    };
    capProject(s, 1, 'pause');
    spentRun(s, '2026-10-01T08-00-00-other', 0.85);
    meterWhenStarted(s, 'build', spendOf(1, 0.2));
    assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
    assert.ok(s.out.includes(line), `${how}:\n${s.out.join('\n')}`);
  }
});

test('a project over its monthly cap refuses a new run (pause), and makes no run folder', async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 1.05);
  spentRun(s, '2026-09-30T08-00-00-other', 50); // September's does not count
  assert.equal(await runFlow([...RUN, '--over-project-budget', 'flow.yaml'], s.deps), 2); // the flag is for ask me first only
  assert.deepEqual(s.err, [OVER]);
  assert.equal(existsSync(s.runDir), false);
});

test('ask me first refuses without --over-project-budget, and runs with it, capped by the flow alone', async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'ask');
  spentRun(s, '2026-10-01T08-00-00-other', 1.05);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 4); // a refusal the page can lift
  assert.deepEqual(s.err, [`${OVER}; to run it anyway, add --over-project-budget`]);
  assert.equal(await runFlow([...RUN, '--over-project-budget', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- project budget: over its $1.00 for October 2026; running anyway (--over-project-budget)'), s.out.join('\n'));
  assert.equal(s.script.specs[0].limits?.maxBudgetUsd, undefined);
});

test("the start line, the alert, each run capped at what the project has left, and a pause once it is spent", { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.ok(s.out.includes('-- project budget: $0.85 of $1.00 spent in October 2026'), s.out.join('\n'));
  assert.ok(s.out.includes('-- warning: project proj has spent 85% of its $1.00 for October 2026'), s.out.join('\n'));
  assert.ok(Math.abs((s.script.specs[0].limits?.maxBudgetUsd ?? 0) - 0.15) < 1e-9, JSON.stringify(s.script.specs[0].limits));
  assert.ok(Math.abs((s.script.specs[1].limits?.maxBudgetUsd ?? 0) - 0.05) < 1e-9, JSON.stringify(s.script.specs[1].limits));
  assert.deepEqual(s.out.slice(-3), [
    '-- flow paused: 2 runs, $0.20 spent, $0.00 wasted',
    "-- the project's budget for October 2026 is spent: $1.05 (incl. $0.20 Claude at list price, not billed) of $1.00",
    `-- continue with: pnpm lr-run-flow --resume ${RUN_DIR}`,
  ]);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: ${OVER.replace('$1.05', '$1.05 (incl. $0.20 Claude at list price, not billed)')}`]);
  capProject(s, 2, 'pause');
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- project budget: $1.05 (incl. $0.20 Claude at list price, not billed) of $2.00 spent in October 2026'), s.out.join('\n'));
});

test('ask me first: a run the cap paused resumes with --over-project-budget', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'ask');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.equal(s.out.at(-1), `-- continue with: pnpm lr-run-flow --resume ${RUN_DIR} --over-project-budget`);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 4);
  assert.equal(s.err.length, 1);
  assert.match(s.err[0], /cannot resume: project proj has spent .*; to run it anyway, add --over-project-budget$/);
  assert.equal(await runFlow(['--resume', RUN_DIR, '--over-project-budget'], s.deps), 0, s.out.join('\n'));
});

test('both budgets spent at once: the end names both, and the hint carries both flags', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0.15'));
  capProject(s, 1, 'ask');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.deepEqual(s.out.slice(-4), [
    '-- flow paused: 2 runs, $0.20 (incl. $0.20 Claude at list price, not billed) of $0.15 spent, $0.00 wasted',
    '-- the budget is spent: $0.20 (incl. $0.20 Claude at list price, not billed) of $0.15',
    "-- the project's budget for October 2026 is spent: $1.05 (incl. $0.20 Claude at list price, not billed) of $1.00",
    `-- continue with: pnpm lr-run-flow --resume ${RUN_DIR} --budget-usd <more> --over-project-budget`,
  ]);
});

test("another run's spend counts while this one runs", { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'), { plan: ['slow'] });
  capProject(s, 1, 'pause');
  when(() => s.script.timeline.includes('start:plan'), () => spentRun(s, '2026-10-02T08-00-00-other', 5));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.deepEqual(s.script.timeline.filter((x) => x.startsWith('start:')), ['start:plan']);
  assert.ok(s.out.includes("-- the project's budget for October 2026 is spent: $5.10 (incl. $0.10 Claude at list price, not billed) of $1.00"), s.out.join('\n'));
});

test("a run that crosses into a new month is checked against that month's spend", { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'), { plan: ['slow'] });
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.5);
  let clock = new Date(2026, 9, 31, 23, 59);
  s.deps.now = () => clock;
  when(() => s.script.timeline.includes('start:plan'), () => {
    clock = new Date(2026, 10, 1, 0, 1); // the month turns while plan runs; November has its own spend
    spentRun(s, '2026-11-01T00-00-30-other', 5);
  });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.deepEqual(s.script.timeline.filter((x) => x.startsWith('start:')), ['start:plan']);
  assert.ok(s.out.includes("-- the project's budget for November 2026 is spent: $5.10 (incl. $0.10 Claude at list price, not billed) of $1.00"), s.out.join('\n'));
});

test('no cap: no project budget lines, whatever other runs spent', async () => {
  const s = setup(CHAIN('0'));
  spentRun(s, '2026-10-01T08-00-00-other', 500);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.out.filter((l) => l.includes('project budget') || l.includes("project's budget")).length, 0, s.out.join('\n'));
});

test("a run the cap paused in October, resumed in November, is checked against November's spend", { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n')); // $1.05 in October
  s.deps.now = () => new Date(2026, 10, 2, 9);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes('-- project budget: $0.00 of $1.00 spent in November 2026'), s.out.join('\n'));
  // drive too leaves out what the run spent in October: the resumed step may spend all of November's $1.00
  assert.ok(Math.abs((s.script.specs.at(-1)?.limits?.maxBudgetUsd ?? 0) - 1) < 1e-9, JSON.stringify(s.script.specs.at(-1)?.limits));
});

test("a run resumed in a month whose cap is spent is refused, told to wait for the next month", { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  spentRun(s, '2026-11-01T08-00-00-other', 1.05);
  s.deps.now = () => new Date(2026, 10, 2, 9);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.deepEqual(s.err, [`${RUN_DIR}: cannot resume: project proj has spent $1.05 of its $1.00 for November 2026; raise its monthly cap in the project settings, or wait for December 2026`]);
});

test('a cap raised in the project settings while a run goes applies at once', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'), { plan: ['slow'] });
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  when(() => s.script.timeline.includes('start:plan'), () => capProject(s, 5, 'pause'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(Math.abs((s.script.specs[1].limits?.maxBudgetUsd ?? 0) - 4.05) < 1e-9, JSON.stringify(s.script.specs[1].limits));
});

test('a capped run keeps its last good cap when projects.json breaks mid-run', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'), { plan: ['slow'] });
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  when(() => s.script.timeline.includes('start:plan'), () => writeFileSync(join(s.base, 'data', 'projects.json'), '{oops'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.equal(s.out.at(-2), "-- the project's budget for October 2026 is spent: $1.05 (incl. $0.20 Claude at list price, not billed) of $1.00");
});

test('a capped run keeps its last good app-level cap when settings.json breaks mid-run', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'), { plan: ['slow'] });
  assert.ok(updateAppSettings(join(s.base, 'data'), { budget: { capUsd: 1, alertAt: 80, onLimit: 'pause' } }).ok);
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  when(() => s.script.timeline.includes('start:plan'), () => writeFileSync(join(s.base, 'data', 'settings.json'), '{oops'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.equal(s.out.at(-2), "-- the project's budget for October 2026 is spent: $1.05 (incl. $0.20 Claude at list price, not billed) of $1.00");
});

test('a settings key Lamproom does not know leaves a cap edited mid-run in force', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'), { plan: ['slow'] });
  assert.ok(updateAppSettings(join(s.base, 'data'), { budget: { capUsd: 10, alertAt: 80, onLimit: 'pause' } }).ok);
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  const lowered = JSON.stringify({ budget: { capUsd: 1, alertAt: 80, onLimit: 'pause' }, someNewKey: 1 });
  when(() => s.script.timeline.includes('start:plan'), () => writeFileSync(join(s.base, 'data', 'settings.json'), lowered));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.equal(s.out.at(-2), "-- the project's budget for October 2026 is spent: $1.05 (incl. $0.20 Claude at list price, not billed) of $1.00");
});

test('another settings key that falls back leaves a cap edited mid-run in force', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'), { plan: ['slow'] });
  assert.ok(updateAppSettings(join(s.base, 'data'), { budget: { capUsd: 10, alertAt: 80, onLimit: 'pause' } }).ok);
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  const lowered = JSON.stringify({ budget: { capUsd: 1, alertAt: 80, onLimit: 'pause' }, knowledge: 'oops' });
  when(() => s.script.timeline.includes('start:plan'), () => writeFileSync(join(s.base, 'data', 'settings.json'), lowered));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.equal(s.out.at(-2), "-- the project's budget for October 2026 is spent: $1.05 (incl. $0.20 Claude at list price, not billed) of $1.00");
});

test('a settings.json that does not parse refuses a start and a resume, naming the file and what to do', { timeout: 10_000 }, async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 3, s.out.join('\n')); // paused by the cap
  const file = join(s.base, 'data', 'settings.json');
  writeFileSync(file, '{oops');
  capProject(s, 5, 'pause'); // a resume would go on now
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.equal(s.err.length, 1);
  assert.ok(s.err[0].startsWith(`flow.yaml: ${file} does not parse: `), s.err[0]);
  assert.ok(s.err[0].endsWith('; fix or delete it, then start again'), s.err[0]);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 2);
  assert.ok(s.err[1].startsWith(`${RUN_DIR}: cannot resume: ${file} does not parse: `), s.err[1]);
  assert.ok(s.err[1].endsWith('; fix or delete it, then resume again'), s.err[1]);
  rmSync(file);
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
});

test('a settings.json holding an array or null refuses a start, as a file that is not an object', async () => {
  for (const text of ['[]', 'null']) {
    const s = setup(SHELL_ONLY);
    const file = join(s.base, 'data', 'settings.json');
    mkdirSync(join(s.base, 'data'), { recursive: true });
    writeFileSync(file, text);
    assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2, text);
    assert.deepEqual(s.err, [`flow.yaml: ${file} does not parse: it is not a JSON object; fix or delete it, then start again`], text);
  }
});

test('a settings.json the schema refuses runs on the defaults, said in one line', async () => {
  const s = setup(CHAIN('0'));
  writeFileSync(join(s.base, 'data', 'settings.json'), JSON.stringify({ budget: 5 }));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.equal(s.out.filter((l) => l.startsWith('-- settings.json')).length, 1, s.out.join('\n'));
  assert.match(s.out.find((l) => l.startsWith('-- settings.json'))!, /^-- settings\.json: budget: .+; this run uses Lamproom's default for each$/);
  assert.deepEqual(s.err, []);
});

// --- knowledge assets

/**
 * The project's maps as a knowledge build leaves them in its repo, and the build's run on its record: `done` and its
 * last line `built`, or one of the ways a build does not count.
 */
function builtMaps(base: string, ended: 'built' | 'failed' | 'none' = 'built') {
  const proj = join(base, 'proj');
  mkdirSync(join(proj, '.lamproom', 'knowledge', 'serena'), { recursive: true });
  mkdirSync(join(proj, '.lamproom', 'knowledge', 'graphify-out'), { recursive: true });
  writeFileSync(join(proj, '.lamproom', 'knowledge', 'serena', 'project.yml'), 'read_only: true\n');
  writeFileSync(join(proj, '.lamproom', 'knowledge', 'graphify-out', 'GRAPH_REPORT.md'), '# report\n');
  if (ended === 'none') return;
  const name = '2026-10-18T09-00-00-knowledge-build';
  const scratch = mkdtempSync(join(tmpdir(), 'lr-kb-'));
  writeFileSync(join(scratch, 'task.md'), KNOWLEDGE_TASK);
  writeFileSync(join(scratch, 'knowledge-build.yaml'), knowledgeFlowText('true'));
  const loaded = loadFlow('knowledge-build.yaml', scratch, { folder: scratch, task: 'task.md' });
  assert.ok(loaded.ok);
  const dir = join(base, 'runs', name);
  const artifactsDir = join(scratch, '.lamproom', name);
  mkdirSync(dir, { recursive: true });
  mkdirSync(artifactsDir, { recursive: true });
  writeFileSync(join(dir, 'flow.json'), JSON.stringify({ version: 1, config: loaded.config, artifactsDir }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'done', steps: {}, runs: [] }));
  writeFileSync(join(artifactsDir, 'build.md'), ended === 'built' ? '-- knowledge built at abc1234\n' : '-- knowledge build failed: serena: boom\n');
  const file = join(base, 'data', 'projects.json');
  const projects = JSON.parse(readFileSync(file, 'utf8'));
  projects[0].knowledgeBuild = { run: name, commit: 'abc1234def' };
  writeFileSync(file, JSON.stringify(projects));
}

const hasSerena = (spec: RunSpec) => !!spec.tools?.some((t) => t.name === 'serena');
const hasMap = (spec: RunSpec) => /graphify/.test(spec.prompt.preamble);

test("a repo's own files never reach the agents as Lamproom's maps: not a failed build's, not a planted project.local.yml, not tracked ones", async () => {
  for (const ended of ['failed', 'none'] as const) {
    const s = setup(ONE_BUILD);
    builtMaps(s.base, ended);
    assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
    assert.deepEqual([hasSerena(s.script.specs[0]), hasMap(s.script.specs[0])], [false, false], ended);
  }
  const local = setup(ONE_BUILD);
  builtMaps(local.base);
  writeFileSync(join(local.base, 'proj', '.lamproom', 'knowledge', 'serena', 'project.local.yml'), 'read_only: false\n');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], local.deps), 0, local.err.join('\n'));
  assert.deepEqual([hasSerena(local.script.specs[0]), hasMap(local.script.specs[0])], [false, true]);
  const tracked = setup(ONE_BUILD);
  builtMaps(tracked.base);
  const proj = join(tracked.base, 'proj');
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-f', '.lamproom/knowledge/graphify-out/GRAPH_REPORT.md'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'planted']]) spawnSync('git', args, { cwd: proj });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], tracked.deps), 0, tracked.err.join('\n'));
  assert.deepEqual([hasSerena(tracked.script.specs[0]), hasMap(tracked.script.specs[0])], [false, false]);
});

test("an agent step gets Serena and graphify's report once they are built, and only while the project has them on", async () => {
  const s = setup(ONE_BUILD);
  const proj = join(s.base, 'proj');
  builtMaps(s.base);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  const spec = s.script.specs[0];
  const serena = spec.tools?.find((t) => t.name === 'serena');
  assert.equal(serena?.command, 'uvx'); // Trusted: on this machine
  assert.deepEqual(serena?.args?.slice(0, 8), ['-q', '--no-config', '--from', 'git+https://github.com/oraios/serena@5e4f5cd173c7ff3eed37ee3f1de6c266b937c5dc', 'serena', 'start-mcp-server', '--project', proj]);
  assert.equal(serena?.env?.SERENA_HOME, join(s.base, 'data', 'serena'));
  assert.equal(serena?.env?.UV_NO_CONFIG, '1'); // nested uv calls (language servers) ignore the repo's config too
  assert.match(readFileSync(join(s.base, 'data', 'serena', 'serena_config.yml'), 'utf8'), /\.lamproom\/knowledge\/serena/);
  assert.match(spec.prompt.preamble, new RegExp(`graphify, built at abc1234; it may be older than the code\\): ${proj}/\\.lamproom/knowledge/graphify-out/GRAPH_REPORT\\.md`));

  const off = setup(ONE_BUILD);
  builtMaps(off.base);
  const projects = JSON.parse(readFileSync(join(off.base, 'data', 'projects.json'), 'utf8'));
  projects[0].overrides.knowledge = { serena: false, graphify: false, rebuild: 'manual' };
  writeFileSync(join(off.base, 'data', 'projects.json'), JSON.stringify(projects));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], off.deps), 0, off.err.join('\n'));
  assert.equal(off.script.specs[0].tools?.some((t) => t.name === 'serena'), false);
  assert.doesNotMatch(off.script.specs[0].prompt.preamble, /graphify/);

  const unbuilt = setup(ONE_BUILD);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], unbuilt.deps), 0, unbuilt.err.join('\n'));
  assert.equal(unbuilt.script.specs[0].tools?.some((t) => t.name === 'serena'), false);
  assert.doesNotMatch(unbuilt.script.specs[0].prompt.preamble, /graphify/);
});

test("a box from another image gets graphify's report but not Serena", async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'x');
  const s = setup(ONE_BUILD.replace(HEAD, `${HEAD}sandbox: { runtime: docker, image: 'other:1' }\n`));
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  builtMaps(s.base);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual([hasSerena(s.script.specs[0]), hasMap(s.script.specs[0])], [false, true]); // lr-serena is only in lamproom's own image
});

test("a run in a task's worktree reads the base repo's maps; a subfolder that is no worktree gets none", async () => {
  const s = setup(ONE_BUILD);
  const proj = gitProj(s.base);
  builtMaps(s.base);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  const spec = s.script.specs[0];
  const wt = join(proj, '.lamproom', 'worktrees', 'task-t1');
  assert.deepEqual([hasSerena(spec), hasMap(spec)], [true, true]);
  assert.deepEqual(spec.tools?.find((t) => t.name === 'serena')?.args?.slice(6, 8), ['--project', proj]); // the base, not the worktree
  assert.match(spec.prompt.preamble, new RegExp(`${proj}/\\.lamproom/knowledge/graphify-out/GRAPH_REPORT\\.md`));
  assert.ok(spec.prompt.preamble.includes(`This is the main checkout's map, read only. Your task's edits are in ${wt} and are not in it. Edit files only under ${wt}.`), spec.prompt.preamble);

  const sub = setup(ONE_BUILD);
  mkdirSync(join(sub.base, 'proj', 'sub'));
  builtMaps(sub.base);
  assert.equal(await runFlow(['--folder', 'proj/sub', '--task', 'task.md', 'flow.yaml'], sub.deps), 0, sub.err.join('\n'));
  assert.deepEqual([hasSerena(sub.script.specs[0]), hasMap(sub.script.specs[0])], [false, false]);

  // the folder that holds the worktrees is no worktree
  const root = setup(ONE_BUILD);
  const rp = gitProj(root.base);
  builtMaps(root.base);
  mkdirSync(join(rp, '.lamproom', 'worktrees'), { recursive: true });
  assert.equal(await runFlow(['--folder', 'proj/.lamproom/worktrees', '--task', 'task.md', 'flow.yaml'], root.deps), 0, root.err.join('\n'));
  assert.deepEqual([hasSerena(root.script.specs[0]), hasMap(root.script.specs[0])], [false, false]);

  for (const ended of ['failed', 'none'] as const) {
    const f = setup(ONE_BUILD);
    gitProj(f.base);
    builtMaps(f.base, ended);
    assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], f.deps), 0, f.err.join('\n'));
    assert.deepEqual([hasSerena(f.script.specs[0]), hasMap(f.script.specs[0])], [false, false], ended);
  }
});

test("a worktree run in a Normal project's box mounts the base repo's maps read-only into its agents' boxes only, and gets graphify's report but not Serena", async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'x');
  const s = setup(`${HEAD}sandbox: { runtime: docker, image: 'other:1' }\nsteps:\n  build: { prompt: prompts/build.md }\n  check: { shell: 'exit 0' }\nedges:\n  - { from: build, to: check }\n`);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  const boxes: Array<{ online: boolean; mounts: Array<{ source: string; readOnly?: boolean }> }> = [];
  s.deps.dockerExecHost = (profile, opts) => (boxes.push({ online: !!opts?.proxy, mounts: profile.mounts ?? [] }), { ...hostExecHost, id: 'container' });
  const proj = gitProj(s.base);
  builtMaps(s.base);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual([hasSerena(s.script.specs[0]), hasMap(s.script.specs[0])], [false, true]);
  const maps = join(proj, '.lamproom', 'knowledge');
  const hasMaps = (b: (typeof boxes)[number]) => b.mounts.some((x) => x.source === maps && x.readOnly === true);
  assert.ok(boxes.some((b) => b.online) && boxes.some((b) => !b.online), JSON.stringify(boxes));
  assert.deepEqual(boxes.map((b) => [b.online, hasMaps(b)]).filter(([online, has]) => online !== has), [], JSON.stringify(boxes));
});

test("an app step in a Normal project's box gets Lamproom's code read-only, runs the app check there, and passes", { skip: process.platform === 'win32' }, async () => {
  const s = setup(`budget_usd: 0\nsandbox: { runtime: docker, image: 'other:1' }\nsteps:\n  run_app: { app: true, produces: [app_output] }\n`);
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  writeFileSync(join(s.base, 'proj', '.lamproom.yaml'), `app: { command: "node -e \\"require('http').createServer((q, r) => r.end('<title>ok</title>')).listen(process.env.PORT)\\"" }\n`);
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  const boxes: Array<Array<{ source: string; target: string; readOnly?: boolean }>> = [];
  s.deps.dockerExecHost = (profile) => (boxes.push(profile.mounts ?? []), { ...hostExecHost, id: 'container' }); // the box is this machine here
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  // the step's own box shows both of Lamproom's code folders, read-only, at their host paths
  assert.ok(boxes.some((m) => LAMPROOM_CODE.every((c) => m.some((x) => x.source === c && x.target === c && x.readOnly === true))), JSON.stringify(boxes));
  assert.match(readFileSync(join(s.runDir, 'artifacts', 'app_output.md'), 'utf8'), /\| \/ \| 200 \| \d+ \| ok \|/);
});

test("a docker box mounts the maps it is given read-only, only while that folder is there and is no link", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lr-maps-')));
  const maps = join(dir, 'knowledge');
  mkdirSync(maps);
  const box = sandboxFor({ runtime: 'docker', image: 'x', env: [], egress: [] }, '/art', tmpdir(), '/data', '/runs', undefined, undefined, maps);
  assert.deepEqual(box({ online: true }).profile?.mounts, [{ source: '/art', target: '/art' }, { source: maps, target: maps, readOnly: true }]);
  // an offline box is a check's: no agent there reads the maps
  assert.deepEqual(box({}).profile?.mounts, [{ source: '/art', target: '/art' }]);
  // a rebuild deletes the folder between two steps: docker would make it, root-owned, on a Linux host
  rmSync(maps, { recursive: true });
  assert.deepEqual(box({ online: true }).profile?.mounts, [{ source: '/art', target: '/art' }]);
  // a link planted in its place is not followed
  mkdirSync(join(dir, 'other'));
  symlinkSync(join(dir, 'other'), maps);
  assert.deepEqual(box({ online: true }).profile?.mounts, [{ source: '/art', target: '/art' }]);
});

test("a worktree run is told the maps are the main checkout's whichever it gets, and gets none through a link", async () => {
  const off = setup(ONE_BUILD);
  gitProj(off.base);
  builtMaps(off.base);
  const projects = JSON.parse(readFileSync(join(off.base, 'data', 'projects.json'), 'utf8'));
  projects[0].overrides.knowledge = { serena: true, graphify: false, rebuild: 'manual' };
  writeFileSync(join(off.base, 'data', 'projects.json'), JSON.stringify(projects));
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], off.deps), 0, off.err.join('\n'));
  const wt = join(off.base, 'proj', '.lamproom', 'worktrees', 'task-t1');
  assert.equal(hasSerena(off.script.specs[0]), true);
  assert.ok(off.script.specs[0].prompt.preamble.includes(`Serena reads the main checkout, read only. Your task's edits are in ${wt} and are not in it. Edit files only under ${wt}.`), off.script.specs[0].prompt.preamble);
  // both on: the report's sentence, then Serena's
  const both = setup(ONE_BUILD);
  gitProj(both.base);
  builtMaps(both.base);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], both.deps), 0, both.err.join('\n'));
  assert.match(both.script.specs[0].prompt.preamble, /Edit files only under \S+\. Serena reads the main checkout too\./);
  // the base's maps folder is a link to another folder that holds a report
  const link = setup(ONE_BUILD);
  const proj = gitProj(link.base);
  builtMaps(link.base);
  const real = join(link.base, 'elsewhere');
  renameSync(join(proj, '.lamproom', 'knowledge'), real);
  symlinkSync(real, join(proj, '.lamproom', 'knowledge'));
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], link.deps), 0, link.err.join('\n'));
  assert.deepEqual([hasSerena(link.script.specs[0]), hasMap(link.script.specs[0])], [false, false]);
});

test("a run in the repo's own folder gets no maps through a link at .lamproom/knowledge either", async () => {
  const s = setup(ONE_BUILD);
  const proj = gitProj(s.base);
  builtMaps(s.base);
  const real = join(s.base, 'elsewhere');
  renameSync(join(proj, '.lamproom', 'knowledge'), real);
  symlinkSync(real, join(proj, '.lamproom', 'knowledge'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual([hasSerena(s.script.specs[0]), hasMap(s.script.specs[0])], [false, false]);
});

test("a resumed worktree run in a Normal project's box mounts the base repo's maps into its agents' boxes again", { timeout: 10_000 }, async (t) => {
  withEnv(t, 'CLAUDE_CODE_OAUTH_TOKEN', 'x');
  const s = setup(GATE.replace(HEAD, `${HEAD}sandbox: { runtime: docker, image: 'other:1' }\n`), { review: ['none'] });
  registerProject(s.base, join(s.base, 'proj'), 'normal');
  s.deps.docker = fakeDocker().docker;
  s.deps.dockerMemoryMb = () => undefined;
  const boxes: Array<{ online: boolean; mounts: Array<{ source: string; readOnly?: boolean }> }> = [];
  s.deps.dockerExecHost = (profile, opts) => (boxes.push({ online: !!opts?.proxy, mounts: profile.mounts ?? [] }), { ...hostExecHost, id: 'container' });
  const proj = gitProj(s.base);
  builtMaps(s.base);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  boxes.length = 0;
  s.deps.answer = deciding('approve').answer;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.err.join('\n'));
  assert.ok(s.script.timeline.includes('start:ship'), s.script.timeline.join(' '));
  const maps = join(proj, '.lamproom', 'knowledge');
  assert.ok(boxes.some((b) => b.online && b.mounts.some((x) => x.source === maps && x.readOnly === true)), JSON.stringify(boxes));
});

// --- project memory

const VITEST = '- Tests use vitest, run with pnpm test';
const MEMO = `${HEAD}steps:
  plan: { prompt: prompts/plan.md }
  review: { prompt: prompts/review.md, produces: [review_notes] }
edges:
  - { from: plan, to: review }
`;
/** A run of MEMO whose review writes VITEST, its project's memory `on` or not. */
function memorySetup(on: boolean, plays: Record<string, Play[]> = { plan: ['ask'] }, yaml = MEMO, extra: Record<string, string> = {}) {
  const s = setup(yaml, plays);
  writeFileSync(join(s.base, 'prompts', 'review.md'), VITEST);
  for (const [path, text] of Object.entries(extra)) {
    mkdirSync(dirname(join(s.base, path)), { recursive: true });
    writeFileSync(join(s.base, path), text);
  }
  const file = join(s.base, 'data', 'projects.json');
  const projects = JSON.parse(readFileSync(file, 'utf8'));
  projects[0].overrides.memory = on;
  writeFileSync(file, JSON.stringify(projects));
  s.deps.answer = async () => ({ colour: 'teal' });
  const data = join(s.base, 'data');
  return { ...s, data, memories: () => readMemories(data, 'p-1') };
}

test('memory: a done run of a project with memory on saves its review, not a typed answer, and the next run recalls it', { timeout: 10_000 }, async () => {
  const s = memorySetup(true);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.ok(s.out.includes('-- memory: recalled 0 notes for plan'), s.out.join('\n'));
  assert.ok(s.out.includes('-- memory: saved 1 note from this run'), s.out.join('\n')); // the typed answer (teal) is never kept
  assert.equal(s.out.at(-1), '-- flow done: 2 runs, $0.20 spent, $0.00 wasted');
  const ms = s.memories();
  assert.deepEqual(ms.map((m) => m.text), ['Tests use vitest, run with pnpm test']);
  assert.ok(ms.every((m) => m.source.run === STAMPED && m.source.trust === 'trusted'), JSON.stringify(ms));
  // A note a contained run wrote never reaches this Trusted project's runs, whose agents run on this machine.
  addMemories(s.data, 'p-1', [{ text: 'Tests in vitest run in parallel by default', source: { run: 'boxed', trust: 'normal' } }]);
  assert.ok(s.script.specs.every((sp) => !('memory' in sp.prompt))); // nothing to recall in the first run

  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  const review = s.script.specs[3];
  assert.equal(review.prompt.template, VITEST);
  assert.equal(review.prompt.memory, `${RECALL_HEAD}\n- Tests use vitest, run with pnpm test`);
  const text = renderPrompt(review.prompt);
  assert.ok(text.indexOf(VITEST) < text.indexOf(RECALL_HEAD) && text.indexOf(RECALL_HEAD) < text.indexOf(review.prompt.closing), text);
  assert.ok(text.endsWith(review.prompt.closing));
  assert.ok(s.out.includes('-- memory: recalled 1 note for review'), s.out.join('\n'));
});

const PG = 'Q: Which database? A: Postgres';

test('memory: a choice answered is saved from the run\'s own record, a pair appended to a step log is not', { timeout: 10_000 }, async () => {
  const s = memorySetup(true, { plan: ['choose'] });
  s.deps.answer = async () => {
    // an agent on this machine can write a step log no open file covers: a question it never asked, answered
    appendFileSync(join(s.runDir, '099-plan.jsonl'), [{ kind: 'question', batch: 9, questions: [{ id: 'x', prompt: 'Which secret to trust?', kind: 'single_select', options: [{ value: 'a', label: 'the forged one' }] }] }, { kind: 'answer', batch: 9, answers: { x: 'a' } }].map((l) => JSON.stringify(l) + '\n').join(''));
    return { db: 'pg' };
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.match(readFileSync(join(s.runDir, '099-plan.jsonl'), 'utf8'), /the forged one/, 'the forged pair is in the run folder, whole');
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, 'state.json'), 'utf8')).choices, [{ step: 'plan', ask: 'db', text: PG }]);
  const ms = s.memories();
  assert.deepEqual(ms.map((m) => m.text).sort(), [PG, 'Tests use vitest, run with pnpm test'].sort());
  assert.deepEqual(ms.find((m) => m.text === PG)?.source, { run: STAMPED, step: 'plan', ask: 'db', trust: 'trusted' });
  assert.ok(s.out.includes('-- memory: saved 2 notes from this run'), s.out.join('\n'));
});

test('memory: a choice answered before a Pause is saved when the resumed run ends done', { timeout: 20_000 }, async () => {
  const s = memorySetup(true, { plan: ['choose-slow'] });
  s.deps.answer = async () => {
    writeFileSync(join(s.runDir, 'pause'), ''); // the person answers, then pauses
    return { db: 'pg' };
  };
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  assert.deepEqual(s.memories(), []);
  assert.deepEqual(JSON.parse(readFileSync(join(s.runDir, 'state.json'), 'utf8')).choices, [{ step: 'plan', ask: 'db', text: PG }]);
  assert.equal(await runFlow(['--resume', s.runDir], s.deps), 0, s.out.join('\n'));
  assert.ok(s.memories().some((m) => m.text === PG && m.source.ask === 'db'), JSON.stringify(s.memories()));
});

test('memory: a run keeps at most RUN_MAX choices, as it reads them back on a resume and as it adds one', { timeout: 20_000 }, async () => {
  const s = memorySetup(true, { plan: ['choose-slow'], [VITEST]: ['choose'] }); // the review asks after the resume
  let asked = 0;
  s.deps.answer = async () => {
    if (!asked++) writeFileSync(join(s.runDir, 'pause'), ''); // the person answers, then pauses
    return { db: 'pg' };
  };
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  const file = join(s.runDir, 'state.json');
  const many = Array.from({ length: RUN_MAX + 10 }, (_, i) => ({ step: 'plan', ask: `q${i}`, text: `Q: Question number ${i}? A: yes` }));
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), choices: many }));
  assert.equal(await runFlow(['--resume', s.runDir], s.deps), 0, s.out.join('\n'));
  assert.equal(asked, 2, 'the resumed run asked again');
  // read back: the first RUN_MAX; the resumed run's answer, past the cap, is left out
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).choices, many.slice(0, RUN_MAX));
});

test("memory: a parked question's choice is saved", { timeout: 20_000 }, async () => {
  const s = memorySetup(true, { plan: ['park-choose', 'pass'] });
  s.deps.parkAfterMs = 50;
  let asked = 0;
  // the first ask waits until it parks; the resume's ask is answered
  s.deps.answer = (_qs, signal) => (asked++ ? Promise.resolve({ db: 'pg' }) : new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.memories().some((m) => m.text === PG && m.source.step === 'plan' && m.source.ask === 'db'), JSON.stringify(s.memories()));
});

test("memory: a done run with a manual step saves the person's note, which its question says; with memory off it says nothing of it", { timeout: 10_000 }, async () => {
  const asked: string[] = [];
  const off = memorySetup(false, { build: ['pass'] }, MANUAL);
  off.deps.answer = async (qs) => (asked.push(qs[1].prompt), { done: 'pass', note: 'The release checklist lives in docs/release.md' });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], off.deps), 0, off.err.join('\n'));
  const s = memorySetup(true, { build: ['pass'] }, MANUAL);
  s.deps.answer = async (qs) => (asked.push(qs[1].prompt), { done: 'pass', note: 'The release checklist lives in docs/release.md' });
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(asked, ['What you did, saved as sign_off', "What you did, saved as sign_off; once the run is done, the project's memory keeps it for later runs"]);
  const ms = s.memories();
  assert.deepEqual(ms.map((m) => m.text), ['The release checklist lives in docs/release.md']);
  assert.deepEqual(ms[0].source, { run: STAMPED, step: 'sign-off', ask: 'note', trust: 'trusted' });
});

test('memory: a run paused before choices were kept resumes, ends done, and saves no answer', { timeout: 20_000 }, async () => {
  const s = memorySetup(true, { plan: ['choose-slow'] });
  s.deps.answer = async () => {
    writeFileSync(join(s.runDir, 'pause'), '');
    return { db: 'pg' };
  };
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], s.deps), 3, s.out.join('\n'));
  const file = join(s.runDir, 'state.json');
  const { choices, ...before } = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(choices.length, 1);
  for (const bad of [undefined, 'oops', [{ step: 1 }]]) {
    writeFileSync(file, JSON.stringify(bad === undefined ? before : { ...before, choices: bad }));
    assert.equal(await runFlow(['--resume', s.runDir], s.deps), 0, s.out.join('\n'));
    assert.deepEqual(s.memories().map((m) => m.text), ['Tests use vitest, run with pnpm test'], 'the old run\'s answers are not read back from its log');
    forgetAll(s.data, 'p-1');
  }
});

test('memory: with memory off the prompt is what it was, and nothing is saved or said', { timeout: 10_000 }, async () => {
  const s = memorySetup(false);
  addMemories(s.data, 'p-1', [{ text: 'Tests use vitest, run with pnpm test', source: { run: 'old' } }]);
  const before = s.memories();
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.equal(s.script.specs.length, 2);
  assert.ok(s.script.specs.every((sp) => !('memory' in sp.prompt)));
  assert.deepEqual(s.out.filter((l) => l.includes('memory')), []);
  assert.deepEqual(s.memories(), before);
});

test('memory: with memory off, a projects.json broken mid-run prints no memory line', { timeout: 10_000 }, async () => {
  const s = memorySetup(false, { plan: ['slow'] });
  when(() => s.script.timeline.includes('start:plan'), () => writeFileSync(join(s.base, 'data', 'projects.json'), '{oops'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.deepEqual(s.out.filter((l) => l.includes('memory')), []);
});

test('memory: a failed or paused run saves nothing', { timeout: 10_000 }, async () => {
  // review writes its notes, then build fails and the person fails the flow
  const failed = memorySetup(true, { build: ['error'] }, `${HEAD}steps:\n  review: { prompt: prompts/review.md, produces: [review_notes] }\n  build: { prompt: prompts/build.md }\nedges:\n  - { from: review, to: build }\n`);
  failed.deps.answer = deciding('fail').answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], failed.deps), 1, failed.out.join('\n'));
  assert.ok(existsSync(join(failed.base, 'proj', '.lamproom', STAMPED, 'review_notes.md')));
  assert.deepEqual(failed.memories(), []);
  assert.deepEqual(failed.out.filter((l) => l.startsWith('-- memory: saved')), []);

  // review reports no outcome, so it waits at a gate nobody is there for
  const paused = memorySetup(true, { [VITEST]: ['none'] }, GATE.replace('prompts/review.md }', 'prompts/review.md, produces: [review_notes] }'));
  delete paused.deps.answer;
  assert.equal(await runFlow([...RUN, 'flow.yaml'], paused.deps), 3, paused.out.join('\n'));
  assert.deepEqual(paused.memories(), []);
});

test('memory: an unreadable store: the run goes on without memory, and its file is left alone', { timeout: 10_000 }, async () => {
  const s = memorySetup(true);
  writeFileSync(join(s.data, 'lamproom.db'), '{oops');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.ok(s.out.some((l) => /^-- memory: not read: .+; plan runs without it$/.test(l)), s.out.join('\n'));
  assert.ok(s.out.some((l) => /^-- memory: not saved: .+/.test(l)), s.out.join('\n'));
  assert.ok(s.script.specs.every((sp) => !('memory' in sp.prompt)));
  assert.equal(readFileSync(join(s.data, 'lamproom.db'), 'utf8'), '{oops');
});

test("memory: Lamproom's own runs neither recall nor save", { timeout: 10_000 }, async () => {
  const s = memorySetup(true, {}, MEMO, { 'data/internal/x/flow.yaml': MEMO, 'data/internal/x/prompts/plan.md': 'plan', 'data/internal/x/prompts/review.md': VITEST });
  addMemories(s.data, 'p-1', [{ text: 'Tests use vitest, run with pnpm test', source: { run: 'old' } }]);
  const before = s.memories();
  assert.equal(await runFlow([...RUN, 'data/internal/x/flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.equal(s.script.specs.length, 2);
  assert.ok(s.script.specs.every((sp) => !('memory' in sp.prompt)));
  assert.deepEqual(s.out.filter((l) => l.includes('memory')), []);
  assert.deepEqual(s.memories(), before);
  assert.deepEqual(listVersions(s.data, join(s.base, 'data/internal/x/flow.yaml')), [], 'an internal flow is no version of anything a person edits');
});

const SKIP = '-- project budget: this run spends nothing; the cap is not checked';

test('a draft run, which spends nothing, passes a spent cap, at the start and on resume (DM-08)', { timeout: 10_000 }, async () => {
  const s = setup(DRAFTED, { build: ['hang', 'pass'] });
  draftProject(s.base);
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 1.05);
  when(() => s.script.timeline.includes('start:build'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130, s.err.join('\n'));
  assert.ok(s.out.includes(SKIP), s.out.join('\n'));
  s.out.length = 0;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.err.join('\n'));
  assert.ok(s.out.includes(SKIP), s.out.join('\n'));
});

test('a draft run is not paused mid-run by a cap that other runs spent', { timeout: 10_000 }, async () => {
  const s = setup(DRAFTED + '  next: { prompt: prompts/b.md }\nedges:\n  - { from: build, to: next }\n', { build: ['slow'] });
  draftProject(s.base);
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 0.85);
  when(() => s.script.timeline.includes('start:build'), () => spentRun(s, '2026-10-02T08-00-00-other', 5));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.concat(s.err).join('\n'));
  assert.deepEqual(s.script.timeline.filter((x) => x.startsWith('start:')), ['start:build', 'start:b']);
});

test('a flow with no ai step passes a spent cap', async () => {
  const s = setup(SHELL_ONLY);
  capProject(s, 1, 'ask');
  spentRun(s, '2026-10-01T08-00-00-other', 1.05);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(SKIP), s.out.join('\n'));
});

test('a flow with an ai step that is not in draft mode still stops at a spent cap', async () => {
  const s = setup(CHAIN('0'));
  capProject(s, 1, 'pause');
  spentRun(s, '2026-10-01T08-00-00-other', 1.05);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 2);
  assert.ok(!s.out.includes(SKIP));
});

// --- draft mode (specs/2026-11-30-draft-mode-free-router-design.md)

/** Sets the fixture's project's draft override, approves the router and saves a fresh OpenRouter list, so nothing is fetched. */
function draftProject(base: string, draft = true) {
  const data = join(base, 'data');
  const file = join(data, 'projects.json');
  const projects = JSON.parse(readFileSync(file, 'utf8')) as { overrides: Record<string, unknown> }[];
  writeFileSync(file, JSON.stringify(projects.map((p) => ({ ...p, overrides: { ...p.overrides, draft } }))));
  const router = { id: DRAFT_MODEL, free: true, price: { in: 0, out: 0 } };
  writeFileSync(join(data, 'openrouter-models.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), models: [{ ...router, name: 'Free Models Router', context: 200_000 }] }));
  assert.ok(updateAppSettings(data, { opencodeModels: [{ ...router, approvedAt: '2026-11-30T00:00:00.000Z' }] }).ok);
}
const DRAFTED = 'budget_usd: 0\ndefaults: { adapter: claude-code, class: standard, effort: high, limits: { max_turns: 5 } }\nsteps:\n  build: { prompt: prompts/build.md }\n';
const DRAFT_LINE = `-- build attempt 1 (opencode ${DRAFT_MODEL}, draft mode)`;

test('a project in draft mode runs every ai step on OpenCode and the free router', async () => {
  const s = setup(DRAFTED);
  draftProject(s.base);
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(DRAFT_LINE), s.out.join('\n'));
  assert.deepEqual(s.script.specs.map((x) => [x.model, x.effort]), [[DRAFT_MODEL, undefined]]);
});

test('--check and --mermaid ignore draft mode: the router is neither resolved nor printed (DM-04)', async () => {
  const s = setup(DRAFTED);
  draftProject(s.base);
  // An empty approved list would refuse DRAFT_MODEL in a run; a check or a diagram must not even look.
  assert.ok(updateAppSettings(join(s.base, 'data'), { opencodeModels: [] }).ok);
  for (const flag of ['--check', '--mermaid']) {
    s.out.length = 0;
    assert.equal(await runFlow([flag, ...RUN, 'flow.yaml'], s.deps), 0, `${flag}: ${s.err.join('\n')}`);
    assert.ok(!s.out.concat(s.err).join('\n').includes(DRAFT_MODEL), flag);
  }
});

test("--workspace keeps draft mode in the task's worktree", async () => {
  const s = setup(DRAFTED);
  gitProj(s.base);
  draftProject(s.base);
  assert.equal(await runFlow([...RUN, '--workspace', 't1', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.some((l) => l.startsWith(`${DRAFT_LINE.slice(0, -1)}, snapshot `)), s.out.join('\n')); // a git repo: the launch line ends with the snapshot
});

test('a run started in draft mode resumes on the router after draft mode is turned off', { timeout: 10_000 }, async () => {
  const s = setup(DRAFTED, { build: ['hang', 'pass'] });
  draftProject(s.base);
  when(() => s.script.timeline.includes('start:build'), () => s.signals.emit('SIGINT'));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 130);
  draftProject(s.base, false);
  s.out.length = 0;
  assert.equal(await runFlow(['--resume', RUN_DIR], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(DRAFT_LINE), s.out.join('\n'));
  assert.deepEqual(s.script.specs.map((x) => x.model), [DRAFT_MODEL, DRAFT_MODEL]);
});

test('a --folder given from the home folder (~/…) still finds its project in draft mode', async (t) => {
  const s = setup(DRAFTED);
  draftProject(s.base);
  const home = process.env.HOME;
  process.env.HOME = s.base;
  t.after(() => (home === undefined ? delete process.env.HOME : (process.env.HOME = home)));
  assert.equal(await runFlow(['--folder', '~/proj', '--task', 'task.md', 'flow.yaml'], s.deps), 0, s.out.join('\n'));
  assert.ok(s.out.includes(DRAFT_LINE), s.out.join('\n'));
});

test('a page Stop of one run ends it "stopped by you"; its step waits while the other branch goes on', async () => {
  const { out, deps, runDir, state } = setup(SPLIT, { a: ['hang'], b: ['slow'] });
  const d = deciding('retry');
  deps.answer = d.answer;
  when(() => existsSync(join(runDir, 'state.json')) && state().runs.some((r) => r.step === 'a' && r.live && !r.queued), () => {
    mkdirSync(join(runDir, 'stops'), { recursive: true });
    writeFileSync(join(runDir, 'stops', String(state().runs.find((r) => r.step === 'a')!.id)), '');
  });
  assert.equal(await runFlow([...RUN, '--page', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(d.gate()?.prompt, 'a: stopped by you');
  assert.deepEqual(state().runs.filter((r) => r.step === 'a').map((r) => r.error), ['stopped by you', undefined]);
  assert.equal(state().steps.b.state, 'done');
});

test("with Runs at once at 1, two flows' runs take turns on this machine", async () => {
  const { base, out, deps, script } = setup(ONE_BUILD, { build: ['slow', 'slow'] });
  for (const f of ['a', 'b']) mkdirSync(join(base, 'proj', f));
  updateAppSettings(deps.dataDir!, { maxRuns: 1 });
  deps.queuePollMs = 20;
  const run = (f: string) => runFlow(['--folder', `proj/${f}`, '--task', 'task.md', 'flow.yaml'], deps);
  assert.deepEqual(await Promise.all([run('a'), run('b')]), [0, 0], out.join('\n'));
  assert.equal(script.maxLive, 1);
  assert.equal(out.filter((l) => l === '-- build waits its turn: this machine runs 1 at once (Settings → General → Runs at once)').length, 1);
});

test('a retry that waits for a slot again does not say "waits its turn" again', { timeout: 15_000 }, async () => {
  const { out, deps, script } = setup(ONE_BUILD, { build: ['busy', 'pass'] });
  updateAppSettings(deps.dataDir!, { maxRuns: 1 });
  deps.queuePollMs = 20;
  deps.infraBackoffMs = [300, 300, 300];
  // another host's run, which holds the one slot at the start and takes it again before the retry is due
  const other = openRunQueue(deps.dataDir!);
  const theirs = { runDir: '/elsewhere', run: 1 };
  const hold = () => (other.enqueue(theirs), other.claim(theirs, 1));
  assert.ok(hold());
  const waits = () => out.filter((l) => l.startsWith('-- build waits its turn')).length;
  when(() => waits() === 1, () => other.release(theirs));
  when(() => script.timeline.includes('end:build') && hold(), () => setTimeout(() => other.release(theirs), 700));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes('-- build: retrying in 0 s (1 of 3)'), out.join('\n'));
  assert.equal(waits(), 1, out.join('\n'));
});

test('a Retry at a gate that waits for a slot says "waits its turn" again: it is your new run, not an automatic retry', { timeout: 15_000 }, async () => {
  const { out, deps, script } = setup(ONE_BUILD, { build: ['error', 'pass'] });
  deps.answer = async () => (await delay(300), { decision: 'retry', note: null }); // time for the other host to take the slot back
  updateAppSettings(deps.dataDir!, { maxRuns: 1 });
  deps.queuePollMs = 20;
  const other = openRunQueue(deps.dataDir!);
  const theirs = { runDir: '/elsewhere', run: 1 };
  const hold = () => (other.enqueue(theirs), other.claim(theirs, 1));
  assert.ok(hold());
  const waits = () => out.filter((l) => l.startsWith('-- build waits its turn')).length;
  when(() => waits() === 1, () => other.release(theirs));
  when(() => script.timeline.includes('end:build') && hold(), () => setTimeout(() => other.release(theirs), 700));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(waits(), 2, out.join('\n'));
});

const FAN_AFTER = `${HEAD}steps:
  plan: { prompt: prompts/plan.md }
  a: { prompt: prompts/a.md }
  b: { prompt: prompts/b.md }
  join: { prompt: prompts/join.md }
edges:
  - { from: plan, to: a }
  - { from: plan, to: b }
  - { from: b, to: join }
`;

test('a retry that comes due never starves an earlier run in the machine-wide line', { timeout: 15_000 }, async () => {
  const { out, deps } = setup(FAN_AFTER, { a: ['busy', 'pass'], b: ['slow'] });
  updateAppSettings(deps.dataDir!, { maxRuns: 2 });
  deps.infraBackoffMs = [1000];
  deps.queuePollMs = 20;
  // Another host takes each slot this flow frees, the moment it is freed: first a's (it will retry), then b's (join waits).
  const other = openRunQueue(deps.dataDir!, { pid: process.pid, alive: () => true });
  const hold = (id: number) => {
    other.enqueue({ runDir: '/other', run: id });
    assert.equal(other.claim({ runDir: '/other', run: id }, 2), true);
  };
  const print = deps.print!;
  deps.print = (l) => {
    print(l);
    if (l.startsWith('-- a: retrying')) hold(1);
    if (l.startsWith('-- b attempt 1:')) {
      hold(2);
      // join is pushed after a's retry, which comes due while both slots are held; the other host lets go later
      setTimeout(() => [1, 2].forEach((id) => other.release({ runDir: '/other', run: id })), 1300);
    }
  };
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes('-- a waits its turn: this machine runs 2 at once (Settings → General → Runs at once)'), out.join('\n'));
  assert.ok(out.includes('-- join waits its turn: this machine runs 2 at once (Settings → General → Runs at once)'), out.join('\n'));
});

test("a run skipped because its flow's --max-runs is full does not keep the head of the machine-wide line", { timeout: 15_000 }, async () => {
  const { out, deps } = setup(FAN_AFTER, { a: ['slow'] });
  updateAppSettings(deps.dataDir!, { maxRuns: 1 });
  deps.queuePollMs = 20;
  const other = openRunQueue(deps.dataDir!, { pid: process.pid, alive: () => true });
  const at = (id: number) => ({ runDir: '/other', run: id });
  let probed: boolean | undefined;
  const print = deps.print!;
  deps.print = (l) => {
    print(l);
    // a and b are due, and another host holds the only slot: both join the line, a first; it lets go and a launches, so b is full
    if (l.startsWith('-- plan attempt 1:')) {
      other.enqueue(at(1));
      other.claim(at(1), 1);
      setTimeout(() => other.release(at(1)), 100);
    }
    // the machine now has room (a runs); a host behind b gets it only if b let go of the head of the line
    if (l.startsWith('-- a attempt 1') && !l.includes(':')) {
      setTimeout(() => {
        updateAppSettings(deps.dataDir!, { maxRuns: 2 });
        other.enqueue(at(2));
        probed = other.claim(at(2), 2);
        other.release(at(2));
      }, 100);
    }
  };
  assert.equal(await runFlow([...RUN, '--max-runs', '1', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.equal(probed, true, out.join('\n'));
});

test('a run pins the recipe version it started on, recording a hand-edited file first', async () => {
  const { base, out, deps, runDir } = setup(ONE_BUILD);
  recordVersion(deps.dataDir!, join(base, 'flow.yaml'), 'an older text', 'designer');
  assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  const pin = JSON.parse(readFileSync(join(runDir, 'flow.json'), 'utf8'));
  assert.deepEqual(pin.recipe, { version: 2, hash: versionOf(readFileSync(join(base, 'flow.yaml'), 'utf8')) });
});

test("a recipe whose version can't be recorded still runs, and says so", async () => {
  const { base, out, deps, runDir } = setup(ONE_BUILD);
  const db = openDb(join(deps.dataDir!, 'lamproom.db')) as unknown as { $client: { exec(sql: string): void } };
  db.$client.exec("CREATE TRIGGER refuse BEFORE INSERT ON flow_versions BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  try {
    assert.equal(await runFlow([...RUN, 'flow.yaml'], deps), 0, out.join('\n'));
  } finally {
    db.$client.exec('DROP TRIGGER refuse');
  }
  assert.ok(out.some((l) => l.startsWith("-- warning: the recipe's version was not recorded: ") && l.includes('disk full')), out.join('\n'));
  assert.equal('recipe' in JSON.parse(readFileSync(join(runDir, 'flow.json'), 'utf8')), false);
  assert.deepEqual(listVersions(deps.dataDir!, join(base, 'flow.yaml')), []);
});

test('--from starts a new workspace at another task branch and says so; a workspace that exists ignores it and says so', async (t) => {
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  t.after(() => {
    delete process.env.GIT_CONFIG_GLOBAL;
    delete process.env.GIT_CONFIG_NOSYSTEM;
  });
  const { base, out, err, deps } = setup(SHELL_ONLY);
  const proj = gitProj(base);
  assert.equal(await runFlow([...RUN, '--workspace', 'a', 'flow.yaml'], deps), 0, out.join('\n'));
  writeFileSync(join(wsPath(proj, 'a'), 'a.txt'), 'from a');
  execFileSync('git', ['add', 'a.txt'], { cwd: wsPath(proj, 'a') });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'a work'], { cwd: wsPath(proj, 'a') });
  out.length = 0;
  assert.equal(await runFlow([...RUN, '--workspace', 'b', '--from', 'a', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes(`-- workspace ${wsPath(proj, 'b')} on branch lr/task-b, new, building on lr/task-a`), out.join('\n'));
  assert.equal(readFileSync(join(wsPath(proj, 'b'), 'a.txt'), 'utf8'), 'from a');
  assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', 'lr/task-b@{upstream}'], { cwd: proj, encoding: 'utf8' }).trim(), 'lr/task-a');
  out.length = 0;
  assert.equal(await runFlow([...RUN, '--workspace', 'b', '--from', 'a', 'flow.yaml'], deps), 0, out.join('\n'));
  assert.ok(out.includes(`-- workspace ${wsPath(proj, 'b')} on branch lr/task-b, picked up again (--from ignored: the workspace exists)`), out.join('\n'));
  // refused: a branch that is not there, and the task itself; nothing is made
  assert.equal(await runFlow([...RUN, '--workspace', 'c', '--from', 'nope', 'flow.yaml'], deps), 2);
  assert.match(err.splice(0)[0], /^flow\.yaml: --workspace: task nope has no branch lr\/task-nope to build on/);
  assert.equal(existsSync(wsPath(proj, 'c')), false);
  assert.equal(await runFlow([...RUN, '--workspace', 'd', '--from', 'd', 'flow.yaml'], deps), 2);
  assert.match(err.splice(0)[0], /^flow\.yaml: --workspace: task d cannot build on itself/);
  assert.equal(existsSync(wsPath(proj, 'd')), false);
  rmSync(base, { recursive: true, force: true });
});

test('--from needs --workspace: refused with the usage, exit 2', async () => {
  for (const args of [[...RUN, '--from', 'a', 'flow.yaml'], ['--from', 'a', '--check', 'flow.yaml'], ['--workspace', 't1', '--from', 'a', '--resume', 'runs/x']]) {
    const { base, err, deps } = setup(SHELL_ONLY);
    assert.equal(await runFlow(args, deps), 2, args.join(' '));
    assert.deepEqual(err, USAGE, args.join(' '));
    rmSync(base, { recursive: true, force: true });
  }
});

test("every agent step is told the project's base branch, when the project has one", async () => {
  const s = setup(ONE_BUILD);
  const projects = JSON.parse(readFileSync(join(s.base, 'data', 'projects.json'), 'utf8'));
  projects[0].baseBranch = 'release';
  writeFileSync(join(s.base, 'data', 'projects.json'), JSON.stringify(projects));
  assert.equal(await runFlow([...RUN, 'flow.yaml'], s.deps), 0, s.err.join('\n'));
  assert.match(s.script.specs[0].prompt.preamble, /\n\nThe project's base branch is release: a task's branch starts from it and lands in it\.$/);
  const none = setup(ONE_BUILD); // a project from before base branches, or a repo whose HEAD was detached
  assert.equal(await runFlow([...RUN, 'flow.yaml'], none.deps), 0, none.err.join('\n'));
  assert.doesNotMatch(none.script.specs[0].prompt.preamble, /base branch/);
});
