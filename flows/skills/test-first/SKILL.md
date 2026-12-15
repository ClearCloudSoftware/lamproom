---
name: test-first
description: Method for writing the failing test before the code, loaded beside a step that changes code or reproduces a bug. Red for the right reason, green with the least code, then tidy. Covers testing behavior through public interfaces, test names, mocking only at boundaries, bug regression tests, and what to verify when a test can't come first.
---

# Test first

Write the test for a behavior before the code that provides it. A test you watched fail and then pass shows the change does what it claims; a test written afterwards tends to describe the code as it happens to be.

## Before the first test

- Find how this repository tests: the framework, where tests live and how they're named, the helpers and fixtures, and the commands for one test file and for the whole suite (package scripts, Makefile, CI config, README). Use those commands, preferring a checked-in wrapper (`./gradlew`, `make test`, a package script) to a global tool, and copy the style of the tests next to the code you change.
- **No test setup:** if the repository has no test runner, don't add one unless the task asks for it. Say so in your output file, and verify with the project's check plus exact manual steps: what to run or do, with what input, and what should happen.

## The loop

1. **Red.** Write one test for the next behavior and run it. It must fail on its assertion, for the reason you expect: the behavior is missing or wrong. A compile error, a bad import, a missing fixture or a typo is not red yet: fix the test, stubbing what doesn't exist yet if you must, until the assertion is what fails. A test that passes at once tests nothing new: make it able to fail, or find out why the behavior already exists.
2. **Green.** Write the least code that makes it pass: not the general solution, not the abstraction. Run it and the tests around it.
3. **Tidy.** With everything green, clean up names, duplication and structure, in the code and the tests. Behavior is fixed now: re-run after each edit, and if a test goes red, undo the edit rather than change the test.
4. **Repeat** for the next behavior, keeping each slice small enough for one test. Run the whole suite before you finish, but not again on unchanged code.

## Good tests

- **Behavior through the public interface.** Call the code as its users do (an exported function, an API route, a CLI command, a component found by its role or label) and assert on what they get: the return value, the response, the saved state, the text shown. Don't test private helpers, call order or internal structure: a test that breaks while behavior stays the same is a liability.
- **One behavior per test**, so a red test says what broke. Several assertions about one outcome are fine.
- **Names that state the behavior**: `rejects an empty title`, `returns 404 for an unknown task`; never `works` or `test 3`. Use the repository's naming form.
- **Each test stands alone**: arrange, act, assert, with its own data, nothing shared or left behind, no reliance on order. A little repetition that keeps a test readable beats a clever shared helper.
- **Real code over mocks.** Prefer the real thing, then a fake (an in-memory version), then a stub. Mock only at a boundary a test can't control: the network, an outside service, the clock, randomness. Never mock the code under test, and assert outcomes, not internal calls.
- **Deterministic**: fixed times and seeds, no sleeps, no real network. A flaky test fails the check for no reason.
- **Edges, not just the happy path**: empty, missing, boundary and invalid input, and the error path, each in its own test.
- **The lowest level that shows the behavior**: a unit test for logic, an integration test where the behavior crosses a boundary (a route and its database), an end-to-end test only where the repository already has them.
- **Avoid**: assertions that restate the setup or still pass with the code deleted; large snapshots no one reads; tests of the framework or a library; skipped or disabled tests; tests written only to raise coverage.

## Bugs

1. Before any fix, write a test that reproduces the report: its input or steps, asserting what should happen. Put it with the existing tests for that code, named for the behavior.
2. Run it and see it fail with the reported symptom: the wrong value, the error, the crash. A failure for any other reason doesn't reproduce the bug. If you can't make it fail, the bug isn't reproduced: don't fix blind; say so in your output file.
3. If your step only reproduces the bug, stop here and leave the test failing: not skipped, not marked as expected to fail. If the test already exists, run it and see it fail before you change anything.
4. Fix the cause until the test passes as written. Never weaken its assertion, skip it or delete it to get green; if the test itself is wrong, correct it to match the report and say why in your output file. Keep the test: it stops the bug coming back.

## When a test can't come first

Test-first is for behavior. It doesn't fit pure styling or layout, configuration and wiring, generated code, renames and moves, docs, dependency bumps or a throwaway spike. Don't write a test that checks nothing a person wouldn't see by looking, such as that a class name is present. Verify instead:

- the project's check passes: types, lint, build and the existing tests;
- generated code comes from the repository's generator, run on its source, never from edits by hand;
- configuration works where it's read: build it, or start it if the step allows;
- for a visual change, your output file names the page or screen and what to look at.

A behavior that is hard to test usually lacks a seam: a hard-wired clock, a global, a dependency built inside the function. Pass it in (a parameter, a constructor argument) when the task's change needs it; otherwise note it in your output file.

## In your output file

List each test you added or changed, with what it proves and that you saw it fail before it passed. For a bug, give the test's failing output before the fix and, once fixed, the passing run. Never claim a test passed that you didn't run.
