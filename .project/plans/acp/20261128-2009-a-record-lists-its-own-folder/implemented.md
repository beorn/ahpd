---
title: A record lists its own folder - implemented
date: 2026-11-28
refs:
  - "[code://packages/agent-acp/src/catalog.ts](../../../../packages/agent-acp/src/catalog.ts)"
  - "[code://packages/agent-acp/src/agent.ts](../../../../packages/agent-acp/src/agent.ts)"
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts)"
---

A record with an absolute folder lists only that folder's threads on this host.
Two records that share one account each list their own threads.
A session that the host recorded in another folder, such as a worktree, is found when `find` lists that folder.

## What was built

- [`code://packages/agent-acp/src/catalog.ts`](../../../../packages/agent-acp/src/catalog.ts) - `ownFolder` gives the folder of a host listing.
  `listedBy` sends it as `cwd` on every page.
  A server in a machine gets no `cwd`.
- [`code://packages/agent-acp/src/catalog.ts`](../../../../packages/agent-acp/src/catalog.ts) - `findListed` takes the recorded folder.
  When the record's own listing does not hold the session, `rowsInFolder` lists that folder.
  `sharedRead` shares one read between the finds of one folder.
- [`code://packages/agent-acp/src/agent.ts`](../../../../packages/agent-acp/src/agent.ts) - `find` passes `at.workingDirectory` to `findListed`.
- `packages/agent-acp/test/fixtures/acp-server.mjs` - `ACP_LISTED` replaces the sessions of the fixture.

## Verified

- `pnpm -s typecheck` is clean.
- `agent-acp-catalog.test.ts`: 132 tests pass, with four new cases.
  Two records on one store each list their own folder.
  A worktree session is found by its recorded folder.
  No folder or a relative folder lists all sessions.
  A machine server lists with no `cwd`.
- The agent-acp suite: 24 files and 397 tests pass.

## Departures from the plan

- The release note in `docs/updates/v0_16.md` was not written.
  The coordinator said to skip it.
- The test "lists every session the server holds, whatever folder the server runs in" was replaced.
  It asserted the behaviour that this plan changes.
- A recorded folder is listed only when the record's own listing asked for a folder.
  A record that lists every session already holds all sessions of the server.

## Left for later

- The release note in `docs/updates/v0_16.md`.
- `check-windows` runs in CI when the branch is pushed.
