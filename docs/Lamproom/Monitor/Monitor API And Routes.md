---
tags: [lamproom, monitor, api, routes]
module: Monitor
---

# Monitor API And Routes

What exists to build on: `/runs` with `/api/runs` and `/api/runs/[run]` (one run, its logs, its `events` stream, `answer` for questions and gate decisions, `stop`, `pause` and `resume`), `/inbox` with its own stream, and `/costs`. Nothing serves the monitor itself.

## Gaps

| Need on the monitor | Status |
|---|---|
| The monitor page | No route given. The mockup brand is `lamproom/monitor` |
| A cross-project view (tasks from six repos) | The board is per project |
| Worker slots, burn | No endpoint gives the slots in use against the cap, or the burn, for the monitor. `/api/runs` lists each run with its status, `queued` included |
| A live stream of board changes | The drawio and feature map §20 want one; no endpoint is defined |

## Proposal

> [!info] Proposal
> In no source. Listed in [[Monitor Open Questions]] #34.

```
GET  /api/monitor                       -- tasks + needs + workers + money, one snapshot
GET  /api/monitor/stream                -- SSE: snapshot, then deltas on job completion
```

`GET /api/monitor` would take `?project=` to narrow to one project, so it can also serve the board. The stream follows `02` §4's idea of a projection refreshed on job completion.

## Related

- [[Monitor Open Questions]]
