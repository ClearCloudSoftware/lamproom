---
tags: [lamproom, capability-library, ui]
module: Capability Library
---

# Capability Library Screen

> [!check] Built as `/library`, 2026-12-06
> One app-wide page, reached from the rail's *Library* item, for plugins and their skills only. See [[Capability Library Decisions|As built, 2026-12-06]].


The `lamproom/library` screen of the mockup; PRD §13 and backlog Stories 7.1 and 7.2 route it at `/p/[slug]/library`. Mockup: `docs/mockups/capability-library.html`; field guide: `docs/mockups/capability-library-guide.html`. House design: light only, zero border-radius, IBM Plex Mono/Sans, hairlines instead of shadows. PRD §13 says *"Dark-first"* instead: [[Capability Library Open Questions]] #24.

> [!check] v1 differences from the mockup
> - **Scoped to the current project** — the store is per project ([[Capability Library Decisions|D5]]).
> - **Removed:** the `pack` kind and its chip (D3); the provider filter, the *packs — one packaging per provider* block, the coverage callout, and *codex packs for N of M* in the status bar (D1).
> - **Topbar:** **+ Install from git** (any git URL, D7; the label is proposed, open question 25) and **Check for updates** (D13), beside **+ Define agent** (D21).
> - **Amber** also marks plugins that ship `.mcp.json` or `hooks/` (D9).
> - **Source** shows the plugin a skill belongs to; Update and Remove act on the whole plugin (D4).
> - **Update** opens a preview listing skills added and removed (D19); **Remove** asks for confirmation (D18).
> - **Status bar** store path reads `<project>/.lamproom/skills` (proposed wording, open question 25).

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

Two columns: a 306 px rail and a detail pane. Below 900 px the panes stack, with the rail capped at 38 vh.

| # | Region | Job |
|---|---|---|
| ① | **Topbar** | The two ways things enter the library: clone from GitHub, or define an agent here. Shows counts per kind. |
| ② | **Rail** | Everything installed, grouped by kind, filtered by kind and provider, searchable. |
| ③ | **Detail** | One capability in full — including what would break if you removed it. |
| ④ | **Status bar** | The portfolio view: what needs updating, what nothing uses, how far Codex coverage goes, where the store lives. |

## The rail

- **Search** — placeholder *"Search capabilities and authors…"*. Matches **name, author and description** together. Type an author to see everything they published.
- **Kind chips** — `All` · `Skills` · `Agents` · `Packs`, each with its installed count.
- **Provider chips** — `Any` · `Claude Code` · `Codex CLI`, each with a count of capabilities packaged for it.
- **Group headers** — `skills`, `agents`, `packs` (sticky).
- **Empty state** — *"Nothing matches. Clear the search or widen the filters."*

Each row answers *whose is this, will it work here, does anything need it* without opening it:

```
● code-review                       @lamproom/core
  Read the diff against the plan, then call set_outcome…
                                    claude · codex · 4 uses
```

### Marks (the rail dot)

One dot per row, carrying the only three states worth interrupting you for.

| Dot | Means | When you see it | Do |
|---|---|---|---|
| solid grey | **in use** | At least one step in one flow references it. Most rows. | Nothing. |
| amber | **update available** | The source repository has moved past the installed commit. | Read the note, then take it or leave it. |
| hollow | **used by nothing** | Installed, but no step references it. | Remove it, or wire it into a flow. |

Precedence: an available update overrides the other two. *In use* and *used by nothing* can never both apply.

## The detail pane

Header: id (large mono), kind chip, author, and *· ships with Lamproom* for seeded items. Then description and actions (**Update to n**, **Open on GitHub**, **Remove**). Then, in order:

1. **Update callout** — when an update exists
2. **packs — one packaging per provider** — a row per provider, then a coverage callout
3. Kind-specific block — `SKILL.md` + invoked as + format (skill) · defaults + prompt (agent) · contains (pack)
4. **tools it may use** — network tools amber
5. **source** — repository and commit
6. **used by — steps draw on these** — or the *Nothing uses this* callout

Empty: *"Select a capability."*

## The install dialog

Modal over a dimmed page; see [[Installing A Capability From GitHub]]. `esc` or a backdrop click closes it.

## Status bar

`17 capabilities · 1 update available · 1 used by nothing · codex packs for 7 of 17 · store ~/.lamproom/capabilities` and `esc close`. The update count turns amber when non-zero.

## Accessibility notes in the mockup

- Filter chips use `aria-pressed`; the dialog has `role="dialog"` and a label.
- Focus ring: 2 px teal `:focus-visible`.
- `prefers-reduced-motion` disables animations.
- Dots carry a `title` (*update available*, *in use*, *not used by any flow*).

## Related

- [[Capability Library Decisions]]
- [[Capability Library Controls]]
- [[Capability Kinds]]
- [[Provider Coverage And Portability]]
- [[Updating And Removing Capabilities]]
