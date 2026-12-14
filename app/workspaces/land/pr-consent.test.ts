import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrResult } from '../api.ts';
import { consented } from './pr-consent.ts';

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
