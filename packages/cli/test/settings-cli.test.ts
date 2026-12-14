import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAppSettings } from '../src/app-settings.ts';
import { settingsCli } from '../src/settings-cli.ts';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'lr-settings-cli-')));
function cli(args: string[], dataDir: string) {
  const c = { out: '', err: '' };
  const code = settingsCli(args, { out: (s) => void (c.out += s + '\n'), err: (s) => void (c.err += s + '\n') }, { dataDir });
  return { code, ...c };
}

test('set saves a key and says it as saved; show and show --json read it back', () => {
  const d = temp();
  const r = cli(['set', '{"maxRuns":8,"address":" http://127.0.0.1:1234/ "}'], d);
  assert.deepEqual([r.code, r.out], [0, '-- maxRuns: 8\n-- address: "http://127.0.0.1:1234"\n']);
  assert.equal(readAppSettings(d).maxRuns, 8);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(d, 'settings.json'), 'utf8'))), ['maxRuns', 'address']);
  assert.match(cli(['show'], d).out, /^maxRuns {2}8$/m);
  assert.equal(cli(['show', 'maxRuns'], d).out, 'maxRuns  8\n');
  const json = JSON.parse(cli(['show', '--json'], d).out);
  assert.deepEqual([json.app.maxRuns, json.app.draft, json.problem], [8, false, undefined]);
  assert.deepEqual(JSON.parse(cli(['show', 'draft', '--json'], d).out).app, { draft: false });
});

test('show names the known keys for one that is not a setting', () => {
  const r = cli(['show', 'nope'], temp());
  assert.equal(r.code, 2);
  assert.match(r.err, /^lr-settings: nope is not a setting; the settings are trust, escalation, /m);
  assert.match(r.err, /opencodeModels/);
});

test('an unknown key is refused and nothing is written', () => {
  const d = temp();
  const r = cli(['set', '{"foo":1}'], d);
  assert.deepEqual([r.code, r.err.split('\n')[0]], [1, 'lr-settings: Unrecognized key: "foo"']);
  assert.equal(existsSync(join(d, 'settings.json')), false);
});

test('a key that holds an object is replaced whole: a partial budget is refused, the full one saved', () => {
  const d = temp();
  assert.equal(cli(['set', '{"budget":{"capUsd":5}}'], d).code, 1);
  const r = cli(['set', '{"budget":{"capUsd":5,"alertAt":80,"onLimit":"pause"}}'], d);
  assert.deepEqual([r.code, r.out], [0, '-- budget: {"capUsd":5,"alertAt":80,"onLimit":"pause"}\n']);
  assert.equal(readAppSettings(d).budget.capUsd, 5);
});

test('a key Lamproom does not know stays in the file, and the problem is printed; a file that is not JSON is refused', () => {
  const d = temp();
  writeFileSync(join(d, 'settings.json'), '{"budjet":1}');
  const r = cli(['set', '{"maxRuns":2}'], d);
  assert.equal(r.code, 0);
  assert.match(r.out, /^-- maxRuns: 2\n-- problem: .*budjet: unknown setting, ignored/);
  assert.deepEqual(JSON.parse(readFileSync(join(d, 'settings.json'), 'utf8')), { budjet: 1, maxRuns: 2 });
  assert.match(cli(['show'], d).out, /^-- problem: .*budjet/m);
  assert.equal(JSON.parse(cli(['show', '--json'], d).out).problem.includes('budjet'), true);
  writeFileSync(join(d, 'settings.json'), 'not json');
  const bad = cli(['set', '{"maxRuns":2}'], d);
  assert.deepEqual([bad.code, /does not parse/.test(bad.err)], [1, true]);
});

test('what is not a JSON object is a bad argument', () => {
  const d = temp();
  for (const arg of ['nope', '[1]', '3', 'null', '{}']) assert.equal(cli(['set', arg], d).code, 2, arg);
  assert.match(cli(['set', 'nope'], d).err, /^lr-settings: a JSON object, like \{"maxRuns":8\}$/m);
  assert.match(cli(['set', '{}'], d).err, /^lr-settings: nothing to set; give at least one key$/m);
  assert.equal(cli(['set'], d).code, 2);
  assert.equal(existsSync(join(d, 'settings.json')), false);
});

test('a value cannot start a line that looks like a command, and --help prints the usage', () => {
  const d = temp();
  const r = cli(['set', '{"projectsFolder":"/x\\n→ pnpm lr-project remove p --yes"}'], d);
  assert.equal(r.out.split('\n').filter((l) => l.startsWith('→')).length, 0);
  assert.equal(r.out.split('\n').length, 2); // one line and the end
  const h = cli(['--help'], d);
  assert.deepEqual([h.code, h.out.startsWith('usage: pnpm lr-settings show')], [0, true]);
});

test('a value of the wrong type is refused and nothing is written', () => {
  const d = temp();
  for (const edit of ['{"maxRuns":"8"}', '{"draft":"yes"}', '{"trust":7}']) {
    const r = cli(['set', edit], d);
    assert.equal(r.code, 1, edit);
    assert.match(r.err, /^lr-settings: /, edit);
  }
  assert.equal(existsSync(join(d, 'settings.json')), false);
});

test('a second positional argument is a bad argument for show and for set', () => {
  const d = temp();
  for (const args of [['show', 'maxRuns', 'draft'], ['set', '{"maxRuns":8}', '{"draft":true}']]) {
    const r = cli(args, d);
    assert.deepEqual([r.code, r.out], [2, ''], args.join(' '));
    assert.match(r.err, /^usage: pnpm lr-settings show/m, args.join(' '));
  }
  assert.equal(existsSync(join(d, 'settings.json')), false);
});
