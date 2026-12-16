---
tags: [lamproom, capability-library, data-model]
module: Capability Library
---

# Capability Data Model

The `plugins` table (`packages/cli/src/schema.ts`) is built: a plugin's name, URL, installed commit, install time and last update check. Its skills are read from the plugin's folder, not stored. What follows is the model for what is not built: agents, provider packs, and the fields the mockup's records carry.

## Agents and steps (decided)

From the [[Capability Library Decisions|2026-10-15 decisions]]:

```sql
-- agents: the PRD table below, plus project_id,
--   UNIQUE (project_id, slug); default_model holds a Claude alias (opus|sonnet|haiku)

-- step_defs: kind becomes 'ai' | 'shell' | 'manual'; an 'ai' step sets agent_id, skill_id or both (D27)
--             + extra_plugin_ids TEXT NOT NULL DEFAULT '[]'   -- JSON array of plugins.id, mounted alongside the skill's plugin
-- tasks:     + capability_pins  TEXT   -- JSON {plugins: {id: sha}, agents: {id: <agent row>}}, set at task start
```

The PRD's `agents` table:

```sql
CREATE TABLE agents (
  id             TEXT PRIMARY KEY,
  slug           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  description    TEXT,
  system_prompt  TEXT NOT NULL,
  default_model  TEXT NOT NULL DEFAULT 'sonnet',
  default_effort TEXT NOT NULL DEFAULT 'medium',
  allowed_tools  TEXT,                  -- JSON array
  is_builtin     INTEGER NOT NULL DEFAULT 0,
  ...
);
```

No `provider` column and no packs table: v1 is Claude-only, and `CapabilityPack` stays in the port (D1).

## Architecture generalisation

`02-core-and-engine.md` §1: **`skills` gains `provider` + `format`** — a Claude plugin dir is *one packaging* of a capability. Packs reach the provider in `RunSpec.capabilities` as `CapabilityPack` records (`core/src/ports/agent-provider.ts`). See [[Capability Versus Provider Pack]].

## Record shape implied by the mockup

```ts
type Kind = 'skill' | 'agent' | 'pack';
type Provider = 'claude' | 'codex';

interface Capability {
  id: string;                         // 'code-review', 'architect', 'Delivery pack'
  kind: Kind;
  author: string;                     // '@lamproom/core', '@team-sec'
  seeded?: boolean;                   // ships with Lamproom
  desc: string;
  packs: Partial<Record<Provider, { ver: string; at: string }>>; // one per provider; agent packs use ver '—'
  update?: { ver: string; note: string };  // upstream moved past installed commit
  src?: string;                       // 'github.com/team-sec/lr-secret-scan'
  commit?: string;                    // installed commit, e.g. '7d3e0b1'
  tools?: string[];                   // tools it may use
  used: [flow: string, version: string, step: string][]; // '—' = whole pack

  // skill
  command?: string;                   // '/secret-scan'
  manifest?: [cls: string, text: string][]; // SKILL.md as highlight tuples, not a parsed object

  // agent
  model?: string;                     // logical id
  effort?: 'low' | 'medium' | 'high';
  prompt?: string;

  // pack
  contains?: { skills: string[]; agents: string[]; flows: string[] };
}
```

The install dialog's candidate (`CANDIDATE`) has the same shape plus `url`, the pasted repository.

### Derived values

| Value | Derivation |
|---|---|
| Provider gaps | providers with no entry in `packs` |
| Status-bar coverage | count of capabilities with a `codex` pack ÷ total |

## Related

- [[Capability Library Decisions]]
- [[Capability Versus Provider Pack]]
- [[Capability Library API And Routes]]
- [[Capability Library Open Questions]]
