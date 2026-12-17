---
name: google-style-docs
description: Write or review technical documentation to conform to the Google developer documentation style guide — second person, active voice, present tense, sentence-case headings, conditions before instructions, Google's word list, and accessible, inclusive, global-audience language. Use when the user wants docs written or edited in Google style, a style/consistency pass on developer docs (README, guide, tutorial, API reference, release notes), or says "apply Google style", "check house style", "make these docs read consistently", or "edit this like Google's docs".
---

# Google-Style Docs

Apply the [Google developer documentation style guide](https://developers.google.com/style)
to technical prose. Two modes:

- **Draft** — write new docs in Google style from the start.
- **Review** — audit existing docs against the checklist and rewrite the misses.

This is a *style* layer. It governs how the prose reads, not what to document —
pair it with a content skill (e.g. `documenting-code`) when you also need to
figure out *what* to write. Google's own overriding rule: **prioritize clarity
for your reader over any single guideline** — note deliberate deviations rather
than following a rule off a cliff.

## The core rules (the highlights)

Copy this as the review checklist; each item is a pass/fix:

```
Voice & person
- [ ] Second person ("you"), not "we" or "the user"
- [ ] Active voice — the actor is clear ("Run the command", not "The command should be run")
- [ ] Present tense ("the API returns", not "will return")
- [ ] Conversational but not frivolous; no "please", "simply", "easy", "just", "obviously"
- [ ] No anthropomorphism — non-human subjects don't know/want/see ("the database stores", not "the database knows")
- [ ] Timeless — no "currently", "recently", "soon", "now", "in the future"; describe the product as it is

Structure
- [ ] Conditions BEFORE instructions ("To X, click Y" / "If X, do Y" — not "Click Y to X")
- [ ] Sentence case for titles and headings ("Configure the client", not "Configure The Client")
- [ ] Numbered lists for sequences; bulleted for unordered; description lists for term/definition pairs
- [ ] Serial (Oxford) comma
- [ ] One idea per paragraph; lead with the point

Words
- [ ] Google word list applied (see references/style-rules.md) — expand "e.g./i.e.", drop "in order to", etc.
- [ ] Define jargon and acronyms on first use; expand the acronym once
- [ ] Descriptive link text (never "click here" / "here" / a bare URL)

Formatting
- [ ] Code-related text (commands, filenames, values, symbols) in `code font`
- [ ] UI elements ("Save", "Settings") in bold
- [ ] Italics only for a new key term on first mention, or light emphasis — never for code or UI
- [ ] Placeholders in a clear form (`<your-api-key>` or PROJECT_ID) and explained
- [ ] Code samples complete and runnable; command separated from its output; example.com / generic names

Reach
- [ ] Global audience: unambiguous dates (2026-08-25 or "August 25, 2026", never 8/25), no idioms/culture-bound references
- [ ] Inclusive language (they/them; allowlist/blocklist or denylist; primary/replica)
- [ ] Accessible: alt text for images, meaningful link text, no "see the image below" spatial-only cues
```

When the guide is silent, resolve in order: project-specific style → this guide →
Merriam-Webster (spelling) / Chicago 17th (non-technical) / Microsoft Writing
Style Guide (technical). Detail in [references/style-rules.md](references/style-rules.md).

Full word list, punctuation, procedures, accessibility, and inclusive-language
detail: **[references/style-rules.md](references/style-rules.md)**.

## Review workflow

1. Read the doc. Run each checklist item over it.
2. For each miss, note **where** and the **fix** (quote → rewrite).
3. Apply fixes; keep the author's meaning and technical claims unchanged — style only.
4. Re-scan once. Flag any rule you deliberately broke for clarity, in one line.

For a large doc, group findings by rule so the author sees the pattern (e.g.
"12 passive-voice sentences") rather than a flat list.

## Draft workflow

Write to the checklist from the first draft. Structure procedures as: a short
lead sentence → a numbered list of imperative steps, each starting with the verb,
condition first. Show, don't tell — a minimal real example beats a paragraph.

## Before / after

Style is easiest to convey by example:

| Before | After |
|--------|-------|
| "In order to authenticate, the token should be passed by the user." | "To authenticate, pass the token." |
| "Click the button below to simply reset your password." | "To reset your password, click **Reset**." |
| "We will then return a response (e.g. a 200)." | "The API returns a response, for example `200`." |
| "The whitelist allows the master node to connect." | "The allowlist lets the primary node connect." |
| "See here for more info." | "See [Authentication](auth.md) for more information." |

## Rules

- **Style only.** Never change a technical fact, API name, value, or code sample
  to fit a rule. If a rule and the truth conflict, keep the truth and note it.
- **Preserve the author's voice and structure** unless it violates the guide;
  rewrite the sentence, don't rebuild the document.
- **Cite the rule** when reviewing (e.g. "active voice", "conditions first") so
  the author learns the pattern, not just the edit.
- **Deviate deliberately, not accidentally.** When clarity for this reader beats
  a guideline, break it and say so in one line.
