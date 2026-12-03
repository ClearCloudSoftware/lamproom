import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hostCommand } from '../src/exec/host.ts';

const NPM = 'C:\\Users\\a\\AppData\\Roaming\\npm';
const OPENCODE = 'C:\\Users\\a\\.opencode\\bin';
// Windows' own spelling of the keys: `Path`, not `PATH`.
const env = { Path: `C:\\Windows\\system32;${OPENCODE};${NPM}`, PathExt: '.COM;.EXE;.BAT;.CMD;.VBS;.JS', APPDATA: 'C:\\Users\\a\\AppData\\Roaming', ComSpec: 'C:\\Windows\\system32\\cmd.exe' };
// npm puts a `claude` sh script beside `claude.cmd`: it must not be picked.
const files = new Set([`${NPM}\\claude`, `${NPM}\\claude.cmd`, `${NPM}\\opencode.cmd`, `${OPENCODE}\\opencode.exe`, 'C:\\Windows\\system32\\cmd.exe'].map((f) => f.toLowerCase()));
const isFile = (p: string) => files.has(p.toLowerCase());

/** cmd.exe's special-character pass: outside quotes `^x` is x, and a bare & | < > ( ) would be an operator. */
function caretPass(line: string): string {
  let out = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '^') {
      out += line[++i];
      continue;
    } else if (!quoted && '&|<>()'.includes(c)) throw new Error(`cmd would read ${c} as an operator in ${line}`);
    out += c;
  }
  return out;
}

/** cmd.exe's percent pass at the command line expands a defined %NAME% or %NAME:…%, from any `%` to the next. */
function assertNoExpansion(line: string) {
  const defined = new Set(Object.keys(env).map((k) => k.toUpperCase()));
  for (const [, name] of line.matchAll(/(?=%([^%]*)%)/g)) assert.ok(!defined.has(name.split(':')[0].toUpperCase()), `cmd would expand %${name}% in ${line}`);
}

/** How node.exe splits its command line into argv (the C runtime's rules). */
function argv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inArg = false;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') {
      let n = 0;
      for (; line[i] === '\\'; i++) n++;
      if (line[i] === '"') {
        cur += '\\'.repeat(n >> 1);
        if (n % 2) cur += '"';
        else quoted = !quoted;
      } else {
        cur += '\\'.repeat(n);
        i--;
      }
    } else if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ' ' || c === '\t')) {
      if (inArg) out.push(cur);
      cur = '';
      inArg = false;
      continue;
    } else cur += c;
    inArg = true;
  }
  if (inArg) out.push(cur);
  return out;
}

describe('hostCommand', () => {
  const mcp = JSON.stringify({ mcpServers: { lr: { command: 'node', args: ['C:\\a b\\ask.js', 'x,y'], env: { Q: '"1" & 2' } } } });
  const args = ['--mcp-config', mcp, 'a "quoted" & b, c', '%PATH%', '%Path:~0,5%', '%APPDATA%\\x', '%%', 'x^y^', 'a|b<c>d', '(e) )', 'tail\\', 'mid\\"q', '', '!PATH!', 'semi;colon=eq', 'tab\there'];

  test('runs an npm .cmd shim through cmd.exe, every " & and , escaped twice, and the arguments arrive intact', () => {
    const r = hostCommand('claude', args, 'win32', env, isFile);
    assert.equal(r.command, 'C:\\Windows\\system32\\cmd.exe');
    assert.deepEqual(r.args.slice(0, 4), ['/d', '/v:off', '/s', '/c']);
    assert.equal(r.windowsVerbatimArguments, true);
    assert.equal(r.args.length, 5);
    // `/s`: cmd drops the first and last quote and runs the rest.
    const line = r.args[4];
    assert.ok(line.startsWith('"') && line.endsWith('"'));
    const inner = line.slice(1, -1);
    const file = `"${NPM}\\claude.cmd" `;
    assert.ok(inner.startsWith(file), inner);
    const rest = inner.slice(file.length);
    assert.doesNotMatch(rest, /(?<!\^\^\^)["&,]/);
    // Pass 1: cmd /c runs the line; pass 2: the shim's `%*` hands the same text through cmd again.
    assertNoExpansion(inner);
    const once = caretPass(inner).slice(file.length);
    assert.deepEqual(argv(caretPass(once)), args);
  });

  test('the cmd.exe is always an absolute path, so one planted in the cwd (a worktree) is never run', () => {
    const bare: Record<string, string> = { ...env };
    delete bare.ComSpec;
    const cmd = (extra: Record<string, string>) => hostCommand('claude', [], 'win32', { ...bare, ...extra }, isFile).command;
    assert.equal(cmd({ COMSPEC: 'D:\\Win\\System32\\cmd.exe' }), 'D:\\Win\\System32\\cmd.exe');
    assert.equal(cmd({ SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\cmd.exe');
    assert.equal(cmd({ ComSpec: 'cmd.exe', SystemRoot: '.' }), 'C:\\Windows\\System32\\cmd.exe');
    assert.equal(cmd({}), 'C:\\Windows\\System32\\cmd.exe');
  });

  test('a relative PATH entry (the cwd\'s) is never searched', () => {
    files.add('.\\nope.cmd');
    assert.deepEqual(hostCommand('nope', [], 'win32', { ...env, Path: `.;${env.Path}` }, isFile), { command: 'nope', args: [] });
  });

  test('an .exe on PATH comes back as its path', () => {
    assert.deepEqual(hostCommand('opencode', ['serve'], 'win32', env, isFile), { command: `${OPENCODE}\\opencode.exe`, args: ['serve'] });
  });

  test('a command not on PATH comes back unchanged, so ENOENT stays ENOENT', () => {
    assert.deepEqual(hostCommand('nope', ['a'], 'win32', env, isFile), { command: 'nope', args: ['a'] });
  });

  test('off Windows the command comes back unchanged', () => {
    assert.deepEqual(hostCommand('claude', args, 'darwin', env, isFile), { command: 'claude', args });
  });

  test('a line break in an argument is refused, since cmd would cut the line there', () => {
    assert.throws(() => hostCommand('claude', ['a\nb'], 'win32', env, isFile), /line break/);
  });
});
