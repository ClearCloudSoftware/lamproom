import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseMarkdown, tickBox, tickBoxOrWhy, tickedKeys } from '../src/ticket/markdown/normalize.ts';

const here = import.meta.dirname;

test('parses PRD backlog shapes with acceptance_criteria and non_goals', async () => {
  const content = await readFile(join(here, 'fixtures/markdown/sample.md'), 'utf8');
  const tasks = parseMarkdown(content, 'markdown');

  assert.equal(tasks.length, 3);

  assert.equal(tasks[0]?.importKey, 'rotate-refresh-tokens-on-every-use');
  assert.equal(tasks[0]?.title, 'Rotate refresh tokens on every use');
  assert.equal(tasks[0]?.body, 'Short description.');
  assert.deepEqual(tasks[0]?.acceptanceCriteria, [
    'Users keep their session across the rotation.',
    'No window where both tokens are valid.',
  ]);
  assert.deepEqual(tasks[0]?.nonGoals, ['Revoking old tokens from other devices.']);
  assert.equal(tasks[0]?._hint.titleSlug, 'rotate-refresh-tokens-on-every-use');
  assert.equal(tasks[0]?._hint.upstream, undefined);

  assert.equal(tasks[1]?.importKey, 'backfill');
  assert.equal(tasks[1]?.title, 'Backfill the audit log');
  assert.equal(tasks[1]?.body, 'Historical rows need the new columns.');
  assert.equal(tasks[1]?._hint.upstream, 'backfill');
  assert.equal(tasks[1]?._hint.titleSlug, 'backfill-the-audit-log');

  assert.equal(tasks[2]?.importKey, 'rotate-refresh-tokens-on-every-use-2');
  assert.equal(tasks[2]?.title, 'Rotate refresh tokens on every use');
  assert.equal(tasks[2]?.body, 'A second task with the same title lands with a `-2` key.');
});

test('preserves body content verbatim including shell-metacharacters (Review Focus #5)', () => {
  const content = '## x\n\nbody with `backtick` and $(pwd) and ; rm -rf / inline.\n';
  const [t] = parseMarkdown(content, 'markdown');
  assert.equal(t?.body, 'body with `backtick` and $(pwd) and ; rm -rf / inline.');
});

test('# and #### headings do not open a task', () => {
  const content = '# top\n\n#### sub\n\n## only\n\nbody.\n';
  const tasks = parseMarkdown(content, 'markdown');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.title, 'only');
});

test('a file with no ## takes ### as its tasks', () => {
  assert.deepEqual(parseMarkdown('### a\n\nx.\n\n### b\n', 'markdown').map((t) => t.title), ['a', 'b']);
});

test('with no ##, a #### Acceptance criteria section belongs to its ### task', () => {
  const [t] = parseMarkdown('### a\n\nx.\n\n#### Acceptance criteria\n\n- one\n', 'markdown');
  assert.equal(t!.body, 'x.');
  assert.deepEqual(t!.acceptanceCriteria, ['one']);
});

test('a ## with nothing of its own is a group: its ### headings are the tasks', () => {
  assert.deepEqual(parseMarkdown('## a\n\n### b\n\nx.\n', 'markdown').map((t) => t.title), ['b']);
});

test('a ## with text keeps an unknown ### section in its text', () => {
  const [t] = parseMarkdown('## a\n\nbefore.\n\n### Acceptance criteria\n\n- one\n\n### And after\n\nafter.\n', 'markdown');
  assert.match(t!.body!, /^before\./);
  assert.match(t!.body!, /And after/);
  assert.match(t!.body!, /after\.$/);
  assert.deepEqual(t!.acceptanceCriteria, ['one']);
  assert.doesNotMatch(t!.body!, /Acceptance criteria|one/);
});

test('a group whose only content before its first ### is an HTML comment is still a group', () => {
  const tasks = parseMarkdown('## G\n\n<!-- notes for the team -->\n\n### T\n\nbody.\n\n### U\n\nu.\n', 'markdown');
  assert.deepEqual(tasks.map((t) => [t.title, t.body]), [['T', 'body.'], ['U', 'u.']]);
  // Other HTML is text of its own: the ## stays one task.
  assert.deepEqual(parseMarkdown('## G\n\n<div>kept</div>\n\n### T\n\nbody.\n', 'markdown').map((t) => t.title), ['G']);
});

test('### Acceptance criteria under a group\'s task is that task\'s criteria', () => {
  const [t, ...rest] = parseMarkdown('## G\n\n### T\n\nbody.\n\n### Acceptance criteria\n\n- x\n', 'markdown');
  assert.equal(rest.length, 0);
  assert.deepEqual([t!.title, t!.body, t!.acceptanceCriteria], ['T', 'body.', ['x']]);
});

test('a file mixing a ## task and a ## group reads both', () => {
  const tasks = parseMarkdown('## A\n\ntext.\n\n## Group\n\n### B\n\nx.\n', 'markdown');
  assert.deepEqual(tasks.map((t) => t.title), ['A', 'B']);
});

test('a ## Out of scope or ## Non-goals followed by ### headings is still skipped whole', () => {
  assert.deepEqual(parseMarkdown('## Out of scope\n\n### Mobile app\n\nnot now.\n\n### Billing\n\nlater.\n', 'markdown'), []);
  assert.deepEqual(parseMarkdown('## Non-goals\n\n### Mobile app\n\nnot now.\n', 'markdown'), []);
});

test('a group heading with an {#id} block stays a task, and its ### headings are tasks too', () => {
  const [epic, story, ...rest] = parseMarkdown('## Intl {#intl .epic}\n\n### Story {#s .story parent=intl}\n\nx.\n', 'markdown');
  assert.equal(rest.length, 0);
  assert.deepEqual([epic!.title, epic!.importKey, epic!.type, epic!.body], ['Intl', 'intl', 'epic', undefined]);
  assert.deepEqual([story!.title, story!.importKey, story!.type, story!.parentKey, story!.body], ['Story', 's', 'story', 'intl', 'x.']);
});

test('#### Acceptance criteria under a group\'s task is a section', () => {
  const tasks = parseMarkdown('## G\n\n### T\n\nbody.\n\n#### Acceptance criteria\n\n- x\n', 'markdown');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.title, 'T');
  assert.equal(tasks[0]!.body, 'body.');
  assert.deepEqual(tasks[0]!.acceptanceCriteria, ['x']);
});

test('prose before the first ## is dropped', () => {
  const content = 'preamble\n\n## first\n\nbody.\n';
  const tasks = parseMarkdown(content, 'markdown');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.body, 'body.');
});

test('task without body sets body to undefined', () => {
  const content = '## only\n';
  const [t] = parseMarkdown(content, 'markdown');
  assert.equal(t?.body, undefined);
});

test('rejects a file with a duplicate explicit {#id}', () => {
  const content = '## X {#same}\n\n## Y {#same}\n';
  assert.throws(() => parseMarkdown(content, 'markdown'), /duplicate explicit id.*same/i);
});

test('accepts inline bold/italic/code in heading text', () => {
  const content = '## **Rotate** `tokens` _carefully_\n\nbody.\n';
  const [t] = parseMarkdown(content, 'markdown');
  assert.equal(t?.title, 'Rotate tokens carefully');
  assert.equal(t?._hint.titleSlug, 'rotate-tokens-carefully');
});

test('body spans multiple paragraphs until the next heading', () => {
  const content = '## a\n\npara one.\n\npara two.\n\n## b\n\nx.\n';
  const [t] = parseMarkdown(content, 'markdown');
  assert.equal(t?.body, 'para one.\n\npara two.');
});

test('body keeps the prose before the acceptance criteria; the criteria are not part of it', () => {
  const [t] = parseMarkdown('## a\n\nbefore.\n\n### Acceptance criteria\n\n- one\n', 'markdown');
  assert.equal(t?.body, 'before.');
  assert.deepEqual(t?.acceptanceCriteria, ['one']);
});

test('shape B: bold bullets under a grouping heading are the tasks', () => {
  const content = [
    '## Backlog',
    '',
    '- **Filter list by status** — add a dropdown',
    '* **Export CSV**: from the table',
    '- **Log out everywhere {#auth-12}**',
    '- a plain bullet is not a task',
    '',
    '### Done when',
    '',
    '- every session ends',
    '',
    '### Out of scope',
    '',
    '- `src/legacy/**`',
    '',
  ].join('\n');
  const tasks = parseMarkdown(content, 'markdown');
  assert.deepEqual(tasks.map((t) => [t.importKey, t.title, t.body]), [
    ['filter-list-by-status', 'Filter list by status', 'add a dropdown'],
    ['export-csv', 'Export CSV', 'from the table'],
    ['auth-12', 'Log out everywhere', undefined],
  ]);
  assert.equal(tasks[0]?.acceptanceCriteria, undefined);
  assert.deepEqual(tasks[2]?.acceptanceCriteria, ['every session ends']);
  assert.deepEqual(tasks[2]?.nonGoals, ['src/legacy/**']);
});

test('task-list bullets: - [ ] **Title.** text is a task; the box and a closing . or : are not part of the title', () => {
  const content = [
    '## MVP',
    '',
    '- [ ] **Add a todo.** Type in a text input and press Enter.',
    '- [x] **Delete a todo:** Each todo has a delete button.',
    '- [ ] a plain checkbox is not a task',
    '',
  ].join('\n');
  assert.deepEqual(parseMarkdown(content, 'markdown').map((t) => [t.importKey, t.title, t.body]), [
    ['add-a-todo', 'Add a todo', 'Type in a text input and press Enter.'],
    ['delete-a-todo', 'Delete a todo', 'Each todo has a delete button.'],
  ]);
});

test('a ## Out of scope or ## Non-goals section is not a task, nor are its bullets', () => {
  const content = '## Add a todo\n\nType it.\n\n## Out of scope\n\nAccounts and sync.\n\n## Non-goals\n\n- **Tags** — later\n';
  assert.deepEqual(parseMarkdown(content, 'markdown').map((t) => t.title), ['Add a todo']);
});

test('AC is an alias for acceptance criteria', () => {
  const [t] = parseMarkdown('## a\n\n### AC\n\n- one\n', 'markdown');
  assert.deepEqual(t?.acceptanceCriteria, ['one']);
});

test('attribute block: {#id .type parent=key} sets the key, type and parent, in any order after #id', () => {
  const [epic, story, task] = parseMarkdown('## Intl billing {#intl .epic}\n\n## Bill in currency {#bic .story parent=intl}\n\n## Minor units {#mu parent=bic .task}\n', 'markdown');
  assert.deepEqual([epic!.importKey, epic!.type, epic!.parentKey], ['intl', 'epic', undefined]);
  assert.deepEqual([story!.type, story!.parentKey], ['story', 'intl']);
  assert.deepEqual([task!.type, task!.parentKey], ['task', 'bic']);
});
test('attribute block works on shape B bullets too', () => {
  const [t] = parseMarkdown('## Billing\n\n- **CHF symbol** {#chf .bug parent=bic} — shows $\n', 'markdown');
  assert.deepEqual([t!.importKey, t!.type, t!.parentKey, t!.title], ['chf', 'bug', 'bic', 'CHF symbol']);
  assert.equal(t!.body, 'shows $');
});
test('a block with an unknown type or token stays in the title, untyped', () => {
  const [a, b] = parseMarkdown('## A {#a .feature}\n\n## B {#b owner=me}\n', 'markdown');
  assert.equal(a!.title, 'A {#a .feature}'); assert.equal(a!.type, undefined);
  assert.equal(b!.title, 'B {#b owner=me}');
});
test('a block with two types stays in the title', () => {
  const [a] = parseMarkdown('## A {#a .bug .task}\n', 'markdown');
  assert.equal(a!.title, 'A {#a .bug .task}');
});

const BOXES = ['## MVP', '', '- [ ] **Add a todo.** Type it.', '- [ ] **Delete a todo:** A button.', '- [x] **Edit a todo** — inline', '- **No box** — plain', '', '## Heading task', '', 'Text', ''].join('\r\n');

test('tickBox ticks only that bullet\'s box and changes no other byte', () => {
  const out = tickBox(BOXES, 'delete-a-todo', 'Delete a todo')!;
  assert.equal(out, BOXES.replace('- [ ] **Delete', '- [x] **Delete'));
  assert.equal(out.length, BOXES.length);
  // the other unticked box is untouched, and the CRLFs stay
  assert.ok(out.includes('- [ ] **Add a todo.**'));
  assert.equal(out.split('\r\n').length, BOXES.split('\r\n').length);
});

test('tickBox finds a task by its title when the key is unknown, unless two tasks share the title', () => {
  assert.equal(tickBox(BOXES, 'agent-made-key', 'Add a todo'), BOXES.replace('- [ ] **Add', '- [x] **Add'));
  const twice = '## A\n\n- [ ] **Same** one\n- [ ] **Same** two\n';
  assert.equal(tickBox(twice, 'nope', 'Same'), undefined);
  assert.match((tickBoxOrWhy(twice, 'nope', 'Same') as { why: string }).why, /2 tasks/);
  assert.equal(tickBox(twice, 'same-2', 'whatever'), twice.replace('- [ ] **Same** two', '- [x] **Same** two'));
});

test('tickBox returns undefined for a box already ticked, a task with no box, a heading-shape task and an unknown key', () => {
  assert.equal(tickBox(BOXES, 'edit-a-todo', 'Edit a todo'), undefined);
  assert.equal(tickBox(BOXES, 'no-box', 'No box'), undefined);
  assert.equal(tickBox(BOXES, 'heading-task', 'Heading task'), undefined);
  assert.equal(tickBox(BOXES, 'ghost', 'Ghost'), undefined);
  assert.deepEqual(
    ['the box is already ticked', 'the task has no box to tick', 'the task has no box to tick', 'no task with that key or title is in the file'],
    [
      (tickBoxOrWhy(BOXES, 'edit-a-todo', '') as { why: string }).why,
      (tickBoxOrWhy(BOXES, 'no-box', '') as { why: string }).why,
      (tickBoxOrWhy(BOXES, 'heading-task', '') as { why: string }).why,
      (tickBoxOrWhy(BOXES, 'ghost', 'Ghost') as { why: string }).why,
    ],
  );
});

test('tickBox works on an explicit id, a BOM and non-ASCII text before the box', () => {
  const content = '\uFEFF## Ünïcode\n\n- [ ] **Ship it {#ship-1}** — now\n';
  assert.equal(tickBox(content, 'ship-1', 'Ship it'), content.replace('[ ]', '[x]'));
});

test('a ticked box imports as done; an unticked one carries no status', () => {
  const [a, b, c] = parseMarkdown(BOXES, 'markdown');
  assert.equal(a!.extras?.statusCategory, undefined);
  assert.equal(b!.extras?.statusCategory, undefined);
  assert.equal(c!.extras?.statusCategory, 'done');
  assert.deepEqual([...tickedKeys(BOXES)], ['edit-a-todo']);
});
