---
title: A host tool call has a time limit - implemented
date: 2026-11-28
refs:
  - "[code://packages/sdk/src/tools/server.ts](../../../../packages/sdk/src/tools/server.ts)"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts)"
  - "[code://packages/server/src/mcp.ts](../../../../packages/server/src/mcp.ts)"
---

A host tool call that does not settle within `clientToolTimeoutMs` now answers `isError`.
The model reads "<tool> did not answer in <n> s", and the host writes one `warn` line.

## What was built

- [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts) - `within` races a host tool's `run` against the bound, and `answered` answers `isError` when the bound wins.
- [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts) - `ToolsServerOptions` and `ToolsServing` take `timeoutMs` and `onProblem`.
- Unset `timeoutMs` is `DEFAULT_CLIENT_TOOL_TIMEOUT_MS`, ten minutes, and zero is no limit.
- A result that comes after the bound is dropped.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - the daemon passes `clientToolTimeoutMs` and a `warn` log to `toolServers` and to `mcpHandler`.
- [`code://packages/server/src/mcp.ts`](../../../../packages/server/src/mcp.ts) - `McpOptions` takes `timeoutMs` and `onProblem` and hands them to `answerTools`.

## Verified

- `toolserver.test.ts` passes 32 cases, 4 of them new.
- The new cases are a session tool that never settles and a tool that settles too late.
- Two more cases test `answerTools`: a tool that never settles, and a bound of zero that waits.
- `packages/server/test/mcp.test.ts` passes 19 cases.
- The sdk suite passes 5440 cases, with 6 skipped.
- `pnpm typecheck` passes.

## Departures from the plan

- The `/mcp` door also gets the bound.
  It answers `tools/call` through the same `answered`, so a host tool call can hang there too.
- The release note in `docs/updates/v0_16.md` was not written, because the lead adds release notes at merge.

## Left for later

- The release note in `docs/updates/v0_16.md`.
- `check-windows` runs in CI, which this branch has not reached.
