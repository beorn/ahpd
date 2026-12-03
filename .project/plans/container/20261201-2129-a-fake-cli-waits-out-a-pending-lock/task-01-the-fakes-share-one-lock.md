---
title: The fakes share one lock
status: implemented
depends: []
layer: "computer tests"
refs:
  - "[code://packages/computer/test/fixtures/docker.mjs#L56-L100](../../../../packages/computer/test/fixtures/docker.mjs#L56-L100) - the loop to move into the helper"
  - "[code://packages/computer/test/fixtures/devcontainer.mjs#L36-L55](../../../../packages/computer/test/fixtures/devcontainer.mjs#L36-L55) - `locked`, which takes the helper"
  - "[code://packages/computer/test/fixtures/devcontainer.mjs#L144-L156](../../../../packages/computer/test/fixtures/devcontainer.mjs#L144-L156) - the `.up` folder"
---

## Objective

`docker.mjs` and `devcontainer.mjs` make their lock folder through one helper. The helper tries `EPERM` and `EACCES` again for 5 s. The `.up` folder of the fake `up` uses the same helper.

## Files

- `CREATE: packages/computer/test/fixtures/lock.mjs` - the helper that makes a folder, waits out a pending `rmdir`, and takes a lock with its stale check.
- `UPDATE: packages/computer/test/fixtures/docker.mjs:56-89` - the lock loop is replaced by the helper; `release` and the exit handler stay.
- `UPDATE: packages/computer/test/fixtures/devcontainer.mjs:36-55` - `locked` takes the lock through the helper.
- `UPDATE: packages/computer/test/fixtures/devcontainer.mjs:144-151` - the `.up` folder is made through the helper.

## Steps

1. Write `makeFolder(path)` in `lock.mjs`: it returns true when it made the folder and false on `EEXIST`.
2. Make `makeFolder` try `EPERM` and `EACCES` again every 2 ms for 5 s, then throw the last error.
3. Write `takeLock(path, stale)` in `lock.mjs`: it loops on `makeFolder` and removes a lock older than `stale`, as `docker.mjs` does now.
4. Move the comment on the Windows refusal from `docker.mjs` to `lock.mjs`.
5. Replace the loop in `docker.mjs` with `takeLock(lock, STALE)`.
6. Replace the loop in `locked` of `devcontainer.mjs` with `takeLock(lock, 10_000)`.
7. Make the `.up` folder with `makeFolder`, so `alone` is its answer.
8. Import the helper by a relative path, so a test that runs a fake by its path still loads it.

## Validation

- Run each suite through the queue: `packages/computer/test/userstate.test.ts`, `packages/computer/test/devcontainer.test.ts`, `packages/computer/test/computer-devcontainer.test.ts`, `packages/computer/test/catalogue.test.ts`.
- Run `packages/agent-acp/test/agent-acp-machine.test.ts` and `packages/sdk/test/nested-start.test.ts` through the queue, because they run `docker.mjs` from another package.
- Run `pnpm typecheck` under the lock. Each run passes.
- On the PR, `check-windows` passes.

## Resume

