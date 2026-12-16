---
tags: [lamproom, capability-library, decisions]
module: Capability Library
---

# Capability Library Open Questions

Places where the sources disagree or leave a gap, still open. Questions marked *moot in v1* return with the second provider or with bundle packs ([[Capability Library Decisions]]).

## 5. Agents and provider packs

> [!check] **Moot in v1 — D1.** Claude-only, so agents have no pack records.

The mockup gives agents versionless packs, but unevenly: four agents have Claude and Codex packs, three are Claude-only. The architecture says agents are provider-neutral once their default model is a logical id (the PRD stores a Claude alias, `sonnet`, which it now calls *"used as the logical model id"*). Does an agent need a pack record at all, or only a model-resolution check?

## 6. How does the pack/step provider check reach the flow editor?

> [!check] **Moot in v1 — D1.** No provider-match check while there is one provider.

Validation is pure functions over graph JSON. It needs the registry's pack list as input. That couples validation to registry state — is that a snapshot passed in, or a port?

## 7. Bundle-pack removal semantics

> [!check] **Moot in v1 — D3.** No bundle packs.

"Removing it leaves behind anything a flow still draws on." Does removing the pack remove its flows? Its unused members? Is the pack's membership kept so a re-install is idempotent?

## 13. Provider mismatch: block or warn?

> [!check] **Moot in v1 — D1.** Returns with the second provider.

The capability-library mockup and guide say the flow editor refuses to save a step whose provider has no pack for its capability. `01-ports.md` calls a capability-contract violation a design-time **warning**; only the artifact contract rejects the save. `05` gives the provider-match check no severity, and the flow-designer mockup does not implement it. See [[Provider Coverage And Portability]].

## 16. Does ACP change how packs mount?

> [!check] **Deferred.** Revisit if the `AgentProvider` port becomes ACP.

`01-ports.md`, the architecture README (open decision 2), feature map §6 and the drawio propose checking whether the `AgentProvider` port should *be* the Agent Client Protocol. If it does, pack mounting has to be re-checked against what ACP exposes rather than a per-vendor adapter.

## 21. What do an agent's default model and effort do?

> [!question] **Open.**

PRD §4 calls an agent *"a system prompt and defaults"* and PRD §5 gives it `default_model` and `default_effort`. But `step_defs.model` and `step_defs.effort` are `NOT NULL` with their own defaults (`'sonnet'`, `'medium'`), and PRD §7 builds `--model <step.model> --effort <step.effort>`, so an agent's defaults never reach a run unless something copies them into the step. The mockup's agent defaults also differ from the PRD §15 steps those agents serve: `scout` haiku/low vs `research` sonnet/medium, `reviewer` sonnet/medium vs `review` opus/high, `tester` sonnet/medium vs `tests` sonnet/high, `scribe` haiku/low vs `summarize` sonnet/medium (only `architect` and `developer` match). **Proposal:** picking an agent prefills the step editor's model and effort, and each seeded agent carries the values of the seed step it serves. See [[Agent Capabilities]] and [[Seeded Capabilities]].

## 22. Do agents shipped inside a plugin become library agents?

> [!question] **Open.**

D8 mounts a plugin as-is, *"hooks, agents, commands and `.mcp.json` included"*, so a plugin's own agent definitions reach Claude Code. The library's agents are `agents` rows (PRD §5), defined in the form (D21) or seeded (D12). Install parses `skills/*/SKILL.md` (backlog Story 7.1: *"parse every `skills/*/SKILL.md`"*; PRD §12: *"clone to staging, parse, return what was found"*) and takes the plugin name from `plugin.json` (PRD §5: *"plugin.json name, else the repo name"*). No source says it reads a plugin's agent definitions, so nothing says whether a plugin's agents are listed, become rows a step can name, or stay invisible. In the mockup, agents arrived inside bundle packs, which are deferred (D3). See [[Agent Capabilities]].

## 23. Whose allowlist does an amber mark point at?

> [!question] **Open.**

The library mockup and guide say a network-capable capability *"still needs the host on its allowlist"* and that egress is *"default-deny at the step"*; the inbox's **Allow host & retry** *"adds the blocked host to that step's allowlist"*. PRD §11.1 keeps one allowlist in `settings.sandbox_profile`, *"overridable per step"*, with no per-step column. Same as [[Sandboxing Open Questions]] #10; what **Allow host & retry** edits is #11 there. See [[Capability Tools And Egress]].

## 25. Proposals in these notes that no source or decision states

> [!question] **Open.** Listed so they are not mistaken for sourced facts.

- Validation rejects an extra plugin that is not installed ([[Capabilities In Flows]]).
- An agent's defaults prefill the step editor ([[Seeded Capabilities]]); see #21.

## 26. Where does a plugin's author come from?

> [!question] **Open.**

The mockup's rail shows an author on every row (`@lamproom/core`, `@team-sec`), and search *"Matches name, author and description together. Type an author to see everything they published."* The v1 `plugins` table has `name`, `source`, `repo_url` and `commit_sha` but no author (PRD §5). Derive it from the repository owner, read it from `plugin.json`, or drop author search? See [[Capability Library Controls]].

## Related

- [[Capability Library Decisions]]
- [[Seeded Capabilities]]
- [[Capability Library Index]]
- [[Capability Library Roadmap]]
- [[Sandboxing Open Questions]]
