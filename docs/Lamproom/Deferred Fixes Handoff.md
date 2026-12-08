---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Deferred Fixes Handoff

Branch `fix/deferred-batches-1-3` (from `dev` at `f104059`, 2026-12-08) works through the first three batches of the
Deferred Work triage (2026-12-08, a local note that sorted [[Deferred Work]] into what Claude can fix alone and what
needs Alex): a test suite and lint that tell the truth, the quick fixes, and no Lamproom process left
running without you knowing. The plan is `docs/superpowers/plans/2026-12-08-deferred-batches-1-3.md`.

This note is the record of what changed, written for the user guide that will come later: each fix as a person using
Lamproom meets it, the calls made without asking, and how each was checked. Each fixed entry is gone from
[[Deferred Work]]; what is left of an entry is still there.

## What changed for you

### Runs

### Inbox

### Projects

### Imports

### Flows

### Costs

### Artifacts

### Settings

### Terminal

### Behind the scenes

- The test suite no longer fails at random: the proxy's network test used to be reported as failed on some runs although every check in it passed.

## Calls made without asking

Each choice made on Alex's behalf: what was decided, why, and what it costs if it is wrong.

## How it was checked

- Task 1: `for i in $(seq 40); do node --test packages/adapters/test/egress-proxy.test.ts >/dev/null 2>&1 || echo "fail $i"; done` — no `fail` line in 40 runs (the same loop never failed in 20 runs before the change on this machine, so the fix rests on the missing listener, not on a reproduced failure).

## Left for later

Entries of [[Deferred Work]] this branch rewrote or added:
