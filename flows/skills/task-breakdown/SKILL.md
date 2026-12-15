---
name: task-breakdown
description: Breaks an approved spec (PRODUCT.md with numbered rules, plus TECH.md) into an ordered task list - one branch of work per task, vertical slices, dependencies first, acceptance criteria citing rule numbers, every rule covered and nothing added. Use when turning a spec into tasks that fresh agents will build one at a time.
---

# Task breakdown

Turn an approved spec into an ordered list of tasks. Each task is done later, on its own branch, by a fresh agent that knows only the task's text, the spec folder and the code; it is checked, reviewed and landed on its own. Write tasks that whoever triages them would send straight to implementation: the behavior and how to tell it works are clear, and the change is small and fits the code. Write no code, and change no file but the task list and your output file.

## Inputs

- **The spec**: a folder with `PRODUCT.md` (what and why, with numbered behavior rules) and `TECH.md` (how).
- **A review of the spec**, if one was done: its findings.
- **The task** the spec was written for: background only. Where it and the spec differ, follow the spec.
- **The repository**: the code the spec touches.

## Steps

1. **Read first.** `PRODUCT.md` and `TECH.md` in full, then the review, then the code `TECH.md` names: enough to judge how big each change is and where two changes would collide. Note every rule number; each must end up in a task. If the repository keeps a backlog file, check it, so you don't plan what it already lists.
2. **Find what would block a task**: a rule that can't be tested as written, `PRODUCT.md` and `TECH.md` disagreeing, a rule that needs a design `TECH.md` doesn't give, an `**Open question:**` still in the spec, or a review finding the spec leaves unanswered.
   - If only a person can settle it, ask with `ask_user` (`ask_user_batch` for several), giving the options you see and the one you'd pick. Write each answer into the task it affects.
   - With no answer: if it decides a detail (a label, a default, a limit), plan on the most cautious reading and state that assumption in the task. If it decides what gets built, fail.
   - A finding the spec already answers needs nothing. Don't plan a suggestion the spec didn't take up.
3. **Map the work.** For each rule: what `TECH.md` changes for it, what that needs first (data before the logic that uses it, logic before the screen that shows it), and what the code already does. A rule the code already meets, such as one about what must not change, goes into the criteria of every task that could break it.
4. **Cut vertical slices.** A task delivers one behavior that a user or caller can try, through every layer it needs (storage, logic, interface), tests included. Never all the storage, then all the API, then all the screens: none of those can be tried alone.
   - Start with the thinnest path through the main rules that works end to end. Later tasks add the other rules, states and edge cases to it.
   - Something several slices need that would overload the first (a migration, a shared component) may be a task of its own, if it can be checked alone and leaves the app working. Its criteria cite the `TECH.md` section; its body names the rules it unblocks.
5. **Size each task to one branch.**
   - **Too big**: more than a few hundred changed lines or about ten files, two unrelated subsystems (the layers of one feature are fine), more than five criteria, or "and" in the title. Split it.
   - **Too small**: every task costs a whole run (triage, implementation, checks, review) and a person's landing. A rename, a constant or a type alone is not a task: fold it into the first task that needs it. A spec that fits one branch is one task; don't split it for show.
   - Work that can't be split and won't fit one branch means the spec must say how to stage it: fail.
6. **Order them.** Dependencies first: no task needs code from a later one. After the first slice, put the riskiest work early (a migration, an external service, a risk `TECH.md` names), so a wrong design shows before much is built on it. Two tasks that could run side by side must not change the same code; if they would, make one build on the other.
7. **Keep the app working after every task.** Each task, landed after the ones it builds on, leaves the project's checks passing and the app working. A slice that can't be shown yet stays unreachable (not linked or routed) until the task that completes it. A replacement too big for one task goes in stages that each work: the new path beside the old, then the switch, then removing the old.
8. **Cover every rule; add nothing.** Every rule number appears in some task's criteria. A rule split across tasks says which part each covers ("rule 5, by status"). Add no task, criterion or extra the spec doesn't describe: no `TECH.md` follow-ups, no feature flags or tooling it doesn't name, and no separate tasks for tests, docs, research or release. Tests ship with the task whose behavior they test.

## Write each task

Use the format the step's prompt gives; if it gives none, use this one:

```markdown
## 1. Filter the list
### Keep the chosen filter after a reload
Users lose their place when the page reloads, so the status filter should survive it. Covers only rules 5–6 of `specs/list-filters/PRODUCT.md`: filtering by owner (rules 7–9) is another task. Follow `TECH.md` under "Filter state", where the design is settled. Builds on "Filter the list by status".
#### Acceptance criteria
- After a reload, the list keeps the status filter chosen before it (rule 5)
- A copied link with a filter applied opens the list with that filter (rule 5)
- An unknown status in the address shows the whole list and no error (rule 6)
```

- **Group** (`##`): a milestone, in build order, ending with something a person can try. One group is fine for a small spec. Put nothing between a group heading and its first task: text there makes an import read the group as a task.
- **Title** (`###`): a short verb phrase for the outcome, unique in the list. Not "Part 2" or "Backend for filters", and no number: the order lives in the file, and an import matches tasks by title.
- **Body**: two to five plain sentences: what to build and why; the spec folder and the rules it covers, adding that the others belong to other tasks, so no one builds them early or counts them missing; the parts of `TECH.md` it follows and the main files they name; and, if it needs earlier tasks, "Builds on" with their exact titles. It must read alone: no "as above", no "see task 3", no copy of the spec. No bullet that starts with bold text: an import reads one as a task.
- **Acceptance criteria** (`####`): at most five statements that a reviewer or a test can check, each about behavior someone can observe and each citing its rule numbers. Leave out standing checks such as "tests pass": they run for every task.
- No estimates, priorities, labels or branch names.

## Output

Write the list where the step's prompt says, or else in your output file, in this order:

1. A `#` title naming the spec folder.
2. **Coverage**: a table of every rule number (ranges are fine) and the tasks that cover it.
3. **Notes**, only when there are any: assumptions and the questions behind them, review findings carried into a task, and tasks that need care when they land (a migration, a security-sensitive change, an external service).
4. The groups and their tasks, in build order.

Keep 1 to 3 as plain text and a table, with no `##` heading: an import reads every `##` as a group of tasks and skips what comes before the first.

When the list has a file of its own, your output file gives its path, the number of tasks and the order to run them in.

If a task list for this spec already exists, update it rather than start again, and keep the titles of the tasks that stay.

On fail, write no task list. In your output file, write only what's missing: each gap, the rules it blocks, and what the spec must say instead.

## Before you finish

- Every rule number from 1 to the last is in the coverage table and in some task's criteria.
- Every criterion cites a rule, or a `TECH.md` section for a task that only enables others.
- No task needs a later one; every task fits one branch; every title is unique.
- No placeholder text is left, and nothing goes beyond the spec.

## Verdict

- **pass**: every rule is covered by a task, every task fits one branch, and the list adds nothing the spec doesn't describe.
- **fail**: the spec can't be broken down as written. Name what's missing in the reason, for example `rule 7 contradicts TECH.md "Sync"; rule 12 can't be tested as written`.
