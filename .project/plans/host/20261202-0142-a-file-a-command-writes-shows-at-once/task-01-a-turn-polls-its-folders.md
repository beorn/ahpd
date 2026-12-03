---
title: A turn polls its folders
status: todo
depends: []
layer: "sdk host, server"
refs:
  - "[code://packages/sdk/src/host/facts.ts#L690-L715](../../../../packages/sdk/src/host/facts.ts#L690-L715) - `startWatchingDir` and `refreshWatched`"
  - "[code://packages/sdk/src/host/actions.ts#L636-L637](../../../../packages/sdk/src/host/actions.ts#L636-L637) - a live key read into the context"
  - "[code://packages/server/src/rootconfig.ts#L38-L46](../../../../packages/server/src/rootconfig.ts#L38-L46) - the daemon keys"
  - "[code://packages/server/src/config.ts#L364](../../../../packages/server/src/config.ts#L364) - the config type"
---

## Objective

While a turn runs, each folder of its session is read again every 2 s.
The live daemon key `turnWrites` is `poll` by default.

## Files

- `UPDATE: packages/sdk/src/host/facts.ts:690-715` - a 2 s timer per folder of a session with a running turn, which calls `refreshWatched` and skips a tick while a read runs.
- `UPDATE: packages/sdk/src/types/host.ts:973` - `turnWrites?: 'poll' | 'watch'` on the host options.
- `UPDATE: packages/sdk/src/host/actions.ts:636-637` - the live key is read into the context.
- `UPDATE: packages/server/src/config.ts:364` - the key's type.
- `UPDATE: packages/server/src/rootconfig.ts:38-46` - the key in `DAEMON_KEYS` and `LIVE`.
- `CREATE: packages/sdk/test/changes-turn-writes.test.ts` - a file written by a command mid-turn, with fake timers.
- `UPDATE: docs/sdk/HOST.md` - the key and its two values.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Start a timer for each folder of a session when its turn starts, under `poll`.
2. Stop the timer when the turn ends, when a person stops it, or when the session goes.
3. Call `refreshWatched(dir)` on each tick, and skip the tick while the last read runs.
4. Keep one timer per folder when two sessions share it and both run turns.
5. Add the key to the host options, the context, the server config and the two lists.
6. Write the test: start a turn, write a file outside the host, and advance the timers 2 s.
7. Add the docs and the notes line.

## Validation

- `changes-turn-writes.test.ts`: the file is in Uncommitted after 2 s, before the turn ends.
- `changes-turn-writes.test.ts`: no read runs after the turn ends.
- Run the sdk and server suites through the test queue. They pass.

## Resume
