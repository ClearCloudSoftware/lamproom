import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { askBroker, SHIM_ENTRY } from '@lamproom/ask-user';
import { startBroker } from '../src/ask/broker.ts';
import { dockerExecHost, hostExecHost, openRunProxy } from '@lamproom/adapters';
import { fingerprint, ZERO_USAGE } from '@lamproom/core';
import type { AgentProvider, AskReply, ExecHost, NormalizedEvent, Question, RunCommand, RunResult, RunSpec } from '@lamproom/core';
import type { Choice } from '../src/memory.ts';
import { configFromObject } from '../src/config.ts';
import type { RunConfig } from '../src/config.ts';
import { appStepCommand, artifactPath, execAi, execManual, isTransient, execShell, LAMPROOM_CODE, OUTPUT_LOGGED, OUTPUT_TAIL, processStart, resumePrompt, answersText, shellEnv } from '../src/flow-exec.ts';
import type { ExecContext } from '../src/flow-exec.ts';
import { APP_CHECK, loadFlow } from '../src/flow-config.ts';
import { q } from '../src/knowledge.ts';
import { sandboxFor } from '../src/flow-run.ts';
import { opencodeConfigFor } from '../src/models.ts';
import { DRAFT_MODEL } from '../src/settings.ts';

const RUN: RunCommand = { type: 'run', run: 7, step: 'check', attempt: 1, inputs: [] };
const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `lr-${name}-`))); // macOS's temp folder is a link

/** Temp folder, artifacts and log folders, and a context for steps. */
function stepSetup(ctx: Partial<ExecContext> = {}) {
  const folder = tmp('folder');
  const full: ExecContext = {
    artifactsDir: tmp('art'),
    logDir: tmp('log'),
    show: () => {},
    now: () => new Date(2026, 9, 19, 9, 5, 7),
    makeProvider: () => assert.fail('no agent expected'),
    answer: async () => assert.fail('no question expected'),
    onInterrupt: () => {},
    ...ctx,
  };
  return { folder, ctx: full, artifact: (type: string) => readFileSync(artifactPath(full.artifactsDir, type), 'utf8') };
}

/** Resolves once `done()` holds, or fails saying `what` after 2 s: under load, a process takes a while to start or end. */
async function waitFor(done: () => boolean, what: string) {
  for (const until = Date.now() + 2000; !done(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > until) assert.fail(what);
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** Runs `command` as the check step, which writes check_output. */
function check(command: string) {
  const s = stepSetup();
  return { ...s, run: execShell(command, s.folder, RUN, ['check_output'], s.ctx) };
}

test('a check that exits 0 passes, with its output in its artifact', async () => {
  const { run, artifact } = check('echo all good');
  assert.deepEqual(await run.ended, { costUsd: 0, outcome: 'pass' });
  assert.equal(artifact('check_output'), 'all good\n');
});

test("a shell step's mounts reach its sandbox, and none are asked for when it has none", async () => {
  const calls: (string[] | undefined)[] = [];
  const s = stepSetup({ sandbox: (o) => (calls.push(o.mounts), hostExecHost) });
  await execShell('true', s.folder, RUN, [], s.ctx).ended;
  await execShell('true', s.folder, RUN, [], s.ctx, LAMPROOM_CODE).ended;
  assert.deepEqual(calls, [[], LAMPROOM_CODE]);
});

test("an app step names app-check by its path in the box when one maps Lamproom's code, and by its host path when none does", () => {
  const arg = Buffer.from('{"command":"x","paths":["/"]}').toString('base64url');
  const app = { kind: 'shell' as const, command: `node ${q(APP_CHECK)} ${q(arg)}`, timeoutMinutes: 30, app: true as const, appArg: arg };
  const inBox = (p: string) => `/lamproom${p.slice(APP_CHECK.indexOf('/packages'))}`;
  assert.equal(appStepCommand(app, undefined), app.command);
  assert.equal(appStepCommand(app, hostExecHost), app.command, 'a box with no mapPath mounts the code at its host path (docker)');
  assert.equal(appStepCommand(app, { ...hostExecHost, mapPath: inBox }), `node ${q(inBox(APP_CHECK))} ${q(arg)}`);
  // a run resumed from another checkout: the pinned command names the old runner, and the current one runs
  const old = { ...app, command: `node ${q('/old/checkout/packages/cli/src/app-check.ts')} ${q(arg)}` };
  assert.equal(appStepCommand(old, undefined), app.command);
  assert.equal(appStepCommand(old, { ...hostExecHost, mapPath: inBox }), `node ${q(inBox(APP_CHECK))} ${q(arg)}`);
  // a step that is not an app step, or the skip command, is never touched
  const echo = { kind: 'shell' as const, command: "echo 'no app: in .lamproom.yaml; not run'", timeoutMinutes: 30 };
  assert.equal(appStepCommand(echo, { ...hostExecHost, mapPath: inBox }), echo.command);
});

test('an app step runs app-check on this machine when no box runs it, and its report is the output', { skip: process.platform === 'win32' }, async () => {
  const folder = tmp('app');
  writeFileSync(join(folder, '.lamproom.yaml'), `app: { command: "node -e \\"require('http').createServer((q, r) => r.end('<title>ok</title>')).listen(process.env.PORT)\\"" }\n`);
  const base = tmp('flow');
  writeFileSync(join(base, 'flow.yaml'), 'budget_usd: 0\nsteps:\n  run_app: { app: true, produces: [app_output] }\n');
  writeFileSync(join(base, 'task.md'), 'x');
  const loaded = loadFlow('flow.yaml', base, { folder, task: 'task.md' });
  assert.ok(loaded.ok, JSON.stringify(loaded));
  const step = loaded.config.steps.run_app;
  assert.ok(step.kind === 'shell' && step.app);
  const s = stepSetup();
  // as if resumed from another checkout: the pinned command names a runner that is gone, and this checkout's runs
  assert.deepEqual(await execShell(appStepCommand({ ...step, command: `node ${q('/gone/checkout/app-check.ts')} ${q(step.appArg!)}` }, undefined), folder, { ...RUN, step: 'run_app' }, ['app_output'], s.ctx, step.app ? LAMPROOM_CODE : []).ended, { costUsd: 0, outcome: 'pass' });
  assert.match(s.artifact('app_output'), /\| \/ \| 200 \| \d+ \| ok \|/);
});

test('a failing check fails with a fingerprint of its output', async () => {
  assert.deepEqual(await check('echo boom; exit 1').run.ended, { costUsd: 0, outcome: 'fail', fingerprint: fingerprint('boom\n') });
});

test('a quiet failing check has no fingerprint, so it never counts as stuck', async () => {
  assert.deepEqual(await check('exit 1').run.ended, { costUsd: 0, outcome: 'fail' });
});

test('only the last OUTPUT_TAIL characters of a long output are kept', async () => {
  const { run, artifact } = check('printf HEAD; yes a | head -c 30000; printf TAIL');
  await run.ended;
  assert.equal(artifact('check_output'), `HEAD${'a\n'.repeat(15000)}TAIL`.slice(-OUTPUT_TAIL));
});

test('a check that deletes the artifacts folder, as git clean -fdx does, still gets its output saved', async () => {
  const { run, artifact } = check('rm -rf "$LAMPROOM_ARTIFACTS"; echo cleaned');
  assert.deepEqual(await run.ended, { costUsd: 0, outcome: 'pass' });
  assert.equal(artifact('check_output'), 'cleaned\n');
});

test('a check ends when its shell exits, and a background command it left is stopped', async () => {
  const { run, artifact, folder } = check('sleep 5 & echo $! > bg.pid; echo started');
  const at = Date.now();
  assert.deepEqual(await run.ended, { costUsd: 0, outcome: 'pass' });
  assert.ok(Date.now() - at < 2000, `took ${Date.now() - at} ms`);
  assert.equal(artifact('check_output'), 'started\n');
  const pid = Number(readFileSync(join(folder, 'bg.pid'), 'utf8'));
  await waitFor(() => !alive(pid), 'the background sleep is still running');
});

test('a background command that redirected its output is stopped too', async () => {
  const { run, folder } = check('sleep 5 > /dev/null 2>&1 & echo $! > bg.pid; echo started');
  assert.deepEqual(await run.ended, { costUsd: 0, outcome: 'pass' });
  const pid = Number(readFileSync(join(folder, 'bg.pid'), 'utf8'));
  await waitFor(() => !alive(pid), 'the background sleep is still running');
});

test('what a check left running that ignores SIGTERM ends with a host that exits at once', { skip: process.platform === 'win32' && 'needs sh, trap and process groups', timeout: 15_000 }, async () => {
  const folder = tmp('folder');
  const src = resolve(import.meta.dirname, '../src/flow-exec.ts');
  // A host of its own: it runs the check and exits the moment the check ends, inside the grace before a SIGKILL.
  const host = `
    import { execShell } from ${JSON.stringify(src)};
    const ctx = { artifactsDir: ${JSON.stringify(tmp('art'))}, logDir: ${JSON.stringify(tmp('log'))}, show() {}, now: () => new Date(), makeProvider() {}, answer: async () => {}, onInterrupt() {} };
    const r = execShell("(trap '' TERM; exec sleep 30) & echo $! > bg.pid", ${JSON.stringify(folder)}, { type: 'run', run: 1, step: 'check', attempt: 1, inputs: [] }, [], ctx);
    await r.ended;
    process.exit(0);
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', host], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const pid = Number(readFileSync(join(folder, 'bg.pid'), 'utf8'));
  await waitFor(() => !alive(pid), 'the leftover that ignores SIGTERM is still running');
});

test('a shell that cannot run its command, or dies by a signal, is a setup failure, not a fail', async () => {
  assert.deepEqual(await check('no-such-command-here').run.ended, { costUsd: 0, error: 'exit code 127: command not found' });
  assert.deepEqual(await check('kill -9 $$').run.ended, { costUsd: 0, error: 'killed by SIGKILL' });
});

test('a child killed by SIGKILL is a setup failure too: the shell, or a container, hands it on as exit 137', async () => {
  const killed = { costUsd: 0, error: 'exit code 137: killed by SIGKILL, out of memory most likely' };
  assert.deepEqual(await check('true; sh -c "kill -9 \\$\\$"').run.ended, killed);
  const s = stepSetup({ sandbox: () => hostExecHost });
  assert.deepEqual(await execShell('exit 137', s.folder, RUN, [], s.ctx).ended, killed);
  assert.deepEqual(await check('exit 139').run.ended, { costUsd: 0, outcome: 'fail' }, 'a crash is the check failing');
  const capped = stepSetup({ sandbox: () => ({ ...hostExecHost, profile: { tier: 'container', egressAllow: [], limits: { memoryMb: 512 } } }) });
  assert.deepEqual(await execShell('exit 137', capped.folder, RUN, [], capped.ctx).ended, {
    costUsd: 0,
    error: "exit code 137: killed by SIGKILL, out of memory most likely (the sandbox's limit is 512 MB; see .lamproom.yaml)",
  });
});

test("exit 125 is the sandbox failing to start the check; on the host it is the check's own fail", async () => {
  assert.deepEqual(await check('exit 125').run.ended, { costUsd: 0, outcome: 'fail' });
  const s = stepSetup({ sandbox: () => hostExecHost });
  assert.deepEqual(await execShell('exit 125', s.folder, RUN, [], s.ctx).ended, { costUsd: 0, error: 'exit code 125: the sandbox could not start the command' });
});

test('a check says its last line of output, and its log keeps the tail, with or without produces', async () => {
  const shown: string[] = [];
  const s = stepSetup({ show: (l) => shown.push(l) });
  await execShell('echo one; echo "  two  "; echo', s.folder, RUN, [], s.ctx).ended;
  assert.deepEqual(shown, ['-- check: last output: two']);
  const result = JSON.parse(readFileSync(join(s.ctx.logDir, '007-check.jsonl'), 'utf8').trim().split('\n').at(-1)!);
  assert.equal(result.output, 'one\n  two  \n\n');
});

test('a stopped check keeps the output it had, and ends with the reason it was stopped for', async () => {
  const { run, artifact, folder } = check('echo partial; touch started; sleep 30');
  await waitFor(() => existsSync(join(folder, 'started')), 'the check never started');
  run.stop('timed out after 0.1 minutes');
  assert.deepEqual(await run.ended, { costUsd: 0, error: 'timed out after 0.1 minutes' });
  assert.equal(artifact('check_output'), 'partial\n');
});

test('a shell step names its missing inputs and reads a note from LAMPROOM_NOTE', async () => {
  const shown: string[] = [];
  const s = stepSetup({ show: (l) => shown.push(l) });
  await execShell('printf %s "$LAMPROOM_NOTE"', s.folder, { ...RUN, inputs: ['plan'], note: 'skip the slow tests' }, ['check_output'], s.ctx).ended;
  assert.deepEqual(shown.slice(0, 1), ['-- check: missing input plan; it runs without it']);
  assert.equal(s.artifact('check_output'), 'skip the slow tests');
});

test('a shell step finds the artifacts in LAMPROOM_ARTIFACTS', async () => {
  const { run, artifact, ctx } = check('echo "$LAMPROOM_ARTIFACTS"');
  await run.ended;
  assert.equal(artifact('check_output'), `${ctx.artifactsDir}\n`);
});

test("secrets are removed from a shell step's environment", async (t) => {
  process.env.FAKE_TOKEN = 'x';
  t.after(() => delete process.env.FAKE_TOKEN);
  const { run, artifact } = check('echo "${FAKE_TOKEN:-gone}"');
  await run.ended;
  assert.equal(artifact('check_output'), 'gone\n');
  assert.ok(shellEnv(process.env).removed.includes('FAKE_TOKEN'));
  assert.deepEqual(shellEnv({ PATH: '/bin', OPENAI_API_KEY: '1', gh_token: '2', DB_PASSWORD: '3', MY_SECRET: '4', KEYS: '5' }), {
    env: { PATH: '/bin', KEYS: '5' },
    removed: ['DB_PASSWORD', 'MY_SECRET', 'OPENAI_API_KEY', 'gh_token'],
  });
});

test('stop() ends a hanging check and the commands it started within 2 s', async () => {
  const { run } = check('test -n x && sleep 30');
  await new Promise((r) => setTimeout(r, 200)); // sh has started sleep
  const at = Date.now();
  run.stop();
  assert.deepEqual(await run.ended, { costUsd: 0, error: 'stopped' });
  assert.ok(Date.now() - at < 2000, `took ${Date.now() - at} ms`);
});

test('a manual step stopped before its answer arrives writes no note', async () => {
  let answer!: (a: Record<string, string>) => void;
  const { ctx, artifact } = stepSetup({ answer: () => new Promise((r) => (answer = r)) });
  const run = execManual({ kind: 'manual', instructions: 'Sign it off' }, RUN, ['sign_off'], ctx);
  run.stop();
  assert.deepEqual(await run.ended, { costUsd: 0, error: 'stopped' });
  answer({ done: 'pass', note: 'late' }); // the answer that raced the stop
  await new Promise((r) => setTimeout(r, 20));
  assert.throws(() => artifact('sign_off'), /ENOENT/);
});

test('a check that cannot start ends with an error, not an outcome', async () => {
  const s = stepSetup();
  const end = await execShell('true', join(s.folder, 'missing'), RUN, ['check_output'], s.ctx).ended;
  assert.deepEqual([end.costUsd, end.outcome, typeof end.error], [0, undefined, 'string']);
});

test('each shell run logs a start line, its process group and a result line', async () => {
  const s = stepSetup();
  await execShell('exit 3', s.folder, RUN, ['check_output'], s.ctx).ended;
  const lines = readFileSync(join(s.ctx.logDir, '007-check.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.kind), ['start', 'pid', 'result']);
  assert.deepEqual([lines[0].command, typeof lines[1].pid, lines[2].exitCode, lines[2].outcome], ['exit 3', 'number', 3, 'fail']);
});

test("a check's output reaches its run log as it arrives, before the check ends", { timeout: 10_000 }, async () => {
  const s = stepSetup();
  const run = execShell('echo one; sleep 1; echo two >&2', s.folder, RUN, [], s.ctx);
  const file = join(s.ctx.logDir, '007-check.jsonl');
  const outputs = () => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.kind === 'output').map((l) => l.text);
  await waitFor(() => outputs().includes('one\n'), 'the first line is not in the log while the check runs');
  await run.ended;
  assert.deepEqual(outputs(), ['one\n', 'two\n']);
});

test("a check's logged output stops at OUTPUT_LOGGED characters, with one line saying the rest was left out", { timeout: 20_000 }, async () => {
  const s = stepSetup();
  const run = execShell(`head -c ${OUTPUT_LOGGED + 500_000} /dev/zero | tr '\\0' a`, s.folder, RUN, [], s.ctx);
  await run.ended;
  const lines = readFileSync(join(s.ctx.logDir, '007-check.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const outputs = lines.filter((l) => l.kind === 'output').map((l) => l.text as string);
  assert.equal(outputs.slice(0, -1).join('').length, OUTPUT_LOGGED);
  assert.match(outputs.at(-1)!, /^-- the rest of the output is left out of this log/);
  assert.equal(lines.find((l) => l.kind === 'result').output.length, OUTPUT_TAIL, 'the result keeps its tail');
});

// --- agent steps

/** What the fake agent does: write some of its outputs and the set_outcome file, then end like this. */
interface Script { write?: string[]; reported?: object; outcome?: 'pass' | 'fail'; error?: string; exitCode?: number; throws?: string; events?: NormalizedEvent[] }

/** A provider whose run follows `script` and costs $0.10; `specs` records each spec it was launched with. */
function agent(script: Script = {}) {
  const specs: RunSpec[] = [];
  const provider: AgentProvider = {
    id: 'fake',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: (spec) => {
      specs.push(spec);
      for (const o of spec.prompt.outputs) if (script.write?.includes(o.type)) writeFileSync(o.path, 'done');
      const file = spec.tools?.find((x) => x.name === 'lamproom')?.env?.LAMPROOM_OUTCOME_FILE;
      if (script.reported && file) writeFileSync(file, JSON.stringify(script.reported));
      const result: RunResult = { usage: { ...ZERO_USAGE, costUsd: 0.1 }, exitCode: script.exitCode ?? 0 };
      if (script.outcome) result.outcome = script.outcome;
      if (script.error) result.error = script.error;
      async function* events(): AsyncGenerator<NormalizedEvent> {
        yield { type: 'assistant_text', text: 'hi' };
        yield* script.events ?? [];
        if (script.throws) throw new Error(script.throws);
      }
      return { sessionId: Promise.resolve('s-1'), pid: Promise.resolve(-1), events: events(), result: Promise.resolve(result), stop: () => {} };
    },
  };
  return { provider, specs };
}

/** A run config for `folder`, through lr-run-agent's own checks. */
function aiConfig(folder: string): RunConfig {
  writeFileSync(join(folder, 'task.md'), 'Build it.');
  const r = configFromObject({ adapter: 'claude-code', model: 'sonnet', folder: '.', prompt: 'task.md' }, folder);
  assert.ok(r.ok, JSON.stringify(r));
  return { yamlPath: join(folder, 'flow.yaml'), ...r.config };
}

const PLAN: RunCommand = { type: 'run', run: 7, step: 'plan', attempt: 1, inputs: [] };

/** Runs the plan step, which produces `plan`, with a fake agent following `script`. */
async function plan(script: Script, run: RunCommand = PLAN, before: (artifactsDir: string) => void = () => {}, ctx: Partial<ExecContext> = {}) {
  const { provider, specs } = agent(script);
  const shown: string[] = [];
  const s = stepSetup({ makeProvider: () => provider, show: (l) => shown.push(l), ...ctx });
  before(s.ctx.artifactsDir);
  const end = await execAi(aiConfig(s.folder), run, ['plan'], s.ctx).ended;
  return { end, spec: specs[0], shown, ...s };
}

test('an agent step launches with its inputs, outputs, note, write roots and outcome file', async () => {
  const run: RunCommand = { ...PLAN, attempt: 2, inputs: ['brief', 'notes'], note: 'shorter' };
  const { spec, shown, ctx } = await plan({ write: ['plan'] }, run, (dir) => writeFileSync(artifactPath(dir, 'brief'), 'the brief'));
  assert.deepEqual(spec.prompt.inputs, [{ type: 'brief', path: artifactPath(ctx.artifactsDir, 'brief') }]);
  assert.deepEqual(spec.prompt.outputs, [{ type: 'plan', path: artifactPath(ctx.artifactsDir, 'plan') }]);
  assert.equal(spec.prompt.preamble, "Build it.\n\nA person's note for this attempt: shorter\n\nMissing inputs (an earlier step did not write them): notes");
  assert.ok(shown.includes('-- plan: missing input notes; it runs without it'), JSON.stringify(shown));
  assert.equal(spec.guards?.writeRoots.at(-1), ctx.artifactsDir);
  const env = spec.tools?.find((x) => x.name === 'lamproom')?.env ?? {};
  assert.deepEqual(Object.keys(env).sort(), ['LAMPROOM_ASK_SOCKET', 'LAMPROOM_OUTCOME_FILE']);
  assert.equal(env.LAMPROOM_OUTCOME_FILE, join(ctx.logDir, '007-plan.outcome.json'));
  const noted = await plan({ write: ['plan'] }, { ...PLAN, note: 'shorter' });
  assert.ok(noted.spec.prompt.preamble.endsWith("\n\nA person's note for this attempt: shorter"), noted.spec.prompt.preamble);
});

const PLAN_EVENT: NormalizedEvent = { type: 'plan', windows: [{ id: 'five_hour', usedPct: 8, resetsAt: '2026-12-18T15:00:00.000Z' }], status: 'allowed' };

test("a plan event the agent reports reaches the context's savePlan, with the step's provider id", async () => {
  const saved: unknown[] = [];
  await plan({ write: ['plan'], events: [PLAN_EVENT] }, PLAN, () => {}, { savePlan: (agent, windows) => saved.push([agent, windows]) });
  assert.deepEqual(saved, [['claude-code', PLAN_EVENT.type === 'plan' && PLAN_EVENT.windows]]);
});

test('a plan window with no figure is not saved: it would wipe what the probe knows', async () => {
  const saved: unknown[] = [];
  const ev = (...windows: { id: string; usedPct: number | null; resetsAt: string | null }[]): NormalizedEvent => ({ type: 'plan', windows, status: 'allowed' });
  const empty = ev({ id: 'five_hour', usedPct: null, resetsAt: '2026-12-18T15:00:00.000Z' });
  const mixed = ev({ id: 'five_hour', usedPct: null, resetsAt: null }, { id: 'seven_day', usedPct: 5, resetsAt: null });
  await plan({ write: ['plan'], events: [empty, mixed] }, PLAN, () => {}, { savePlan: (agent, windows) => saved.push([agent, windows]) });
  assert.deepEqual(saved, [['claude-code', [{ id: 'seven_day', usedPct: 5, resetsAt: null }]]]);
});

test('a plan save that fails does not fail the run', async () => {
  const { end } = await plan({ write: ['plan'], outcome: 'pass', events: [PLAN_EVENT] }, PLAN, () => {}, { savePlan: () => { throw new Error('database is locked'); } });
  assert.deepEqual(end, { costUsd: 0.1, outcome: 'pass' });
});

test('the set_outcome file beats the result outcome; with neither, the outcome is unset', async () => {
  assert.deepEqual((await plan({ write: ['plan'], reported: { outcome: 'fail', reason: 'r' }, outcome: 'pass' })).end, { costUsd: 0.1, outcome: 'fail', reason: 'r' });
  assert.deepEqual((await plan({ write: ['plan'], outcome: 'pass' })).end, { costUsd: 0.1, outcome: 'pass' });
  assert.deepEqual((await plan({ write: ['plan'] })).end, { costUsd: 0.1 });
});

test('in a container the verdict is written in the temp folder, then kept in the run folder', async () => {
  const { provider, specs } = agent({ write: ['plan'], reported: { outcome: 'fail', reason: 'r' } });
  const fakeBox = { id: 'container', profile: { tier: 'container', egressAllow: [] }, spawn: () => assert.fail('the fake agent spawns nothing') } as unknown as ExecHost;
  const s = stepSetup({ makeProvider: () => provider, sandbox: () => fakeBox });
  const end = await execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx).ended;
  assert.deepEqual(end, { costUsd: 0.1, outcome: 'fail', reason: 'r' });
  const file = specs[0].tools?.find((x) => x.name === 'lamproom')?.env?.LAMPROOM_OUTCOME_FILE ?? '';
  assert.ok(!file.startsWith(s.ctx.logDir), file); // the run folder is read-only in the container
  assert.deepEqual(JSON.parse(readFileSync(join(s.ctx.logDir, '007-plan.outcome.json'), 'utf8')), { outcome: 'fail', reason: 'r' });
});

test('an output not written by this run is missing, even when an old copy is there', async () => {
  assert.deepEqual((await plan({})).end, { costUsd: 0.1, missing: ['plan'] });
  const old = (dir: string) => {
    writeFileSync(artifactPath(dir, 'plan'), 'last attempt');
    utimesSync(artifactPath(dir, 'plan'), new Date(2020, 0, 1), new Date(2020, 0, 1));
  };
  assert.deepEqual((await plan({}, PLAN, old)).end, { costUsd: 0.1, missing: ['plan'] });
});

test('a step whose verdict nothing reads is not offered set_outcome, and keeps no outcome', async () => {
  const { provider, specs } = agent({ write: ['plan'], reported: { outcome: 'fail' }, outcome: 'fail' });
  const s = stepSetup({ makeProvider: () => provider });
  const end = await execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx, { verdict: false }).ended;
  assert.deepEqual(end, { costUsd: 0.1 });
  assert.equal(specs[0].tools?.find((x) => x.name === 'lamproom')?.env?.LAMPROOM_OUTCOME_FILE, undefined);
});

test('a run stopped before its result costs what its running totals say: unknown with tokens and no price', async () => {
  const usage = (u: object) => async () => {
    const { provider } = agent({ error: 'stopped' });
    const launch = provider.launch.bind(provider);
    provider.launch = (spec) => ({ ...launch(spec), result: Promise.resolve({ usage: { ...ZERO_USAGE, ...u }, exitCode: 1, error: 'stopped' }) });
    const s = stepSetup({ makeProvider: () => provider });
    return (await execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx).ended).costUsd;
  };
  assert.equal(await usage({ input: 5000 })(), null); // Claude: tokens, no price
  assert.equal(await usage({ input: 5000, costUsd: 0.03 })(), 0.03); // OpenCode prices as it goes
  assert.equal(await usage({})(), 0);
});

test('an OpenCode model with no price is said aloud: budget_usd cannot stop it', async () => {
  const { provider } = agent({ write: ['plan'] });
  const launch = provider.launch.bind(provider);
  provider.launch = (spec) => ({ ...launch(spec), result: Promise.resolve({ usage: { ...ZERO_USAGE, input: 900, costUsd: 0 }, exitCode: 0 }) });
  const shown: string[] = [];
  const s = stepSetup({ makeProvider: () => provider, show: (l) => shown.push(l) });
  await execAi({ ...aiConfig(s.folder), adapter: 'opencode' }, PLAN, ['plan'], s.ctx).ended;
  assert.ok(shown.includes('-- plan: no price for sonnet: its cost shows as $0, and limits.budget_usd cannot stop it'), JSON.stringify(shown));
});

test('an OpenCode step behind the docker proxy gets no "no price" line: the proxy counts its calls', async () => {
  const { provider } = agent({ write: ['plan'] });
  const launch = provider.launch.bind(provider);
  provider.launch = (spec) => ({ ...launch(spec), result: Promise.resolve({ usage: { ...ZERO_USAGE, input: 900, costUsd: 0 }, exitCode: 0 }) });
  const shown: string[] = [];
  const s = stepSetup({ makeProvider: () => provider, show: (l) => shown.push(l), sandbox: () => ({ ...hostExecHost, routes: {} }) });
  await execAi({ ...aiConfig(s.folder), adapter: 'opencode' }, PLAN, ['plan'], s.ctx).ended;
  assert.deepEqual(shown.filter((l) => l.includes('no price for')), []);
});

/** An OpenCode config of the plan step, on `model`. */
const opencodeOn = (folder: string, model: string): RunConfig => {
  const c = aiConfig(folder);
  return { ...c, adapter: 'opencode', spec: { ...c.spec, model } };
};

test('a local model really costs $0: said once, with what can stop it, instead of "no price"', async () => {
  const { provider } = agent({ write: ['plan'] });
  const launch = provider.launch.bind(provider);
  provider.launch = (spec) => ({ ...launch(spec), result: Promise.resolve({ usage: { ...ZERO_USAGE, input: 900, costUsd: 0 }, exitCode: 0 }) });
  const shown: string[] = [];
  const s = stepSetup({ makeProvider: () => provider, show: (l) => shown.push(l) });
  await execAi(opencodeOn(s.folder, 'ollama/gemma4:26b-64k'), PLAN, ['plan'], s.ctx).ended;
  assert.deepEqual(shown.filter((l) => l.includes('$0')), ['-- plan: ollama/gemma4:26b-64k runs locally at $0, so only limits.max_turns or a timeout stops it']);
});

/** What `execAi` shows for an OpenCode step on `model` that used 900 tokens and was priced at $0. */
async function shownFor(model: string): Promise<string[]> {
  const { provider } = agent({ write: ['plan'] });
  const launch = provider.launch.bind(provider);
  provider.launch = (spec) => ({ ...launch(spec), result: Promise.resolve({ usage: { ...ZERO_USAGE, input: 900, costUsd: 0 }, exitCode: 0 }) });
  const shown: string[] = [];
  const s = stepSetup({ makeProvider: () => provider, show: (l) => shown.push(l) });
  await execAi(opencodeOn(s.folder, model), PLAN, ['plan'], s.ctx).ended;
  return shown;
}

test('the free router prints no "no price" line: the launch line already says draft mode', async () => {
  assert.deepEqual((await shownFor(DRAFT_MODEL)).filter((l) => l.includes('no price for')), []);
});

test('a :free model costs $0 and says what can stop it, instead of "no price"', async () => {
  const lines = (await shownFor('openrouter/x/y:free')).filter((l) => l.includes('$0'));
  assert.deepEqual(lines, ['-- plan: openrouter/x/y:free is free, $0, so only limits.max_turns or a timeout stops it']);
});

test("an agent box mounts Lamproom's packages and node_modules, not the repo root or the run folder", async () => {
  const calls: { online?: boolean; mounts?: string[] }[] = [];
  const { provider } = agent({ write: ['plan'] });
  const fakeBox = { id: 'container', profile: { tier: 'container', egressAllow: [] }, spawn: () => assert.fail('the fake agent spawns nothing') } as unknown as ExecHost;
  const s = stepSetup({ makeProvider: () => provider, sandbox: (o) => (calls.push({ online: o.online, mounts: o.mounts }), fakeBox) });
  await execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx).ended;
  assert.deepEqual(calls.findLast((c) => c.online)?.mounts, LAMPROOM_CODE); // the agent's own box; the first only names the host
  assert.deepEqual(LAMPROOM_CODE, ['packages', 'node_modules'].map((d) => join(resolve(SHIM_ENTRY, '../../../..'), d)));
});

test("a step's model gets the OpenCode config it needs, for where the step runs: the sandbox's name for this machine", async () => {
  const { provider, specs } = agent({ write: ['plan'] });
  const asked: [string, string | undefined][] = [];
  const box: ExecHost = { id: 'container', hostName: 'box.test', spawn: () => assert.fail('the fake agent spawns nothing') };
  const s = stepSetup({
    makeProvider: () => provider,
    sandbox: () => box,
    opencodeConfig: (model, hostName) => (asked.push([model, hostName]), model.startsWith('ollama/') ? { provider: { ollama: { hostName } } } : undefined),
  });
  await execAi(opencodeOn(s.folder, 'ollama/gemma4:26b-64k'), PLAN, ['plan'], s.ctx).ended;
  assert.deepEqual(asked, [['ollama/gemma4:26b-64k', 'box.test']]);
  assert.deepEqual(specs[0].capabilities?.at(-1), { id: 'ollama', provider: 'opencode', mount: { kind: 'native', config: { provider: { ollama: { hostName: 'box.test' } } } } });

  await execAi(opencodeOn(s.folder, 'openrouter/x/y'), PLAN, ['plan'], s.ctx).ended;
  assert.ok(!specs[1].capabilities?.some((c) => c.id === 'ollama'));
  await execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx).ended; // Claude: never asked
  assert.equal(asked.length, 2);
});

test("in a proxied box the shim dials the proxy's name, and the broker's port is exposed for that run only", async () => {
  const { provider, specs } = agent({ write: ['plan'] });
  const opened: number[] = [];
  const closed: number[] = [];
  let during: number[] = [];
  const box: ExecHost = {
    id: 'container',
    hostName: 'lr-proxy-t',
    expose: async (p) => (opened.push(p), async () => void closed.push(p)),
    spawn: () => assert.fail('the fake agent spawns nothing'),
  };
  const launch = provider.launch.bind(provider);
  provider.launch = (spec) => ((during = [...closed]), launch(spec));
  const s = stepSetup({ makeProvider: () => provider, sandbox: () => box });
  await execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx).ended;
  const address = specs[0].tools?.find((x) => x.name === 'lamproom')?.env?.LAMPROOM_ASK_SOCKET;
  assert.equal(opened.length, 1);
  assert.equal(address, `lr-proxy-t:${opened[0]}`);
  assert.deepEqual([during, closed], [[], opened]);
});

test('an OpenRouter model in a routed box gets the base URL pack', async () => {
  const { provider, specs } = agent({ write: ['plan'] });
  const routes = { 'openrouter.ai': 'http://lr-proxy-t:8082' };
  const box: ExecHost = { id: 'container', hostName: 'lr-proxy-t', routes, spawn: () => assert.fail('the fake agent spawns nothing') };
  const s = stepSetup({ makeProvider: () => provider, sandbox: () => box, opencodeConfig: opencodeConfigFor(tmp('data')) });
  await execAi(opencodeOn(s.folder, 'openrouter/x/y'), PLAN, ['plan'], s.ctx).ended;
  const pack = { provider: { openrouter: { options: { baseURL: 'http://lr-proxy-t:8082/api/v1' } } } };
  assert.deepEqual(specs[0].capabilities?.at(-1), { id: 'openrouter', provider: 'opencode', mount: { kind: 'native', config: pack } });
  // a box with no route to OpenRouter gets nothing: OpenCode knows OpenRouter's own address
  assert.equal(opencodeConfigFor(tmp('data'))('openrouter/x/y', 'lr-proxy-t', {}), undefined);
});

test('an agent run stopped for a reason ends, and logs, with that reason', async () => {
  let stop!: () => void;
  const stopped = new Promise<void>((r) => (stop = r));
  const provider: AgentProvider = {
    id: 'fake',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: () => ({
      sessionId: Promise.resolve('s-1'),
      pid: Promise.resolve(-1),
      events: (async function* (): AsyncGenerator<NormalizedEvent> {
        await stopped;
      })(),
      result: stopped.then(() => ({ usage: ZERO_USAGE, exitCode: 1, error: 'stopped' })),
      stop: () => stop(),
    }),
  };
  const s = stepSetup({ makeProvider: () => provider });
  const run = execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx);
  await new Promise((r) => setTimeout(r, 100));
  run.stop('timed out after 1 minutes');
  assert.deepEqual(await run.ended, { costUsd: 0, error: 'timed out after 1 minutes' });
  const result = JSON.parse(readFileSync(join(s.ctx.logDir, '007-plan.jsonl'), 'utf8').trim().split('\n').at(-1)!);
  assert.deepEqual([result.kind, result.error, result.result.error], ['result', 'timed out after 1 minutes', 'stopped']);
});

test('a failed run ends with its error', async () => {
  assert.deepEqual((await plan({ error: 'boom' })).end, { costUsd: 0.1, error: 'boom' });
  assert.deepEqual((await plan({ exitCode: 3 })).end, { costUsd: 0.1, error: 'exit code 3' });
  assert.equal((await plan({ throws: 'stream died' })).end.error, 'stream died');
});

test('stop() before the agent is launched ends stopped and launches nothing', async () => {
  const { provider, specs } = agent();
  const s = stepSetup({ makeProvider: () => provider });
  const run = execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx);
  run.stop();
  assert.deepEqual(await run.ended, { costUsd: 0, error: 'stopped' });
  assert.equal(specs.length, 0);
});

test('each agent run logs start, pid, event and result lines', async () => {
  const { ctx } = await plan({ write: ['plan'] });
  const lines = readFileSync(join(ctx.logDir, '007-plan.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.kind), ['start', 'pid', 'event', 'result']);
  assert.equal(lines[1].pid, -1);
});

test("a host agent's pid log line says group, and a boxed agent's doesn't", async () => {
  const pidLine = (logDir: string) => readFileSync(join(logDir, '007-plan.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((l) => l.kind === 'pid');
  const host = await plan({ write: ['plan'] });
  assert.equal(pidLine(host.ctx.logDir).group, true);
  const boxed = stepSetup({ makeProvider: () => agent({ write: ['plan'] }).provider, sandbox: () => ({ ...hostExecHost, id: 'container' }) });
  await execAi(aiConfig(boxed.folder), PLAN, ['plan'], boxed.ctx).ended;
  assert.equal(pidLine(boxed.ctx.logDir).group, undefined);
});

test('kill() of a host agent also kills what its CLI started', { skip: process.platform === 'win32' && 'needs sh, sleep and process groups', timeout: 10_000 }, async (t) => {
  let cli: ReturnType<typeof hostExecHost.spawn> | undefined;
  const provider: AgentProvider = {
    id: 'stuck',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: (spec) => {
      // Spawned as the providers spawn a CLI here; it and its background command ignore SIGTERM, so only a SIGKILL to the group ends both.
      const c = hostExecHost.spawn('sh', ['-c', "trap '' TERM; sleep 30 & echo $! > bg.pid; wait"], { cwd: spec.cwd, env: process.env });
      cli = c;
      const result = new Promise<RunResult>((r) => c.once('exit', () => r({ usage: ZERO_USAGE, exitCode: 1, error: 'killed' })));
      async function* events(): AsyncGenerator<NormalizedEvent> {
        await result;
      }
      return { sessionId: Promise.resolve('s-1'), pid: Promise.resolve(c.pid!), events: events(), result, stop: () => {} };
    },
  };
  const s = stepSetup({ makeProvider: () => provider });
  const file = join(s.folder, 'bg.pid');
  let bg = 0;
  t.after(() => {
    if (bg && alive(bg)) process.kill(bg, 'SIGKILL');
    cli?.kill('SIGKILL'); // a no-op once it has exited
  });
  const run = execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx);
  await waitFor(() => existsSync(file) && (bg = Number(readFileSync(file, 'utf8'))) > 0, 'the CLI never started its background command');
  run.kill();
  await run.ended;
  await waitFor(() => !alive(bg), 'the background sleep is still running');
});

test("an agent step's start line names the box's env but never holds its values", async () => {
  process.env.LR_PROBE = 'probe-value-123';
  try {
    const { provider } = agent({ write: ['plan'] });
    const sandbox = sandboxFor({ runtime: 'docker', image: 'x', env: ['LR_PROBE'], egress: [] }, tmp('art'), tmp('repo'), tmp('data'), tmp('runs'));
    const s = stepSetup({ makeProvider: () => provider, sandbox });
    await execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx).ended;
    const log = readFileSync(join(s.ctx.logDir, '007-plan.jsonl'), 'utf8');
    assert.ok(log.includes('LR_PROBE'), log);
    assert.ok(!log.includes('probe-value-123'), 'a value reached the step log');
  } finally {
    delete process.env.LR_PROBE;
  }
});

test('a step run reports its end even when its log cannot be written', async () => {
  // No log folder: the run cannot be set up, and says so instead of throwing.
  const missing = stepSetup({ logDir: '/nonexistent/lr-logs' });
  const shell = await execShell('exit 0', missing.folder, RUN, ['check_output'], missing.ctx).ended;
  assert.match(shell.error ?? '', /^cannot set up the run: /);
  const { provider, specs } = agent({ write: ['plan'] });
  const ai = await execAi(aiConfig(missing.folder), PLAN, ['plan'], { ...missing.ctx, makeProvider: () => provider }).ended;
  assert.match(ai.error ?? '', /^cannot set up the run: /);
  assert.equal(specs.length, 0);
  // A clock that fails after the first log line: the run still ends; a check keeps its verdict.
  let calls = 0;
  const failing = () => {
    if (++calls > 1) throw new Error('disk full');
    return new Date(2026, 9, 19, 9, 5, 7);
  };
  const s = stepSetup({ now: failing });
  assert.deepEqual(await execShell('exit 0', s.folder, RUN, ['check_output'], s.ctx).ended, { costUsd: 0, outcome: 'pass' });
  calls = 0;
  const a = stepSetup({ now: failing, makeProvider: () => agent({ write: ['plan'] }).provider });
  assert.equal((await execAi(aiConfig(a.folder), PLAN, ['plan'], a.ctx).ended).error, 'disk full');
});

const noDocker = spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0 && 'docker is not running';

test('a sandboxed check runs in the container: it passes, fails and keeps its output as on the host', { skip: noDocker }, async () => {
  const s = stepSetup({ sandbox: () => dockerExecHost({ tier: 'container', image: 'alpine:latest', egressAllow: [] }) });
  const pass = await execShell('id -u', s.folder, RUN, ['check_output'], s.ctx).ended;
  assert.deepEqual(pass, { costUsd: 0, outcome: 'pass' });
  assert.equal(s.artifact('check_output').trim(), '1000');
  const fail = await execShell('echo broken; exit 3', s.folder, { ...RUN, run: 8 }, ['check_output'], s.ctx).ended;
  assert.equal(fail.outcome, 'fail');
  assert.equal(s.artifact('check_output').trim(), 'broken');
});

test('stopping a sandboxed check ends it as stopped', { skip: noDocker }, async () => {
  const s = stepSetup({ sandbox: () => dockerExecHost({ tier: 'container', image: 'alpine:latest', egressAllow: [] }) });
  const run = execShell('sleep 300', s.folder, RUN, ['check_output'], s.ctx);
  await new Promise((r) => setTimeout(r, 1500));
  run.stop();
  assert.deepEqual(await run.ended, { costUsd: 0, error: 'stopped' });
});

const noImage = noDocker || (spawnSync('docker', ['image', 'inspect', 'lamproom:cli'], { stdio: 'ignore' }).status !== 0 && 'no lamproom:cli image');

test("a shim in an agent box reaches the host broker over TCP, through its run's proxy and Lamproom code mounted at its host path", { skip: noImage }, async () => {
  const { events } = { events: { onQuestion() {}, onAnswer() {}, onWithdrawn() {}, onDone() {}, onInterrupt() {}, onParked() {}, onFailed() {} } };
  const broker = await startBroker({ token: 't0k' }, async () => ({ a: 'from the host' }), events);
  const proxy = await openRunProxy({ image: 'lamproom:cli', packagesDir: LAMPROOM_CODE[0], egress: [], credentials: [], models: {}, claudePrices: {}, forwards: [], onEvent: () => {} });
  try {
    const root = resolve(SHIM_ENTRY, '../../../..');
    const client = join(root, 'packages/ask-user/src/broker-client.ts');
    const host = dockerExecHost({ tier: 'container', image: 'lamproom:cli', egressAllow: [], mounts: LAMPROOM_CODE.map((m) => ({ source: m, target: m, readOnly: true })) }, { proxy });
    const unexpose = await host.expose!(broker.port!);
    const script = `import { askBroker } from '${client}'; console.log(JSON.stringify(await askBroker('${host.hostName}:${broker.port}', { questions: [{ id: 'a', prompt: 'a?', kind: 'text' }] })));`;
    const child = host.spawn('node', ['--input-type=module', '-e', script], { cwd: tmp('box'), env: { ...process.env, LAMPROOM_ASK_TOKEN: 't0k' } });
    child.stdin.end();
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const code = await new Promise((r) => child.on('close', r));
    assert.equal(code, 0, out);
    assert.deepEqual(JSON.parse(out.trim()), { answers: { a: 'from the host' } });
    await unexpose();
    // pnpm's links resolve with only packages/ and node_modules/ mounted
    const load = host.spawn('node', ['--input-type=module', '-e', `const m = await import('${join(root, 'packages/ask-user/src/server.ts')}'); console.log(typeof m.createAskServer)`], { cwd: tmp('box') });
    load.stdin.end();
    let loaded = '';
    load.stdout.on('data', (d) => (loaded += d));
    load.stderr.on('data', (d) => (loaded += d));
    assert.equal(await new Promise((r) => load.on('close', r)), 0, loaded);
    assert.equal(loaded.trim(), 'function');
  } finally {
    await proxy.close();
    await broker.close();
  }
});

test('kill() of an agent with no host pid stops it through its provider', async () => {
  let stopped = 0;
  let release!: () => void;
  const provider: AgentProvider = {
    id: 'boxed',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: () => {
      const result = new Promise<RunResult>((r) => (release = () => r({ usage: ZERO_USAGE, exitCode: 1, error: 'stopped' })));
      async function* events(): AsyncGenerator<NormalizedEvent> {
        await result;
      }
      return { sessionId: Promise.resolve('s'), pid: Promise.resolve(-1), events: events(), result, stop: () => (stopped++, release()) };
    },
  };
  const s = stepSetup({ makeProvider: () => provider });
  const run = execAi(aiConfig(s.folder), PLAN, ['plan'], s.ctx);
  await new Promise((r) => setTimeout(r, 100));
  run.kill();
  await run.ended;
  assert.equal(stopped, 1);
});

test('a question no one could answer leaves no park time running: a later question is not told to park', async () => {
  const replies: AskReply[] = [];
  const provider: AgentProvider = {
    id: 'fake',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: (spec) => {
      const socket = spec.tools?.find((x) => x.name === 'lamproom')?.env?.LAMPROOM_ASK_SOCKET ?? '';
      const result = (async (): Promise<RunResult> => {
        replies.push(await askBroker(socket, { questions: [{ id: 'a', prompt: 'A?', kind: 'text' }] }));
        await new Promise((r) => setTimeout(r, 200)); // works on, past the park time
        replies.push(await askBroker(socket, { questions: [{ id: 'b', prompt: 'B?', kind: 'text' }] }));
        return { usage: { ...ZERO_USAGE, costUsd: 0.1 }, exitCode: 0 };
      })();
      async function* events(): AsyncGenerator<NormalizedEvent> {
        await result;
      }
      return { sessionId: Promise.resolve('s'), pid: Promise.resolve(-1), events: events(), result, stop: () => {} };
    },
  };
  const nobody = 'No one can answer questions in this run.';
  const s = stepSetup({ makeProvider: () => provider, answer: async () => Promise.reject(new Error(nobody)) });
  const end = await execAi(aiConfig(s.folder), PLAN, [], s.ctx, { parkAfterMs: 50 }).ended;
  assert.deepEqual(replies, [{ error: nobody }, { error: nobody }]);
  assert.equal(end.parked, undefined);
});

test('park() parks only while a batch is open: none before a question, and the one that took its turn after an answer', async () => {
  const A: Question = { id: 'a', prompt: 'A?', kind: 'text' };
  const B: Question = { id: 'b', prompt: 'B?', kind: 'text' };
  const replies: AskReply[] = [];
  let end!: () => void;
  const provider: AgentProvider = {
    id: 'fake',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: (spec) => {
      const socket = spec.tools?.find((x) => x.name === 'lamproom')?.env?.LAMPROOM_ASK_SOCKET ?? '';
      const result = (async (): Promise<RunResult> => {
        await new Promise((r) => setTimeout(r, 100)); // park() is tried here, before any question
        // two batches at once: A on screen, B queued behind it
        replies.push(...(await Promise.all([askBroker(socket, { questions: [A] }), askBroker(socket, { questions: [B] })])));
        await new Promise<void>((r) => (end = r)); // writes its notes and ends its turn
        return { usage: { ...ZERO_USAGE, costUsd: 0.1 }, exitCode: 0 };
      })();
      async function* events(): AsyncGenerator<NormalizedEvent> {
        await result;
      }
      return { sessionId: Promise.resolve('s'), pid: Promise.resolve(-1), events: events(), result, stop: () => {} };
    },
  };
  let asked = 0;
  // A is answered; B waits, its question on screen, until the park takes it down
  const answer = (_: Question[], signal: AbortSignal) =>
    ++asked === 1 ? Promise.resolve({ a: 'yes' }) : new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const s = stepSetup({ makeProvider: () => provider, answer });
  const run = execAi(aiConfig(s.folder), PLAN, [], s.ctx, { parkGraceMs: 5000 });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(run.park(), false, 'no batch open: nothing to park');
  await waitFor(() => asked === 2, 'B never took its turn');
  assert.equal(run.park(), true);
  assert.equal(run.park(), true, 'parked once; asking again says so');
  await waitFor(() => replies.length === 2, 'the agent never got its replies');
  end();
  const e = await run.ended;
  assert.deepEqual(e.parked?.questions, [B]);
  assert.deepEqual(replies[0], { answers: { a: 'yes' } });
  assert.equal((replies[1] as { status?: string }).status, 'no_answer_yet');
});

test('execAi keeps the choices of each answered batch, and nothing of a withdrawn one', async () => {
  const DB: Question = { id: 'db', prompt: 'Which database?', kind: 'single_select', options: [{ value: 'pg', label: 'Postgres' }] };
  const TYPED: Question = { id: 'name', prompt: 'Name it?', kind: 'text' };
  const provider: AgentProvider = {
    id: 'fake',
    capabilities: new Set(),
    resolveModel: (m) => m,
    listModels: async () => [],
    launch: (spec) => {
      const socket = spec.tools?.find((x) => x.name === 'lamproom')?.env?.LAMPROOM_ASK_SOCKET ?? '';
      const result = (async (): Promise<RunResult> => {
        await askBroker(socket, { questions: [DB, TYPED] });
        await askBroker(socket, { questions: [TYPED] });
        askBroker(socket, { questions: [DB] }).catch(() => {}); // never waited for: the agent ends, and the batch is withdrawn
        await new Promise((r) => setTimeout(r, 50));
        return { usage: { ...ZERO_USAGE, costUsd: 0.1 }, exitCode: 0 };
      })();
      async function* events(): AsyncGenerator<NormalizedEvent> {
        await result;
      }
      return { sessionId: Promise.resolve('s'), pid: Promise.resolve(-1), events: events(), result, stop: () => {} };
    },
  };
  const kept: Choice[][] = [];
  let calls = 0;
  const s = stepSetup({
    makeProvider: () => provider,
    keep: (c) => kept.push(c),
    // the third batch is on screen when the agent ends: its answer comes after the withdrawal
    answer: (_qs, signal) => (++calls < 3 ? Promise.resolve({ db: 'pg', name: 'x' }) : new Promise((resolve) => signal.addEventListener('abort', () => resolve({ db: 'pg' })))),
  });
  await execAi(aiConfig(s.folder), PLAN, [], s.ctx).ended;
  assert.equal(calls, 3, 'the third batch reached the answerer, so it was on screen when the agent ended');
  assert.deepEqual(kept, [[{ step: 'plan', ask: 'db', text: 'Q: Which database? A: Postgres' }], []]); // a typed answer is no choice; a withdrawn batch is not kept
});

test('execManual keeps its note as a choice with ask note, and nothing for an empty note', async () => {
  const kept: Choice[][] = [];
  const noted = stepSetup({ keep: (c) => kept.push(c), answer: async () => ({ done: 'pass', note: '  The release checklist lives in docs/release.md  ' }) });
  await execManual({ kind: 'manual', instructions: 'Sign it off' }, RUN, [], noted.ctx).ended;
  assert.deepEqual(kept, [[{ step: 'check', ask: 'note', text: 'The release checklist lives in docs/release.md' }]]);
  const empty = stepSetup({ keep: (c) => kept.push(c), answer: async () => ({ done: 'fail', note: ' ' }) });
  await execManual({ kind: 'manual', instructions: 'Sign it off' }, RUN, [], empty.ctx).ended;
  assert.equal(kept.length, 1);
});

test('a manual step marked Not done ends with one fingerprint whatever its note, and Done has none', async () => {
  const end = async (answer: Record<string, string>) => {
    const s = stepSetup({ answer: async () => answer });
    return execManual({ kind: 'manual', instructions: 'Sign it off' }, RUN, [], s.ctx).ended;
  };
  const a = await end({ done: 'fail', note: 'the notes are thin' });
  const b = await end({ done: 'fail', note: 'still wrong' });
  assert.equal(a.fingerprint, fingerprint('not done'));
  assert.equal(b.fingerprint, a.fingerprint);
  assert.equal((await end({ done: 'pass', note: 'signed' })).fingerprint, undefined);
});

test('processStart reads a start time with PowerShell on Windows, and ps elsewhere', () => {
  const seen: unknown[][] = [];
  const fake = (status: number, stdout: string) => ((...call: unknown[]) => (seen.push(call), { status, stdout })) as unknown as typeof spawnSync;
  assert.equal(processStart(4242, 'win32', fake(0, '2026-12-03T09:05:07.1234567+01:00\r\n')), '2026-12-03T09:05:07.1234567+01:00');
  assert.deepEqual(seen[0].slice(0, 2), ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-Process -Id 4242).StartTime.ToString('o')"]]);
  assert.equal((seen[0][2] as { windowsHide?: boolean }).windowsHide, true);
  assert.equal(processStart(4242, 'win32', fake(1, '')), undefined);
  assert.equal(processStart(4242, 'linux', fake(0, 'Wed Dec  3 09:05:07 2026\n')), 'Wed Dec  3 09:05:07 2026');
  assert.deepEqual(seen[2].slice(0, 2), ['ps', ['-o', 'lstart=', '-p', '4242']]);
  assert.equal((seen[2][2] as { windowsHide?: boolean }).windowsHide, undefined);
});

test('processStart gives each probe a few seconds, and a probe that timed out reads as unknown', () => {
  const seen: { timeout?: number }[] = [];
  // spawnSync past its timeout: killed, no exit status, whatever it printed so far
  const stalled = ((_cmd: string, _args: string[], o: { timeout?: number }) => (seen.push(o), { status: null, signal: 'SIGTERM', stdout: '2026-12-03', error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) })) as unknown as typeof spawnSync;
  for (const platform of ['win32', 'darwin'] as const) assert.equal(processStart(4242, platform, stalled), undefined);
  for (const o of seen) assert.ok(o.timeout && o.timeout >= 1000 && o.timeout <= 10_000, JSON.stringify(o));
});

test('isTransient: rate limits, overloads and network errors, nothing else', () => {
  for (const e of ['API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}', 'API Error: 429 rate_limit_error', 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', 'HTTP 503 Service Unavailable', '{"name":"AI_APICallError","statusCode":502}', 'Rate limit exceeded', 'fetch failed', 'read ECONNRESET', 'getaddrinfo EAI_AGAIN api.anthropic.com', 'socket hang up'])
    assert.equal(isTransient(e), true, e);
  // a number is a status only where a status is said: OpenCode's step limit is not a server error
  for (const e of ['timed out after 5 minutes', 'stopped', 'stopped by you', 'exit code 1', 'Invalid API key', 'not launched', 'cannot set up the run: EACCES', 'boom', 'max_turns: reached the limit of 500 steps', 'max_turns: reached the limit of 429 steps'])
    assert.equal(isTransient(e), false, e);
});

test('resumePrompt: a forked session gets the answers and the outputs; a replay keeps the task and adds the notes', () => {
  const prompt = { preamble: 'TASK', inputs: [], outputs: [{ type: 'notes', path: '/a/notes.md' }], invocation: '/p:s', template: 'TEMPLATE', closing: 'CLOSE' };
  const p = { questions: [{ id: 'c', prompt: 'Colour?', kind: 'text' as const }], notes: '/a/.parked/001-a.md' };
  const s = resumePrompt(prompt, p, { c: 'red' }, true);
  assert.equal(s.preamble, 'Your questions have been answered:\n- Colour?: red\nCarry on where you left off.');
  assert.deepEqual([s.template, s.invocation, s.outputs, s.closing], [undefined, undefined, prompt.outputs, 'CLOSE']);
  assert.ok(resumePrompt(prompt, p, { c: 'red' }, true, 'use the cache').preamble.endsWith("\n\nA person's note for this attempt: use the cache"));
  assert.equal(resumePrompt(prompt, p, { c: 'red' }, false, 'use the cache').preamble.includes('use the cache'), false, 'a replay has the note already, in its task');
  const r = resumePrompt(prompt, p, { c: 'red' }, false);
  assert.ok(r.preamble.startsWith('TASK\n\nYou started this step before and stopped to wait for answers. Read your notes in /a/.parked/001-a.md first.'));
  assert.equal(r.template, 'TEMPLATE');
});

test('answersText reads lists, yes and no, and an unanswered question', () => {
  const qs = [{ id: 'a', prompt: 'A?', kind: 'multi_select' as const }, { id: 'b', prompt: 'B?', kind: 'yes_no' as const }, { id: 'c', prompt: 'C?', kind: 'text' as const }];
  assert.equal(answersText(qs, { a: ['x', 'y'], b: false, c: null }), 'Your questions have been answered:\n- A?: x, y\n- B?: no\n- C?: (no answer)\nCarry on where you left off.');
});
