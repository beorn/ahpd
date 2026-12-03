---
title: The typecheck loads only Node's types
status: done
depends: []
layer: "repository build"
refs:
  - "[code://tsconfig.base.json#L1-L19](../../../../tsconfig.base.json#L1-L19) - the shared compiler options"
  - "[code://package.json#L15](../../../../package.json#L15) - the build, one `tsc -p` for each package"
  - "[code://package.json#L26](../../../../package.json#L26) - the root typecheck"
---

## Objective

`tsconfig.base.json` sets `types` to `["node"]`, so `tsc` loads no `@types` package from a folder above the checkout.
The root typecheck and every package's build pass with it.

## Files

- `UPDATE: tsconfig.base.json:1-19` - `"types": ["node"]` in `compilerOptions`.

## Steps

1. Run `pnpm build` and `pnpm typecheck` on a clean checkout, and keep their output.
2. Add `"types": ["node"]` to `compilerOptions`.
3. Run `pnpm build` and `pnpm typecheck` again.
4. If an error appears that step 1 did not show, stop and ask Softov with the error.

## Validation

- `pnpm typecheck` passes.
- `pnpm build` passes for all 13 packages.
- A checkout under a folder whose `node_modules/@types` holds `@types/bun` passes `pnpm typecheck`.

## Resume

- Done: `"types": ["node"]` added to `compilerOptions` in `tsconfig.base.json`.
- Checked: `pnpm build` and `pnpm exec tsc -p tsconfig.json --noEmit` passed before the change and again after it; no new error appeared, so nothing was asked.
