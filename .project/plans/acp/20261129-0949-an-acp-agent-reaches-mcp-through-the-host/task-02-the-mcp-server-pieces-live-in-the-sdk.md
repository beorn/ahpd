---
title: The MCP server pieces live in the sdk
status: implemented
depends: []
layer: "sdk, agent-claude"
refs:
  - git://46fa719e9 - beorn's fork: `protectedResource` moves to the sdk
  - git://0dd84de8d - beorn's fork: one builder for an MCP server's customization
  - "[code://packages/agent-claude/src/mcp.ts#L129](../../../../packages/agent-claude/src/mcp.ts#L129) - `protectedResource`"
  - "[code://packages/agent-claude/src/session/customizations.ts#L513](../../../../packages/agent-claude/src/session/customizations.ts#L513) - agent-claude's `mcpServer` customization"
---

## Objective

`protectedResource` and one builder for an `mcpServer` customization live in `@ahpd/sdk`, and agent-claude uses them with no change in what it publishes.

## Files

- `CREATE: packages/sdk/src/tools/mcpserver.ts` - `protectedResource` and `mcpServerCustomization`.
- `UPDATE: packages/sdk/src/index.ts` - both exported.
- `UPDATE: packages/agent-claude/src/mcp.ts:129` - `protectedResource` comes from the sdk.
- `UPDATE: packages/agent-claude/src/session/customizations.ts:513` - the customization comes from the shared builder.
- `CREATE: packages/sdk/test/mcp-server-customization.test.ts` - the builder's shapes.

## Steps

1. Read `git show 46fa719e9 0dd84de8d` in `/github/ahpd`.
2. Move `protectedResource` to the sdk, with its own metadata URL read as beorn's reads it.
3. Write `mcpServerCustomization`, from agent-claude's current shape.
4. Change agent-claude to use both.
5. Write the builder's test.

## Validation

- `mcp-server-customization.test.ts`: the builder gives agent-claude's shapes for `starting`, `ready`, `authRequired` and `error`.
- The agent-claude suite passes unchanged, which shows the published shape did not move.
- The sdk and agent-claude suites pass through the test queue.

## Resume

Implemented. `packages/sdk/src/tools/mcpserver.ts` holds `protectedResource` and `mcpServerCustomization`, and `packages/sdk/src/index.ts` exports both. `mcpServerIdOf` stays private: the plan names one builder, and nothing outside the builder needs the id expression. `packages/agent-claude/src/mcp.ts` re-exports `protectedResource` from the sdk, so its callers are unchanged. `packages/agent-claude/src/session/customizations.ts` calls the shared builder with the same `enablement` and `state` it built inline before.

From beorn's commits. `0dd84de8d`'s builder keeps `type`, `id`, `name` and `uri` first, then `extra`, then `state`; the test checks that key order, which is agent-claude's published shape. `46fa719e9`'s `protectedResource` gained the `resource_metadata` URL a server names. It is asked first only where it is https or loopback http, and never through a redirect. The named URL is accepted when its `resource` is the server's URL or its origin. The test is ahpd's own: the six id cases, the four states, the key order, and three named-metadata cases against a loopback server.

Checks. `mcp-server-customization.test.ts` passes 11 tests, and fails to collect without `mcpserver.ts` (the old code has no module to import). The agent-claude suite passes 76 files and 755 tests unchanged. The sdk suite passes 301 files, 5507 tests and 6 skipped, with the session's own `AHPD_SHELL_AUTH_*`, `SUDO_ASKPASS`, `SSH_ASKPASS` and `GIT_ASKPASS` unset. With them set, five shell-authentication cases inherit this session's helper and fail, which is not this change. `pnpm -s typecheck` passes.
