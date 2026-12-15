---
tags: [lamproom, flow-design, seed, sdlc, skills]
module: Flow Design
---

# Software Delivery Flows

Three flows take software work from a task to a reviewed branch you land: `flows/feature.yaml` for a feature or change, `flows/bugfix.yaml` for a bug, and `flows/plan.yaml` for work too big for one branch. Each agent step runs one skill from `flows/skills/`. Each skill merges the best of the similar skills in the skill repos Alex collected, which `NOTICE` lists. Built 2026-12-15 on `feature/sdlc-flows`. They grow out of [[SDLC Flow]]. `flows/sdlc.yaml` stays as it is while it is on trial.

## Which flow

| Flow | For | Steps (✋ = you decide at a gate) |
|---|---|---|
| `feature` | One feature or change that fits one branch | triage ✋, spec ✋ when triage asks for one, implement, check, run_app, review |
| `bugfix` | One reported bug | reproduce ✋, fix, check, run_app, review |
| `plan` | Work too big for one branch | product ✋, design, spec_review ✋, breakdown ✋ |

**Why a bug gets its own flow:** a bug starts by proving the problem, a feature by deciding what to build. Before anyone fixes a bug, `reproduce` leaves a regression test that fails for the reported reason, finds the root cause and writes a diagnosis, and you approve that diagnosis. A feature starts with triage and maybe a spec. Routes in a flow branch only on pass or fail, so two short flows read more simply than one flow that branches on the kind of task.

**Why plan exists:** triage's Split and the spec skills' "too big for one change" need somewhere to go. The plan flow writes `specs/<slug>/PRODUCT.md`, `TECH.md` and `TASKS.md`. You import `TASKS.md` onto the board ([[Backlog File Shapes]]), then run each task with `feature`. That task's triage reads the spec it names and needs no new spec.

```mermaid
flowchart LR
  subgraph feature
    triage["triage ✋"] -->|pass| implement
    triage -->|fail| spec["spec ✋"]
    spec -->|pass| implement
    spec -.->|"fail ↺"| spec
    implement -->|pass| check -->|pass| run_app -->|pass| review
    check -.->|"fail ↺"| implement
    run_app -.->|"fail ↺"| implement
    review -.->|"fail ↺"| implement
  end
```

```mermaid
flowchart LR
  subgraph bugfix
    reproduce["reproduce ✋"] -->|pass| fix
    reproduce -.->|"fail ↺"| reproduce
    fix -->|pass| check -->|pass| run_app -->|pass| review
    check -.->|"fail ↺"| fix
    run_app -.->|"fail ↺"| fix
    review -.->|"fail ↺"| fix
  end
  subgraph plan
    product["product ✋"] -->|pass| design --> spec_review["spec_review ✋"]
    product -.->|"fail ↺"| product
    spec_review -->|pass| breakdown["breakdown ✋"]
    spec_review -.->|"fail ↺"| design
    breakdown -.->|"fail ↺"| breakdown
  end
```

At a gate, **Approve** takes the pass route and **Reject** with a note takes the fail route (above, a rework loop). **Fail the flow** ends the run. `check` and `run_app` are the same steps as in `sdlc.yaml` ([[SDLC Flow#Running the app]]). A review that fails sends the work back with its findings as the brief. An implement or fix step that stops early (the task is bigger or less clear than it looked) reports `fail`, which no route handles, so the run waits for you: **Approve**, **Retry this step** with a note, or **Fail the flow**.

## Skills

Each step names the skill it runs (`skill: /code-review`, which Lamproom turns into `/local:code-review`) and the skill folders it loads (`skills:`). A prompt file is left only where a step needs wiring that no skill should hold: `prompts/feature-spec.md` (one step writes both spec files), `prompts/branch-review.md` (which branch to diff against, and how to read the app report) and `prompts/plan-breakdown.md` (the task list's import shape).

```yaml
review:
  class: deep                                           # another model than implement's
  skill: /code-review                                   # the skill this step runs
  skills: [skills/code-review, skills/security-review]  # folders loaded for the step
  prompt: prompts/branch-review.md                      # this flow's wiring only
```

The skills don't name Lamproom or a flow. Each one says what it reads, what it writes, and when it passes or fails, so another flow can reuse it.

| Skill | Steps | Built on | Also from |
|---|---|---|---|
| `triage` | feature.triage | `sdlc-triage.md` and Oz's triage rubric | awesome-copilot (bug-reproduction-brief); pro-workflow (ideas) |
| `product-spec` | feature.spec, plan.product | Oz `write-product-spec`, by way of `sdlc-spec.md` | agent-skills (spec-driven-development, interview-me, idea-refine), gstack (spec, office-hours), awesome-copilot (prd) |
| `tech-spec` | feature.spec, plan.design | Oz `write-tech-spec`, by way of `sdlc-spec.md` | cleo (ct-spec-writer), awesome-copilot (create-specification, create-technical-spike) |
| `spec-review` | plan.spec_review | gstack's short CEO plan review | gstack (plan-eng-review), Oz (security-review-spec), awesome-copilot (threat-model-analyst, ponder), agent-skills (doubt-driven-development) |
| `task-breakdown` | plan.breakdown | agent-skills `planning-and-task-breakdown` | adk-recipes (sdlc-task-planner), cleo (ct-epic-architect), awesome-copilot (implementation-plan skills) |
| `implement` | feature.implement, bugfix.fix | `sdlc-implement.md` | agent-skills (incremental-implementation, source-driven-development), cleo (ct-task-executor), awesome-copilot (structured-autonomy-implement) |
| `test-first` | loaded beside implement and reproduce-bug | agent-skills `test-driven-development` | awesome-claude-code-toolkit (tdd-mastery, ideas) |
| `reproduce-bug` | bugfix.reproduce | agent-skills `debugging-and-error-recovery`, stopped before the fix | awesome-copilot (bug-receipt, bug-reproduction-brief) |
| `code-review` | feature.review, bugfix.review | `sdlc-review.md` (Oz `review-pr`) | Oz (validate-changes-match-specs), agent-skills (code-review-and-quality), gstack (review), awesome-copilot (intent-drift), cleo (validators) |
| `security-review` | loaded beside code-review | Oz `security-review-pr` | agent-skills, awesome-copilot (security-review, audit-integrity), awesome-claude-code-toolkit (ideas) |

Conventions the skills share:
- A spec is a folder, `specs/<slug>/`, with `PRODUCT.md`, whose behavior rules are numbered once through the file, and `TECH.md`. A question still open is written `**Open question:** …`.
- A bug diagnosis has six sections: Symptom, Reproduction, Root cause, Regression test, Fix direction, Risk.
- Findings are labelled 🚨 CRITICAL, ⚠️ IMPORTANT, 💡 SUGGESTION or 🧹 NIT, with `[SECURITY]` after the label of a security finding. The file ends with `Found: X critical, Y important, Z suggestions` or `No issues.` Any 🚨 or ⚠️ fails the step.
- A project with no test runner gets the project's check and exact manual steps, never a new test setup.

The skills are adapted from MIT-licensed repos: Oz, agent-skills, gstack, awesome-copilot and cleo. The Apache-2.0 repos and pro-workflow, which has no licence file, gave ideas only. `NOTICE` credits them all.

## Running them

As in [[SDLC Flow#Running it on a backlog]], with `feature` or `bugfix` as the flow. **Start** on a card fills in the project's default flow, so pick the flow in **New run**, or make `feature` the project's default. A flow for each task type is still a proposal ([[Task Types And Statuses]]). Run `plan` in a task workspace too: land its branch so the specs are on the base, then import `TASKS.md`.

## Calls made while building

Claude's calls, 2026-12-15, open to Alex's review:

- **Separate bug and feature flows**, plus a plan flow (see above). `sdlc.yaml` is left alone, because it is on trial and another worktree's tests read it.
- **Skills, not prompts.** The step instructions moved from `flows/prompts/sdlc-*.md` into skills, so a step in any flow can reuse them. The skills live with the flows, not in the app-wide library at `/library`.
- **Implement reports a verdict.** `implement → check` is `on_pass`, not `always`, so an implementer that stops early reaches you instead of bouncing between the check and the review until its attempts run out. `sdlc.yaml` still uses `always`.
- **The review reads one part of the implementer's notes.** `sdlc.yaml`'s review never reads them. Here it reads only the Rework section, where the implementer says why it left a finding as it was, and checks that reason against the code. Without it, a finding the implementer disputes comes back every round.
- **Security review rides with the code review**, in one step on the `deep` class, and writes into the same findings file. A separate step would cost a second deep run for every review.
- **Test-first is a method, not a step.** It is loaded beside `implement` and `reproduce-bug`. There is no separate step to prove the regression test fails, because a project whose check runs no tests (the demo app's is lint and a typecheck) couldn't show it.
- **`reproduce-bug` fails when it can't run the reproduction**, for example a UI bug in a project with no tests, where it can only write steps. You can still Approve at the gate.
- **The design may change `PRODUCT.md` on rework**, the smallest edit that answers a finding or your note, keeping rule numbers. Otherwise a review finding about a rule would come back every time.
- **The spec review asks no questions while it runs.** A gap only a person can fill becomes a finding, and you see it at its gate.
- **A change to a feature that already has a spec gets a spec of its own** that names the old spec's rules it replaces. Nothing keeps the old spec up to date afterwards.
- **You approve the task list.** `breakdown` has a gate: **Approve** before you import it, or **Reject** with a note to have it broken down again.

## Related

- [[SDLC Flow]]
- [[Approval Gates]]
- [[Branching Joining And Loops]]
- [[Backlog File Shapes]]
- [[Deferred Work#SDLC flow]]
