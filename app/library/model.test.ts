import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PluginView } from './api.ts';
import { dot, matches, netTools, short, skillChanges } from './model.ts';

const plugin = (over: Partial<PluginView> = {}): PluginView => ({
  name: 'audit', url: 'https://github.com/acme/lr-audit.git', commit: 'a'.repeat(40), installedAt: '2026-12-06T10:00:00.000Z',
  latest: null, checkedAt: null, hooks: false, mcp: false,
  skills: [{ slug: 'deps', description: 'Audit dependencies.', tools: ['Read'], manifest: '' }], usedBy: [], ...over,
});
const use = [{ flow: 'f', step: 's', skill: 'deps' }];

test('netTools keeps the tools that reach outside the workspace, rules on them included', () => {
  assert.deepEqual(netTools(['Read', 'Bash(git status:*)', 'WebFetch', 'Grep', 'WebSearch']), ['Bash(git status:*)', 'WebFetch', 'WebSearch']);
});

test('the dot shows an update first, then whether any step uses the plugin', () => {
  assert.equal(dot(plugin({ latest: 'b'.repeat(40), usedBy: use })), 'update');
  assert.equal(dot(plugin({ latest: 'a'.repeat(40), usedBy: use })), 'used');
  assert.equal(dot(plugin()), 'unused');
});

test('skillChanges lists what an update adds and drops', () => {
  assert.deepEqual(skillChanges(['a', 'b'], ['b', 'c']), { added: ['c'], removed: ['a'] });
  assert.deepEqual(skillChanges(['a'], ['a']), { added: [], removed: [] });
});

test('the search matches a name, URL, skill or description, in any case', () => {
  for (const q of ['AUD', 'acme', 'deps', 'dependencies', '  ']) assert.ok(matches(plugin(), q), q);
  assert.ok(!matches(plugin(), 'secret'));
  assert.equal(short('0123456789abcdef'), '0123456');
});
