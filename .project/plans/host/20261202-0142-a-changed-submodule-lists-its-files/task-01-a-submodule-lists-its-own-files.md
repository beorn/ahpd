---
title: A submodule lists its own files
status: done
depends: []
layer: "sdk sessions"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L910-L925](../../../../packages/sdk/src/sessions/changes.ts#L910-L925) - `look`"
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - discard"
  - git://db2dbefa9dbf - VS Code's change
---

## Objective

A changed submodule's row is replaced by the rows of the files changed inside it, and their operations run in the submodule.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:910-925` - `look` reads a changed submodule with itself, and prefixes the rows with the submodule path.
- `UPDATE: packages/sdk/src/sessions/changes.ts:2011-2046` - discard and revert of such a row run in the submodule.
- `UPDATE: packages/sdk/src/sessions/checkpoints.ts:80-100` - baselines of a submodule's file are read in the submodule.
- `CREATE: packages/sdk/test/changes-submodule.test.ts` - a repository with a submodule and a file changed inside it.

## Steps

1. Read VS Code's `db2dbefa9dbf` for its depth limit and its fingerprint, and copy them.
2. Tell a submodule row apart by its `git status` entry.
3. Read the submodule with the same `look`, and prefix each row's path.
4. Run discard, revert and baselines in the submodule for those rows.
5. Include the submodule's rows in the fingerprint.
6. Write the cases.

## Validation

- `changes-submodule.test.ts`: the changed file inside the submodule is a row with its line counts.
- `changes-submodule.test.ts`: discarding that row leaves the submodule clean.
- Run the sdk suite through the test queue. It passes.

## Resume

Done 2026-12-02.
A changed submodule's row is read in its own repository, from the commit the outer repository records for it, and the files changed inside it replace that row.
`branchLook` does the same for Branch Changes, and recursion down nested submodules has no numeric depth cap.
Discard runs `restore` or `clean` in the innermost submodule that holds the file; `revert` already writes the absolute path there.
Checkpoints write a ref in each checked-out submodule, Session Changes reads those pairs, and `removeCheckpoints` takes them with the session.
Four cases in `changes-submodule.test.ts` pass: the rows, discard, a Session Changes pair, and a Branch Changes row with its `before` side.
`pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.
