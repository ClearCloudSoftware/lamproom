---
name: product-spec
description: Write PRODUCT.md, a product spec of what users see and do and why, never how it is built, as numbered behavior rules that a tech spec, a task list and a review can cite, each testable on its own. Asks a person only what the task, docs and code can't answer. Use when a task needs a product spec before design or implementation, or to rework one after a note or review findings.
---

# Product spec

Write `PRODUCT.md` in the spec folder your instructions name (by default `specs/<slug>/`, where `<slug>` is a short kebab-case name for the task). It says what the feature does for its users and why, never how it is built. Its numbered behavior rules are a contract: a tech spec's test plan, a task list's acceptance criteria and a review's spec check cite them by number, so each must be testable on its own. Write no code, and leave every how (data, components, libraries, algorithms) to the technical spec.

Users are whoever consumes what you specify: people using a screen, a developer running a command, code calling an API or reading a file. For an API, a command or a file format, its shape (endpoints, flags, fields, messages, exit codes) is product, not implementation. *A person*, below, is whoever answers your questions and approves your work.

## 1. Read first

- The task in full, and everything that came with it: a note from an earlier step, such as a triage decision and what it says the spec must settle; a person's note for this attempt; review findings. A person's note outranks the task where they disagree.
- What the repo says about the product: `README`, `AGENTS.md`, `vision.md`, `roadmap.md`, a backlog file, and docs, design notes or mocks for the area.
- Earlier specs: one that covers the feature this task changes is today's intended behavior. Write only what changes, and cite its rules by path and number where yours replace them.
- The code the feature touches: what users can do there today, the words they see (labels, messages, flags, fields), and similar screens or commands that ought to behave alike.

Never ask what reading would answer, and never write a spec from the title alone. If the code already does what the task asks, or shows that the task rests on something false, write no rules: write what you found, with file references, and fail.

## 2. Clarify intent

Put the intent in one sentence: who it is for, the problem they have today, and what is different for them when it works. It becomes the summary. Then list the decisions the spec needs (each point where the inputs allow two readings that lead to different behavior) and settle each one:

- **From the inputs**: the task, a note, the docs or the code decide it.
- **By assumption**: you can predict the answer, and a wrong guess is cheap to change later. Decide it and mark it as an assumption.
- **By asking**: only a person knows, and the answer changes the spec. Typically: who it is for and the problem it solves; what success looks like; what the smallest version worth shipping includes and what it leaves out; a choice between two reasonable behaviors; anything hard to undo, such as deleting or moving data, who may see or change what, money, or a contract other code relies on.

Ask with `ask_user`, or `ask_user_batch` for several:

- The fewest questions that change the spec, in one batch, rarely more than five. Ask one ahead of the rest only when its answer decides whether the others matter, and a second round only for what an answer newly opens. Zero is right when the inputs settle everything.
- One decision per question, with concrete options, your recommendation first, and one line of context: what you found and what the answer changes.
- Ask what they want, not what is usual, and never how to build it. The bigger the work, the more a wrong guess costs: lean toward asking.

Answers are decisions: write them in as rules. Turn a vague answer ("fast", "like other apps") into a concrete rule and mark it as an assumption; take "you decide" as your recommendation, marked the same way. If `ask_user` isn't offered, fails, or a question comes back unanswered, go on: assume where a wrong guess is cheap, and otherwise leave the question open next to its rule.

## 3. Write PRODUCT.md

In this order:

- A `#` title with the feature's name.
- **Summary**: one to three sentences: who it is for, what they can do afterwards that they can't now, and why it matters. A goal the product can't show by itself, such as fewer support requests, goes here, not in the rules.
- **Problem**, only when the why isn't plain from the summary: what users do today instead (a workaround counts) and what it costs them.
- **Behavior**: the numbered rules. This section is the spec; keep the rest thin.
- **Non-goals**: what a reader could reasonably expect that this leaves out, one line each with the reason. Leave it out only when nothing plausible is excluded.
- **Open questions**, only for those that belong to no single rule.

**Scope**: spec what the task asks for and what it needs to work. A good idea beyond that goes under Non-goals as later work, not into the rules.

Behavior covers, as far as the feature reaches:

- the main path and its defaults, from the user's first action to the result;
- every state the user can see, and what moves it to the next;
- every input and the response to it, including empty, very long, duplicate and invalid input;
- loading, empty, error and cancelled states, and what the user can do from each;
- edge cases an implementer wouldn't think to ask about: no permission, offline or timed out, two actions racing, two tabs or two people at once, stale or missing data, the same action twice;
- who may see, change or delete what;
- limits users notice: how many, how large, how long they wait;
- keyboard, focus and screen reader behavior where there is a UI;
- what changes from today, and what must not regress;
- similar screens or commands: whether each rule applies there too.

Each rule must hold up as a contract:

- **Testable on its own**: a test, or a person using the product, can tell pass from fail.
- **Observable**: what users do and see, in the product's own words, one name per thing. No internal types, tables, modules or libraries unless users see them.
- **Concrete**: numbers, limits and exact messages where they matter. Not "fast", "intuitive", "gracefully" or "handles errors": say what happens.
- **Shaped as "When …, …"**: the situation, then what happens. A rule with no situation holds at all times. One behavior per rule, with sub-bullets for its parts.
- **Both sides**: a rule that says "only when X" also says what happens otherwise.
- **Decided**: a rule that leaves the implementer to choose the behavior isn't finished. Decide it, or add a sub-bullet `**Assumption:** …` or `**Open question:** …` under it. Leave a question open only when no default is safe.
- **Numbered once**: 1, 2, 3 through the whole file, sub-headings included, so a number names one rule.

```markdown
## Behavior

1. When the list has at least one completed item, a **Clear completed** button shows under it; with none, the button is hidden.
2. When the user clicks **Clear completed**, every completed item is removed, including those the current filter hides; open items keep their order.
   - **Assumption:** no confirmation step, since Undo (rule 3) makes a mistake cheap.
3. When items are cleared, "Cleared 3 items" (the real count) shows for 5 seconds with an **Undo** button that puts every cleared item back where it was.
   - **Open question:** once the 5 seconds pass, are cleared items gone for good, or kept in an archive the user can open?
```

If the task holds several capabilities that could each ship and be checked on its own, give each its own sub-heading in Behavior, in the order they would ship.

## 4. Size, voice and rework

- Size it to the task: about 30 to 60 lines in all for a small feature, 80 to 150 for one that spans several screens or parts. Bigger work can run longer, with the length in Behavior. Never drop an edge case to hit a number; cut framing that repeats Behavior.
- Write for a reader who has only the repo and this file. No "as discussed", no account of how you got here: fold the answers in as rules.
- Name people and customers by role, and copy no secret or personal data into the spec: it is committed with the code.
- If the folder already holds a `PRODUCT.md` for this task, change it rather than start again. Keep the numbers of rules that stay, so whatever cites them still points right.
- On rework, a person's note or review findings come with the attempt. Answer each point in the spec: turn each answer into a rule and drop its question or assumption mark. Answer every 🚨 and ⚠️ finding about this file; if you think one is wrong, say why in your output instead of changing the rule. Leave findings about how it is built to the technical spec.

## 5. Before you finish

Read `PRODUCT.md` cold, as the next step will. Could someone write a test for each rule? Could two implementers read a rule and build different things, or does a rule contradict another? Has any how crept in? Is everything the task asks for a rule or a non-goal with its reason, every promise in the summary backed by a rule, and every decision from step 2 a rule, an assumption or an open question? Fix what fails.

If your output file isn't `PRODUCT.md` itself, write in it: the path to `PRODUCT.md`, the direction in two or three lines, your assumptions, and any open question with its rule number.

## Verdict

- **pass**: ready to design and build from. Every decision is a rule or a marked assumption, every rule is testable, and no question is open. Name the main assumptions in the reason, for example `pass: 12 rules; assumes no confirmation before clearing (rule 2)`.
- **fail**: something only a person can settle blocks it: an open question, a premise the code breaks (step 1), or, when your instructions say this is one task, work clearly too big to build and review as one change (name the parts, in the order they would ship). Except for a broken premise, write the spec anyway with the questions marked, so the answers can come back in a note. Name each question in the reason, for example `fail: are cleared items gone for good after Undo expires (rule 3)?`
