# Artifacts page

Date: 2026-12-06. Branch: `feature/artifacts`, off `dev` at `a890d30`. Written by Claude from Alex's request: "create a
plan to implement the artifacts feature". The calls below are open to Alex's review.

## Why

Every step's output is already a real file, `<folder>/.lamproom/<run>/<type>.md`, and the hand-off between steps is
built (`requires`/`produces`, checked at save and at run time). What is missing is reading them. Today an artifact
opens only on its run's page, as raw text in a 300 px side panel. Nothing lists a project's artifacts across its runs,
nothing renders the markdown, and the only side-by-side view is the run page's fixed *plan vs built*. The project rail
has held a greyed **Artifacts** slot since the sidebar landed (`app/sidebar.tsx`). Feature map §15 asks to "open any
artifact in a formatted viewer, and compare two of them (like the plan against the final summary) side by side", and
`docs/Lamproom/Task Detail/Task Artifacts.md` (*Viewing*) collects the same ask from the PRD and the backlog.

## Goals

1. `/p/<slug>/artifacts` lists every artifact of the project's runs: newest run first, grouped by run, in step order
   within a run.
2. Open one, rendered. Compare any two side by side, from one run or two. `?a=<run>/<type>&b=<run>/<type>` holds the
   view, so it survives a reload and can be linked.
3. Each pane switches between formatted and raw. A shell step's output (a log) and JSON open raw; the rest formatted.
4. The run page's artifacts (its side panel, and the plan in *Compare plan vs built*) open formatted too.
5. The rail's **Artifacts** slot becomes a link.

## Non-goals

- Comments and @mentions on an artifact (feature map idea): Lamproom has no teammates yet.
- Scanning artifacts for prompt injection (parking lot; Deferred Work, *Hand-offs are not scanned*).
- A line diff in compare. Compare is two panes.
- Keeping artifacts after their workspace is cleaned up. The page says how many runs lost theirs.
- An artifact's history within a run: a rework overwrites `<type>.md`, as it does today.
- New storage. Artifacts stay files, and the page reads the run folders, as the run page does.
- A type filter, mermaid diagrams, and a link from the run page to this page.

## What counts

- **A project's runs:** runs whose pinned folder (`config.folder` in the run's `flow.json`) belongs to the project:
  its repo, or a folder inside it, such as a task workspace (`<repo>/.lamproom/worktrees/…`). Internal runs (the repo
  analyst, knowledge builds) count. The innermost project wins (`ownerOf` in `packages/cli/src/projects.ts`), so a repo
  inside another project's repo lists only its own runs.
- **An artifact:** a `.md` file directly in the run's pinned artifacts folder, never a link, as `readRun` reads them
  today. `by` is the first step whose `produces` names its type, and `kind` is that step's kind (`ai` or `shell`).
- **Order:** runs newest first (a run's name starts with the time it started). Within a run, by `by`'s place in the
  flow's steps, with no `by` last, then by type.
- **Gone:** a project's run whose artifacts folder no longer exists. It is counted, not listed.
- **Version:** the file's modification time. An open artifact is fetched again when it changes, as when a rework
  rewrites it.

## Rendering agent-written markdown

Artifacts are untrusted: an agent wrote them, and on a Trusted project it ran on this machine. The rendered HTML goes
into the page as `innerHTML` on Lamproom's own origin, whose API starts runs. So the renderer (`marked`, already a
dependency, in a private instance) emits only what markdown itself makes:

- Raw HTML, as a block or inline, shows as text.
- A link stays a link only to `http:`, `https:` or `mailto:`, and opens outside the app
  (`target="_blank" rel="noopener noreferrer"`; Electron hands it to the system browser). Any other target, relative
  paths included, keeps only its text.
- An image becomes a link to its URL under the same rule. It is never loaded, so opening an artifact fetches nothing.
- Code is escaped, as `marked` already does.

No sanitizer dependency: overriding `marked`'s `html`, `link` and `image` renderers, and resetting the `escaped` flag on
text tokens, covers everything it emits. The reset matters because after an inline `<pre>`, `<code>`, `<kbd>` or
`<script>`, `marked` flags the following text as already escaped and emits it as is, so `<pre> <img onerror=…>` would
otherwise come out live. A spike against `marked` 16.4.2 confirmed it for script tags, event-handler attributes, text
after those inline tags, `javascript:` and `data:` targets (entity-encoded and mixed-case too), reference-style links,
tables and task lists.

## Look

Prose uses the docs page's styles (`.doc` in `app/docs/docs.css`), freed from the docs page so other pages can use
them, plus a compact size for the run page's 300 px side panel. Raw text is mono and wraps. The page follows the
project pages: the `Topbar` trail, Tailwind and shadcn (`ToggleGroup` for formatted and raw), lucide icons, hairlines,
zero radius, light only.

## Calls open to review

1. The scope in *Goals* and *Non-goals*.
2. Compare is two rendered panes of any two artifacts, with no diff.
3. Shell-step output and JSON open raw. The toggle is on this page only; the run page follows the default.
4. Only `http(s)` and `mailto` links stay links, images never load, and relative links become plain text.
5. Membership uses `ownerOf` (the innermost project). That is stricter than the project page's run list, whose
   `inProject` prefix test also counts runs of a project nested inside the repo.
6. The listing trusts each run's pinned `artifactsDir`, as `readRun` does today. `fix/security-review` signs
   `flow.json` for `--resume`. Once it merges, the readers could check that signature too.
7. The run page's side panel shows the formatted text, compact, in its 300 px box, with no toggle.
