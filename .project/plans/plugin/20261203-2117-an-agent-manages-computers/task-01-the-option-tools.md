---
title: The plugin option tools turns the computer tools on, and advancedTools is an alias
status: done
depends: []
layer: "computer plugin, sdk, server, docs"
refs:
  - "[code://packages/computer/src/plugin.ts#L2516-L2528](../../../../packages/computer/src/plugin.ts#L2516-L2528) - registers the three tools; becomes conditional on `options.tools`"
  - "[code://packages/sdk/src/host/tooling.ts#L540-L560](../../../../packages/sdk/src/host/tooling.ts#L540-L560) - `permitted` and `ctx.advancedTools`, removed"
  - "[code://packages/server/src/commands/run.ts#L1565-L1575](../../../../packages/server/src/commands/run.ts#L1565-L1575) - the daemon stops handing `advancedTools` to the host"
---

## Objective

The three computer tools exist only when the computer plugin's option `tools` is `true`, and `advancedTools: true` or `--advanced-tools` still sets it in 0.17 with a start line that names the new option. `HostTool.advancedPermission` and `HostOptions.advancedTools` no longer exist.

## Files

- `UPDATE: packages/computer/src/plugin.ts:2516-2528` - register the tools only when `options.tools === true`.
- `UPDATE: packages/computer/package.json` - add `tools` to `optionsSchema`.
- `UPDATE: packages/computer/src/tools.ts` - remove `advancedPermission` from the three tools.
- `UPDATE: packages/sdk/src/types/host.ts` - remove `HostTool.advancedPermission` and `HostOptions.advancedTools`.
- `UPDATE: packages/sdk/src/host/tooling.ts` - remove `permitted`, `ctx.advancedTools` and its use.
- `UPDATE: packages/sdk/src/host/context.ts` - remove the `advancedTools` field.
- `UPDATE: packages/sdk/src/host/actions.ts` - remove the live push of `advancedTools`.
- `UPDATE: packages/server/src/commands/run.ts` - stop passing `advancedTools` to the host, set the computer plugin's `tools` from it, and log the move.
- `UPDATE: packages/server/src/rootconfig.ts` - take `advancedTools` out of the live set.
- `UPDATE: packages/server/src/commands/options.ts` - word `advancedTools` and `--advanced-tools` as the alias.
- `UPDATE: packages/computer/test/computer-plugin.test.ts` - the option test replaces the advanced-tools gate test.
- `UPDATE: packages/sdk/test/host-tools.test.ts` - drop the `advancedPermission` case.
- `UPDATE: packages/sdk/test/root-config.test.ts` - the live push of `advancedTools` is gone.
- `UPDATE: packages/server/test/server-root-config.test.ts` - `advancedTools` is not live.
- `UPDATE: docs/plugins/COMPUTERS.md` - document the option `tools` and the alias.
- `UPDATE: docs/plugins/PLUGINS.md` - remove `advancedPermission`.
- `UPDATE: docs/sdk/TOOLS.md` - remove `advancedPermission` and `advancedTools`.
- `UPDATE: docs/sdk/HOST.md` - remove `advancedTools` from the host options and mark it an alias in the daemon keys.
- `UPDATE: packages/sdk/README.md` - remove the `advancedTools` row.
- `UPDATE: docs/updates/v0_17.md` - one *Computers* line and the upgrade note.

## Steps

1. Add `tools` to the plugin's `optionsSchema`: a boolean, off by default.
2. Register the three tools in `plugin.ts` only when `options.tools === true`.
3. Remove `advancedPermission` from the three tools and from `HostTool`.
4. Remove `advancedTools` from `HostOptions`, the host context, `permitted` and the live push in `actions.ts`.
5. In `run.ts`, when `options.advancedTools` is true, add `tools: true` to the computer plugin's options unless its entry sets `tools`, and log one line that names the plugin option.
6. Take `advancedTools` out of `LIVE` in `rootconfig.ts`, and word the key and the flag as the alias.
7. Replace the plugin test that gates on `advancedTools` with tests of the option, on and off, and of the alias at the daemon.
8. Update the SDK and server tests that name `advancedTools` or `advancedPermission`.
9. Write the docs and the release note.

## Validation

- `node tools/test-run.mjs packages/computer/test/computer-plugin.test.ts` shows no tool with the option off and the three with it on.
- The tests that name `advancedTools` pass: `host-tools`, `root-config`, `server-root-config`, `server-configure`, `config-check`.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.

## Resume

Done 2026-12-03. The daemon alias is `advancedToolsAlias` in `packages/server/src/plugins.ts`, applied at start in `run.ts`. `docs/plugins/COMPUTERS.md` had described a `tools: false` option that no code read, and it is now real. A plugin reload does not re-apply the alias.

