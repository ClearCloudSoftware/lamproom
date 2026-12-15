import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { checkFlow, createFlow, draftFlow, listFlows, readFlow, readPrompt, saveFlow, toYaml, unrecorded, writePrompt } from '../src/flow-files.ts';
import { listVersions } from '../src/flow-versions.ts';
import { modelRules } from '../src/models.ts';
import { DELIVERY, flowProject } from './fixtures/flow.ts';

/** A recipe written by hand: aligned comments, flow style, a comment on its own line. */
const BY_HAND = `# Build, check, review; failures go back to implement.
budget_usd: 5                      # the most the whole flow may spend
defaults: { adapter: claude-code, model: sonnet, limits: { max_turns: 30 } }
steps:
  implement: { prompt: prompts/implement.md, produces: [notes], max_attempts: 2 }
  check: { shell: pnpm test, produces: [check_output] }   # exit 0 is pass
  review: { prompt: prompts/review.md, requires: [notes, check_output], produces: [review_notes] }
edges:
  # the happy path
  - { from: implement, to: check }
  - { from: check, to: review, condition: on_pass }
  - { from: check, to: implement, condition: on_fail }   # rework: spends implement's attempts
  - { from: review, to: implement, condition: on_fail }
`;
type Draft = { budget_usd: number; steps: Record<string, Record<string, unknown>>; edges: Record<string, unknown>[] };
const draft = () => parse(BY_HAND) as Draft;

test('a save that changes nothing writes the file back byte for byte', () => {
  assert.equal(toYaml(BY_HAND, draft()), BY_HAND);
});

test('an edit rewrites only the lines whose meaning changed, keeping their comments', () => {
  const d = draft();
  d.budget_usd = 6;
  d.steps.review.requires = ['notes'];
  assert.equal(
    toYaml(BY_HAND, d),
    BY_HAND.replace('budget_usd: 5                      #', 'budget_usd: 6 #').replace(
      'review: { prompt: prompts/review.md, requires: [notes, check_output], produces: [review_notes] }',
      'review: { prompt: prompts/review.md, requires: [ notes ], produces: [ review_notes ] }',
    ),
  );
});

test('new steps and edges take the style of their neighbours, and a renamed step keeps its place', () => {
  const d = draft();
  const rename = (s: unknown) => (s === 'check' ? 'tests' : s);
  d.steps = Object.fromEntries(Object.entries(d.steps).map(([k, v]) => [rename(k) as string, v]));
  d.edges = d.edges.map((e) => ({ ...e, from: rename(e.from), to: rename(e.to) }));
  d.steps.notify = { shell: 'echo done' };
  d.edges.push({ from: 'review', to: 'notify', condition: 'on_pass' });
  const out = toYaml(BY_HAND, d);
  assert.deepEqual(parse(out), d);
  const lines = out.split('\n');
  assert.deepEqual(lines.slice(4, 8), [
    '  implement: { prompt: prompts/implement.md, produces: [notes], max_attempts: 2 }',
    '  tests: { shell: pnpm test, produces: [ check_output ] }', // a new key: check's comment went with it
    '  review: { prompt: prompts/review.md, requires: [notes, check_output], produces: [review_notes] }',
    '  notify: { shell: echo done }',
  ]);
  assert.ok(lines.includes('  # the happy path'));
  assert.ok(lines.includes('  - { from: tests, to: implement, condition: on_fail } # rework: spends implement\'s attempts'));
  assert.equal(lines.at(-2), '  - { from: review, to: notify, condition: on_pass }');
});

test('spacing inside a quoted string is part of the value, so a change there is still written', () => {
  const text = 'budget_usd: 0\nsteps:\n  a: { system_prompt: "keep [ this ]" }\n';
  const want = { budget_usd: 0, steps: { a: { system_prompt: 'keep [this]' } } };
  assert.deepEqual(parse(toYaml(text, want)), want);
});

test('a folder of recipes: listed with what the library shows, each checked as --check checks it', () => {
  const dir = flowProject(DELIVERY, {
    'two.yaml': '# Two steps, one agent.\nbudget_usd: 1\ndefaults: { adapter: claude-code, model: sonnet }\nsteps:\n  a: { system_prompt: x }\n  b: { shell: "true", gate: approval }\nedges:\n  - { from: a, to: b }\n',
    'Not A Name.yaml': 'budget_usd: 0\n',
    'checked.yaml': 'budget_usd: 0\nsteps:\n  check:\n    shell:\n',
  });
  assert.deepEqual(
    listFlows(dir).map((f) => [f.name, f.description, f.steps.join(' '), f.edges.length, f.gates, f.budgetUsd, f.errors, f.needsCheckCommand]),
    [
      ['checked', '', 'check', 0, 0, 0, 0, true], // an empty shell: runs the project's check_command
      ['flow', '', 'plan implement tests check review', 7, 1, 0, 0, false],
      ['two', 'Two steps, one agent.', 'a b', 1, 1, 1, 0, false],
    ],
  );
  assert.deepEqual(listFlows(join(dir, 'none')), []);

  const flow = readFlow(dir, 'flow')!;
  assert.deepEqual([flow.text, flow.check], [DELIVERY, { errors: [], warnings: [] }]);
  assert.equal(readFlow(dir, 'gone'), undefined);
  // Lines as --check prints them, less the file name in front.
  assert.deepEqual(checkFlow(dir, 'flow', DELIVERY.replace('requires: [notes, test_notes, check_output]', 'requires: [notes, summary]')), {
    errors: ['steps.review: requires "summary", and no step before it produces that'],
    warnings: [],
  });
});

const unreadable = process.platform === 'win32' || process.getuid?.() === 0 ? 'no file mode refuses a read here' : false;
test('an unreadable prompt file is a problem of its own flow, not a failure of the whole list', { skip: unreadable }, () => {
  const dir = flowProject(DELIVERY, { 'two.yaml': 'budget_usd: 1\nsteps:\n  a: { shell: "true" }\n' });
  const path = join(dir, 'prompts', 'plan.md');
  chmodSync(path, 0o000);
  try {
    assert.deepEqual(listFlows(dir).map((f) => [f.name, f.errors]), [['flow', 1], ['two', 0]]);
    assert.match(readFlow(dir, 'flow')!.check.errors[0], new RegExp(`^steps\\.plan\\.prompt: can't read ${path}: EACCES`));
  } finally {
    chmodSync(path, 0o644);
  }
});

test('a new recipe is created with its budget only, and never over an existing one', () => {
  const dir = flowProject(DELIVERY);
  const made = createFlow(join(dir, 'flows'), 'fresh')!;
  assert.match(made.text, /^budget_usd: 0 /);
  assert.deepEqual(made.check.errors, ['steps: required']);
  assert.equal(createFlow(join(dir, 'flows'), 'fresh'), undefined);
  assert.equal(createFlow(dir, 'flow'), undefined);
  assert.equal(readFileSync(join(dir, 'flow.yaml'), 'utf8'), DELIVERY);
});

test('a save writes only a recipe that passes the check, over the version it was opened at', () => {
  const dir = flowProject(DELIVERY);
  const opened = readFlow(dir, 'flow')!;
  const d = parse(DELIVERY) as Draft;

  d.steps.review.requires = ['summary'];
  const bad = saveFlow(dir, 'flow', d, opened.version);
  assert.deepEqual(bad, { ok: false, check: { errors: ['steps.review: requires "summary", and no step before it produces that'], warnings: [] } });
  assert.deepEqual(draftFlow(dir, 'flow', d)?.check, (bad as { check: unknown }).check);
  assert.equal(readFileSync(join(dir, 'flow.yaml'), 'utf8'), DELIVERY);

  d.steps.review.requires = ['notes'];
  const good = saveFlow(dir, 'flow', d, opened.version);
  assert.ok(good.ok, JSON.stringify(good));
  assert.equal(readFileSync(join(dir, 'flow.yaml'), 'utf8'), good.file.text);
  assert.match(good.file.text, /requires: \[ notes \]/);
  assert.notEqual(good.file.version, opened.version);

  // Opened before that save, or edited by hand since: refused, and the file is left as it is.
  assert.deepEqual(saveFlow(dir, 'flow', d, opened.version), {
    ok: false,
    conflict: 'flow.yaml changed on disk after it was opened; open it again to see the change',
  });
  writeFileSync(join(dir, 'flow.yaml'), DELIVERY);
  assert.equal(saveFlow(dir, 'flow', d, good.file.version).ok, false);
  assert.deepEqual(saveFlow(dir, 'gone', d, opened.version), { ok: false, conflict: `gone.yaml is no longer in ${dir}` });
});

test('a prompt file beside the recipes is read and written, but never one outside the folder', () => {
  const dir = flowProject(DELIVERY);
  assert.deepEqual(readPrompt(dir, 'prompts/new.md'), { path: 'prompts/new.md', text: '', version: null });
  const made = writePrompt(dir, 'prompts/new.md', 'Do the thing.\n', null);
  assert.ok(made.ok);
  assert.equal(readFileSync(join(dir, 'prompts/new.md'), 'utf8'), 'Do the thing.\n');
  const opened = readPrompt(dir, 'prompts/new.md')!;
  assert.equal(opened.text, 'Do the thing.\n');
  assert.deepEqual(writePrompt(dir, 'prompts/new.md', 'again', null), { ok: false, conflict: 'prompts/new.md changed on disk after it was opened; open it again to see the change' });
  assert.ok(writePrompt(dir, 'prompts/new.md', 'Do it twice.\n', opened.version!).ok);
  for (const p of ['../x.md', '/etc/passwd', '~/x.md', 'flow.yaml', 'prompts/../../x.md']) {
    assert.equal(readPrompt(dir, p), undefined, p);
    assert.equal(writePrompt(dir, p, 'x', null).ok, false, p);
  }
});

test('a prompt saved through a dangling link is refused, and nothing is written outside', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-link-')));
  const flows = join(base, 'flows');
  const outside = join(base, 'outside');
  mkdirSync(flows);
  mkdirSync(outside);
  try {
    symlinkSync('../outside/planted.md', join(flows, 'p.md'));
    symlinkSync('../outside/sub', join(flows, 'sub'));
  } catch (e) {
    return t.skip(`no symlinks here: ${(e as Error).message}`);
  }
  assert.equal(writePrompt(flows, 'p.md', 'x', null).ok, false);
  assert.equal(writePrompt(flows, 'sub/p.md', 'x', null).ok, false);
  assert.ok(!existsSync(join(outside, 'planted.md')));
  assert.ok(!existsSync(join(outside, 'sub')));
});

test('a prompt reached through a link to a link outside the flows folder is refused', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-chain-')));
  const flows = join(base, 'flows');
  const outside = join(base, 'outside');
  mkdirSync(flows);
  mkdirSync(outside);
  try {
    symlinkSync('../outside', join(flows, 'a'));
    symlinkSync('a', join(flows, 'b'));
  } catch (e) {
    return t.skip(`no symlinks here: ${(e as Error).message}`);
  }
  writeFileSync(join(outside, 'x.md'), 'secret');
  assert.equal(readPrompt(flows, 'b/x.md'), undefined);
  assert.equal(writePrompt(flows, 'b/x.md', 'x', null).ok, false);
  assert.equal(readFileSync(join(outside, 'x.md'), 'utf8'), 'secret');
  assert.deepEqual(readdirSync(outside), ['x.md']);
});

test('a link to a link that ends inside the flows folder is allowed', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lr-chain-')));
  const flows = join(base, 'flows');
  mkdirSync(join(flows, 'real'), { recursive: true });
  try {
    symlinkSync('real', join(flows, 'a'));
    symlinkSync('a', join(flows, 'b'));
  } catch (e) {
    return t.skip(`no symlinks here: ${(e as Error).message}`);
  }
  assert.ok(writePrompt(flows, 'b/x.md', 'inside', null).ok);
  assert.equal(readFileSync(join(flows, 'real', 'x.md'), 'utf8'), 'inside');
  assert.equal(readPrompt(flows, 'b/x.md')?.text, 'inside');
});

test('a prompt path under a regular file is refused, not thrown', () => {
  const dir = flowProject(DELIVERY);
  writeFileSync(join(dir, 'p.md'), 'text');
  assert.equal(readPrompt(dir, 'p.md/x.md'), undefined);
  assert.equal(writePrompt(dir, 'p.md/x.md', 'x', null).ok, false);
  assert.equal(readFileSync(join(dir, 'p.md'), 'utf8'), 'text');
});

test('a save keeps the hand-edited file as a version first, then the saved text', () => {
  const dir = flowProject(DELIVERY);
  const data = mkdtempSync(join(tmpdir(), 'lr-data-'));
  const path = join(dir, 'a.yaml');
  const made = createFlow(dir, 'a', DELIVERY, undefined, data)!;
  assert.deepEqual(made.saved && [made.saved.version, made.saved.by], [1, 'designer']);
  writeFileSync(path, readFileSync(path, 'utf8') + '# by hand\n');
  const file = readFlow(dir, 'a', undefined, data)!;
  assert.equal(file.saved, null);
  const d = parse(file.text) as Draft;
  d.budget_usd = 3;
  const saved = saveFlow(dir, 'a', d, file.version, undefined, data);
  assert.ok(saved.ok, JSON.stringify(saved));
  assert.equal(saved.file.saved?.version, 3);
  assert.deepEqual(listVersions(data, path).map((v) => [v.version, v.by]), [[3, 'designer'], [2, 'disk'], [1, 'designer']]);
  assert.equal(readFlow(dir, 'a', undefined, data)!.saved?.version, 3);
});

test('a new recipe whose version cannot be recorded is still created, with a warning; the name is taken', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-flows-'));
  const notAFolder = join(dir, 'data');
  writeFileSync(notAFolder, ''); // a data "folder" that is a file: the database cannot open
  const made = createFlow(dir, 'a', DELIVERY, undefined, notAFolder)!;
  assert.match(made.warning ?? '', /no version was recorded/);
  assert.equal(made.saved, null);
  assert.equal(readFileSync(join(dir, 'a.yaml'), 'utf8'), DELIVERY);
  assert.equal(createFlow(dir, 'a', DELIVERY, undefined, notAFolder), undefined);
});

test('a save whose version cannot be recorded still writes the file, with a warning; the next save that works lists the text', () => {
  const dir = flowProject(DELIVERY);
  const path = join(dir, 'a.yaml');
  writeFileSync(path, DELIVERY);
  const broken = join(dir, 'not-a-folder');
  writeFileSync(broken, ''); // a data "folder" that is a file
  const file = readFlow(dir, 'a')!;
  const d = parse(file.text) as Draft;
  d.budget_usd = 3;
  const first = saveFlow(dir, 'a', d, file.version, undefined, broken);
  assert.ok(first.ok, JSON.stringify(first));
  assert.match(first.file.warning ?? '', /saved, but no version was recorded: .+; the next save puts this text in History/);
  assert.equal(first.file.saved, null);
  assert.equal(first.file.versioned, false);
  assert.equal(readFileSync(path, 'utf8'), first.file.text);
  const data = mkdtempSync(join(tmpdir(), 'lr-data-'));
  d.budget_usd = 4;
  const second = saveFlow(dir, 'a', d, first.file.version, undefined, data);
  assert.ok(second.ok, JSON.stringify(second));
  assert.equal(second.file.warning, undefined);
  assert.deepEqual(listVersions(data, path).map((v) => [v.version, v.by]), [[2, 'designer'], [1, 'disk']]);
});

test('the warning for a version that was not recorded carries the first line of the error, at most 200 characters', () => {
  assert.equal(unrecorded(new Error('SQLITE_CANTOPEN: unable to open\n    at Database (node:sqlite)\n    at openDb')), 'saved, but no version was recorded: SQLITE_CANTOPEN: unable to open; the next save puts this text in History');
  const long = unrecorded(new Error('x'.repeat(500)));
  assert.equal(long, `saved, but no version was recorded: ${'x'.repeat(200)}…; the next save puts this text in History`);
  assert.match(unrecorded('plain'), /: plain;/);
});

test('a save whose file write fails is an error, never a warning', (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('chmod does not stop this writer here');
  const dir = flowProject(DELIVERY);
  const path = join(dir, 'a.yaml');
  writeFileSync(path, DELIVERY);
  const file = readFlow(dir, 'a')!;
  const d = parse(file.text) as Draft;
  d.budget_usd = 3;
  chmodSync(path, 0o444);
  try {
    assert.throws(() => saveFlow(dir, 'a', d, file.version, undefined, mkdtempSync(join(tmpdir(), 'lr-data-'))), /EACCES/);
  } finally {
    chmodSync(path, 0o644);
  }
  assert.equal(readFileSync(path, 'utf8'), DELIVERY);
});

test('without a data folder nothing is recorded, and saved is null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-flows-'));
  assert.equal(createFlow(dir, 'a')!.saved, null);
});

test('a recipe with no version reads as not versioned yet, one edited by hand as versioned but not current, and a broken database is not fatal', () => {
  const dir = flowProject(DELIVERY);
  const data = mkdtempSync(join(tmpdir(), 'lr-data-'));
  const path = join(dir, 'a.yaml');
  writeFileSync(path, DELIVERY);
  const fresh = readFlow(dir, 'a', undefined, data)!;
  assert.deepEqual([fresh.saved, fresh.versioned], [null, false]);
  assert.deepEqual(listVersions(data, path), [], 'a read writes nothing');
  createFlow(dir, 'b', DELIVERY, undefined, data);
  const b = join(dir, 'b.yaml');
  writeFileSync(b, readFileSync(b, 'utf8') + '# by hand\n');
  const edited = readFlow(dir, 'b', undefined, data)!;
  assert.deepEqual([edited.saved, edited.versioned], [null, true]);
  assert.deepEqual(readFlow(dir, 'b', undefined, join(data, 'lamproom.db'))!.saved, null); // a data "folder" that is a file: the database cannot open
});

test('a recipe that uses a library skill still saves when the database will not open: the file is written, with the two warnings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-flows-'));
  const recipe = 'budget_usd: 1\ndefaults: { adapter: claude-code, model: sonnet }\nsteps:\n  scan: { skill: /audit:lint }\n';
  writeFileSync(join(dir, 'a.yaml'), recipe);
  const broken = mkdtempSync(join(tmpdir(), 'lr-data-'));
  mkdirSync(join(broken, 'lamproom.db')); // a folder where the database file goes
  const rules = modelRules(broken);
  const opened = readFlow(dir, 'a', rules, broken)!;
  assert.deepEqual(opened.check.errors, []);
  const saved = saveFlow(dir, 'a', { ...parse(recipe), budget_usd: 2 }, opened.version, rules, broken);
  assert.ok(saved.ok, JSON.stringify(saved));
  assert.match(readFileSync(join(dir, 'a.yaml'), 'utf8'), /^budget_usd: 2$/m);
  assert.ok(saved.file.check.warnings.some((w) => w.startsWith('skill: the skills library could not be read, so library skills were not checked: ')), JSON.stringify(saved.file.check));
  assert.match(saved.file.warning ?? '', /^saved, but no version was recorded: /);
  // with the database working, a plugin the library lacks is still an error
  assert.deepEqual(checkFlow(dir, 'a', recipe, modelRules(mkdtempSync(join(tmpdir(), 'lr-data-')))).errors, ['steps.scan.skill: no plugin "audit" in plugins: or in the library; install it on the Library page']);
});
