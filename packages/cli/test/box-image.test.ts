import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_REF, imageFor } from '../src/box-image.ts';
import type { Toolchain } from '../src/analysis.ts';

test('python with a version maps to its slim image', () => {
  assert.equal(imageFor([{ language: 'python', version: '3.12', evidence: ['pyproject.toml'] }])?.image, 'python:3.12-slim');
});
test('a missing version takes the default', () => {
  assert.deepEqual(['python', 'dotnet', 'rust', 'go', 'java', 'c'].map((language) => imageFor([{ language, version: null, evidence: [] } as Toolchain])?.image),
    ['python:3.13-slim', 'mcr.microsoft.com/dotnet/sdk:9.0', 'rust:1-slim', 'golang:1', 'eclipse-temurin:21-jdk', 'gcc:14']);
});
test('a version that is not plain takes the default', () => {
  assert.equal(imageFor([{ language: 'python', version: '3.12; rm', evidence: [] }])?.image, 'python:3.13-slim');
});
test("Java's legacy 1.8 maps to its major", () => {
  assert.equal(imageFor([{ language: 'java', version: '1.8', evidence: [] }])?.image, 'eclipse-temurin:8-jdk');
  assert.equal(imageFor([{ language: 'java', version: '17', evidence: [] }])?.image, 'eclipse-temurin:17-jdk');
});
test("a bare .NET major is its N.0 tag; C/C++ ignores the version (a language standard such as 17 is no gcc tag)", () => {
  assert.equal(imageFor([{ language: 'dotnet', version: '8', evidence: [] }])?.image, 'mcr.microsoft.com/dotnet/sdk:8.0');
  assert.equal(imageFor([{ language: 'dotnet', version: '8.0', evidence: [] }])?.image, 'mcr.microsoft.com/dotnet/sdk:8.0');
  assert.equal(imageFor([{ language: 'c', version: '17', evidence: [] }])?.image, 'gcc:14');
});
test('node alone needs no project image; node beside python gives python', () => {
  assert.equal(imageFor([{ language: 'node', version: '24', evidence: [] }]), null);
  assert.equal(imageFor([{ language: 'node', version: null, evidence: [] }, { language: 'python', version: '3.11', evidence: [] }])?.image, 'python:3.11-slim');
});
test('two non-node toolchains: the first wins, the other is reported', () => {
  const r = imageFor([{ language: 'rust', version: '1.83', evidence: [] }, { language: 'python', version: '3.12', evidence: [] }]);
  assert.equal(r?.image, 'rust:1.83-slim');
  assert.deepEqual(r?.others.map((t) => t.language), ['python']);
});
test('no toolchains: no project image', () => assert.equal(imageFor([]), null));
test('image references: tags and digests pass, spaces and options do not', () => {
  assert.ok(IMAGE_REF.test('ghcr.io/org/image@sha256:abc') && IMAGE_REF.test('python:3.12-slim'));
  assert.ok(!IMAGE_REF.test('--privileged') && !IMAGE_REF.test('a b'));
});
