import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteBranchCommand, fileCommand, prCommands, prTarget } from './commands.ts';

const at = (root: string, on?: string) => ({ repo: { root, sub: '', base: 'main', head: 'abc1234' }, row: { id: 'a', path: `${root}/w`, branch: 'lr/task-a', ...(on && { on }) } });

test('a file name chosen by an agent is one safe word in the command the page shows', () => {
  const evil = "src/$(touch pwned) it's.ts";
  const quoted = String.raw`'src/$(touch pwned) it'\''s.ts'`;
  assert.equal(fileCommand(at('/r'), 'abc1234', evil), `$ git -C /r show abc1234 -- ${quoted}`);
  assert.equal(fileCommand(at('/r'), undefined, evil), `$ git -C /r diff main...lr/task-a -- ${quoted}`);
  assert.equal(fileCommand(at('/r'), undefined, 'src/a.ts'), '$ git -C /r diff main...lr/task-a -- src/a.ts');
});

test('the repo path goes into the commands quoted too, when it has a space', () => {
  assert.equal(fileCommand(at('/my repo'), undefined, 'a.ts'), "$ git -C '/my repo' diff main...lr/task-a -- a.ts");
  assert.match(prCommands(at('/my repo'))[0], /^git -C '\/my repo' push /);
});

test('the pull request preview names the base, and both bases for a stacked task', () => {
  const plain = at('/r');
  assert.equal(prTarget(plain), 'main');
  assert.match(prCommands(plain)[1], / --base main /);
  const stacked = at('/r', 'lr/task-parent');
  assert.equal(prTarget(stacked), 'lr/task-parent while its pull request is open, otherwise main');
  assert.match(prCommands(stacked)[1], / --base <lr\/task-parent while its pull request is open, otherwise main> /);
  // a ref name may hold $(…): inside the placeholder it is quoted too, since a shell expands a <word> before it fails
  const evil = at('/r', 'lr/task-$(touch pwned)');
  assert.match(prCommands(evil)[1], / --base <'lr\/task-\$\(touch pwned\)' while its pull request is open, otherwise main> /);
});

test('the command that deletes a kept branch names the repo, so it works from any folder, and quotes both', () => {
  assert.equal(deleteBranchCommand('/r', 'lr/task-a'), 'git -C /r branch -D lr/task-a');
  assert.equal(deleteBranchCommand('/my repo', "lr/task-it's"), String.raw`git -C '/my repo' branch -D 'lr/task-it'\''s'`);
});
