<!-- claude-reflect: learned rules (saved from the band; edit freely) -->
## Learned rules
- Do not use the macOS Keychain for secret storage; use cross-platform storage so the app also works on Windows.
- Refer to this project as Lamproom, not FlowBoard, in code, docs, and UI text.
- Store project data in SQLite accessed through Drizzle ORM instead of JSON files, so the database can be swapped later.
<!-- end claude-reflect -->

## Layout
- The repo root is the app: Next.js 16 (`app/`, `components/`) plus pnpm workspace packages in `packages/` (core, adapters, cli, ask-user); `electron/` is the desktop shell.
- `docs/Development.md`: developer guide for the app (designer, desktop app, checks).
- `docs/Lamproom/`: designs for what isn't built yet, one folder per area, plus `Running Agent Work.md`, the user guide the app shows at `/docs`. Once a design is built, delete its note or cut it to what is left; git keeps the old text.
- `docs/Lamproom/Deferred Work.md`: the only list of work left for later (unfixed findings, known problems, open questions). Add leftovers there, not in handoff notes; remove an item when it is fixed.
- `docs/Lamproom/Unbuilt Features.md`: features the vault designs that the code lacks (checked against `dev` 2026-12-16). Tick or delete an item when it is built.

## Commands (run at the repo root, pnpm 10, Node 24 runs `.ts` directly)
- `pnpm dev`: the web app. `pnpm electron:dev`: the desktop shell.
- `pnpm test:packages` and `pnpm typecheck:packages`: package tests and types. `pnpm test:app`: app tests. `pnpm lint`.
- `pnpm test:live` calls real providers: OpenRouter costs money and Claude uses the subscription login. Run it only when asked.
- Terminal commands, each `pnpm lr-<name>`, all with `--help`: `lr-run-flow <flow.yaml>` runs a flow, `lr-run-agent <task.yaml>` runs one agent, `lr-doctor` checks the machine, `lr-project` (projects, their settings and memory), `lr-runs` and `lr-inbox` (steer runs), `lr-workspace` (task workspaces), `lr-library` (skills library), `lr-settings` (app settings) and `lr-import` (backlog and Jira import). `--json` for scripts on `lr-project`, `lr-runs`, `lr-inbox`, `lr-import`, `lr-workspace`, `lr-doctor`, `lr-library` and `lr-settings`; `lr-run-flow` and `lr-run-agent` take none. Reference: the Command line section of `docs/Lamproom/Running Agent Work.md`.
- `pnpm db:generate --name <what>` after changing `packages/cli/src/schema.ts`: writes a migration into `packages/cli/drizzle/` (SQLite at `<data>/lamproom.db`); the app applies it on its next start.

## UI
- Build UI from shadcn/ui components in `components/ui/`. When one is missing, add it with `pnpm dlx shadcn@latest add <name>` (configured in `components.json`) instead of hand-rolling it.
- Use TanStack for app state and data: Query for server data, Form for forms, Store for shared client state, Pacer for debounce and throttle. Use React Flow (`@xyflow/react`) for graphs.
- Icons come from `lucide-react` only.

## Workflow
- New work goes on a branch cut from `dev`, in its own worktree under `.claude/worktrees/`.
- Other sessions merge into the shared `dev` checkout. List `origin/dev..dev` just before pushing.

@AGENTS.md
