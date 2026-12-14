import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultJql, freshTaskDraft, jiraGuess, mdPathProblem, railText, taskDraftOf, tasksProblem, toChoice } from './tasks-model.ts';

const repo = { ...freshTaskDraft(), kind: 'markdown' as const };
const jira = { ...freshTaskDraft(), kind: 'jira' as const, jira: { ...freshTaskDraft().jira, key: 'ING', jql: defaultJql('ING') } };
const ok = { jiraConnected: true, jql: 'ok' as const };

test('a fresh draft has no kind and the defaults', () => {
  assert.deepEqual(freshTaskDraft(), {
    kind: undefined,
    jira: { key: '', jql: '', sync: 'auto', everyMin: 15, importNow: true },
    github: { sync: 'auto', everyMin: 15, importNow: true },
    md: { where: 'repo', path: 'BACKLOG.md' },
  });
});

test('the Jira project is guessed from the repo name', () => {
  assert.equal(jiraGuess([{ key: 'PRT', name: 'Partner portal' }, { key: 'ING', name: 'Ingest pipeline' }], 'ingest-pipeline')?.key, 'ING');
  assert.equal(jiraGuess([{ key: 'OPS', name: 'Operations' }], 'ingest-pipeline'), undefined);
});

test('a Markdown path is inside the repo and ends in .md', () => {
  for (const p of ['BACKLOG.md', 'docs/roadmap.md', 'notes/Plan.MARKDOWN']) assert.equal(mdPathProblem(p), '');
  for (const p of ['../x.md', '/etc/x.md', '~/x.md', 'docs/../../x.md', 'notes.txt', '']) assert.notEqual(mdPathProblem(p), '');
});

test('Continue waits on the first rule that fails, in order', () => {
  assert.equal(tasksProblem(freshTaskDraft(), ok), 'pick one');
  assert.equal(tasksProblem(jira, { jiraConnected: false, jql: 'ok' }), 'Jira is not connected any more');
  assert.equal(tasksProblem({ ...jira, jira: { ...jira.jira, key: '' } }, ok), 'pick a Jira project');
  assert.equal(tasksProblem(jira, { jiraConnected: true, jql: 'checking' }), 'asking Jira…');
  assert.equal(tasksProblem(jira, { jiraConnected: true, jql: 'bad' }), 'fix the query');
  assert.equal(tasksProblem({ ...jira, jira: { ...jira.jira, jql: '  ' } }, ok), 'fix the query');
  assert.equal(tasksProblem(jira, { jiraConnected: true, jql: 'empty' }), '');
  assert.equal(tasksProblem(jira, ok), '');
});

test('a repo file must be a good path and, when the files are known, be in the repo', () => {
  assert.equal(tasksProblem(repo, { ...ok, repoFiles: ['README.md'] }), 'pick a file that is in the repo');
  assert.equal(tasksProblem({ ...repo, md: { where: 'repo', path: '../x.md' } }, ok), 'pick a file that is in the repo');
  assert.equal(tasksProblem(repo, { ...ok, repoFiles: ['BACKLOG.md'] }), '');
});

test('a repo file waits for the file list, and a list that failed or was cut short says so', () => {
  assert.equal(tasksProblem(repo, ok), 'listing the repo’s files…');
  assert.equal(tasksProblem(repo, { ...ok, repoFilesFailed: true }), 'the repo’s files could not be listed: pick a file on this machine');
  // A list GitHub cut short may not hold the file: the preview says whether it is there.
  assert.equal(tasksProblem(repo, { ...ok, repoFiles: ['README.md'], repoFilesPartial: true }), '');
});

test('a Markdown path takes \\ as a separator too, so ..\\ cannot climb out', () => {
  assert.equal(mdPathProblem('docs\\roadmap.md'), '');
  for (const p of ['..\\x.md', 'docs\\..\\..\\x.md', '\\x.md', 'docs/..\\..\\x.md']) assert.notEqual(mdPathProblem(p), '', p);
});

test('a file from this machine must be chosen; Jira rules do not apply to Markdown', () => {
  const machine = { ...repo, md: { where: 'machine' as const, path: 'BACKLOG.md' } };
  assert.equal(tasksProblem(machine, { jiraConnected: false, jql: 'bad' }), 'choose a file');
  const file = { name: 'b.md', content: '- [ ] a', tasks: 1, titles: ['a'] };
  assert.equal(tasksProblem({ ...machine, md: { ...machine.md, file } }, ok), '');
});

test('later needs nothing', () => {
  assert.equal(tasksProblem({ ...freshTaskDraft(), kind: 'later' }, { jiraConnected: false, jql: 'bad' }), '');
});

test('the draft becomes the choice the server takes', () => {
  assert.deepEqual(toChoice(jira), { kind: 'jira', jiraProject: 'ING', jql: 'project = ING AND statusCategory != Done', sync: 'auto', everyMin: 15, importNow: true });
  assert.deepEqual(toChoice(repo), { kind: 'markdown', path: 'BACKLOG.md' });
  const file = { name: 'b.md', content: '- [ ] a', tasks: 1, titles: ['a'] };
  assert.deepEqual(toChoice({ ...repo, md: { where: 'machine', path: 'BACKLOG.md', file } }), { kind: 'markdown', fileName: 'b.md', content: '- [ ] a' });
  assert.deepEqual(toChoice({ ...freshTaskDraft(), kind: 'later' }), { kind: 'later' });
});

test('the rail says what was picked', () => {
  assert.equal(railText(jira), 'Jira · ING');
  assert.equal(railText(repo), 'BACKLOG.md');
  assert.equal(railText({ ...repo, md: { where: 'machine', path: 'BACKLOG.md', file: { name: 'b.md', content: '', tasks: 0, titles: [] } } }), 'b.md');
  assert.equal(railText({ ...freshTaskDraft(), kind: 'later' }), 'later');
});

test('taskDraftOf turns the saved source back into a draft', () => {
  const j = taskDraftOf({ kind: 'jira', label: 'ING', jql: 'project = ING', sync: 'manual', everyMin: 60 });
  assert.equal(j.kind, 'jira');
  assert.deepEqual(j.jira, { key: 'ING', jql: 'project = ING', sync: 'manual', everyMin: 60, importNow: false });
  assert.deepEqual(taskDraftOf({ kind: 'markdown', label: 'docs/backlog.md' }).md, { where: 'repo', path: 'docs/backlog.md' });
  assert.deepEqual(taskDraftOf({ kind: 'markdown', label: 'ingest-q1-plan.md', fromMachine: true }).md, { where: 'machine', path: 'BACKLOG.md' });
  assert.equal(taskDraftOf(null).kind, 'later');
});

test('GitHub issues: gh must be logged in and the repo on GitHub; then the draft is the choice', () => {
  const gh = { ...freshTaskDraft(), kind: 'github' as const };
  assert.equal(tasksProblem(gh, { ...ok, github: 'signed-out' }), 'the GitHub CLI is not logged in');
  assert.equal(tasksProblem(gh, { ...ok, github: 'local' }), 'this repo is not on GitHub');
  assert.equal(tasksProblem(gh, { jiraConnected: false, jql: 'bad', github: 'ok' }), '');
  assert.deepEqual(toChoice({ ...gh, github: { sync: 'manual', everyMin: 60, importNow: false } }), { kind: 'github', sync: 'manual', everyMin: 60, importNow: false });
  assert.equal(railText(gh), 'GitHub Issues');
  assert.deepEqual(taskDraftOf({ kind: 'github', label: 'acme/shop', sync: 'auto', everyMin: 1440 }).github, { sync: 'auto', everyMin: 1440, importNow: false });
});
