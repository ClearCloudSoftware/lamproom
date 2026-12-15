---
tags: [lamproom, capability-library, ui]
module: Capability Library
---

# Capability Library Screen

`/library` is built: one app-wide page for plugins and their skills, with search, the rail dot (update available, in use, used by nothing), a plugin's detail (skills, amber marks, used by), the install dialog, and a status bar of counts and the store path. What follows is the rest of the mockup's `lamproom/library` screen: kinds, agents, packs, providers and authors. Mockup: `docs/mockups/capability-library.html`; field guide: `docs/mockups/capability-library-guide.html`.

## Layout

```
┌───────────────────────────────────────────────────────────────────────────┐
│ ① lamproom/library   7 SKILLS · 7 AGENTS · 3 PACKS   + Define agent  + Install from GitHub │
├──────────────────────┬────────────────────────────────────────────────────┤
│ ② CAPABILITIES  17 shown │ ③ code-review  [SKILL]  @lamproom/core · ships with Lamproom │
│ [search…]            │ description                                        │
│ kind  All Skills Agents Packs │ [Open on GitHub] [Remove] in use by 4 steps     │
│ provider Any Claude Codex │ PACKS — ONE PACKAGING PER PROVIDER               │
│ SKILLS               │ SKILL.md / defaults+prompt / contains              │
│ ● code-review  @core │ TOOLS IT MAY USE                                   │
│ ● secret-scan        │ SOURCE                                             │
│ ○ release-notes      │ USED BY — STEPS DRAW ON THESE                      │
├──────────────────────┴────────────────────────────────────────────────────┤
│ ④ 17 capabilities · 1 update available · 1 used by nothing · codex packs for 7 of 17 · store ~/.lamproom/capabilities │
└───────────────────────────────────────────────────────────────────────────┘
```

| # | Region | Job |
|---|---|---|
| ① | **Topbar** | The two ways things enter the library: clone from GitHub, or define an agent here. Shows counts per kind. |
| ② | **Rail** | Everything installed, grouped by kind, filtered by kind and provider, searchable. |
| ③ | **Detail** | One capability in full — including what would break if you removed it. |
| ④ | **Status bar** | The portfolio view: what needs updating, what nothing uses, how far Codex coverage goes, where the store lives. |

## The rail

- **Search** — placeholder *"Search capabilities and authors…"*. Matches **name, author and description** together. Type an author to see everything they published.
- **Kind chips** — `All` · `Skills` · `Agents` · `Packs`, each with its installed count. Filter chips use `aria-pressed`.
- **Provider chips** — `Any` · `Claude Code` · `Codex CLI`, each with a count of capabilities packaged for it.
- **Group headers** — `skills`, `agents`, `packs` (sticky).
- **Empty state** — *"Nothing matches. Clear the search or widen the filters."*

Each row answers *whose is this, will it work here, does anything need it* without opening it:

```
● code-review                       @lamproom/core
  Read the diff against the plan, then call set_outcome…
                                    claude · codex · 4 uses
```

## The detail pane

Header: id (large mono), kind chip, author, and *· ships with Lamproom* for seeded items. Beyond what a plugin shows today:

1. **Update callout** — when an update exists, with the update's note. *"Stops flagging example keys in docs"* sounds harmless until you notice it also means a real key in a docs file stops being caught; the library shows you the note, and you decide.
2. **packs — one packaging per provider** — a row per provider, then a coverage callout
3. Kind-specific block — defaults + prompt (agent) · contains (pack)

## Status bar

`17 capabilities · 1 update available · 1 used by nothing · codex packs for 7 of 17 · store ~/.lamproom/capabilities`: counts per capability rather than per plugin, and the Codex coverage.

## Related

- [[Capability Library Decisions]]
- [[Capability Library Controls]]
- [[Capability Kinds]]
- [[Provider Coverage And Portability]]
