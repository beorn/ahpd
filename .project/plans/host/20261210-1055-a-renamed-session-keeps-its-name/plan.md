---
title: A renamed session keeps its name across a restart
domain: host
status: built
priority: medium
created: 2026-12-10
revalidated: 2026-12-10
requires: []
changes:
  - specs/sessions-and-chats.md
creates: []
decisions: []
problems: []
refs:
  - "[code://packages/sdk/src/host/catalogue.ts#L1664-L1727](../../../../packages/sdk/src/host/catalogue.ts#L1664-L1727) - `registerListedSession`, which built every listed row's title from the backend's own row"
  - "[code://packages/sdk/src/host/catalogue.ts#L1634-L1656](../../../../packages/sdk/src/host/catalogue.ts#L1634-L1656) - `keptRow`, which already read the store's `customTitle` before any text of its own"
  - "[code://packages/sdk/src/host/spawn.ts#L2577-L2579](../../../../packages/sdk/src/host/spawn.ts#L2577-L2579) - the one start that hands a kept title to a backend, an empty one read as none"
  - "[code://packages/sdk/src/host/tooling.ts#L2020-L2095](../../../../packages/sdk/src/host/tooling.ts#L2020-L2095) - `renameSession` and `renameChat`, which write the store's `customTitle` and `chatTitles`"
  - "[code://packages/sdk/src/host/history.ts#L496-L508](../../../../packages/sdk/src/host/history.ts#L496-L508) - the two writes of `titles`, both from a row a listing registered"
  - "[code://packages/sdk/src/host/snapshots.ts#L685](../../../../packages/sdk/src/host/snapshots.ts#L685) - the state a browsed session opens with, titled from `titles`"
  - "[code://packages/sdk/src/sessions/catalog.ts#L164-L176](../../../../packages/sdk/src/sessions/catalog.ts#L164-L176) - `givenTitle`, the store's title read as the session's own"
  - "[code://packages/sdk/test/host-snapshots.test.ts#L289-L330](../../../../packages/sdk/test/host-snapshots.test.ts#L289-L330) - the restart case this plan adds"
---

## Goal

A host that restarts lists a renamed session under the name it was given. A client that opens it without a turn reads that name as the session's title, and so does its default chat.
The store's title wins over the summary a backend lists, because a rename never reaches a backend's own record.

## Reconnaissance

The files read and the patterns to reuse are the `refs`, each with its note.

### Searches performed

- `rg "customTitle" packages/sdk/src` - the store's slot, written by the renames and read by `spawn`, `keptRow` and `snapshotDefaultChatTitle` alone.
- `rg "title: row.title" packages/sdk/src/host` - `registerListedSession`, where every listed row's title came from the listing.
- `rg "titles.set" packages/sdk/src/host` - two writes, each from a registered row, so the state a browse opens with says whatever the row said.
- `rg "setTitle" packages/agent-claude/src` - the backend keeps the name in memory alone, and lists `customTitle ?? summary` of its own store.

### Runtime path

```
client session/titleChanged -> renameSession -> kept.setCustomTitle + kept.setChatTitle
restart -> a listing -> registerListedSession -> row.title          (the backend's summary)
client subscribe -> recordSeed -> titles.get(id) -> state.title     (whatever the row said)
client chat/turnStarted -> spawn -> kept.customTitle -> setTitle    (the store's title, already)
```

### Gaps

- `Not found: a listed row's title from the store - searched "customTitle" in packages/sdk/src/host; `keptRow` reads it and serves a session with no backend transcript alone.`

## Answers

| What | Source | Task |
| --- | --- | --- |
| The row a listing builds takes the store's title, so `listSessions`, the browse state and the chat all say it | user, 2026-12-10: "minimal viable fix" | 01 |
| That title is read at the one place such a row is built, rather than in each reader | (defaulted: `registerListedSession` is the one road a listed row takes) | 01 |
| An empty `customTitle` reads as none, as `spawn` reads it | [code://packages/sdk/src/host/spawn.ts#L2577-L2579](../../../../packages/sdk/src/host/spawn.ts#L2577-L2579) | 01 |
| The other faults found in the same reading stay out of this change | user, 2026-12-10: "minimal viable fix" | - |

## Proposed architecture

- **Data flow** - `registerListedSession` reads `kept.customTitle` through `givenTitle` and falls back to the row the backend listed. Its title reaches the row, `storedChatsOf`, `titles` and the announce that follows.
- **Event flow** - none. The row and the state a client opens carry the store's title from the first answer, so nothing is said twice.
- **State flow** - the store is read where a row is built, on each listing. A rename written after a listing shows on the next one.
- **Layer responsibilities** - packages/sdk: the rule in `givenTitle`, its use in `registerListedSession`; test/: the restart case.
- **Source-of-truth files** - [`code://packages/sdk/src/host/catalogue.ts`](../../../../packages/sdk/src/host/catalogue.ts), [`code://packages/sdk/src/sessions/catalog.ts`](../../../../packages/sdk/src/sessions/catalog.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The row holds the store's title](task-01-the-row-holds-the-stores-title.md) | done | - |

## Risks and tradeoffs

- A backend that lists a better title than the store's now shows the store's, which is the name this host was given. That is the choice: a rename outlives a restart, so it outlives a later listing.
- A session whose `customTitle` is the empty string keeps the backend's title, so one that gained a second chat reads as it did.

## Resume state

- **Done so far:** task 01, 2026-12-10. See [implemented.md](implemented.md).
- **Next action:** none; the plan is built.
- **Open questions:** none.
- **Watch out for:** the empty `customTitle` is not "no title to show". It means the default chat's own title stands for the session's.

## Final verification checklist

- [x] `node tools/test-run.mjs packages/sdk/test` green, 6297 tests, less the one file this checkout cannot load for a missing module.
- [x] The new case fails on the code before this plan and passes after it.
- [x] `npx tsc -p tsconfig.json --noEmit` reports nothing in the files this plan touches, and `node scripts/boundary.mjs` reports no undeclared dependency.
