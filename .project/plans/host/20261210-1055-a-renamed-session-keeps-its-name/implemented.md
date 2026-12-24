---
title: A renamed session keeps its name across a restart - implemented
date: 2026-12-10
refs:
  - git://fb1844cab - the change
  - "[code://packages/sdk/src/host/catalogue.ts](../../../../packages/sdk/src/host/catalogue.ts)"
  - "[code://packages/sdk/src/sessions/catalog.ts](../../../../packages/sdk/src/sessions/catalog.ts)"
---

A host that restarts lists a renamed session under the name it was given.
A client that opens it without a turn reads that name as the session's title, and so does its default chat. Both used to be the backend's summary of the conversation.
A session the store holds no title for reads as it did.

## What was built

- [`code://packages/sdk/src/sessions/catalog.ts`](../../../../packages/sdk/src/sessions/catalog.ts) - `givenTitle`, which reads the store's `customTitle` as the session's own title and the empty string as none, as `spawn` reads it.
- [`code://packages/sdk/src/host/catalogue.ts`](../../../../packages/sdk/src/host/catalogue.ts) - `registerListedSession` takes that title over the one the backend listed, for the row and for its default chat.
- [`code://packages/sdk/test/host-snapshots.test.ts`](../../../../packages/sdk/test/host-snapshots.test.ts) - a rename, a second host on the same file, the listed row and the state a browse opens.

The row's title reaches every reader of it: `listSessions`, `titles` in `history.ts`, the state `recordSeed` serves, and `getSurfacedSessionSummary`.

## Verified

- `node tools/test-run.mjs packages/sdk/test` passes, 6297 tests in 368 files, with 7 skipped. One file, `agent-machine-needs.test.ts`, fails to load because this checkout has no `@cofold/mcp-client`.
- The new case fails before the change, with `fix the paging bug` where the row is owed `Renamed`, and passes after it.
- `npx tsc -p tsconfig.json --noEmit` reports nothing in the files this plan touches. Eleven errors stand in `agent-cofold` and `agent-pi`, from that same missing module.
- `node scripts/boundary.mjs` reports no undeclared dependency.

## Departures from the plan

- The default chat in a listed row reads the title the store keeps for that chat first, and the session's only where it keeps none. A session renamed once it had peer chats left its default chat's title as it was, and the row had said the session's new name for both. A case in `host-snapshots.test.ts` covers it.

## Left for later

- Nothing this plan named.
- A rename that reaches a session asleep in the catalogue wakes it, so a name waits on a backend start.
- The claude backend keeps a title in memory as its chat's `setTitle` arrives. It never writes one to the CLI's own record, so the CLI's listing keeps its summary. This host's row no longer depends on that store.
