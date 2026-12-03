---
title: A cleared URL keeps one marker
status: done
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/redaction.ts#L24](../../../../packages/server/src/redaction.ts#L24) - `URL_WITH_QUERY`"
  - "[code://packages/server/src/redaction.ts#L37-L40](../../../../packages/server/src/redaction.ts#L37-L40) - `redactUrlForLog`"
  - "[code://packages/server/src/redaction.ts#L87-L91](../../../../packages/server/src/redaction.ts#L87-L91) - `redactSecretsInText`"
  - git://5b52f027f - beorn's pattern
---

## Objective

`redactSecretsInText` gives one `<redacted>` marker on a URL, however many passes clear it.

## Files

- `UPDATE: packages/server/src/redaction.ts:24` - `URL_WITH_QUERY` takes an earlier `<redacted>` marker into its match.
- `CREATE: packages/server/test/redaction.test.ts` - the cases of this task.

## Steps

1. Change the pattern to `/\b[a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>()]+[?#](?:<redacted>)*[^\s"'<>()]*/gi`.
2. Correct the comment above it to say it takes an earlier marker.
3. Write the cases.

## Validation

- `https://h.example.com/x?a=1` becomes `https://h.example.com/x?<redacted>` on the first pass.
- A second pass over that answer gives the same text.
- A URL with no query stays as it was.
- `node tools/test-run.mjs packages/server/test/redaction.test.ts` passes.

## Resume

- Done: `URL_WITH_QUERY` matches an earlier pass's `<redacted>` marker, so `redactSecretsInText` gives one marker however many passes clear it; the comment says so. `packages/server/test/redaction.test.ts` holds the three cases.
- Checked: `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass; `node tools/test-run.mjs packages/server/test/redaction.test.ts` passes (3 tests).
