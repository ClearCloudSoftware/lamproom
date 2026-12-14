---
tags: [lamproom, intake-and-import, concept, markdown]
module: Intake And Import
---

# Backlog File Shapes

What a backlog file can look like. Feature map §17: *"Paste or point at a markdown list and it becomes tasks, understanding both headings and bulleted lists."* The drawio *Lamproom ideation* card: *"Markdown backlog import / Headings and bullets → tasks."*

The first build had *"two parsers with different task shapes (`##` headings vs bullets)"* (backlog, *What went wrong*, item 2). v3 has one parser for both.

## Shape A: heading per task

*"`##` heading = task"* (backlog 7.3, `05` §14). The lines under the heading are the body. A file with no `##` at all takes its `###` headings as its tasks instead, and their sections are then `####`.

```markdown
## Add OAuth login
Support Google + GitHub.

## Fix flaky test {#flaky-cart}
Retries needed.
```

→ `add-oauth-login` (body *"Support Google + GitHub."*), `flaky-cart` (body *"Retries needed."*). From the self-check in `markdown-source.ts`.

### A `##` that groups `###` tasks

A `##` with no text of its own before its first `###` is a group, not a task. Each `###` under it opens a task, and the `##` itself is not one, unless its heading carries an `{#id ...}` block (`## Intl {#intl .epic}`): then the `##` is a task as well, with no body, so an epic can hold its stories.

```markdown
## Phase 1

### Add OAuth login
Support Google + GitHub.

#### Acceptance criteria
- Both providers sign in.

### Fix flaky test
Retries needed.
```

→ `add-oauth-login` (with its acceptance criteria) and `fix-flaky-test`. A group's tasks keep their sections at `####`; a `### Acceptance criteria` or `### Non-goals` under a group still reads as a section of the task above it, not a task. A `##` that does have text of its own is a task, and its `###` headings are sections of that task (see below). A file can mix both kinds of `##`.

## Shape B: category heading with bold bullets

*"heading‑as‑category with `- **Title** … ` bullets = tasks"* (backlog 7.3). The heading is only a group; it does not become a task.

```markdown
## Backlog
- **Filter list by status** — add a dropdown
- **Export CSV**: from the table
```

→ `filter-list-by-status`, `export-csv`. Separators the reference accepts between title and body: `-`, `–`, `—`, `:`. A `*` bullet works as well as `-`.

As built (2026-12-08), a GitHub task-list box before the bold title is allowed, and a title written as a sentence loses its closing `.` or `:`. A plain checkbox line without a bold title is still not a task.

```markdown
## MVP
- [ ] **Add a todo.** Type in a text input and press Enter.
- [x] **Delete a todo:** Each todo has a delete button.
```

→ `add-a-todo` (*Add a todo*, body *"Type in a text input and press Enter."*), `delete-a-todo`. A ticked box imports as done: the card starts in the *done* column, where an unticked one starts in the backlog. A re-import never changes the status of a card that is already on the board, so a box you tick by hand later does not move its card, and a card you moved stays where you put it. The box also goes the other way: when a task lands, or its pull request opens, Lamproom ticks its box (see below). A `##` heading named *Out of scope* or *Non-goals* is never a task, and neither are its bullets: it says what no task does.

## Ticking the box when a task lands

When a task started from a backlog card lands, or opens a pull request, Lamproom ticks that card's box in the backlog file. Only cards imported from a markdown backlog are ticked. A card from Jira is left alone.

- **When a task lands**, Lamproom ticks the box on the base branch, in your repo's own checkout, and commits that one file with the message `backlog: tick <key>`. Anything else you have staged stays staged and stays out of that commit. The checkout must still be on the base branch.
- **When a task opens a pull request**, Lamproom ticks the box on the task branch before it pushes, in a commit of its own that holds that file alone, so the tick goes into the pull request. Opening the pull request again finds the box ticked and changes nothing, and says nothing about it. A backlog under `.github/` is ticked only when you have allowed the `.github/` change.
- **Which file.** The file you imported from, when the import had a path. `pnpm lr-import markdown <file>` records the file you gave it. An import from the app, whether pasted or picked, has no path, so Lamproom uses `BACKLOG.md` at the top of the repo.
- **Which box.** The task's key first, then its title. A title that two tasks share is not guessed at. Only a bold bullet with a box is ticked: a task written as a `##` heading has no box.

Nothing is ever ticked when the file:

- lies outside the repo (a file imported from your Desktop, or a link that leads out of the repo);
- is not there, or git does not track it;
- is not UTF-8 (Lamproom will not rewrite a file in another encoding);
- has no task with that key or title.

A box that is ticked already is left as it is and not reported: a second push is not a problem.

A tick that is skipped never stops the land or the pull request. The Land page shows each note by the result, and `pnpm lr-workspace land` prints it as a `--` line, or puts it in the `--json` output. Each says `the backlog box for <key> was not ticked: <why>`. Landing from the terminal with `pnpm lr-workspace land` finishes the card and ticks the box, as the Land page does.

When a pull request's tick is a commit on the branch, two tasks whose boxes sit on neighbouring lines can conflict when their pull requests merge. Ticks made on the base after a land never conflict with each other. A tick on a pull request's branch can still conflict with a tick made on the base, when their boxes sit on neighbouring lines.

## Sub-sections: acceptance criteria and non-goals

The PRD's importer reads two optional sub-sections: *"`{ import_key, title, body, acceptance_criteria?, non_goals? }` (the last two from "Acceptance criteria" / "Non-goals" sub-sections when present)"* (PRD §15).

No source shows what such a sub-section looks like. In the reference parser, a `### Acceptance criteria` heading starts a new block and becomes a separate task keyed `acceptance-criteria`. v3 reads it as a section of the task above it: the list under *Acceptance criteria*, *AC* or *Done when* becomes the acceptance criteria, and the list under *Non-goals* or *Out of scope* the non-goals. Any other `###` section under a task stays in the task's text, heading included; the lists read as criteria or non-goals are not part of the text. See [[Parser Edge Cases]] and [[Intake And Import Open Questions]] #2.

## Type and parent: the attribute block

The `{#id}` at the end of a heading, or of a bold bullet's title, can carry two more tokens after the id, in any order and separated by spaces:

```markdown
## International billing {#intl .epic}
## Bill in the customer's currency {#bic .story parent=intl}
- **CHF shows a dollar sign** {#chf .bug parent=bic} — the symbol is wrong
```

- `.bug`, `.task`, `.story` or `.epic` sets the task's type. At most one.
- `parent=<key>` names the parent by its key (its explicit id) in the same file. At most one.
- The id is required: a block that does not start with `#id`, or holds any other token (`.feature`, `owner=me`), or two types, is not an attribute block. It stays in the title and the task has no type.
- The importer agent's JSON takes the same two facts as `"type"` and `"parent"`; a `parent` is kept only when its text appears in the backlog, and a `type` outside the four is dropped.

## Explicit ids

| Source | Form |
|---|---|
| PRD §15 | *"Derive `import_key` from front-matter `id` if present, otherwise a slug of the heading."* |
| backlog 7.3 | *"front‑matter/inline `id` → else `slugify(title)`"* |
| `05` §14 | *"`frontmatter/inline id` → else `slugify(title)`"* |
| `01-ports.md` | *"`frontmatter.id` → else `slugify(title)`"* |
| `markdown-source.ts` | *"explicit `{#slug}` wins, else slugify(title)"*, written at the end of the title |

See [[Import Key]].

## Messy files

Anything that fits neither shape is for the agent: *"The agent path exists for genuinely messy files only"* (`05` §14). No source defines *messy*. See [[Backlog Importer Agent]].

## Related

- [[Intake And Import Index]]
- [[Markdown Task Source]]
- [[Import Key]]
- [[Parser Edge Cases]]
- [[Task Record]]
