import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrResult } from '../api.ts';
import { consented, withoutFiles } from './pr-consent.ts';

const refusal = (githubFiles?: string[]): PrResult => ({ ok: false, error: 'no', ...(githubFiles && { githubFiles }) });

test('the .github/ tick counts only on the refusal that listed the files, and ends with the next answer', () => {
  const listed = refusal(['.github/ci.yml']);
  assert.equal(consented(listed, undefined), false, 'not ticked');
  assert.equal(consented(listed, listed), true, 'ticked on that answer');
  // the push went through, or was refused for another reason, or for .github/ again: each is a new answer
  for (const next of [{ ok: true, url: 'u', updated: false } as PrResult, refusal(), refusal(['.github/ci.yml'])]) assert.equal(consented(next, listed), false);
  assert.equal(consented(refusal(), refusal()), false, 'a refusal with no list never takes a tick');
  assert.equal(consented(undefined, listed), false);
});

test('the .github/ refusal names its files once on the page: the sentence loses its list', () => {
  const files = ['.github/workflows/x.yml', '.github/a b.yml'];
  const error = `lr/task-a changes 2 file(s) under .github/, and GitHub runs workflows from the pushed branch's own files, with the repo's secrets; review them, then allow it: ${files.join(', ')}`;
  assert.equal(withoutFiles(error, files), `lr/task-a changes 2 file(s) under .github/, and GitHub runs workflows from the pushed branch's own files, with the repo's secrets; review them, then allow it:`);
  assert.equal(withoutFiles(`${error}, and 3 more`, files), `${error.slice(0, error.indexOf('allow it:') + 9)} the first 2 are listed below, and 3 more`);
  assert.equal(withoutFiles('no gh', undefined), 'no gh');
  assert.equal(withoutFiles('something else: x', ['y']), 'something else: x');
});
