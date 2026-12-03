---
title: A plugin with a scheme swaps live
status: done
depends: [task-01-every-reader-finds-the-provider.md]
layer: "sdk, server, docs"
refs:
  - "[code://packages/sdk/src/host.ts#L2183-L2196](../../../../packages/sdk/src/host.ts#L2183-L2196) - `portMoved`"
  - "[code://packages/sdk/src/plugins/plugins.ts#L429-L432](../../../../packages/sdk/src/plugins/plugins.ts#L429-L432) - the fold's `schemes` map, each scheme with the plugin that owns it"
  - "[code://packages/server/src/applyplugins.ts#L80-L81](../../../../packages/server/src/applyplugins.ts#L80-L81) - `unfixable`"
  - "[code://packages/server/src/applyplugins.ts#L179-L209](../../../../packages/server/src/applyplugins.ts#L179-L209) - the reload and the new options"
  - "[code://docs/plugins/PLUGINS.md#L2326-L2330](../../../../docs/plugins/PLUGINS.md#L2326-L2330) - the docs on a reload and a restart"
---

## Objective

A reimport or new options of a plugin with a URI scheme swap it live when the new code registers the same schemes.
A port, a scheme added or removed, or a scheme that moves to another plugin still answers a restart.

## Files

- `UPDATE: packages/sdk/src/plugins/plugins.ts:429-432` - the fold answers each scheme's owner.
- `UPDATE: packages/sdk/src/host.ts:2183-2196` - `portMoved` compares the schemes and their owners, not the provider objects.
- `UPDATE: packages/server/src/applyplugins.ts:80-81` - `unfixable` reads the ports alone for a reload or new options.
- `UPDATE: packages/server/src/applyplugins.ts:179-209` - a plugin with a scheme closes and applies as one without, and the fold decides.
- `UPDATE: packages/server/test/plugin-live.test.ts` - the reload cases for a plugin with a scheme.
- `UPDATE: docs/plugins/PLUGINS.md:2326-2330` - only a port, or a scheme that moves, needs a restart.
- `UPDATE: .project/specs/plugin-loading.md` - the same requirement.

## Steps

1. Answer each scheme's owner from the fold's `schemes` map, so `portMoved` can compare owners.
2. Make `portMoved` refuse only a moved port, an added scheme, a removed scheme or a new owner.
3. Keep `unfixable` for unload and for a first load, and use a ports-only test for a reload and new options.
4. Reload or reconfigure a plugin with a scheme as any other, and let `host.replace` refuse a move.
5. When `host.replace` refuses, apply the old module again, as task 03 of the reimport plan does for a failed apply.
6. Write the cases: push-like reload swaps live, a reload that drops its scheme answers a restart, new options swap live.
7. Write the docs and the spec lines.

## Validation

- The three `plugin-live.test.ts` cases pass.
- `npm test -w packages/sdk -w packages/server` passes.
- `npm run typecheck` passes.
- By hand: *Reimport* on push under `npm run dev` shows no restart banner.

## Resume

- **Done 2026-12-03:** `portMoved` refuses a moved port, or a scheme added or removed, and takes a scheme served by a new object. `applyPlugins` reloads and reconfigures a plugin that holds a scheme and no port. `sameSchemes` checks the new code serves the schemes the old did. When it does not, the new code goes out, a reload applies `held.named` again, and the answer is `restart: true`. The docs, the method descriptions, `plugin-loading.md` and `docs/updates/v0_17.md` say so.
- **Departure:** the owner check is in `applyPlugins`, which knows whose each provider is, and the fold is unchanged. The host checks only which schemes are served.
- **Verified:** three `host-replace.test.ts` cases and three `plugin-live.test.ts` cases fail on the code before this plan.
