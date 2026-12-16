import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_REF_ERROR } from '../../packages/cli/src/box-image.ts';
import { APP_DEFAULTS, resolveSettings } from '../../packages/cli/src/settings.ts';
import { analysisPrice, analysisSettled, imageNote, awaitingFollowUp, clonePollMs, describe, draftFrom, nextAfterClone, newProjectDraft, problems, SETTING_PAGES, offersImage, summary, toggle, toImage, toLimits, toOverrides, type Ctx } from './settings-model.ts';

const base = resolveSettings(APP_DEFAULTS, 'software', {});
const ctx = (over: Partial<Ctx> = {}): Ctx => ({ base, os: 'darwin', typeName: 'Software', flows: ['delivery', 'review-loop'], repo: { name: 'api', branch: 'main' }, ...over });
const fresh = () => draftFrom(base, {});

test('a draft starts from the resolved settings: overridden where the project sets them, limits as text', () => {
  const d = draftFrom(resolveSettings(APP_DEFAULTS, 'software', { draft: true }), { memoryMb: 2048 });
  assert.equal(d.ov.draft, true);
  assert.equal(d.ov.trust, false);
  assert.deepEqual([d.v.memMb, d.v.cpus], ['2048', '']);
  assert.deepEqual(toOverrides(d), { draft: true });
  assert.deepEqual(toLimits(d), { memoryMb: 2048 });
});

test('turning an override on starts it from the inherited value; off drops it from what is saved', () => {
  let d = toggle(fresh(), 'budget', true, base);
  assert.deepEqual([d.v.cap, d.v.alertAt, d.v.onLimit], ['', '80', 'pause']); // the app has no cap: nothing to start from
  d = { ...d, v: { ...d.v, cap: '150' } };
  assert.deepEqual(toOverrides(d), { budget: { capUsd: 150, alertAt: 80, onLimit: 'pause' } });
  assert.deepEqual(toOverrides(toggle(d, 'budget', false, base)), {});
  assert.deepEqual(toggle(fresh(), 'knowledge', true, base).v.knowledge, { serena: true, graphify: true, rebuild: 'push' });
});

test('errors: every field rule, in the words the mockup uses', () => {
  const e = (v: Partial<ReturnType<typeof fresh>['v']>, ov: Partial<ReturnType<typeof fresh>['ov']> = {}) => {
    const d = fresh();
    return problems({ ov: { ...d.ov, ...ov }, v: { ...d.v, ...v } }, ctx()).errors;
  };
  assert.deepEqual(e({ memMb: '63' }), { memMb: 'a whole number of MB, 64 or more' });
  assert.deepEqual(e({ cpus: '0' }), { cpus: 'more than 0; 1.5 is a CPU and a half' });
  assert.deepEqual(e({ cap: '' }, { budget: true }), { cap: 'a dollar amount above 0' });
  assert.deepEqual(e({ cpus: 'Infinity' }), { cpus: 'more than 0; 1.5 is a CPU and a half' });
  assert.deepEqual(e({ cap: '1e400' }, { budget: true }), { cap: 'a dollar amount above 0' });
  assert.deepEqual(e({ cap: '10', alertAt: '0' }, { budget: true }), { alertAt: 'alert at 1 to 100 percent' });
  assert.deepEqual(e({ channel: 'general' }, { escalation: true }), { channel: 'a Slack channel, like #billing-alerts' });
  assert.deepEqual(e({ nudge: '200' }, { escalation: true }), { nudge: '1 to 120 minutes' });
  assert.deepEqual(e({ cap: '' }, { budget: false }), {}); // not overridden: not checked
  assert.deepEqual(problems({ ...fresh(), ov: { ...fresh().ov, budget: true } }, ctx(), 'app').errors, {}); // the app may have no cap
});

test('warnings: no sandbox, gVisor off Linux, no maps; graphify’s code map costs nothing, so no warning', () => {
  const texts = (d: ReturnType<typeof fresh>, c = ctx()) => problems(d, c).warns.map((w) => w.text);
  const untrusted = toggle(fresh(), 'trust', true, base);
  untrusted.v.trust = 'untrusted';
  assert.ok(texts(untrusted).includes('gVisor runs on Linux only; on this Mac, every run of this project is refused.'));
  assert.ok(!texts(untrusted, ctx({ os: 'linux' })).some((t) => t.startsWith('gVisor')));
  const trusted = { ...untrusted, v: { ...untrusted.v, trust: 'trusted' as const } };
  assert.ok(texts(trusted).includes('With no sandbox, agents in delivery and review-loop stop before each file edit and shell command until you allow it.'));
  assert.deepEqual(problems(fresh(), ctx()).warns.filter((w) => w.page === 'knowledge'), []); // both maps on, as the type has them
  const none = toggle(fresh(), 'knowledge', true, base);
  none.v.knowledge = { serena: false, graphify: false, rebuild: 'manual' };
  assert.ok(texts(none).includes('With no maps, agents find their way by reading files, which costs more tokens on a large repo.'));
});

test('summaries: what each setting comes to, overridden or inherited', () => {
  const d = toggle(fresh(), 'budget', true, base);
  d.v.cap = '150';
  d.v.memMb = '2048';
  const s = summary(d, ctx());
  assert.equal(s.trust, 'Normal: container · 2048 MB');
  assert.equal(s.budget, '$150 a month · alert at 80% · then pause new runs');
  assert.equal(summary(fresh(), ctx()).budget, 'no cap: only each flow’s own budget');
  assert.equal(s.knowledge, 'Serena and graphify, rebuilt when the base branch moves');
  assert.equal(s.escalation, '#lamproom, after 5 min');
});

test('the draft mode summary says what it does: every AI step on the free router', () => {
  assert.equal(describe('draft', true), 'on: every AI step on OpenRouter’s free router');
  assert.equal(describe('draft', false), 'off: steps use their own models');
});

test('warnings: on Windows a project that is not Trusted is refused, so it says so', () => {
  const win = ctx({ os: 'win32' });
  const text = 'Windows cannot run sandboxes yet, so every run of this project is refused; Trusted runs on this machine.';
  const texts = (d: ReturnType<typeof fresh>, c: Ctx) => problems(d, c).warns.map((w) => w.text);
  assert.ok(texts(fresh(), win).includes(text)); // Normal, inherited
  const trusted = toggle(fresh(), 'trust', true, base);
  trusted.v.trust = 'trusted';
  assert.ok(!texts(trusted, win).includes(text));
  assert.ok(!texts(fresh(), ctx()).includes(text)); // a Mac is not told
});

test('warnings on the app-wide page speak of the projects that inherit it, not of this project', () => {
  const warns = (os: Ctx['os'], trust: 'normal' | 'untrusted') => {
    const d = toggle(fresh(), 'trust', true, base);
    d.v.trust = trust;
    return problems(d, ctx({ os }), 'app').warns.map((w) => w.text);
  };
  assert.deepEqual(warns('win32', 'normal'), ['Windows cannot run sandboxes yet, so every run of a project that inherits this is refused; Trusted runs on this machine.']);
  assert.ok(warns('darwin', 'untrusted').every((t) => /every run of a project that inherits this is refused/.test(t)));
});

test('the wizard’s first draft: a new project starts Trusted on Windows, and it is sent as an override', () => {
  assert.deepEqual(toOverrides(newProjectDraft(APP_DEFAULTS, 'software', 'win32')), { trust: 'trusted' });
  assert.deepEqual(toOverrides(newProjectDraft(APP_DEFAULTS, 'software', 'darwin')), {});
  assert.equal(newProjectDraft(APP_DEFAULTS, 'software', 'win32').v.trust, 'trusted');
});

test('the analysis price: free on the router in draft mode, free on an approved model, else the budget with a hint to approve one', () => {
  const model = (id: string, free: boolean, local?: true) => ({ id, free, price: { in: 0, out: 0 }, approvedAt: '2026-12-09', ...(local && { local }) });
  const app = (opencodeModels: ReturnType<typeof model>[], over: Partial<(typeof APP_DEFAULTS)['internal']['repo-analyst']> = {}) => ({ ...APP_DEFAULTS, opencodeModels, internal: { ...APP_DEFAULTS.internal, 'repo-analyst': { ...APP_DEFAULTS.internal['repo-analyst'], ...over } } });
  assert.deepEqual(analysisPrice(app([]), true), { text: 'free, runs on the free router (draft mode)', free: true });
  assert.deepEqual(analysisPrice(app([model('openrouter/a:free', true), model('ollama/q:8b', true, true)]), false), { text: 'free, runs on ollama/q:8b on this machine', free: true });
  assert.deepEqual(analysisPrice(app([model('openrouter/a:free', true)]), false), { text: 'free, runs on openrouter/a:free (the provider may keep the code)', free: true });
  assert.deepEqual(analysisPrice(app([model('openrouter/paid', false)]), false), { text: 'up to $0.50 on Claude Code (standard)', free: false, hint: 'approve' });
  assert.deepEqual(analysisPrice(app([], { adapter: 'opencode', budgetUsd: 1 }), false), { text: 'up to $1.00 on OpenCode (standard)', free: false });
  // set to OpenCode, the server ignores approved models (startAnalysis), so a free one must not make the price free
  assert.deepEqual(analysisPrice(app([model('ollama/q:8b', true, true), model('openrouter/a:free', true)], { adapter: 'opencode' }), false), { text: 'up to $0.50 on OpenCode (standard)', free: false });
});

test('the done card follows the wizard\'s analysis choice, and the Analyse button waits until the build is recorded', () => {
  assert.match(nextAfterClone(true), /accept the proposals below/);
  const off = nextAfterClone(false);
  assert.match(off, /^No analysis runs\./);
  assert.doesNotMatch(off, /proposals|starts on its own/);
  assert.match(off, /Analyse/);
  assert.equal(analysisSettled(['-- cloned', '-- project x registered at /p/x']), false);
  assert.equal(analysisSettled(['-- project x registered', '-- knowledge build started: run r1']), true);
  assert.equal(analysisSettled(['-- knowledge build not started: no uvx']), true);
  assert.equal(analysisSettled(['-- analysis not started: unticked in the wizard']), true);
});

test('the wizard keeps reading a done clone until its follow-up has said something, and never for one that has none', () => {
  const job = (phase: string, lines: string[], followUp?: true) => ({ phase, lines, ...(followUp && { followUp }) });
  const quiet = job('done', ['-- project x registered'], true);
  const said = job('done', ['-- project x registered', '-- knowledge build started: run r'], true);
  assert.deepEqual([clonePollMs(quiet, false), clonePollMs(said, false)], [500, false]); // done without the line: keep polling; with it: stop
  assert.equal(clonePollMs(job('done', ['-- project x registered']), false), false); // nothing follows a clone with no analyser: no hold, no polling
  assert.equal(clonePollMs(job('failed', [], true), false), false);
  assert.equal(clonePollMs(quiet, true), false); // the server forgot the job
  assert.deepEqual([clonePollMs(job('cloning', []), false), clonePollMs(undefined, false)], [500, 500]);
  assert.deepEqual([awaitingFollowUp(quiet), awaitingFollowUp(said), awaitingFollowUp(job('done', [])), awaitingFollowUp(job('cloning', [], true))], [true, false, false, false]);
});

test('the app-wide settings pages never talk about one repo or project: there is none there', () => {
  const sandbox = SETTING_PAGES.find((x) => x.id === 'sandbox')!;
  assert.match(sandbox.intro, /this repo/); // a project's own page keeps its wording
  const one = /\bthis (repo|project|codebase)\b|\bthe repo\b|whole project/; // "the project itself" in the overview is any project
  // Network is a project's page only; the app-wide settings leave it out.
  for (const page of SETTING_PAGES.filter((x) => x.id !== 'network')) assert.doesNotMatch(page.appIntro ?? page.intro, one, page.id);
  assert.doesNotMatch(describe('memory', true), one); // its summary line shows on both
});

test('the box image: a draft holds the repo\'s, an empty field sends null, a bad reference is an error', () => {
  const d = draftFrom(base, {}, 'rust:1-slim');
  assert.equal(d.v.image, 'rust:1-slim');
  assert.equal(toImage(d), 'rust:1-slim');
  assert.equal(draftFrom(base, {}).v.image, '');
  assert.equal(toImage({ ...d, v: { ...d.v, image: '  ' } }), null);
  const e = (image: string) => problems({ ...d, v: { ...d.v, image } }, ctx()).errors;
  assert.deepEqual(e('python 3'), { image: IMAGE_REF_ERROR });
  assert.deepEqual(e('https://example.com/x'), { image: IMAGE_REF_ERROR });
  assert.deepEqual(e('ghcr.io/org/image@sha256:abc'), {});
  assert.deepEqual(e(''), {});
});

test('the box image is offered on a project\'s own pages only: not in the wizard (no autoImage yet), not for the app', () => {
  assert.equal(offersImage(ctx({ autoImage: null }), 'project'), true);
  assert.equal(offersImage(ctx({ autoImage: 'rust:1-slim' }), 'project'), true);
  assert.equal(offersImage(ctx(), 'project'), false);
  assert.equal(offersImage(ctx({ autoImage: null }), 'app'), false);
});

test("the analysis card's box image line: Trusted runs on this computer, an override wins, Untrusted refuses a project image", () => {
  assert.deepEqual(imageNote('trusted', 'x:1', 'python:3.12-slim'), { kind: 'host' });
  assert.deepEqual(imageNote('normal', 'x:1', 'python:3.12-slim'), { kind: 'override', image: 'x:1' });
  assert.deepEqual(imageNote('untrusted', 'lamproom:cli', 'python:3.12-slim'), { kind: 'override', image: 'lamproom:cli' });
  assert.deepEqual(imageNote('untrusted', 'x:1', 'python:3.12-slim'), { kind: 'refused', image: 'x:1' });
  assert.deepEqual(imageNote('untrusted', null, 'python:3.12-slim'), { kind: 'refused', image: 'python:3.12-slim' });
  assert.deepEqual(imageNote('normal', null, 'python:3.12-slim'), { kind: 'analysis', image: 'python:3.12-slim' });
});
