---
title: A git diff leaves the index alone
status: todo
depends: []
layer: "sdk repo"
refs:
  - "[code://packages/sdk/src/repo/hardened.ts#L14-L36](../../../../packages/sdk/src/repo/hardened.ts#L14-L36) - `gitArgv`"
  - "[code://packages/sdk/src/sessions/changes.ts#L54-L60](../../../../packages/sdk/src/sessions/changes.ts#L54-L60) - the changeset reads, with `GIT_OPTIONAL_LOCKS=0`"
  - https://git-scm.com/docs/git-config#Documentation/git-config.txt-diffautoRefreshIndex - the setting
---

## Objective

Every `git diff` that `gitArgv` builds carries `-c diff.autoRefreshIndex=false`, so a read writes no index.

## Files

- `UPDATE: packages/sdk/src/repo/hardened.ts:14-36` - add the pair when the subcommand is `diff`.
- `UPDATE: packages/sdk/test/git-hardened.test.ts` - the argv expectation at line 49, and a case against a real repository.

## Steps

1. In `gitArgv`, add `-c diff.autoRefreshIndex=false` before `-C` when the subcommand is `diff`.
2. Leave `diff-index` and `diff-files` as they are, since plumbing does not refresh the index.
3. Update the expected argv of the `diff` case.
4. Add a case that commits a file, touches it, runs a `diff --numstat HEAD` through `gitArgv`, and compares `.git/index` before and after.

## Validation

- The new case finds `.git/index` unchanged after the `diff`.
- The same case without the pair finds the index rewritten, so the case fails on the old code.
- `node tools/test-run.mjs packages/sdk/test/git-hardened.test.ts` passes.

## Resume
