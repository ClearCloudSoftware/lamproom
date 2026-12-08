# Skills library: design

2026-12-06. Alex settled the scope and two rule changes that day (S1–S3 below). Everything else follows the Capability Library design in `docs/Lamproom/Capability Library/` (decisions D1–D31, 2026-10-15). Plan: `docs/superpowers/plans/2026-12-06-skills-library.md`.

## Intent

Today a step can name a skill only by folder path (`skills:` and `plugins:` in a flow file). To use a skill someone published, you clone it by hand and write its path into each recipe. The library installs Claude plugins from git once, for the whole app, and any step names their skills as `/<plugin>:<skill>`.

## Goals

- Install a plugin from a git URL: preview what it holds, then confirm. Nothing reaches the library before the confirm.
- See every installed plugin: its skills, each `SKILL.md`, the tools they ask for, and the steps that use them.
- Find updates on request, preview what an update adds and drops, and take it.
- Remove a plugin after a confirm, never while a step uses it.
- Name a library skill in a step as `skill: /<plugin>:<skill>`, with no path. The flow designer offers the installed skills.
- A run keeps the commit it started with when its plugin is updated mid-run.

## Non-goals

- Agents (named roles), seeded skills and agents, bundle packs and provider packs (S1). A step's role stays its inline `system_prompt`.
- A library per project (S2).
- A marketplace or a search of remote catalogues. Install takes a pasted URL.
- A branch, tag or subfolder in the URL. Install takes the remote's default branch.

## Decisions

| # | Decision | Replaces |
|---|---|---|
| S1 | **Skills only.** No agents (D20, D21), no seed set (D6, D12, D22, D25–D31), no bundle or provider packs (D1–D3 stay deferred). | The v1 scope in the Capability Library Roadmap |
| S2 | **One app-wide library** in the data folder, `<data>/skills/`, at `/library` in the app-wide rail, where the greyed *Library* slot is. Flows are app-wide recipes, so the skills they name are app-wide too. | D5 (a store per project) and `/p/[slug]/library` |
| S3 | **The project's trust decides.** A Trusted project's steps, which run on this machine, may mount any installed plugin, hooks included. | D15 (no git-installed plugin on the host tier) |

Carried over from D1–D31, some narrowed:

- **D4.** The plugin is the unit of install, update and removal. Its skills move together.
- **D7, narrowed.** A URL starting `https://`, `ssh://` or `file:///`, or written `git@host:path`. Git's other transports can run commands, and plain `http` can be changed on the way.
- **D8.** A plugin is mounted as it is. As built, its MCP servers don't start (`strictMcpConfig`), and OpenCode reads only its skills.
- **D9.** Amber marks a plugin that ships `hooks/` or `.mcp.json`, and a skill whose `allowed-tools` names `Bash`, `WebFetch` or `WebSearch`. Under S3 the marks inform; they block nothing.
- **D13.** Updates are found only by **Check for updates**: one `git ls-remote` per plugin.
- **D16.** A skill is invoked fully qualified, `/<plugin>:<skill>`, so two plugins may ship the same skill name.
- **D17, adapted.** *Used by* means the steps of the recipes in the flows folder.
- **D18, D19.** Remove asks first. Remove, and an update that drops a skill, are refused while a step uses it.
- **D23, adapted.** One `plugins` table. Skills are read from the plugin's files whenever they're shown, never stored.
- **D10, D11, adapted.** A run pins the commit folder it mounted: its `flow.json` keeps the path. Old commit folders stay on disk; nothing deletes them yet.

## How it works

### Store

```
<data>/skills/
├── _staging/<uuid>/          # one preview: plugin/ (the checkout, without .git) and preview.json
└── <plugin>/
    ├── <commit>/             # the installed commit
    └── <older commit>/       # kept after an update: a run that mounted it may still be going
```

`<data>` is Lamproom's data folder (`LAMPROOM_DATA_DIR`, else `data/` in the app's folder). The next preview sweeps any preview older than an hour.

`lamproom.db` gets one table, `plugins`: `name` (the key, the folder's name and the prefix of `/<name>:<skill>`), `url`, `commit` (the installed one), `installed_at`, `latest` (what the remote's HEAD was at the last check, or null) and `checked_at`. An update is available when `latest` is set and differs from `commit`.

### Install and update

1. **Preview** a URL. The host clones the remote's default branch one commit deep into staging, records the commit and deletes `.git`. The plugin's name is the `name` in `.claude-plugin/plugin.json`, else the URL's last part without `.git`. When `plugin.json` has no name, the preview writes one in: the store names the folder by commit, and Claude Code would name the plugin after that folder.
   The preview refuses, leaving nothing in staging: a URL of another kind; a checkout holding a link that leads out of it; no skill (`skills/<name>/SKILL.md`, or a skills folder that `plugin.json` names); a `plugin.json` that isn't JSON; a name other than lowercase letters, digits, `-` and `_`; the name `local`, which `lr-run-agent` gives a step's `skills:` folders; and a name already installed from another URL.
2. The preview shows the name, the commit and every skill (`/<plugin>:<skill>`, its description, its tools and its `SKILL.md`), with the amber marks. A preview of an installed plugin from its own URL is an **update**: it also lists the skills the new commit adds and drops.
3. **Confirm** moves the checkout to `<plugin>/<commit>/` and writes the row. An update moves the row's commit and keeps the old folder. Confirm refuses an update that drops a skill a step uses, and a plugin whose name another URL took after the preview.

A skill's name is the `name` in its `SKILL.md` front matter, else its folder's name. Its tools are its `allowed-tools`, written as a list or as a string split at commas and spaces, but not inside brackets: `Bash(git status:*)` is one tool.

### Steps

A step names a library skill as `skill: /<plugin>:<skill>`, with no path. When the step's `plugins:` list holds no plugin of that name, the check asks the library:

- **Found:** the installed commit's folder is mounted like a `plugins:` folder, and the skill must be in it.
- **Not found:** the check refuses the step: *no plugin "x" in plugins: or in the library; install it on the Library page*.

A folder in `plugins:` still wins over the library. A bare `/name`, and `/local:<name>`, still mean a `skills:` folder: the library is never asked for `local`. Without the library (tests, callers that pass no rules), the existing warning stays.

Every check asks the library: `lr-run-flow`, `lr-run-agent`, the flow designer and the run sheet. They share the rules built from the data folder (`modelRules`).

A run pins what it resolved. `flow.json` keeps each step's plugin folders as absolute paths and is signed as it's written (`pin.ts`), and `--resume` never reads the recipe again, so a run started before an update keeps its commit to the end. Under Docker the folder is mounted read-only at its own path: the data folder stays hidden behind a tmpfs, and the deeper mount shows through it. OpenSandbox copies the folder into the box, as it does `plugins:` folders. On this machine the agent reads it where it is.

### Used by

The steps of the recipes in the flows folder (`LAMPROOM_FLOWS_DIR`, else `flows/` in the app's folder) whose `skill:` names `/<plugin>:…`. A recipe's `defaults.skill` counts once, as step `defaults`. Remove also waits for any unfinished run in the app's runs folder whose `flow.json` names the plugin's folder.

### The Library page

`/library`, reached from the rail's *Library* item in the app-wide scope. The visual reference is `docs/mockups/capability-library.html`, without kinds, packs, providers and agents.

- **Top bar:** how many plugins and skills, **Check for updates**, and **+ Install from git**.
- **Rail:** a search over plugin names, URLs, and skill names and descriptions, then a row per plugin with a dot: amber for *update available*, solid for *in use*, hollow for *used by nothing*.
- **Detail:** the name, source, commit and install date. **Update to `<commit>`** when an update is available. **Remove**, disabled while used, with how many steps use it. Amber notes for hooks and MCP servers. Each skill: `/<plugin>:<skill>`, its description, its tools (network tools amber) and its `SKILL.md`. *Used by*: each `flow · step`, or a note that nothing uses it.
- **Install dialog:** a URL field and **Fetch**, then what the preview found and **Install `<name>`**. For an update, what it adds and drops, and **Update to `<commit>`**. Closing it writes nothing.
- **Status bar:** the counts, updates available, unused plugins, and the store's folder.
- Each region has empty, loading and error states.

### API

Every route guards itself the way the flows routes do (`refused`): this machine only, Lamproom's own pages, and the install's key on writes.

| Method | Path | Does |
|---|---|---|
| GET | `/api/library` | `{ dir, plugins }`: every plugin with its skills, marks and uses |
| POST | `/api/library/preview` | `{ url }` → the preview; 400 or 409 with why |
| POST | `/api/library` | `{ previewId }` → install or update; 404 when the preview is gone, 409 when refused |
| POST | `/api/library/check` | Check for updates → `{ dir, plugins, errors }`; an unreachable remote's reason goes in `errors` |
| DELETE | `/api/library/plugins/:name` | Remove; 404 when it isn't installed, 409 while it's used. Under `plugins/` so a plugin named `preview` or `check` doesn't meet those routes |

### Flow designer

A step's **Skill** field suggests every library skill as `/<plugin>:<skill>`. It's a suggestion list, so a `skills:` folder's bare `/name` can still be typed. The field links to the Library page, and the designer's check shows the refusal above.

## Deferred

- Deleting old commit folders, once nothing unfinished names them in `flow.json`.
- A branch, tag or subfolder in the URL, and a repo whose only skill is a `SKILL.md` at its root.
- Agents, seeds, bundle packs and provider packs (S1).
- *Used by* beyond the flows folder and the app's runs folder: recipes elsewhere on disk, and runs that `lr-run-flow` started in other folders.
- A step's extra plugins (D14's `extra_plugin_ids`). A step mounts only the plugin its `skill:` names.
- A size limit on a clone.
