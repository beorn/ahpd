---
title: A changed submodule lists its files - implemented
date: 2026-12-02
refs:
  - git://a6b2c78f919b5b610d6b730444a23e2c07a9c6e3
  - "[code://packages/sdk/src/sessions/changes.ts](../../../../packages/sdk/src/sessions/changes.ts)"
  - "[code://packages/sdk/src/sessions/checkpoints.ts](../../../../packages/sdk/src/sessions/checkpoints.ts)"
  - "[code://packages/sdk/test/changes-submodule.test.ts](../../../../packages/sdk/test/changes-submodule.test.ts)"
---

A changeset lists the files changed inside a changed submodule, not one `lib +0 -0` row.
Discard, baselines and the fingerprint read the submodule's own repository.

## What was built

- [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts) - a changed submodule's row is read in its own repository, from the commit the outer repository records. The files changed inside it replace that row.
- `branchLook` does the same for Branch Changes. Recursion into nested submodules has no depth cap.
- Discard runs `restore` or `clean` in the innermost submodule that holds the file.
- [`code://packages/sdk/src/sessions/checkpoints.ts`](../../../../packages/sdk/src/sessions/checkpoints.ts) - checkpoints write a ref in each checked-out submodule, Session Changes reads those pairs, and `removeCheckpoints` takes them with the session.
- Reads that need the submodule append `--ignore-submodules=none` after the hardened flag, because git keeps the last flag.

## Verified

- `changes-submodule.test.ts` has four cases: the rows, discard, a Session Changes pair, and a Branch Changes row with its `before` side.
- `tsc` and `pnpm boundary` pass.
- The sdk suite was left to the reviewer.

## Departures from the plan

- None.

## Left for later

- Nothing.
