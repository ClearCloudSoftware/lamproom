# Development

Lamproom's code sits at the repo root: the packages (`packages/`: the flow engine, the agent providers, and the `lr-run-agent` and `lr-run-flow` commands) and the web app (`app/`, Next.js).

## Check your machine

```bash
pnpm lr-doctor          # what your projects need, what's up, and how to fix what isn't
pnpm -s lr-doctor --json   # the same report as JSON (-s: without pnpm's own banner); exit 0 ready, 1 something needed is broken, 2 bad argument
```

## Lamproom from a terminal

```bash
pnpm lr-doctor [--json]                          # check your machine (above)
pnpm lr-project list | add <repo folder> | set <project> … | memory <project> | forget <project> <memory id> | remove <project> --yes [--purge]
pnpm lr-runs list | show <run> | stop <run> | pause <run> | answer <run> [<ask id>] | dismiss <run>
pnpm lr-inbox                                    # what waits on you, each with the command that answers it
pnpm lr-workspace list | diff <id> | update <id> | land <id> --strategy merge|squash|ff | clean <id>   # task workspaces
pnpm lr-library list | add <git url> | check | remove <name> --yes      # the skills library
pnpm lr-settings show [<key>] | set '<json>'     # app settings
pnpm lr-import markdown <file> --project <p> | jira --project <p> | jira-login --base-url https://<site>.atlassian.net --email <email> | jira-logout
pnpm lr-run-flow --folder <dir> --task <file> <flow.yaml>    # run a flow; --check, --mermaid and --resume too
pnpm lr-run-agent <task.yaml>                    # run one agent
```

Every command prints its usage with `--help`. Its flags, what it changes and its exit codes are in the Command line section of `docs/Lamproom/Running Agent Work.md`, which the app's `/docs` page shows.

The commands use the app's data and runs folders (`LAMPROOM_DATA_DIR`, `LAMPROOM_RUNS_DIR`), so a terminal and the app can steer the same run. `--json` prints what the app's pages read: each command's usage says which ones take it (`lr-project list --json` adds each project's resolved settings). Add `-s` (`pnpm -s`) to drop pnpm's banner. Exit 0 means done, 1 refused (with why), and 2 a bad argument; `lr-doctor`, `lr-run-flow` and `lr-run-agent` have their own codes. Only a run started with `--page`, as the app starts its runs, takes answers from another terminal.

## The flow designer

```bash
pnpm dev
```

The first time, open the link it prints, `Lamproom: open http://127.0.0.1:5267/?key=<key>`. After that, open [http://127.0.0.1:5267/flows](http://127.0.0.1:5267/flows). Use 127.0.0.1, not localhost: it is the address the server listens on, and the saved links use it. `pnpm dev` and `pnpm start` always use port 5267: the script's `-p 5267` wins, so the `PORT` variable has no effect, and the server stops with an error when the port is taken. The desktop app also asks for 5267, but falls back to a free port when it is taken (`LAMPROOM_PORT` changes the port it asks for), so you can run both: start the web app first. `pnpm dev` and `pnpm start` listen on 127.0.0.1 only; reaching Lamproom from another machine isn't supported.

The designer edits the recipes in `flows/`, the YAML files that `pnpm lr-run-flow` runs. Set `LAMPROOM_FLOWS_DIR` to edit another folder.

- **Library**: every `<name>.yaml` in the folder. Name a new one at its foot.
- **Canvas**: drag a step to arrange it; positions are not saved, and the layout follows the routes. Drag from a step's right edge to another step to draw a route, and click a route's label to cycle `always → on_pass → on_fail`. `Delete` removes what is selected.
- **Inspector**: the selected step (its **Runs** choice is an agent, a shell command, a person or the project's app), the selected route, or with nothing selected, the flow's own budget, entry and defaults.
- **Validation strip**: `lr-run-flow --check` on the draft, as you type. Save stays off while it finds a problem.

Save writes the file in place and changes only the lines whose meaning changed, so comments and alignment written by hand survive. It is refused if the file changed on disk since it was opened. If the database cannot record the version, the file is still written and the designer warns that no version was recorded. A run already started keeps its own copy of the flow.

The API answers only on `localhost`. A request made by another site's page is refused, read or write, while a typed URL and curl still read. A write (anything but `GET` and `HEAD`) also needs this install's key. The key is 32 random bytes in `<data>/api-key` (`LAMPROOM_DATA_DIR`, else `data/`), readable only by you. The server makes it as it starts and prints a link that carries it. Opening the link sets the `lamproom_key` cookie (HttpOnly, SameSite=Strict, for a year) and takes you to `/`. Without the cookie, reads still work and a write gets a 403 that says to open the link. A sandboxed step can reach this machine through `host.docker.internal`, but no box sees the key. A Docker box gets an empty folder over the data folder, and an OpenSandbox box gets only the repo's committed files. A Trusted project's steps run on this machine, so they could read the key, as they could anything else of yours, and so answer any question Lamproom asks. Browsers don't scope cookies by port, so the browser also sends the key cookie to every other server on `localhost`. `pnpm start` prints the same link. On Windows, keep Lamproom, or `LAMPROOM_DATA_DIR`, under `%USERPROFILE%`: the default data folder is the app's own `data/`, and `api-key`, `secrets.json` and `jira.json` take that folder's permissions, as does each run's `sandbox.json` in the runs folder, because their `0600` is ignored there. To get the cookie again, for example in another browser, open the link again; `cat data/api-key` shows the key if the link has scrolled away. Notes: [Flow Design Screen](Lamproom/Flow%20Design/Flow%20Design%20Screen.md).

## The desktop app

```bash
pnpm electron:dev        # the app in a window, on `next dev`
pnpm build && pnpm electron   # the same, on the production build
```

`electron/main.js` starts the Next server with the `node` on your PATH, bound to `127.0.0.1` on port 5267 (`LAMPROOM_PORT`; a free port when it is taken; a value that isn't a port from 1 to 65535 shows an error, and the app doesn't start), and opens a window onto it. Before the window loads its first page, it sets the `lamproom_key` cookie from `<data>/api-key`, so the desktop app needs no link. The app runs once: a second launch brings the first window forward instead of starting another server. Links to other sites open in your browser, but only web, mail and Obsidian links; any other scheme is dropped. Windows run sandboxed, and the app grants no permission but clipboard writes. Closing the window quits the app, stops the server, and stops the runs the app started; `--resume` continues them. If runs the app started are still going, quitting first asks: a dialog lists them, and you choose **Stop them and quit** or **Cancel**. Runs started from a terminal, or by `pnpm dev`, keep going; the dialog only says how many there are. `pnpm dev` and `pnpm start` have no dialog: Ctrl+C stops the server, the runs it started keep going, and `pnpm lr-runs` lists them. Electron downloads its binary the first time it runs. The app is not packaged yet.

Opened from Finder or Explorer, an app does not get your terminal's PATH, so `electron/path.js` rebuilds it before the server starts: on macOS and Linux from a login shell (`$SHELL -ilc`, so nvm and Homebrew are found), on Windows from the registry, then the usual install folders that exist. `node --test electron/path.test.js` checks it.

## Tests and checks

```bash
pnpm test:app            # the app's tests (`app/**/*.test.ts`) and the desktop shell's (`electron/*.test.js`)
pnpm test:packages       # the packages; no live runs
pnpm typecheck:packages
pnpm typecheck:app      # the app's types (runs `next typegen` first, so a fresh clone has `LayoutProps`)
pnpm lint                # passes with no problems, and must stay that way
pnpm build               # also typechecks the app
```

`pnpm test:live` runs real agents and costs money.

`pnpm test:app` and `pnpm test:packages` load `scripts/test-temp.mjs` into each test file's process: it points `TMPDIR` (and `TMP` and `TEMP`, which Windows reads) at a temp folder of that process's own and removes it when the process exits. So the temp folders a test makes, and those of the programs it starts, go with it; a test needs no clean-up of its own. That is `TMPDIR` only: a folder made in `/tmp` itself, as a Unix socket's short path needs, is the test's to remove. A file run alone with `node --test <file>` doesn't load it: add `--import ./scripts/test-temp.mjs` to clean up after it.

### Testing a route

Route tests sit beside the route (`app/api/doctor/route.test.ts`) and run under `pnpm test:app`, not `node --test <file>` over a `[run]`-style folder, which Node reads as a glob. Three things to know:

- **Point the data folder at a temp folder before importing the route**: set `process.env.LAMPROOM_DATA_DIR` to a `mkdtempSync` folder, then `await import('./route.ts')`. A static import runs first, so a module that reads the env when it loads would see it too late; a module that reads it per call needs no dynamic import. Routes that touch runs also need `LAMPROOM_RUNS_DIR` set to a temp folder.
- **A write needs the install key.** Send `host: localhost:3000` and `cookie: lamproom_key=<key>` with `apiKey()` from `app/api/flows/key.ts` (see `app/api/claude/token/route.test.ts`). A request without the cookie gets 403. A `GET` needs no key, but a foreign `Host` is refused (`host: evil.example` gets 403).
- **A route that imports `next/server` needs a resolve hook.** `next` has no `exports` map, so plain Node can't resolve `next/server`, though `next/server.js` loads. Register the hook first and import the route dynamically:

  ```ts
  import { registerHooks } from 'node:module';
  registerHooks({ resolve: (s, c, n) => n(s === 'next/server' ? 'next/server.js' : s, c) });
  const { GET } = await import('./route.ts');
  ```

  `connection()` throws outside a request, so only the code before it can be tested: a route that refuses before `await connection()` can be tested for the refusal.

## Renamed from FlowBoard

The project was FlowBoard until 2026-11-16. Nothing reads the old names, so an existing setup moves its state by hand:

- `code/flowboard/data` and `code/flowboard/runs` → the repo root (git moves only tracked files; ignored folders stay behind). `data/flowboard.db` → `data/lamproom.db`.
- `~/.config/flowboard/` → `~/.config/lamproom/`.
- In each project repo: `.flowboard.yaml` → `.lamproom.yaml`, `.flowboard/` → `.lamproom/`. Task branches are now `lr/task-<id>`; existing `fb/task-<id>` branches and worktrees are no longer listed.
- Environment variables `FLOWBOARD_*` → `LAMPROOM_*`.
- Docker images: rebuild as `lamproom:cli` and `lamproom:sandbox` (see `docker/README.md`).
- Commands: `pnpm run-agent`, `run-flow`, `clean-workspace` → `pnpm lr-run-agent`, `lr-run-flow`, `lr-workspace clean`. The MCP tools are `mcp__lamproom__*`.

## Moved up from code/lamproom

Until 2026-11-19 the app sat in `code/lamproom/`; it is now the repo root. Git moved the tracked files, but ignored folders stay behind, so in an existing checkout move them by hand and reinstall:

```bash
mv code/lamproom/data code/lamproom/runs .     # your projects, settings, secrets and run logs
rm -rf code                                    # node_modules and .next are rebuilt
pnpm install
```

Rebuild the Docker images from the repo root (see `docker/README.md`).
