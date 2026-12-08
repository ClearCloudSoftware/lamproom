Write the product spec and the technical spec for the task above. Don't implement it.

Triage sent the task here; its note, among your inputs, says what the spec must settle. If a person's note came with this attempt, it is their review of your last spec: change the spec to answer it.

1. Write both files in `specs/<slug>/`, where `<slug>` is a short kebab-case name for the task. If the folder already holds a spec for this task, change it rather than start again.
2. Read the task, triage's note, `vision.md`, `roadmap.md` and the backlog file if they exist, and the code the task touches. Don't write a spec from the title alone. If the task leaves out something only a person knows, ask with `ask_user` rather than invent it.
3. Write `PRODUCT.md`: what the user sees and does, never how it is built.
   - **Summary**: one to three sentences.
   - **Behavior**: numbered rules, each one testable on its own: the main path, every state and how it changes, every input and the response to it, empty and error states, the edge cases an implementer wouldn't think to ask about, keyboard and accessibility, and what must not regress. This section is the spec; keep the rest thin.
   - Only when they add something: **Non-goals**, and open questions, written `**Open question:** …` next to the rule they affect.
4. Write `TECH.md` from `PRODUCT.md` and the code:
   - **Context**: how the code works today where the change lands, and the files that matter.
   - **Proposed changes**: the files that change, any new types, state, components or dependencies, and how they follow the code's patterns. When there's more than one sensible way, name the trade-off and say which you chose.
   - **Testing and validation**: how each important rule in `PRODUCT.md`, by its number, will be checked: a test, the project's check, or a step a person does by hand.
   - Only when they add something: **Risks**, security included, and **Follow-ups**.
5. Size them to the task: a small feature needs about 30 to 60 lines per file. Don't repeat one file in the other.
6. In your output file, give the two paths, the direction in a few lines, and any question a person must answer before implementation.
7. Report your verdict: `pass` if the spec is ready to build from, `fail` if open questions must be answered first, naming them in the reason.

A person reviews the spec before anything is built. Approve sends it to implement, and Reject with a note sends it back to you.
