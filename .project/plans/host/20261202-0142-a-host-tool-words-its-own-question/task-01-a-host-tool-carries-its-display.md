---
title: A host tool carries its display
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/host.ts#L1465-L1540](../../../../packages/sdk/src/types/host.ts#L1465-L1540) - `HostToolCommon`"
  - "[code://packages/sdk/src/types/agent.ts#L120-L150](../../../../packages/sdk/src/types/agent.ts#L120-L150) - `BoundTool`"
  - "[code://packages/sdk/src/host/tooling.ts#L2904-L2906](../../../../packages/sdk/src/host/tooling.ts#L2904-L2906) - the copy for a session's backend"
  - "[code://packages/sdk/src/host/tooling.ts#L3083-L3086](../../../../packages/sdk/src/host/tooling.ts#L3083-L3086) - the copy for the tools server"
---

## Objective

A host tool may declare `display(input)`, which answers VS Code's six display fields.
The bound tool a backend gets carries it, wrapped so that a throw answers nothing.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:120-150` - `ToolDisplay` with `displayName`, `invocationMessage`, `pastTenseMessage`, `confirmationTitle`, `confirmationMessage` and `hideConfirmationInput`; `display?(input)` on `BoundTool`.
- `UPDATE: packages/sdk/src/types/host.ts:1465-1540` - `display?(input)` on `HostToolCommon`.
- `UPDATE: packages/sdk/src/host/tooling.ts:2904-2906` - copy `display` onto the bound tool, wrapped in a `try`.
- `UPDATE: packages/sdk/src/host/tooling.ts:3083-3086` - the same copy for the tools server.
- `UPDATE: packages/sdk/src/types/index.ts:35` - export `ToolDisplay`.
- `UPDATE: packages/sdk/test/host-tools.test.ts` - a tool with a display, one whose display throws, and one with none.
- `UPDATE: docs/sdk/TOOLS.md` - the field and how each backend shows it.

## Steps

1. Declare `ToolDisplay` beside `BoundTool`, with VS Code's field names and types.
2. Add `display` to `HostToolCommon` and to `BoundTool`, both optional.
3. Copy it in both places the host binds a tool, and answer `undefined` when it throws.
4. Export the type.
5. Write the cases and the docs.

## Validation

- `host-tools.test.ts`: the bound tool's `display` answers the tool's fields.
- `host-tools.test.ts`: a display that throws answers `undefined`.
- Run `pnpm typecheck` under the lock, and the sdk suite through the test queue. Both pass.

## Resume

- Built `ToolDisplay` with VS Code's six fields. Added `display?(input)` to `HostToolCommon` and `BoundTool`, copied wrapped in a `try` at both bind sites, and exported it.
- Tests in `host-tools.test.ts`: a tool with a display answers its fields. A display that throws answers `undefined`. A tool with none has no `display`. The sessionless copy wraps the same way.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass; `node tools/test-run.mjs packages/sdk/test/host-tools.test.ts` passes (111 tests).
- The three activity fields `displayName`, `invocationMessage` and `pastTenseMessage` are typed optional strings, described from their names. The plan quotes only the three mapped fields.
