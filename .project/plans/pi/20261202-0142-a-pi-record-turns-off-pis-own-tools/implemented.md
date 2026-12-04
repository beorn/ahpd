---
title: A pi record turns off pi's own tools - implemented
date: 2026-12-02
refs:
  - git://a32e06bc25e677ffeed3bcd5dff5cfde12a8cdc0
  - "[code://packages/agent-pi/src/backend.ts](../../../../packages/agent-pi/src/backend.ts)"
  - "[code://packages/agent-pi/src/plugin.ts](../../../../packages/agent-pi/src/plugin.ts)"
  - "[code://packages/agent-pi/test/agent-pi-tools.test.ts](../../../../packages/agent-pi/test/agent-pi-tools.test.ts)"
---

A pi record can run pi with no tools of its own, so its sessions use only the host's tools and the host's MCP servers.

## What was built

- [`code://packages/agent-pi/src/plugin.ts`](../../../../packages/agent-pi/src/plugin.ts) - the record field and the plugin option `builtinTools`, on by default.
- [`code://packages/agent-pi/src/backend.ts`](../../../../packages/agent-pi/src/backend.ts) - with it off, pi opens with `noTools: 'builtin'` and `excludeTools`, and no shell tool carries the record's variables.
- A start that still finds one of pi's tools active logs the active tools and fails, naming the tool.
- `types.ts` and `session.ts` carry the field and the check.
- The agent-pi README and `docs/updates/v0_17.md` describe it.

## Verified

- `agent-pi-tools.test.ts` covers `noTools: 'builtin'`, the host's tools kept, no shell tool, and a start that fails naming `bash`.
- `agent-pi-options.test.ts`, `engine.test.ts` and `plugin-load.test.ts` also changed.
- The PR body states no counts.

## Departures from the plan

- None.

## Left for later

- Nothing.
