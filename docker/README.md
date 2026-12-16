# Running flows in a sandbox

Three ways. The first and third keep the agents' keys (`CLAUDE_CODE_OAUTH_TOKEN`, `OPENROUTER_API_KEY`) out of
their box and their network to an allowlist; any other name in `sandbox.env` goes in as it is. Only the third also
keeps agents' edits off this machine. The second has no egress proxy, so agents' keys are inside its box.

Which one a run gets starts with its project's isolation setting (Trusted, Normal, Untrusted): a flow's `sandbox:`
may only keep it or make it stronger. A **Normal** project's flow with no `sandbox:` runs as in way 1 with the
image `lamproom:cli` and `env` the agents' credentials; **Untrusted** is the same under gVisor (`--runtime runsc`;
refused where Docker has no `runsc`, macOS included) and passes only the agents' credentials, never a flow's
`sandbox.env`. Build the image first (below); lr-run-flow refuses a Normal or Untrusted run until it exists, Docker is
up, and the agents' tokens are set (`CLAUDE_CODE_OAUTH_TOKEN`, see Auth) in the environment Lamproom runs in.
A **Trusted** project runs on this machine, with approvals, unless the flow sets `sandbox:`. A folder no project
owns is refused. Ways 2 and 3 are not chosen by a project.

## 1. Every step in its own container: `sandbox:`, or a Normal or Untrusted project

```yaml
budget_usd: 1
sandbox: { image: lamproom:cli, env: [CLAUDE_CODE_OAUTH_TOKEN, OPENROUTER_API_KEY], egress: [] }
steps: …
```

lr-run-flow stays on this machine; each step runs in a throwaway `docker run --rm` container from `image`
(`lamproom:cli` has sh, git, node, ripgrep and both agent CLIs): uid 1000, no capabilities, read-only root with a
`/tmp` tmpfs, at most 512 processes. The run's `folder` and artifacts folder are mounted read-write at the
same paths. `sandbox.env` names the variables passed in; nothing else from this machine's env goes in.

- **Shell steps** are offline (`--network none`).
- **AI steps** run on the run's own internal Docker network (`lr-net-<id>`), with a proxy container (`lr-proxy-<id>.internal`)
  as their only way out. The proxy lets through the agents' model APIs and the hosts in `sandbox.egress` (default
  `[]`) and refuses the rest, and it holds the real `CLAUDE_CODE_OAUTH_TOKEN` and `OPENROUTER_API_KEY`: the box
  gets fakes, and the proxy adds the real key on the way out. The ask broker and Ollama on this machine are reached
  through the proxy too. The proxy is removed when the run ends, and the next run's start prunes any network left
  by a killed run. Every other name in `sandbox.env` goes into the box as it is. Agents also see
  Lamproom's `packages/` and `node_modules/` read-only (the ask_user shim, OpenCode's guard plugin, and their
  dependencies, which pnpm links inside those two), the step's plugin folders, and a per-run temp folder.
  The rest of the repo root, the run folder and `runs/` are not mounted. `ask_user` reaches lr-run-flow over TCP through the proxy's forward
  (`lr-proxy-<id>.internal:<port>`) with a per-run token: Docker Desktop cannot pass a Unix socket through a bind mount.
- **OpenCode** listens inside its box, behind its password; the host reaches it through the proxy, as a box on an internal network can't publish a port.
- **Auth:** your Claude login is in the macOS keychain, which a container cannot read. Run `claude
  setup-token` and export the token as `CLAUDE_CODE_OAUTH_TOKEN`. OpenCode needs `OPENROUTER_API_KEY` (or
  your provider's key) in the env, not in `~/.local/share/opencode/auth.json`.
- A `folder` that contains Lamproom's own code sees `packages/` and `node_modules/` read-only, and an empty `data/` and
  an empty `runs/` in place of the real ones, so a box on Lamproom's own repo reads no run's logs, answers or API key
  and cannot rewrite a paused run's `flow.json`.

### Knowledge assets in the image

The image also carries what a project's knowledge build needs offline (`packages/cli/src/knowledge.ts`): uv
0.9.10 with its own Python, `graphifyy==0.7.5`, Serena v2.1.0 (commit `5e4f5cd`) and Serena's TypeScript/JavaScript
and Python language servers, in `/opt/serena`. `lr-serena` runs Serena with Lamproom's config
(`internal/knowledge/serena_config.yml`) from `/tmp/serena`, since a box's root is read-only. A Normal or Untrusted
project's build runs `graphify` and `lr-serena` in a shell step's box (`--network none`); its agents get
`lr-serena start-mcp-server` as an MCP server inside their own box.

To try an image built from a branch without replacing the shared `lamproom:cli`, build it under another tag and
point runs at it:

```sh
docker build -f docker/Dockerfile -t lamproom:cli-knowledge .     # from the repo root
LAMPROOM_IMAGE=lamproom:cli-knowledge pnpm dev                   # or lr-run-flow; the box image is boxImage() in isolation.ts
```

### The kit: `lamproom:kit`

A box can run on a project's own image instead of `lamproom:cli`. Lamproom's programs then come from the kit, an
image mounted read-only at `/opt/lrkit` (`--mount type=image`, Docker 28 or later). It works in glibc images
(Debian, Ubuntu) and musl ones (Alpine). Build it after `lamproom:cli`, which it copies from:

```sh
docker build -f docker/kit.Dockerfile -t lamproom:kit .          # from the repo root
```

- `bin/`: `node`, `git`, `rg` and `bash` from `lamproom:cli`, patched to use the kit's own glibc loader and
  `lib/` (`libexec/git-core/` likewise). `claude` and `opencode` are `#!/bin/sh` wrappers that run their binaries
  through that loader, since patching breaks them. `pnpm` and `npm` run on the kit's `node`.
- `lib/`: the loader and exactly the libraries those programs load; `etc/ssl/certs/`: the CA bundle; `share/git-core/templates/`: git's templates.
- `env`: the variables a box needs (`GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`, `SSL_CERT_FILE`, `GIT_SSL_CAINFO`, `SHELL`), for debugging; Lamproom
  sets them itself. The box's `PATH` is the image's with `/opt/lrkit/bin` last, so the image's own tools win.
- Under the loader, Claude Code and OpenCode see the loader as their own executable. The `claude` wrapper sets
  `USE_BUILTIN_RIPGREP=0`, so Claude Code's Grep runs the `rg` on `PATH`, not itself.

`packages/adapters/test/kit.test.ts` checks the kit in `alpine:3.20`, `debian:bookworm-slim` and `python:3.12-slim`.

## 2. The whole CLI in one container

```sh
docker build -f docker/Dockerfile -t lamproom:cli .          # from the repo root
docker run --rm -it -v "$PWD/my-flow:/work" -v "$PWD/data:/data" -e LAMPROOM_DATA_DIR=/data \
  -e CLAUDE_CODE_OAUTH_TOKEN -e OPENROUTER_API_KEY \
  lamproom:cli --folder /work --task /work/task.md /work/flow.yaml
```

`<data>` (`$PWD/data` above) is a Lamproom data folder, mounted as `/data`. Its `projects.json` must list `/work`
as a **Trusted** project: a folder no project owns is refused, and there is no Docker inside the box for a Normal
or Untrusted project's step containers.

Everything runs inside the container: lr-run-flow, the agents, and the socket between them. Gates and agents'
questions come to your terminal through `-it`. Limits:

- **Claude auth.** Your login is in the macOS keychain, which the container cannot read. Make a token with
  `claude setup-token` and pass it as `CLAUDE_CODE_OAUTH_TOKEN`.
- **Keys are inside the box**, and the network is open: there is no egress proxy yet.
- **One box for all steps.** A step can touch the flow's state and other steps' files.
- Mount the flow's base folder (`folder`, `task`, prompts): paths in the YAML resolve inside the container, so the
  project's `repoPath` in `projects.json` is `/work`.

## 3. The whole run in one OpenSandbox box: `runtime: opensandbox`

```yaml
budget_usd: 1
sandbox: { runtime: opensandbox, image: lamproom:sandbox }
steps: …
```

lr-run-flow stays on this machine. One OpenSandbox sandbox per run holds the folder's **last commit** at the
folder's own path, and every step runs there as uid 1000. Nothing an agent does touches the folder here:

- **Network:** deny by default. `sandbox.egress` lists the hosts allowed; by default, the API hosts of the
  steps' adapters (`api.anthropic.com` for claude-code, `openrouter.ai` for `openrouter/` models,
  `host.docker.internal` for `ollama/` models, which run in Ollama on this machine). Host
  names or `*.domain` only; IP addresses are not supported. Add `registry.npmjs.org` if a step installs.
- **Keys:** `sandbox.credentials` (by default the same adapters' keys: `CLAUDE_CODE_OAUTH_TOKEN`,
  `OPENROUTER_API_KEY`) are read from this machine's env. The box gets fakes; the server's credential vault
  puts the real value on requests to that key's host. A key that is not set is a warning.
- **`ask_user`** reaches lr-run-flow through a tunnel in the box's relay: the box cannot dial this machine.
- **The end:** a done or failed flow writes `<run folder>/changes.patch` and removes the box. Review it, then
  `git -C <folder> apply <run folder>/changes.patch`. A paused or stopped flow keeps its box (24 h) for
  `--resume`, which refuses if the box has gone.
- Uncommitted edits in the folder are not in the box: commit first (lr-run-flow refuses a dirty folder anyway).
- Dependencies (`node_modules` and the like) are not in a commit: install them in a first shell step.

**The server.** Run it yourself, for example with the spike's config:

```sh
uvx opensandbox-server init-config ./sandbox.toml --example docker
# then in sandbox.toml:
#   [server]  api_key = "<a long random string>"
#   [docker]  publish_host = "127.0.0.1"      # the default publishes sandbox ports on every interface
#   [egress]  mode = "dns+nft"                # the credential vault refuses dns-only mode
uvx opensandbox-server --config sandbox.toml
docker pull opensandbox/execd:v1.1.0 && docker pull opensandbox/egress:v1.1.7   # the first create waits on these
export OPENSANDBOX_DOMAIN=127.0.0.1:8080 OPENSANDBOX_API_KEY=<the api_key>
```

**The image.** OpenSandbox runs its execd as the image's user, so `lamproom:sandbox` leaves the user root;
lr-run-flow lays out the host paths as root and starts every step as uid 1000. Lamproom's own code (the
`ask_user` shim, OpenCode's guard plugin) comes from the image's `/opt/lamproom`, so rebuild both images
after changing Lamproom:

```sh
docker build -f docker/Dockerfile -t lamproom:cli . && docker build -f docker/Dockerfile.opensandbox -t lamproom:sandbox docker
```

Background and measurements: `docs/Lamproom/Sandboxing/OpenSandbox Spike.md`.
