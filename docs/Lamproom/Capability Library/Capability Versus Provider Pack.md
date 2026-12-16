---
tags: [lamproom, capability-library, concept]
module: Capability Library
---

# Capability Versus Provider Pack

`CapabilityPack` is built in the port (`core/src/ports/agent-provider.ts`): a data union of `plugin_dir`, `system_prompt` and `native` mounts, which the Claude Code and OpenCode adapters interpret. Every capability has one pack today, a Claude plugin dir, and OpenCode reads its `skills/` folder. What follows, one pack per provider for the same capability, is not built.

## The distinction

A step says *"run code-review"*. It does not say how.

- The **capability** is that logical name: `code-review`, `grill-me`, `architect`.
- A **provider pack** is the actual bundle of files one agent CLI knows how to mount. For Claude Code that is a plugin directory; another provider has its own format.

**The registry stores the pack; the adapter knows how to mount it.** The same logical capability can have one pack per provider.

```mermaid
flowchart LR
  C["code-review<br/>(the capability a step names)"]
  C -- packaged as --> P1["claude pack v2.1<br/>.claude-plugin/plugin.json<br/>skills/code-review/SKILL.md"]
  C -- packaged as --> P2["codex pack v0.4<br/>that provider's own format"]
  P1 -- mounted into --> S1[a step on Claude can use it]
  P2 -- mounted into --> S2[a step on Codex can use it]
```

## Why the split exists

The original v1 design (PRD) hard-wired skills to Claude plugin directories mounted with `--plugin-dir` (it first said `--add-dir`, which does not register skills). The architecture review (`old/architecture/05-environment-and-registry.md`, component 13) turned that hard-wired assumption into a port:

> A "skill" is *one packaging* of a general **capability**. A Claude plugin dir (`.claude-plugin/plugin.json` + `skills/<slug>/SKILL.md`, mounted via `--plugin-dir`, invoked as `/slug`) is the Claude adapter's format.

This keeps the flow graph provider-agnostic. A flow references logical capabilities and logical model ids, so it can run on Claude Code, Codex, or the replay adapter unchanged — as long as each capability it names has a pack for the provider its step runs on. (Built so far: Claude Code, OpenCode and Replay; Codex is designed, not built.)

## Consequences that show up in the UI

- Each capability's detail pane lists **packs — one packaging per provider**, with an installed version per provider or *"not packaged for this provider"*.
- The status bar reports **codex packs for N of M** — the share of the library that survives switching a flow to Codex.
- Per the mockup, the flow editor refuses to save a step whose provider has no pack for the capability it names (blocking vs warning returns with the second provider — moot in v1).

See [[Provider Coverage And Portability]].

## Agents are nearly provider-neutral already

An agent is a prompt plus defaults. The only provider-specific part is the default model id. The architecture wants that to be a **logical** id (`reasoning-high`, `fast-cheap`, `default`) resolved through `resolveModel()`. PRD §5 stores a Claude alias, `DEFAULT 'sonnet'`, commented *"a Claude alias, used as the logical model id"*: an alias the CLI resolves, not a native id (the stream sample reports `claude-fable-5-1`). So for v1 the Claude aliases (`opus` / `sonnet` / `haiku`) serve as the logical ids ([[Capability Library Decisions|D20]]). See [[Agent Capabilities]].

## Related

- [[Capability Library Decisions]]
- [[Capability Kinds]]
- [[Capability Data Model]]
