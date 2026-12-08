Triage the task above before anyone works on it: decide how it should go on, from evidence in the task and in this repository. Change no file but your output file.

1. Read the task in full. If the repository has `vision.md`, `roadmap.md`, a backlog file such as `BACKLOG.md`, or `AGENTS.md` at its top, read them first: they say what the product is for and what is out of scope.
2. Look at the code the task would touch: whether the behavior exists today, the files it would change, the patterns to follow, and anything that blocks it. This is triage, not implementation: read, don't edit.
3. Choose one decision:
   - **Implement**: the behavior and how to tell it works are clear, the change is small and fits the code as it is, and a coding agent can likely do it right in one go. Small bugs with clear steps and plain improvements belong here.
   - **Spec**: the goal is clear and worth doing, but the task is ambiguous (several quite different ways to build it, and a person should pick one) or big (more than a few hundred lines, several parts of the system, a migration, or real risk).
   - **On hold**: it doesn't fit the product or the code, duplicates or conflicts with other work, or isn't worth its cost now. Not for work that is only hard: big work that fits is Spec.

   When the evidence sits between two decisions, choose the more cautious one.
4. If you can't decide because the task leaves out something only a person knows, such as the expected behavior, the scope or the steps to reproduce, ask with `ask_user`: the fewest questions whose answers let you decide. Then decide with the answers.
5. Write your output file. Start with the decision on its own line: `Decision: Implement`, `Decision: Spec` or `Decision: On hold`. Then give the evidence in a few bullets, the files the work will likely touch, and one concrete next step. For Spec, say what the spec must settle. For On hold, say what would have to change first.
6. Report your verdict: `pass` for Implement, `fail` for Spec or On hold, with the decision and its main reason as the reason, for example `Spec: two ways to store the list`.

A person reads your decision before anything else runs. Approve sends the task to implement, Reject sends it to a spec, and Fail the flow puts it on hold.
