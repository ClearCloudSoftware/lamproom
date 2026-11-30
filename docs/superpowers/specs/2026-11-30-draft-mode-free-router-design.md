# Draft mode on OpenRouter's free router: design

2026-11-30. A small change. Awaiting Alex's approval.

## Intent

Test the app and its flows end to end without paying while Lamproom is being built. It's temporary: once the app is stable, free models aren't needed (Alex).

## Goals

- With draft mode on, every AI step of a run moves to OpenCode on `openrouter/openrouter/free`, Claude Code steps included (Alex).
- A draft run spends nothing: no OpenRouter money and no Claude subscription quota.

## Non-goals

- No free profile and no model classes in draft mode: OpenRouter's router picks a free model for each request (Alex picked approach C).
- No rate-limit handling. A 429 fails the step like any other provider error.
- `lr-run-agent`, `lr-run-flow --check` and the flow designer stay as they are.

## Anti-goals

- Anything hard to take out later: no change to the shape of `settings.json`, no migration.
- Getting around the approval rule. The router is ticked on the OpenCode models page like any free model, with its privacy warning.

## Constraints

- OpenRouter's free limits are 20 requests a minute, and 50 a day until the account has bought $10 of credit, then 1,000 a day. One `delivery` run can need more than 50.
- OpenRouter doesn't promise that the router picks only models that can use tools, and it doesn't say which model answered. Some steps will fail because of the model.
- Free providers may keep prompts and train on them, and the prompts include the project's code.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| A | Free models in the `budget` profile's OpenCode cells | Uses the classes and needs no new settings, but the budget profile does two jobs |
| B | A new `free` profile column | Clearest on the page, but needs a settings migration in and out, and its Claude Code cells mean nothing |
| **C** | **Every AI step on `openrouter/free`** | **Least code, and keeps working when OpenRouter drops a model. But it doesn't use the classes, you can't tell which model ran, and tool support isn't promised** |

Alex picked C on 2026-11-30. Two other ideas were dropped: OpenCode copies of the flows, because they drift from the real flows, and Lamproom choosing free models itself, because it guesses at quality and gets around the approval rule.

## Design

Items marked *(Claude's call)* were proposed in the conversation and are open to Alex's correction.

- **The switch** is the existing `draft` setting, resolved app → project type → project. It is already on the wizard, the project page and `/settings`. *(Claude's call)*
- **Where it acts.**
  - `lr-run-flow` looks up the project by `--folder` before it loads the flow.
  - When the project's resolved `draft` is on, step resolution in `packages/cli/src/flow-config.ts` gives every AI step `adapter: opencode`, `model: openrouter/openrouter/free`, no effort and no class. This overrides a step's own `adapter:`, `model:`, `class:` and `effort:`.
  - Shell steps are untouched. Everything else on a step stays: prompt, guards, write roots, limits, gates and budget. Both adapters declare the same capabilities, and guards run through OpenCode's guard plugin, so the built-in flows' steps carry over.
  - The second load in a workspace gets the same flag. *(Claude's call)*
- **What it covers.** Project flows and the internal steps (repo analyst, backlog importer), since both run through `lr-run-flow` on the project's folder. A resumed run keeps what it started with, as today.
- **Approval.** A draft run is refused before launch if the router isn't approved, with the usual *approve it in Settings → Agents → OpenCode models* line. It is warned about like any free model. *(Claude's call)*
- **What a run shows.** The launch line says `draft mode`, and the run records the model that ran, so cost views don't book draft runs to a step's usual model. *(Claude's call)*
- **The Draft mode page.** The page drops *"Saved now; Lamproom does not act on it yet."*, says what draft mode does, and repeats the free-model warning. *(Claude's call)*
- **Taking it out later.** The change is one constant, one branch in resolution and the page text. A Deferred Work item records that draft mode should be removed or redefined once the app is stable.
- **Docs.** `Cost And Control/Draft Mode.md` and `Projects/Project Settings.md` describe what shipped.

## Left to the builder

- How the flag reaches resolution: a `ModelRules` field or a `loadFlow` option.
- The launch line's exact wording.
- Two tests:
  - a draft-mode project's flow runs every AI step on the router and leaves shell steps alone;
  - a draft run is refused when the router isn't approved.

## Open, for later

- What draft mode means once free models are no longer needed: removed, or back to "the cheapest models" from the PRD. This goes into `docs/Lamproom/Deferred Work.md`.
