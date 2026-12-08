---
tags: [lamproom, sandboxing, egress, spike]
module: Sandboxing
---

# Docker Egress Proxy Spike

Run on 2026-12-08, before the merge, on this Mac (Claude Code 2.1.330 and OpenCode 1.19.3 on the host; the box image has Claude Code 2.1.302 and OpenCode 1.19.3). It answers plan Task 1: do the agent CLIs work through a proxy that swaps a fake key for the real one, and what do they call? The live run that followed (plan Task 8 step 2) is in [[Docker Egress Proxy Handoff#Live run]].

The scratch proxy used Node's standard library on 127.0.0.1. Port 8081 forwarded to `https://api.anthropic.com` and port 8082 to `https://openrouter.ai`, each replacing `Authorization` with the real key from `secrets.json`. Port 3128 tunnelled every CONNECT and logged it. Each CLI ran with a fake key (`CREDENTIALS`), `HTTPS_PROXY`, `NO_PROXY=127.0.0.1` and an empty home folder, as a box has.

## Claude Code

`claude -p "Reply with the word ok" --model haiku`, with `ANTHROPIC_BASE_URL=http://127.0.0.1:8081` and `CLAUDE_CODE_OAUTH_TOKEN` set to the fake.

1. **The swap works.** Both runs answered `ok`; the route got status 200.
2. **Route calls:** `POST /v1/messages?beta=true` only, on `claude-haiku-5-5`. The body is plain JSON (`Content-Type: application/json`, no `Content-Encoding`). Its keys: `model`, `messages`, `system`, `tools`, `metadata`, `max_tokens`, `thinking`, `context_management`, `output_config`, `stream`. No `mcp_servers`, and no server tool of type `web_fetch`: Claude Code's own WebFetch runs in the box and goes through CONNECT. The proxy matches the path without its query string, so `POST /v1/messages` on the route's list covers it.
3. **CONNECT hosts:** without `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, five tunnels to `api.anthropic.com:443`. With it set to `1`, as a box has, none.

Without `NO_PROXY`, Claude Code sent its calls to the route through `HTTPS_PROXY` as plain-HTTP proxy requests. A box's `NO_PROXY` holds the proxy's name, so the routes are reached directly.

## OpenCode

`opencode run -m openrouter/deepseek/deepseek-v4.1-flash "Reply with the word ok"`, with `OPENCODE_CONFIG_CONTENT` pointing the `openrouter` provider's `baseURL` at `http://127.0.0.1:8082/api/v1` and `OPENROUTER_API_KEY` set to the fake.

1. **The swap works.** Both runs answered `ok`; every route call got 200.
2. **Route calls:** `POST /api/v1/chat/completions` only. Plain JSON.
3. **CONNECT hosts:** with an empty cache, `models.opencode.ai` (its model list) and `registry.npmjs.org`. With a warm cache, and the box's `OPENCODE_DISABLE_*` settings, none. A box starts with an empty cache, so each OpenCode step asks for both; in the live run they were refused and OpenCode worked anyway.
4. **Models asked for:** without `small_model`, a title call on `google/gemini-nano-banana-2.1` and the work on `deepseek/deepseek-v4.1-flash`. With `small_model` set to the step's model, both calls are on `deepseek/deepseek-v4.1-flash`. A route that checks models would refuse the first, so `small_model` is needed.

## So

The route lists in the plan were right: `ROUTES` in `packages/adapters/src/exec/run-proxy.ts` is unchanged. The leftovers, OpenCode's refused cold-start calls among them, are in [[Deferred Work#Docker egress proxy leftovers]].

## Known facts

Probed on Alex's Docker Desktop 29.8.0 on 2026-12-06, with `lamproom:cli`:

| Fact | So |
|---|---|
| A container on an `--internal` network only can't be reached through a published port | Reach OpenCode's server in a box through the proxy (`ExecHost.endpoint`), not `-p` |
| On an `--internal` network, outside names don't resolve, but container names do | No DNS leak; boxes find the proxy by its name |
| A box on the internal network only can't reach `host.docker.internal` at all | Reach the ask broker and Ollama through the proxy's forwards |
| A container started on the internal network, then joined to `bridge` with `docker network connect bridge <name>`, reaches this machine's loopback and resolves outside names. Its ports published at start begin to work | The proxy's start sequence |
| `docker run` refuses two `--network` flags when one is `bridge` | Use `docker network connect` |
| The OpenCode provider calls `exec.endpoint(port)` when the exec host has one, and then publishes nothing (`packages/adapters/src/agent/opencode/server.ts`, `startServer`). `opencode serve` listens on `0.0.0.0` in a box | Inbound needs only `endpoint` |
| `lamproom:cli` has Node 24 and git, but no `curl`, `wget` or Python (2026-12-08) | Node's `fetch` follows `HTTPS_PROXY` only with `NODE_USE_ENV_PROXY=1`, so a box sets it |

## Related

- [[Docker Egress Proxy Handoff]]
- [[Credential Injecting Proxy]]
- [[Egress Allowlist]]
