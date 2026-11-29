---
title: A host tool call runs out
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/tools/server.ts#L281](../../../../packages/sdk/src/tools/server.ts#L281) - `await run(input)`"
---

## Objective

A host tool that does not settle within `clientToolTimeoutMs` answers `isError` with the tool and the bound.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts:268-289` - `run(input)` races the bound.
- `UPDATE: packages/sdk/test/toolserver.test.ts` - a tool that never settles.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Pass `clientToolTimeoutMs` to the tools server from the code that builds it.
2. Race `run(input)` against a timer of that bound when it is above zero.
3. Answer `isError` with "<tool> did not answer in <n> s" when the timer wins.
4. Log the tool name once at `warn`.
5. Write the test with a short bound.
6. Add the release note.

## Validation

- `toolserver.test.ts`: a tool that never settles answers `isError` after the bound.
- A bound of zero waits as today.
- The sdk suite passes.

## Resume

Built 2026-11-28.
`answered` in `packages/sdk/src/tools/server.ts` races a host tool's `run` against `timeoutMs`, which defaults to `DEFAULT_CLIENT_TOOL_TIMEOUT_MS`.
When the bound wins, the call answers `isError` with "<tool> did not answer in <n> s".
`onProblem` gets one line, which the daemon writes at `warn`.
The daemon passes `clientToolTimeoutMs` to `toolServers` and to the `/mcp` door in `packages/server/src/mcp.ts`.
The release note step was not done, because the lead adds release notes at merge.
