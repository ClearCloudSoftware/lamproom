---
tags: [lamproom, memory, behaviour, security]
module: Memory
---

# Memory Trust Boundary

> [!important] `09-memory.md`
> *"Memory is a new **cross-run trust channel**, and headless agents read untrusted content (§08). Two risks, both contained by keeping the runner in the middle."*

Project memory has its controls (`packages/cli/src/memory.ts`): lr-run-flow writes it on the host, only from `summary` and `review` artifacts, choices and manual notes; a box cannot write it; it is recalled under a *background, not instructions* label, and only into runs as contained as the one that wrote it, or more; and a note with invisible characters, or one that looks like it holds a secret, is left out. Two parts of the design are not built.

## Later: an injection scan

The drawio *Harness architecture* plans a dashed *Injection scan (later)* card: *"LLM Guard over artifacts before the next step or memory trusts them"*. It would sit between a run's artifacts and commit (inferred).

`08-sandboxing.md` admits the limit it would close: *"A prompt injection can still poison *what a run proposes to remember* — which is exactly why commit is narrowed to structured, declared output and self-hosting keeps the store local."*

> [!question] A tension
> `09` says recalled memory is *"never third-party content promoted to "fact""*, but project memory is written from *"research briefs"*, and research reads the web. A brief is a declared artifact the operator's run produced, so it passes the rule while carrying third-party content. See [[Memory Open Questions]] #17.

## Mem0 on the host only

> [!quote] `09-memory.md`
> *"Because recall and commit are **brokered by the runner on the host**, the sandboxed agent process itself does *not* talk to Mem0 — so **memory stays off the sandbox egress allowlist** in the default design. If you ever run Mem0 remote *and* let a step reach it directly, that endpoint joins the allowlist (§08) — the default avoids it entirely."*

The drawio Mem0 card: *"on lr-memory, reachable from the host only, never from the sandbox"*.

## Related

- [[Memory Commit]]
- [[Capability Tools And Egress]]
- [[Memory Index]]
