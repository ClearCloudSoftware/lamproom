---
tags: [lamproom, capability-library, install]
module: Capability Library
---

# Installing A Capability From GitHub

**+ Install from GitHub** is one of the two ways anything enters the library (the other is [[Agent Capabilities|+ Define agent]]). It takes a repository URL and nothing else.

> [!check] v1: any git URL, one plugin per install
> Install accepts **any git URL**, including `file:///…` for a skill you are writing yourself ([[Capability Library Decisions|D7]]); the button reads **+ Install from git** (proposed wording, [[Capability Library Open Questions]] #25). What gets installed is the **plugin** — every skill in the repository, as one unit (D4). The clone lands in the project's store under its commit (D5). Plugin contents are installed as-is, hooks and MCP servers included (D8); a plugin that ships `.mcp.json` or `hooks/` is marked amber (D9). There is no providers check in v1 (D1).

## Principles

- **Local-first.** The clone lands in the capability store on your machine. Nothing is fetched at run time.
- **Nothing is written until you confirm.** The clone and the parse are a preview in `_staging/<uuid>/`, not the install.
- **No half-installs.** A repository that does not parse stops at the parse stage.
- **Reproducible.** The exact commit is recorded on the plugin; it is what **Check for updates** later compares against. A dirty working tree is not installable — commit first.
- **Fully qualified.** Each skill becomes selectable as `/<plugin>:<slug>`, so two plugins may ship the same slug (D16).
- **Installing grants nothing.** The capability declares what it wants; the step's sandbox decides what it gets.

## Stages

```mermaid
flowchart TD
  U[Paste URL · Fetch] --> C[clone<br/>git clone into the capability store]
  C --> P[parse<br/>read .claude-plugin/plugin.json and skills/*/SKILL.md]
  P -->|does not parse| X[stop · nothing installed]
  P --> K[check<br/>tools it asks for, .mcp.json, hooks/]
  K --> R[ready · review what was found]
  R -->|Install| I[installed · selectable in the step editor]
  R -->|Close / esc| N[nothing written]
```

| Stage | Dialog state | Footer |
|---|---|---|
| `url` | URL field editable, **Fetch** enabled | *nothing is written until you confirm* |
| `clone` → `parse` → `check` | URL read-only; three-step checklist with spinner on the running step | *reading the repository…* |
| `ready` | Found block, `SKILL.md`, tools, providers | **Install `<id>`** · *it becomes selectable in the step editor straight away* |

## What the ready stage shows

- **found** — name, version, kind (`skill (Claude plugin dir)`), invoked as (`/dependency-audit`), commit (`b62f10d`), description
- **SKILL.md** — the manifest as read
- **tools it asks for** — network tools amber, with the callout *"It asks for WebFetch. This capability wants to reach the network. Egress stays default-deny — a step using it will still fail closed until you add the host it needs to that step's allowlist."*
- **providers** — `Claude Code — packaged` / `Codex CLI — no pack in this repository` *(not in v1 — D1)*
- **skills** — every skill the plugin ships, each as `/<plugin>:<slug>` *(v1)*

## After install

The plugin joins the library with a **hollow dot** — installed, used by nothing yet. Its skills are immediately selectable in the step editor. (In the mockup, provider coverage also drops if it is single-provider — *codex packs for 7 of 18* instead of *7 of 17*; not shown in v1.)

The library selection jumps to the new capability and resets the kind/provider filters and search.

## Worked example: `acme-sec/lr-dependency-audit`

From the field guide's walkthrough — a flow needs a dependency audit and nothing in the library does it.

1. **Nothing in the library does this.** Search `dependency` → 0 of 17. Search matches name, author and description together, so empty really means nothing covers it.
2. **Paste the repository** `https://github.com/acme-sec/lr-dependency-audit`.
3. **It clones and parses.** Three checks; the manifest parse is the one that matters.
4. **What was found.** `dependency-audit`, 1.0.2, skill, `/dependency-audit`, commit `b62f10d`.
5. **The tools it asks for.** `Read`, `Bash` ⚠, `WebFetch` ⚠ — the screen you should actually read. A dependency auditor needs the network to check advisories; wiring it up is a two-part job.
6. **One provider, not two.** Claude plugin dir only — normal for a new capability.
7. **Installed.** Hollow dot, `claude · 0 uses`; status bar now *codex packs for 7 of 18*.

Then it branches on the provider of the step you add it to:

**Step runs on Claude**

8. **Wired into a Claude step.** The editor saves; used by *Code review @team-sec v2 · step dependency-audit*; dot turns solid. Remaining job: add the advisory host to that step's egress allowlist, or the first run fails closed.
9. **Later — an update lands** (1.1). Dot turns amber; taking it changes behaviour for every flow using it on its next run. See [[Updating And Removing Capabilities]].

**Step runs on Codex** *(not in v1 — D1)*

8. **The flow editor refuses.** No Codex pack; validation blocks the save.
9. **Three ways out.** Switch the step to Claude, package it for Codex, or use something else. See [[Provider Coverage And Portability]].

## Backend notes

- drawio *Lamproom ideation* (and the earlier PRD §13): clone **or sparse-checkout** into `./skills/<slug>`, *"parse SKILL.md frontmatter"*.
- PRD §12: preview first (*"{url}: clone to staging, parse, return what was found"*), then confirm (*"{previewId}: confirm the install"*).
- Backlog Story 7.1: *"Install a plugin from any git URL into `<repo_path>/.lamproom/skills/<plugin>/<commit>/` (add `.claude-plugin/plugin.json` when missing), parse every `skills/*/SKILL.md`"*.
- Architecture: installing "from a GitHub URL" becomes a **provider-tagged** operation. In v1 every plugin is implicitly `claude`; no provider is stored (D1).
- The git remote is reached by `git clone` on the host (harness-architecture diagram), not from inside the sandbox.
- Installs go to `<project>/.lamproom/skills/<plugin>/<commit>/` (D5); earlier PRD and Story 7.1 drafts said `./skills/<slug>`.

> [!note] From a terminal
> `pnpm lr-library add <git url>` installs from a terminal: it shows the plugin's skills, hooks and MCP servers and asks before it installs. All the commands are in [[Running Agent Work#Command line]].

## Related

- [[Capability Library Decisions]]
- [[Skill Capabilities]]
- [[Capability Tools And Egress]]
- [[Capability Storage On Disk]]
- [[Capability Library API And Routes]]
