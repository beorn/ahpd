---
title: The dev hook reads a path without its query
status: done
depends: []
layer: "scripts"
refs:
  - "[code://scripts/dev-hooks.mjs#L18-L34](../../../../scripts/dev-hooks.mjs#L18-L34) - `rewrite` tests `parent.endsWith('.ts')` on the whole URL"
---

## Objective

Under `npm run dev`, a `.ts` module imported as `index.ts?reload=1` resolves its `./x.js` imports to `./x.ts`.

## Files

- `UPDATE: scripts/dev-hooks.mjs:18-34` - test the extension and `node_modules` on the parent URL's pathname.
- `CREATE: scripts/dev-hooks.test.ts` - the cases for a parent with and without a query.

## Steps

1. Read the parent's pathname with `new URL(parent).pathname` when the parent is a URL, and keep the string as it is otherwise.
2. Test `.ts`, `.tsx` and `/node_modules/` on that pathname.
3. Keep `new URL(asTs + ext, parent)` as it is, because a relative URL drops the parent's query.
4. Write a case for `index.ts?reload=1` importing `./plugin.js` beside a `plugin.ts`.
5. Write a case for a parent under `node_modules` with a query, which keeps `.js`.

## Validation

- `node tools/test-run.mjs scripts/dev-hooks.test.ts` passes.
- Under `npm run dev`, a reimport of the webhook plugin imports with no "Cannot find module" line.

## Resume

- **Done 2026-12-03:** `rewrite` reads the parent by `pathOf`, its URL's pathname, and is exported for the test. Four cases pass.
- **Departure:** the test is `scripts/dev-hooks.test.ts` on vitest, not `node:test`. vitest collects every `*.test.*` file, and a `node:test` file there fails the suite.
