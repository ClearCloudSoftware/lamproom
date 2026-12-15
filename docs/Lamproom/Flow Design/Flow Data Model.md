---
tags: [lamproom, flow-design, data-model]
module: Flow Design
---

# Flow Data Model

A flow is a YAML recipe in `flows/`, and every saved text of it is a row of `flow_versions` (`packages/cli/src/schema.ts`). Nothing stores the library's metadata, a project's adopted version, or a task's pinned version yet. This is where the mockup's fields could live.

## Shape implied by the mockup

The mockup's library entry and step records (field names from `flow-designer.html`):

```js
// library entry
{ name, author, ver, domain, desc, shape, steps, gates, cost, runs, last,
  open, golden, forkOf, diff }
// open flow
{ name, author, ver, domain, adopted, running, steps: [...], edges: from, to, cond }
```

### Proposal: where the mockup's fields would live

The proposal predates recipe files: it names columns of the PRD's `flows` table (PRD §5), which was not built.

| Mockup field | Proposed home | Stored or derived |
|---|---|---|
| `author` | new `flows.author` | stored — needs identities ([[Flow Design Open Questions]] #2) |
| `domain` | new `flows.domain` | stored |
| `desc` | built: the recipe's first line, when it is a comment | derived |
| `golden` | new `flows.is_default` or a per-name pointer | stored |
| `forkOf`, `diff` | new `flows.forked_from_id`, `flows.difference` | stored |
| `runs`, `last` | — | derived from `tasks` |
| `cost` (~$/task) | — | derived from the cost ledger |
| `adopted` | `projects.default_flow_id` (which version) plus a **new** adoption timestamp column, e.g. `projects.default_flow_adopted_at`. PRD §5 `projects` has only `created_at` | stored — new column, proposal ([[Flow Design Open Questions]] #36) |
| `running` | — | derived: count of non-terminal tasks with `flow_id` = this version |

`shape`, `steps` and `gates` are worked out from the routes, as built. Every **new** column above is a proposal. See [[Flow Design Open Questions]] #3 and #36.

The tables that would point at a flow version, from PRD §5:

| Column | Meaning |
|---|---|
| `projects.default_flow_id` | No comment in the PRD. Read as the project's default recipe (*"Each project remembers which recipe to use"*, feature map §1), which the mockup calls the **adopted** version and PRD §13 the *"active flow"*. That these are one column is an inference. |
| `tasks.flow_id` | *"null while in backlog, pinned on promotion"* ([[Version Pinning]]) |
| `tasks.capability_pins` | *"JSON {plugins:{id:commit_sha}, agents:{id:<agent row>}}, set when the task starts"*. The plugin commits and agent rows a task's steps run |

## Related

- [[Flows And Flow Versions]]
- [[Flow Library]]
- [[Capability Data Model]]
