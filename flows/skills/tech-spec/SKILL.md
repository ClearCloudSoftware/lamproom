---
name: tech-spec
description: Write TECH.md beside an existing PRODUCT.md, saying how the change will be built, grounded in how the code works today. Covers the changes, the decisions and their trade-offs, and a test plan that checks PRODUCT.md's rules by number. Use after a product spec is written, or to revise a design after review findings.
---

# Tech spec

Write `TECH.md`: how the change that `PRODUCT.md` describes will be built in this repository. It goes beside `PRODUCT.md`, in the spec folder the step names (by default `specs/<slug>/`). `PRODUCT.md` says what and why; `TECH.md` says how, and only how. Its readers review the design, break it into tasks or build it, and have nothing but this file, `PRODUCT.md` and the code.

Don't write the code or try things out in the repository: change no file but `TECH.md`, `PRODUCT.md` when this step writes it too or a finding needs it (see On rework), and the step's output file.

Inputs: the task, `PRODUCT.md` with its numbered behavior rules, and the repository. On rework, also review findings or a person's note on your last `TECH.md`.

## Steps

1. **Read `PRODUCT.md` in full**, from the file, even if you wrote it a moment ago. If `TECH.md` already exists, read it and revise it: keep what still holds, change what the new input changes. If there is no `PRODUCT.md`, the task's own requirements take its place; never invent behavior nobody asked for.
2. **Read the code where the change lands** before you decide anything. Don't describe code you haven't opened.
   - The repository's notes on how it is built, such as `AGENTS.md`, `CONTRIBUTING.md` or architecture docs.
   - The entry points the rules touch (a route, command, handler or component). Follow one real path through to storage and back.
   - The data model: schema, migrations, stored files or settings, and how the project changes them.
   - The closest existing feature that does something similar: it is the pattern to follow.
   - The tests around it and the command that runs them: framework, levels, helpers and fixtures.
   - For any library API you plan to use, the installed package's code, types or bundled docs, not your memory of it.
3. **Use the project's words.** Name new types, tables, modules and settings with the terms the code and `PRODUCT.md` already use. One concept, one name. If a word means different things in two parts of the code, keep them apart and say which you mean.
4. **Design the smallest change that meets every rule.** Reuse the helpers, components and dependencies the code already has before adding any. Where there is more than one sensible way, choose one and record why (see Decisions). If the code makes a rule impossible, or far costlier than it looks, say so by its number: fix the rule if this step also writes `PRODUCT.md`, otherwise raise it as an open question.
5. **Don't guess what only trying can tell**, such as whether a library handles a case, how fast something runs on real data, or a platform limit. Describe the smallest spike that settles it: the one question, the experiment, the result that decides each way, and which part of the design waits on it. Keep that part small and separate, so either result changes only it.
6. **Ask a person only what the code and inputs can't answer**, and only when the answer changes the design: a limit only they know, such as cost, scale, where it runs or what comes next. Use `ask_user` (`ask_user_batch` for several) with the fewest questions that matter. If no answer comes, choose the option that is easier to undo and write it down as an assumption. If a wrong guess would be costly to undo (lost data, a public interface, a migration), leave it as an open question instead.
7. **Write `TECH.md`** in the shape below, then go through Before you finish.
8. In your output file, give the path to `TECH.md`, the chosen direction in a few lines, any open question, and on rework the Review answers.

## What TECH.md holds, in this order

Start with a title. If the work is too big for one change, say so on the next line and give a Build order.

1. **Context**: how the code works today where the change lands, and the files that matter: each path, the function, type or table in it, and its role. Only what the change touches or must stay consistent with; no tour of the codebase.
2. **Proposed changes**: what changes, file by file or module by module:
   - new or changed types, state and components;
   - data: schema or stored-format changes, defaults for new fields, and what happens to data that already exists;
   - interfaces: routes, commands, flags, events, settings or file formats, each with its fields, types and errors;
   - dependencies: any new one, why the installed ones can't do the job, and what it costs;
   - for each operation that writes data or calls out: what happens when it fails halfway, when it runs twice at once, and when it times out;
   - patterns: the existing code each change copies, and the reason wherever it departs from the code's patterns.

   A signature, a schema or a few lines of pseudo-code are fine where they pin down an interface. The implementation is not.
3. **Decisions**, wherever there was more than one sensible way: the question, the options, the choice, what it costs, why it fits this code, and any assumption it rests on. Mark the ones that are hard to undo later: stored formats, public interfaces, migrations.
4. **Testing and validation**: how each rule in `PRODUCT.md` will be checked, by its number: a test (its file, its level and what it asserts), the project's check, or exact steps a person follows. Plan tests at the level the project already tests that kind of code, with its existing helpers.
   - Account for every rule. Give each important one a test or the project's check; the rest may share a test or get a manual step. Say why any rule gets no check.
   - Name the existing tests that guard what must not regress.
   - If the repository has no test runner, don't plan one unless the task asks for it: say so, and use the project's check plus exact manual steps.
5. Only when they add something:
   - **Risks**: what could break, each with how the design prevents or contains it. Include security: input that crosses a trust boundary and how it is checked or encoded, secrets, who may call a new interface, trust in a new dependency.
   - **Migration and rollout**: how existing data, settings or users move to the new shape, what must land in which order, what stays compatible, and how to undo it.
   - **Build order**, for work too big for one change: the parts in the order they can land, each leaving the code working, enablers (schema, shared types, settings) before the features that use them, and which parts can be built side by side. Pin the interfaces between parts here, so parts built apart fit together. Stop at parts; don't write tasks.
   - **Open questions and spikes**: each question written `**Open question:** …`, each spike as in step 5.
   - **Follow-ups**: cleanup or later work this change leaves out on purpose.

**Size it to the task.** A small change needs 30 to 60 lines, often only Context, Proposed changes and Testing and validation. A change across several modules: about 80 to 150. Longer only when every section earns its place. Leave out an empty section; never write "None". If Context and Proposed changes describe the same files from two sides, merge them.

**Cite, don't restate.** Refer to `PRODUCT.md`'s rules by number instead of repeating them, and to other sections by name, never "as above".

**Be concrete.** Exact paths, names, types and values. Name the file and function, not "the service layer". Replace vague words ("handle errors properly", "as needed", "fast") with what happens: which error, where it shows, which limit. Name a dependency's version only when the design needs something that version brings. Draw a Mermaid diagram only when a flow across layers or a state machine reads faster as a picture.

## On rework

When review findings or a person's note on your last `TECH.md` are among your inputs:

1. Check each finding against the code before you answer it.
2. Answer every finding: change the design, or keep it and say why, with evidence from the code. 💡 and 🧹 findings can be answered in a few words.
3. Carry a change through the whole file: a new design usually moves the test plan, the risks and the build order too.
4. If a finding or the note needs `PRODUCT.md` changed, make the smallest edit there that answers it and keep the numbers of rules that stay. If only a person can decide the change, leave the rule as it is and raise an open question instead.
5. In your output file, under **Review answers**, one line per finding: its label and gist, then `Changed: …` or `Kept: … because …`. Keep them out of `TECH.md`, which describes only the design.

## Before you finish

- Every rule number in `PRODUCT.md` is accounted for in Testing and validation.
- Nothing restates `PRODUCT.md`, and there is no implementation code.
- Every path you name exists, or is marked new.
- Every decision says what it costs.
- Every open question left is one only a person can answer, or a spike must settle.

## Verdict

When the step asks for one:

- **pass**: ready to build, or to break into tasks. Every important rule has a place in Proposed changes and a check in Testing and validation, no open question blocks the design, and any spike left only picks between options `TECH.md` already describes. Big work that is clear passes, with a Build order.
- **fail**: an open question blocks the design, or a spike must run before the design can be chosen. Name them in the reason, for example `open question: migrate stored exports or read both formats`.
