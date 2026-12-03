---
title: A fake CLI waits out a pending lock - implemented
date: 2026-12-01
refs:
  - git://cfa12f60d
  - "[code://packages/computer/test/fixtures/lock.mjs](../../../../packages/computer/test/fixtures/lock.mjs)"
---

The fake `docker` and `devcontainer` CLIs now take the docker state lock through one helper. A `mkdir` refused with `EPERM` or `EACCES` is tried again for up to 5 s. That refusal is a lock still being let go, not a call that must fail. The fake `devcontainer` `up` makes its `.up` folder through the same helper, so a pending `rmdir` of that folder is waited out too.

## What was built

- [`code://packages/computer/test/fixtures/lock.mjs`](../../../../packages/computer/test/fixtures/lock.mjs) - `makeFolder`, which answers whether it made the folder and waits out a Windows refusal. `takeLock` takes the lock, removing one older than the stale bound.
- [`code://packages/computer/test/fixtures/docker.mjs`](../../../../packages/computer/test/fixtures/docker.mjs) - the inline lock loop is replaced by `takeLock(lock, STALE)`; `release` and the exit handler still remove the lock.
- [`code://packages/computer/test/fixtures/devcontainer.mjs`](../../../../packages/computer/test/fixtures/devcontainer.mjs) - `locked` takes the lock through `takeLock(lock, 10_000)`, and the `up` verb makes `.up` through `makeFolder`.

## Verified

- `packages/computer/test/userstate.test.ts` - 7 passed.
- `packages/computer/test/devcontainer.test.ts` - 37 passed.
- `packages/computer/test/computer-devcontainer.test.ts` - 52 passed.
- `packages/computer/test/catalogue.test.ts` - 8 passed.
- `packages/agent-acp/test/agent-acp-machine.test.ts` - 22 passed, and `packages/sdk/test/nested-start.test.ts` - 4 passed, both running `docker.mjs` by its path from another package.
- Every suite ran through the shared queue.
- `pnpm typecheck` under the lock - clean.

## Departures from the plan

- none.

## Left for later

- `check-windows` on the PR - the race only shows on Windows CI, so nothing in this worktree proves it.
- `virsh.mjs` tries every refusal again with no bound - named in the plan's gaps and not in this plan.
