---
tags: [lamproom, intake-and-import, open-questions]
module: Intake And Import
---

# Intake And Import Open Questions

Every place the sources disagree or leave a gap, still open.

| Theme | Questions |
|---|---|
| The write | #5, #13 |
| Moving cards | #23 |
| Creating and editing | #18 |
| The port and future sources | #25 |

### 5. What happens to tasks removed from the file?

No source says. Re-import neither deletes, archives nor flags them: an upsert touches the rows the source returned, and anything missing from this run is left where it was. A follow-up plan would add a `missingMode: 'keep' | 'archive' | 'delete'` option to `runIntake` (`packages/cli/src/intake.ts`), so the operator can pick a policy per source.

### 13. Hand-made task, then the same item imported

A hand-made task has no `import_key`, so an import of the same item makes a second task. No source covers it. 
### 18. Editing a task

Drawio: *"Create / edit task"*. No edit route in PRD §12, no form in any source, no rule on which fields stay editable after promotion, and none on whether a re-import overwrites a hand edit. See [[Creating A Task]].

### 23. Drag wording and the keyboard

PRD §13: *"between Backlog and Todo"*. Feature map §5: *"between Backlog and To do"*. Backlog 2.2, `02` §4 and the drawio: *"Backlog ↔ Todo"*. Old brief: *"Only Backlog → Todo is draggable"*. Old handoff: *"Only Backlog → Todo (either direction)"*. Backlog 9.4 wants *"keyboard equivalent for promote/demote"* without naming keys. See [[Intake In The UI]].

### 25. Future sources

Push (webhook): `ingest()` is on the port, but no adapter implements it, and nothing says how a webhook reaches the app. Two-way sync: built for Jira, not for GitHub. See [[Future Task Sources]].

## Related

- [[Intake And Import Index]]
- [[Intake And Import Roadmap]]
- [[Execution Open Questions]]
