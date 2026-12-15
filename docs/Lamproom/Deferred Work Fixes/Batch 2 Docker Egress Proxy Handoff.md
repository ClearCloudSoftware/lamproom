---
tags: [lamproom, deferred-work, handoff]
module: Deferred Work
---

# Batch 2 Docker Egress Proxy Handoff

Branch `fix/deferred-b2-egress-proxy` (from `dev` at `100b616`, 2026-12-14) works through Batch 2 of the Deferred Work
batches (2026-12-14, a local plan): the Docker egress proxy and the meter that prices its model calls. Each fixed entry
is gone from [[Deferred Work]]; what is left of an entry is still there. The calls made without asking and the checks no
one has run are listed for review in [[Deferred Work#Batch 2 review]].

This note is the record of what changed, written for the user guide that will come later.

## What changed for you

Everything here is about a run whose steps run in Docker boxes (a Normal or Untrusted project, or `sandbox: { runtime: docker }`), whose agents reach the outside only through the run's egress proxy.

### Sandboxing

- **An allowed tunnel now leaves a line in the run's `egress.jsonl`** when it closes, once it reached its host (a dial that times out or is refused writes none): `{"kind":"tunnel","host":"example.com","sent":1589,"received":5230}`, the bytes the box sent the host and got back. Before, the log showed refusals and model calls only, so it couldn't show that a box reached a host on its list (`onConnect`, `packages/adapters/src/exec/egress-proxy.ts`).
- **A request from this machine into a box with a wrong or missing token** leaves an `{"kind":"inbound","reason":"the inbound token is wrong"}` line (`onInbound`).
- **The proxy has timeouts.** A dial out that hasn't connected in 10 seconds is given up. A tunnel, a CONNECT that never sends its TLS hello, and a model call that move no byte either way for 10 minutes are closed. A model call cut that way books what it saw, marked `cut`, and frees its slot: before, a stalled answer held one of the run's 16 metered-call slots until the box gave up (`CONNECT_MS`, `IDLE_MS`).
- **A host allowed at a gate that Lamproom gave up on is taken back.** When the proxy doesn't answer an *allow* within 5 seconds, the run prints `-- sandbox: could not allow <host>: …` and doesn't pin the host. The proxy used to add it anyway when it got to the line, so the run's boxes could reach it until the run ended; now a `disallow` follows it and removes it (`allow` in `packages/adapters/src/exec/run-proxy.ts`, the `disallow` op in `egress-proxy-main.ts`).
- **OpenRouter's fallback `models` list may name 64 models at most.** A call with more is refused with `the body's models lists more than 64 names` (403) and never sent.

### Cost And Control

- **An OpenRouter call is counted at what OpenRouter says it billed.** Its answer carries `usage.cost` (OpenRouter's usage accounting, on every answer), and the proxy books that figure. Before, it priced the call at the price saved when the model was approved, which reads low when OpenRouter sends the call to a dearer provider, and for a call with fallback models guessed the dearest of them. For a call on your own provider key (BYOK), `cost` is only OpenRouter's fee, so the provider's charge (`cost_details.upstream_inference_cost`) is added to it. An answer without `usage.cost` is priced as before; Claude calls are priced from Lamproom's Claude price list as before (`usageOf` in `meter.ts`, `onRoute` in `egress-proxy.ts`).
- **Spend that comes after a step's cost was folded is counted.** When the proxy doesn't answer a step's flush in time, the step's cost is folded without the spend lines still on their way. Such a line now adds to that step run's recorded cost, through a `cost` event in `flow.jsonl`, and so to the flow's budget and the project's cap, as far as it takes the proxy's total past what the agent's CLI reported (a step costs the larger of the two). It counts while `lr-run-flow` is still running; one that comes after it has finished is only in `egress.jsonl` ([[Deferred Work#Docker egress proxy leftovers]]). Code: `onLate` and `feed` in `packages/cli/src/flow-run.ts`, the `cost` event in `packages/core/src/flow/engine.ts`.

### Behind the scenes

- **A throw in `lr-run-flow`'s proxy callbacks can no longer end the run.** `run-proxy.ts` calls `onEvent`, `onExit` and `onSilent` inside a guard.
- **A model name the meter reads from an answer is kept only when it is made of `[\w.:/@+-]`,** up to 200 characters, so an escape sequence never reaches `egress.jsonl` (`MODEL` in `meter.ts`).
- **An answer whose end was still held back when the box left is booked as `cut`.** The meter books a call as whole when the answer's end has passed through it, and as cut when the call closes first; before, it could book a call as whole while backpressure still held back Anthropic's final output count.
- **Fallback models are deduplicated** before the price of the dearest is looked up.
- **`sandboxFor` needs a proxy's `envFor` and `routesFor`** (`flow-run.ts`), so a box can't be handed the untagged routes, which fail closed. The spend event's `run` is always set, and the dead branch for a call without one is gone.
- **One egress host pattern.** `EGRESS_HOST` and `isEgressHost` live in `packages/core/src/egress.ts`, which imports nothing, so the flow loader (`flow-config.ts`), `lr-run-flow`'s allow at a gate and the flow designer's form (`app/flows/draft.ts`) judge a host the same way.
- **Tests for the gaps the review listed:** the meter's `data:` with no space, a CRLF stream fed one character at a time and a `message_delta` that repeats the input and cache counts; a route handler that throws frees its slot; each route's prices as `openRunProxy` builds them; a route that checks bodies but doesn't meter sends the body byte for byte; the max test's `dear` half no longer depends on timing; a late line after the fold; and a parallel run's metered spend coming off the next run's budget.

## Calls made without asking

1. **Timeouts are 10 s to connect and 10 minutes idle.** The idle time is generous on purpose: a non-streaming model answer sends nothing until it is done, and Anthropic's own SDK waits 10 minutes. If wrong: a stalled call holds a metered slot up to 10 minutes, or a model that thinks silently for longer is cut.
2. **The idle timeout covers the box's side of a tunnel from the CONNECT on,** so a box that opens a CONNECT and never sends its hello is closed too; one timer instead of two. The connect timeout is on the dial out only. If wrong: nothing that moves bytes is affected.
3. **A BYOK call books `cost` plus `cost_details.upstream_inference_cost`.** OpenRouter's usage docs call `cost` the amount charged to your account, and its BYOK page says that is 5% of the usual price. The docs don't say outright what `cost` holds for BYOK, so this rests on those two pages. If wrong: a BYOK run counts the provider's charge, which isn't on your OpenRouter bill, toward its budget.
4. **`usage.cost` wins whenever it is there,** on the OpenRouter route only; an Anthropic answer that carried one would be ignored. If wrong: a wrong `cost` from OpenRouter is counted as given; the CLI's report stays the floor.
5. **A body with more than 64 fallback models is refused,** not cut to 64. Cutting would change what OpenRouter is asked. If wrong: an agent that sends a longer list fails its call (OpenCode and Claude Code send none).
6. **A late spend line adds only what moves the booked cost** (the larger of the CLI's report and the proxy's total), so the two are still never added. It moves the run's `costAt` to the late line's time. If wrong: a late line just after midnight on the 1st moves that run's whole cost into the new month.
7. **A late line goes through the loop's inbox, like every other event,** so it counts only while the loop runs. Feeding it after the loop would write `state.json` after the run's end line was printed. If wrong: a line in the last seconds of a run is lost to the cost (it stays in `egress.jsonl`).
8. **`disallow` removes one entry per host, the last one added,** and leaves a tunnel already open alone. `lr-run-flow` never allows a host already on the list, so the last entry is the one the failed allow added. If wrong: a tunnel opened in the moment between the late allow and its disallow stays open until it closes.
9. **Only a wrong or missing token writes an `inbound` line,** as the entry asked; a name that isn't a box of this run, or a box that doesn't answer, writes none.
10. **The meter keeps a model name only when it is `[\w.:/@+-]{1,200}`,** the second of the entry's two fixes, so no reader has to clean it. If wrong: a model id with another character (none is known) is logged without its name; its tokens still count.
11. **Item 12, OpenCode's cold start, was not tried.** It needs a real OpenCode step on OpenRouter with Alex's key; its entry is unchanged.

## How it was checked

- **Seen failing before the change:** the meter's `usage.cost` test (`packages/adapters/test/meter.test.ts`), and eight tests in `packages/adapters/test/egress-proxy.test.ts`, run against `dev`'s proxy code: the tunnel line, the inbound line, `usage.cost` on the OpenRouter route, the 64-model cap, the stalled answer, the quiet tunnel and the stuck dial (the three timeout tests hung until the test's limit), and the 16-call test, which the stalled calls before it left full. All pass after.
- **Written with the change, failing by what they check but not run before it:** the model-name lines in `meter.test.ts`; the `disallow` op and the disallow after a given-up allow (`packages/adapters/test/run-proxy.test.ts`); `cost adds a late amount…` (`packages/core/test/engine.test.ts`); the late-line test (`packages/cli/test/flow-run.test.ts`).
- **Added as guards, passing before and after:** the meter's `data:` and CRLF and repeated-field tests, the throwing handler, the byte-for-byte body, each route's prices, the parallel run's spend and the `sandboxFor` tests.
- **From the code review:** `disallow() takes an allow back…` (`egress-proxy.test.ts`) and the stuck dial's *no tunnel line* both failed with the fix taken out (the `splice`, the `connect` gate) and pass with it.
- **Not tested:** a route call's connect timeout (the tunnel's is), and booking an answer cut by backpressure as `cut` (the last fix under *Behind the scenes*), whose race needs the box's socket to fill while the answer's end is already read ([[Deferred Work#Docker egress proxy leftovers]]).
- **Suites:** `pnpm test:packages` 1761 tests, 1752 pass, 8 skipped, 1 fail: `an app that never answers fails after the wait` (`packages/cli/test/app-check.test.ts`, a file this batch doesn't touch) failed while other sessions' suites ran on the machine and passes alone (20 of 20). `pnpm test:app` 204 pass. `pnpm typecheck:packages`, `pnpm typecheck:app` and `pnpm lint` clean; `pnpm build` passes. Docker was up with `lamproom:cli`, so the Docker-gated proxy tests ran.
- **No code review yet:** the coordinating session runs it.
- No browser check: nothing on a page changed (the designer's egress field uses the same rule as before).

## Left for later

- [[Deferred Work#Docker egress proxy leftovers]]: a late spend line after `lr-run-flow` has finished, and the two untested paths above.
- [[Deferred Work#Real runs]]: one real OpenRouter call to confirm `usage.cost`.
- OpenCode's cold start, unchanged.
