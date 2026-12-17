# Google style — detailed rules

Expanded reference for the SKILL.md checklist. Source:
https://developers.google.com/style. When in doubt on a specific word, consult
the [word list](https://developers.google.com/style/word-list) — it is the
authority and changes over time.

## Contents
- Resolution hierarchy
- Word list (substitutions)
- Voice, tense, and person
- Timeless documentation
- Anthropomorphism
- Procedures and conditions
- Lists, headings, tables
- Links
- Code, UI, italics, and placeholders
- Command-line syntax and code samples
- API reference comments
- Numbers, dates, and units
- Punctuation
- Inclusive language
- Accessibility and global audience
- Example names, domains, and trademarks

## Resolution hierarchy

When this guide doesn't settle a question, consult sources in order:
1. **Project-specific style** — product exceptions and house rules win.
2. **Google developer documentation style guide** — the primary guidelines.
3. **Third-party references** — spelling: [Merriam-Webster](https://www.merriam-webster.com); non-technical style: *The Chicago Manual of Style* (17th ed.); technical style: [Microsoft Writing Style Guide](https://learn.microsoft.com/style-guide/welcome/).

Overriding principle (Orwell, quoted by the guide): *"Break any of these rules
sooner than say anything outright barbarous."* Depart from a guideline when it
improves clarity for your reader — but stay consistent within a document.

## Word list (substitutions)

Avoid → use:

| Avoid | Use |
|-------|-----|
| in order to | to |
| utilize, leverage | use |
| e.g. | for example |
| i.e. | that is |
| etc. (in prose) | finish the list, or "and so on" |
| please (in instructions) | *(drop it)* — "Run the command", not "Please run" |
| simply, easily, just, obviously, of course | *(drop it)* — don't tell the reader it's easy |
| allows you to, enables you to | lets you |
| in the event that | if |
| a number of | several, many, or the actual count |
| via | through, with, by using |
| desire, wish | want |
| terminate | end, stop |
| prior to | before |
| whitelist / blacklist | allowlist / blocklist |
| master / slave | primary / replica (or main) |
| he, she, he/she | they |
| click here, here, this link | descriptive link text (the target's name) |
| we recommend that you might want to | we recommend that you |
| should (for required steps) | reserve "should" for recommendations; use imperative for steps |

Prefer contractions ("you're", "don't", "it's") — they read conversationally.
Avoid Latin abbreviations in running text. Don't use "and/or"; rewrite.

## Voice, tense, and person

- **Second person.** Address the reader as "you". Avoid "we" except for genuine recommendations ("we recommend"). Avoid "the user" when you mean the reader.
- **Active voice.** Name the actor. "The service validates the token", not "The token is validated". Passive is acceptable only when the actor is unknown or irrelevant.
- **Present tense.** "The function returns…", not "will return". Describe the product as it is now.
- **Imperative for steps.** Start each step with a verb: "Select", "Enter", "Run".
- **Tone.** Conversational, respectful, not jokey. Don't hedge ("it seems", "sort of"); don't overclaim ("blazing fast").
- **Contractions** are fine and preferred ("don't", "it's", "can't") for a friendly tone.

## Timeless documentation

Write so the doc doesn't age. Avoid time-relative words: **currently, recently,
now, soon, in the future, at this time, as of today, new** (as in "the new API").
They go stale and quietly become wrong. State behavior in the present tense
without the time frame — "The API supports X", not "The API now supports X". For
genuine version differences, name the version ("Available in v2.3 and later"),
don't say "recently added".

## Anthropomorphism

Don't give non-human things human capabilities. Machines and code store, return,
process, and require — they don't know, want, think, see, or decide.

| Avoid | Use |
|-------|-----|
| The database knows where the row is. | The database stores the row's location. |
| The client wants a token. | The client requires a token. |
| The service sees the request. | The service receives the request. |

## Procedures and conditions

- **Condition before instruction.** "To create a key, click **Add key**." / "If the build fails, check the logs." Never bury the goal at the end.
- Use a numbered list for any sequence of two or more steps.
- One action per step (or one tightly coupled action + its immediate result).
- State the result of a step when it isn't obvious ("The console shows a confirmation.").
- Tell the reader where they are before what to do: "In the **Settings** page, click **Save**."

## Lists, headings, tables

- **Numbered** = order matters. **Bulleted** = order doesn't. **Description list** = term/definition pairs.
- Make list items parallel (all fragments, or all sentences; all starting with a verb).
- Capitalize the first word of each item; end with a period only if items are full sentences (be consistent within a list).
- Lead-in sentence to a list ends with a colon.
- **Sentence case** for all titles and headings: capitalize the first word and proper nouns only.
- Headings should be task- or topic-descriptive ("Configure logging"), not clever.
- Tables: header row in sentence case; keep cells terse; don't use a table where a list is clearer.

## Links

- Use **descriptive link text** that names the destination: "See the [authentication guide]". Never "click here", "here", "this", or a bare URL in prose.
- Link text should make sense out of context (screen-reader users tab through links).
- Prefer "for more information, see X" over "read more".

## Code, UI, italics, and placeholders

- `Code font` for: commands, code, filenames, paths, flags, env vars, field names, literal values, HTTP methods/status codes.
- **Bold** for UI elements the reader interacts with: buttons, menu items, labels, tabs.
- *Italics* only for introducing a new key term on first mention, or light emphasis (sparingly). Never italicize code or UI elements.
- Placeholders: use angle brackets (`<your-api-key>`) or an uppercase-with-underscores form (`PROJECT_ID`, `FILENAME`), and define each one right after the snippet — say exactly what the reader substitutes. Don't leave a placeholder unexplained.

## Command-line syntax and code samples

- Provide **complete, runnable, copy-pasteable** samples where feasible — include imports and any setup the reader needs to run it.
- Introduce a sample with a sentence saying what it does.
- Separate a command from its output: show the command in one block, the output in another (or clearly delimited). Don't force the reader to untangle the two.
- Use standard prompt conventions; don't include the `$`/`>` prompt in a line the reader copies unless you also strip output.
- Show one command per line for readability; use line continuations for long commands rather than wrapping mid-token.

## API reference comments

- Keep code comments in samples clear and concise, following the language's convention (Javadoc for Java, docstrings for Python, JSDoc for JavaScript).
- Comment the *why* and non-obvious behavior, not the obvious line-by-line.

## Numbers, dates, and units

- Spell out zero through nine in prose; use numerals for 10 and up (numerals always for versions, ports, measurements, and code).
- **Unambiguous dates**: `2026-08-25` or "August 25, 2026". Never `8/25/26` (ambiguous across locales).
- Use a space between a number and its unit (`512 MB`), except percent (`50%`).
- Use the serial comma in lists of three or more.

## Inclusive language

- Default to **they/them** for a person of unspecified gender; don't use "he", "she", or "he/she".
- Replace **whitelist/blacklist → allowlist/blocklist** (or denylist), **master/slave → primary/replica** (or main/agent per domain), **sanity check → quick check / confidence check**, **grandfathered → legacy / exempt**.
- Avoid ableist metaphors ("crazy", "insane", "blind to"), violent framing where avoidable, and gendered role terms ("man-hours" → "person-hours").

## Accessibility and global audience

- **Alt text** for every informative image; describe its meaning, not "image of…". Decorative images get empty alt.
- Don't rely on spatial or sensory cues alone ("the button on the right", "the red text"); name the element.
- Write for a **global audience**: avoid idioms ("piece of cake"), sports/culture metaphors, negative contractions that machine-translate poorly, and region-specific examples. Keep sentences short.
- Expand acronyms on first use. Define jargon or link to a definition.
- Avoid directional language for UI that reflows ("above"/"below") when a link or name works instead.

## Example names, domains, and trademarks

- Use the reserved example domains: **`example.com`**, `example.org`, `example.net` (never a real domain you don't control). For emails, `user@example.com`.
- Use generic placeholder names for users, projects, and servers (`my-project`, `test-user`, `server-1`) — not real people or internal hostnames.
- Keep official product names, file extensions, and trademarks in their correct capitalization and form (e.g. "GitHub", "npm", "PostgreSQL", ".tar.gz"). Don't verb or pluralize a trademark, and don't use it possessively.
- Respect third-party copyright and trademark usage guidelines when documenting other tools or platforms.
